const express = require('express'), path = require('path'), fs = require('fs'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const SENHA = process.env.ADMIN_SENHA, DIR = process.env.DATA_DIR || './dados';
if (!SENHA) throw new Error('Defina a variável ADMIN_SENHA');
fs.mkdirSync(DIR, { recursive: true });
const db = new DatabaseSync(path.join(DIR, 'catalogo.db'));
db.exec(`PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS produtos(id INTEGER PRIMARY KEY, nome TEXT, categoria TEXT, descricao TEXT);
CREATE TABLE IF NOT EXISTS cores(codigo INTEGER PRIMARY KEY AUTOINCREMENT, produto INTEGER REFERENCES produtos(id) ON DELETE CASCADE, cor TEXT, foto TEXT);
INSERT INTO sqlite_sequence(name,seq) SELECT 'cores',99 WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name='cores');
CREATE TABLE IF NOT EXISTS pedidos(id INTEGER PRIMARY KEY, data TEXT, cliente TEXT, fone TEXT, obs TEXT, itens TEXT);`);
const cod = n => String(n).padStart(6, '0'), txt = (v, n) => String(v || '').trim().slice(0, n);
const app = express();
const hash = s => crypto.createHash('sha256').update(String(s)).digest();
let erros = 0; setInterval(() => erros = 0, 600000).unref();
const admin = (q, r, next) => {
  if (erros > 20) return r.status(429).send('Muitas tentativas. Aguarde 10 minutos.');
  if (crypto.timingSafeEqual(hash(q.get('x-senha')), hash(SENHA))) return next();
  erros++; r.status(401).send('Senha incorreta');
};
const grande = express.json({ limit: '25mb' }), pequeno = express.json({ limit: '100kb' });
app.get('/', (q, r) => r.sendFile(path.join(__dirname, 'index.html')));
app.get('/api/produtos', (q, r) => {
  const cores = db.prepare('SELECT codigo,produto,cor FROM cores ORDER BY codigo').all();
  r.json(db.prepare('SELECT * FROM produtos ORDER BY categoria,nome').all()
    .map(p => ({ ...p, cores: cores.filter(c => c.produto === p.id).map(c => ({ codigo: cod(c.codigo), cor: c.cor })) })));
});
app.get('/foto/:c', (q, r) => {
  const l = db.prepare('SELECT foto FROM cores WHERE codigo=?').get(Number(q.params.c));
  if (!l) return r.sendStatus(404);
  r.type('jpeg').send(Buffer.from(l.foto.split(',')[1], 'base64'));
});
app.post('/api/login', admin, (q, r) => r.json({}));
app.post('/api/produtos', admin, grande, (q, r) => {
  const b = q.body, v = [txt(b.nome, 80), txt(b.categoria, 30), txt(b.descricao, 500)];
  const cores = Array.isArray(b.cores) ? b.cores : [];
  if (!v[0] || (!b.id && !cores.length) || cores.some(c => !String(c.foto).startsWith('data:image/jpeg;base64,')))
    return r.status(400).send('Preencha o nome e pelo menos uma cor com foto');
  let id = Number(b.id);
  if (id) db.prepare('UPDATE produtos SET nome=?,categoria=?,descricao=? WHERE id=?').run(...v, id);
  else id = Number(db.prepare('INSERT INTO produtos(nome,categoria,descricao) VALUES(?,?,?)').run(...v).lastInsertRowid);
  for (const c of cores) db.prepare('INSERT INTO cores(produto,cor,foto) VALUES(?,?,?)').run(id, txt(c.cor, 40), c.foto);
  r.json({});
});
app.delete('/api/produtos/:id', admin, (q, r) => { db.prepare('DELETE FROM produtos WHERE id=?').run(Number(q.params.id)); r.json({}); });
app.delete('/api/cores/:c', admin, (q, r) => { db.prepare('DELETE FROM cores WHERE codigo=?').run(Number(q.params.c)); r.json({}); });
async function avisar(texto) {
  const { TELEGRAM_TOKEN: t, TELEGRAM_CHAT_ID: id } = process.env;
  if (!t || !id) return;
  try {
    const r = await fetch(`https://api.telegram.org/bot${t}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: id, text: texto.slice(0, 4000) }), signal: AbortSignal.timeout(10000) });
    if (!r.ok) console.error('Telegram:', r.status);
  } catch (e) { console.error('Telegram:', e.name); }
}
app.post('/api/pedidos', pequeno, (q, r) => {
  const b = q.body || {}, itens = [];
  for (const i of (Array.isArray(b.itens) ? b.itens : []).slice(0, 200)) {
    const p = db.prepare('SELECT nome,cor FROM cores JOIN produtos ON id=produto WHERE codigo=?').get(Number(i.codigo));
    const qtd = Math.floor(Number(i.qtd));
    if (p && qtd > 0 && qtd < 1000) itens.push({ codigo: cod(Number(i.codigo)), ...p, qtd });
  }
  if (!txt(b.cliente, 80) || !txt(b.fone, 30) || !itens.length) return r.status(400).send('Informe nome, telefone e itens');
  db.prepare('INSERT INTO pedidos(data,cliente,fone,obs,itens) VALUES(?,?,?,?,?)').run(new Date().toISOString(), txt(b.cliente, 80), txt(b.fone, 30), txt(b.obs, 500), JSON.stringify(itens));
  avisar(`Novo pedido de ${txt(b.cliente, 80)} (${txt(b.fone, 30)})\n` + itens.map(i => `${i.qtd} x ${i.codigo} ${i.nome} (${i.cor})`).join('\n') + `\n${txt(b.obs, 500)}`);
  r.json({});
});
app.get('/api/pedidos', admin, (q, r) => r.json(db.prepare('SELECT * FROM pedidos ORDER BY id DESC').all().map(p => ({ ...p, itens: JSON.parse(p.itens) }))));
app.listen(process.env.PORT || 3000);
