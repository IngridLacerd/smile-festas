const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {DatabaseSync}=require('node:sqlite');
const DIR=process.env.SMILE_DADOS||path.join(__dirname,'dados'),BK=path.join(DIR,'backups');
fs.mkdirSync(BK,{recursive:true});
const db=new DatabaseSync(path.join(DIR,'smile.db'));
db.exec(`PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS usuario(id INTEGER PRIMARY KEY,nome TEXT,hash TEXT,rec TEXT);
CREATE TABLE IF NOT EXISTS produtos(id INTEGER PRIMARY KEY,codigo TEXT UNIQUE NOT NULL,nome TEXT NOT NULL,categoria TEXT,descricao TEXT,preco REAL DEFAULT 0,custo REAL DEFAULT 0,qtd REAL DEFAULT 0 CHECK(qtd>=0),minimo REAL DEFAULT 0,status TEXT DEFAULT 'Ativo');
CREATE TABLE IF NOT EXISTS materias(id INTEGER PRIMARY KEY,codigo TEXT UNIQUE NOT NULL,nome TEXT NOT NULL,unidade TEXT,custo REAL DEFAULT 0,qtd REAL DEFAULT 0 CHECK(qtd>=0),minimo REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS clientes(id INTEGER PRIMARY KEY,nome TEXT NOT NULL,documento TEXT,whatsapp TEXT,email TEXT,endereco TEXT);
CREATE TABLE IF NOT EXISTS fornecedores(id INTEGER PRIMARY KEY,nome TEXT NOT NULL,documento TEXT,whatsapp TEXT,fornece TEXT);
CREATE TABLE IF NOT EXISTS financeiro(id INTEGER PRIMARY KEY,data TEXT,tipo TEXT,descricao TEXT,valor REAL,situacao TEXT DEFAULT 'Pago');
CREATE TABLE IF NOT EXISTS ficha(produto_id INTEGER REFERENCES produtos,materia_id INTEGER REFERENCES materias,qtd REAL,PRIMARY KEY(produto_id,materia_id));
CREATE TABLE IF NOT EXISTS ordens(id INTEGER PRIMARY KEY,data TEXT,produto_id INTEGER REFERENCES produtos,qtd REAL,status TEXT);
CREATE TABLE IF NOT EXISTS ordem_itens(ordem_id INTEGER,materia_id INTEGER,qtd REAL);
CREATE TABLE IF NOT EXISTS vendas(id INTEGER PRIMARY KEY,data TEXT,cliente_id INTEGER,pagamento TEXT,desconto REAL,total REAL);
CREATE TABLE IF NOT EXISTS venda_itens(venda_id INTEGER,produto_id INTEGER,qtd REAL,preco REAL);
CREATE TABLE IF NOT EXISTS orcamentos(id INTEGER PRIMARY KEY,data TEXT,cliente TEXT,whatsapp TEXT,validade TEXT,obs TEXT,desconto REAL,total REAL,itens TEXT);
CREATE TABLE IF NOT EXISTS mov(id INTEGER PRIMARY KEY,data TEXT,item TEXT,qtd REAL,motivo TEXT);`);
db.exec('CREATE TABLE IF NOT EXISTS empresa(id INTEGER PRIMARY KEY,nome TEXT,cnpj TEXT,endereco TEXT,fone TEXT,whatsapp TEXT,email TEXT)');
for(const c of ['cep','bairro','cidade','estado','telefone','ie'])try{db.exec(`ALTER TABLE clientes ADD COLUMN ${c} TEXT`)}catch{}
db.exec('CREATE TABLE IF NOT EXISTS log(id INTEGER PRIMARY KEY,data TEXT,acao TEXT)');
for(const [t,cs] of [['produtos',['material','cor','tamanho','ncm','cfop','csosn','origem','unidade_fiscal']],['clientes',['ibge','ind_ie']],['orcamentos',['status']],['vendas',['status']],['empresa',['ie','regime','numero','bairro','municipio','uf','cep']],['produtos',['pis_cofins']]])for(const c of cs)try{db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} TEXT`)}catch{}
db.exec('CREATE TABLE IF NOT EXISTS compras(id INTEGER PRIMARY KEY,data TEXT,fornecedor_id INTEGER,pagamento TEXT,total REAL,itens TEXT)');
db.exec('CREATE TABLE IF NOT EXISTS notas(id INTEGER PRIMARY KEY,ref TEXT,venda_id INTEGER,tipo TEXT,finalidade INTEGER,status TEXT,chave TEXT,numero TEXT,serie TEXT,mensagem TEXT,xml TEXT,danfe TEXT,payload TEXT,criada TEXT,orig INTEGER)');
const all=(s,...a)=>db.prepare(s).all(...a),get=(s,...a)=>db.prepare(s).get(...a),run=(s,...a)=>db.prepare(s).run(...a);
const agora=()=>new Date().toLocaleString('sv-SE',{timeZone:'America/Sao_Paulo'});
const erro=m=>{throw Object.assign(new Error(m),{ok:1})};
const num=(v,min=0)=>{const n=Number(String(v||0).replace(',','.'));if(!Number.isFinite(n)||n<min)erro('Número inválido');return n};
let em=0;const tx=f=>{if(em)return f();em=1;db.exec('BEGIN');try{const r=f();db.exec('COMMIT');em=0;return r}catch(e){db.exec('ROLLBACK');em=0;throw e}};
const hash=(s,sal=crypto.randomBytes(16).toString('hex'))=>sal+':'+crypto.scryptSync(String(s),sal,32).toString('hex');
const confere=(s,h)=>crypto.timingSafeEqual(Buffer.from(hash(s,h.split(':')[0])),Buffer.from(h));
const CAD={produtos:['codigo','nome','categoria','descricao','preco','minimo','status','material','cor','tamanho','ncm','cfop','csosn','origem','unidade_fiscal','pis_cofins'],materias:['codigo','nome','unidade','custo','minimo'],clientes:['nome','documento','whatsapp','email','endereco','cep','bairro','cidade','estado','telefone','ie','ibge','ind_ie'],empresa:['nome','cnpj','endereco','fone','whatsapp','email','ie','regime','numero','bairro','municipio','uf','cep'],fornecedores:['nome','documento','whatsapp','fornece'],financeiro:['data','tipo','descricao','valor','situacao']};
function mover(t,id,q,motivo){const i=get(`SELECT nome,qtd FROM ${t} WHERE id=?`,id)||erro('Item não encontrado');
 if(i.qtd+q<-1e-9)erro('Estoque insuficiente: '+i.nome);
 run(`UPDATE ${t} SET qtd=? WHERE id=?`,Math.max(0,+(i.qtd+q).toFixed(4)),id);run('INSERT INTO mov(data,item,qtd,motivo) VALUES(?,?,?,?)',agora(),i.nome,q,motivo)}
const fin=(tipo,d,v)=>run('INSERT INTO financeiro(data,tipo,descricao,valor) VALUES(?,?,?,?)',agora().slice(0,10),tipo,d,v);
const fiscal=require('./fiscal')({get,all,run,erro,agora});
const API={
 nfe:b=>fiscal.emitir(b),nfedev:b=>fiscal.devolver(b),nfeconsulta:b=>fiscal.consultar(b),nfecancela:b=>fiscal.cancelar(b),
 novousuario:b=>{if(get('SELECT COUNT(*) n FROM usuario').n>=2)erro('O sistema aceita no máximo 2 usuários');const n=String(b.nome||'').trim();if(!n)erro('Informe o usuário');if(get('SELECT 1 FROM usuario WHERE lower(nome)=lower(?)',n))erro('Já existe um usuário com este nome');if(String(b.senha||'').length<8)erro('A senha precisa de 8 ou mais caracteres');const rec=crypto.randomBytes(8).toString('hex');run('INSERT INTO usuario(nome,hash,rec) VALUES(?,?,?)',n,hash(String(b.senha)),hash(rec));return{rec}},
 salvar:b=>{const c=CAD[b.tabela]||erro('Cadastro inválido');const v=c.map(k=>['preco','custo','minimo','valor'].includes(k)?+num(b[k]).toFixed(k==='preco'||k==='valor'?2:4):String(b[k]||'').trim());
  if(c.includes('nome')&&!String(b.nome||'').trim())erro('Informe o nome');if(c.includes('codigo')&&!String(b.codigo||'').trim())erro('Informe o código');
  b.id?run(`UPDATE ${b.tabela} SET ${c.map(k=>k+'=?')} WHERE id=?`,...v,b.id):run(`INSERT INTO ${b.tabela}(${c}) VALUES(${c.map(()=>'?')})`,...v)},
 estoque:b=>tx(()=>{if(!['produtos','materias'].includes(b.tabela))erro('Tipo inválido');const q=num(b.qtd,-1e9),v=num(b.valor);if(!q)erro('Informe a quantidade');
  mover(b.tabela,b.id,q,String(b.motivo||'Ajuste'));if(v)fin('Saída','Compra: '+b.motivo,v)}),
 ficha:b=>{const q=num(b.qtd);q?run('INSERT OR REPLACE INTO ficha VALUES(?,?,?)',b.produto_id,b.materia_id,q):run('DELETE FROM ficha WHERE produto_id=? AND materia_id=?',b.produto_id,b.materia_id)},
 ordem:b=>tx(()=>{const q=num(b.qtd,0.001),f=all('SELECT * FROM ficha WHERE produto_id=?',b.produto_id);if(!f.length)erro('Cadastre a ficha técnica deste produto primeiro');
  const id=run("INSERT INTO ordens(data,produto_id,qtd,status) VALUES(?,?,?,'Pendente')",agora(),b.produto_id,q).lastInsertRowid;
  for(const i of f)run('INSERT INTO ordem_itens VALUES(?,?,?)',id,i.materia_id,i.qtd*q)}),
 status:b=>tx(()=>{const o=get('SELECT * FROM ordens WHERE id=?',b.id)||erro('Ordem não encontrada');
  if(['Concluída','Cancelada'].includes(o.status))erro('Ordem já encerrada');if(!['Em produção','Concluída','Cancelada'].includes(b.status))erro('Status inválido');
  if(b.status==='Concluída'){let custo=0;const pf=1+num(b.perda)/100;for(const i of all('SELECT * FROM ordem_itens WHERE ordem_id=?',o.id)){custo+=i.qtd*pf*get('SELECT custo FROM materias WHERE id=?',i.materia_id).custo;mover('materias',i.materia_id,-i.qtd*pf,'Produção #'+o.id+(+b.perda?' (perda de '+b.perda+'%)':''))}
   mover('produtos',o.produto_id,o.qtd,'Produção #'+o.id);run('UPDATE produtos SET custo=? WHERE id=?',custo/o.qtd,o.produto_id)}
  run('UPDATE ordens SET status=? WHERE id=?',b.status,o.id)}),
 orcamento:b=>{if(!b.itens?.length)erro('Adicione ao menos um item');if(!String(b.cliente||'').trim())erro('Informe o cliente');
  const it=b.itens.map(i=>({codigo:String(i.codigo||''),nome:String(i.nome),qtd:num(i.qtd,0.001),preco:num(i.preco)})),d=num(b.desconto),s=it.reduce((a,i)=>a+i.qtd*i.preco,0);if(d>s)erro('Desconto maior que o total');
  const t=+(s-d).toFixed(2),id=Number(run('INSERT INTO orcamentos(data,cliente,whatsapp,validade,obs,desconto,total,itens) VALUES(?,?,?,?,?,?,?,?)',agora().slice(0,10),String(b.cliente),String(b.whatsapp||''),String(b.validade||''),String(b.obs||''),d,t,JSON.stringify(it)).lastInsertRowid);return{id}},
 cancelvenda:b=>tx(()=>{const v=get('SELECT * FROM vendas WHERE id=?',b.id)||erro('Venda não encontrada');if(v.status==='Cancelada')erro('Venda já cancelada');
  for(const i of all('SELECT * FROM venda_itens WHERE venda_id=?',v.id))mover('produtos',i.produto_id,i.qtd,'Cancelamento da venda #'+v.id);
  run("UPDATE vendas SET status='Cancelada' WHERE id=?",v.id);fin('Saída','Estorno da venda #'+v.id,v.total)}),
 compra:b=>tx(()=>{if(!b.itens?.length)erro('Adicione ao menos um material');let t=0;
  for(const i of b.itens){const q=num(i.qtd,0.001),v=num(i.valor);mover('materias',i.id,q,'Compra');run('UPDATE materias SET custo=? WHERE id=?',v,i.id);t+=+(q*v).toFixed(2)}
  const id=run('INSERT INTO compras(data,fornecedor_id,pagamento,total,itens) VALUES(?,?,?,?,?)',agora(),b.fornecedor_id||null,String(b.pagamento),t,JSON.stringify(b.itens)).lastInsertRowid;fin('Saída','Compra: #'+id,t);return{id,total:t}}),
 senha:(b,uid)=>{const u=get('SELECT * FROM usuario WHERE id=?',uid);if(!confere(String(b.atual),u.hash))erro('Senha atual incorreta');if(String(b.nova).length<8)erro('A nova senha precisa de 8 ou mais caracteres');run('UPDATE usuario SET hash=? WHERE id=?',hash(String(b.nova)),uid)},
 orcstatus:b=>{if(!['Recusado','Aberto'].includes(b.status))erro('Status inválido');run("UPDATE orcamentos SET status=? WHERE id=? AND (status IS NULL OR status<>'Aprovado')",b.status,b.id)},
 orcvenda:b=>tx(()=>{const o=get('SELECT * FROM orcamentos WHERE id=?',b.id)||erro('Orçamento não encontrado');if(o.status&&o.status!=='Aberto')erro('Este orçamento já está como '+o.status);
  const itens=JSON.parse(o.itens).map(i=>{const p=get("SELECT id FROM produtos WHERE codigo=? AND status='Ativo'",i.codigo||'')||get("SELECT id FROM produtos WHERE nome=? AND status='Ativo'",i.nome)||erro('Produto não cadastrado: '+i.nome);return{id:p.id,qtd:i.qtd,preco:i.preco}});
  const c=get('SELECT id FROM clientes WHERE nome=?',o.cliente),r=API.venda({cliente_id:c?.id,pagamento:b.pagamento||'Pix',desconto:o.desconto,itens});run("UPDATE orcamentos SET status='Aprovado' WHERE id=?",o.id);return r}),
 venda:b=>tx(()=>{if(!b.itens?.length)erro('Carrinho vazio');const desc=num(b.desconto);
  const id=run('INSERT INTO vendas(data,cliente_id,pagamento,desconto,total) VALUES(?,?,?,?,0)',agora(),b.cliente_id||null,String(b.pagamento),desc).lastInsertRowid;let t=0;
  for(const i of b.itens){const q=num(i.qtd,0.001),p=get('SELECT preco FROM produtos WHERE id=?',i.id)||erro('Produto inválido');if(i.preco!=null)p.preco=num(i.preco);mover('produtos',i.id,-q,'Venda #'+id);run('INSERT INTO venda_itens VALUES(?,?,?,?)',id,i.id,q,p.preco);t+=+(q*p.preco).toFixed(2)}
  if(desc>t)erro('Desconto maior que o total');t=+(t-desc).toFixed(2);run('UPDATE vendas SET total=? WHERE id=?',t,id);fin('Entrada','Venda #'+id,t);return{id,total:t}})
};
const backup=nome=>{const f=path.join(BK,nome);if(!fs.existsSync(f))db.prepare('VACUUM INTO ?').run(f);return f};
backup('auto-'+agora().slice(0,10)+'.db');
const nuvem=!!process.env.PORT,sessoes=new Map(),falhas=new Map();
for(const f of fs.readdirSync(BK).filter(x=>x.startsWith('auto-')).sort().slice(0,-14))fs.unlinkSync(path.join(BK,f));
const server=http.createServer((req,res)=>{
 const send=(c,o,h={})=>{res.writeHead(c,{'Content-Type':'application/json; charset=utf-8',...h});res.end(JSON.stringify(o))};
 if(!nuvem&&!/^(localhost|127\.0\.0\.1):/.test(req.headers.host))return send(403,{});
 const sid=/sid=(\w+)/.exec(req.headers.cookie||'')?.[1],logado=(sessoes.get(sid)?.exp||0)>Date.now();
 const arq={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/logo.png':['logo.png','image/png'],'/jspdf.min.js':['jspdf.min.js','text/javascript; charset=utf-8']}[req.url];
 if(arq){res.writeHead(200,{'Content-Type':arq[1]});return res.end(fs.readFileSync(path.join(__dirname,'public',arq[0])))}
 if(req.method==='GET'){
  if(req.url==='/api/inicio')return send(200,{novo:!get('SELECT 1 FROM usuario'),logado,nuvem});
  if(!logado)return send(401,{erro:'Faça login'});
  if(req.url==='/api/tudo'){const o={};for(const t of[...Object.keys(CAD),'ficha','ordens','ordem_itens','vendas','venda_itens','mov','orcamentos','log','compras','notas'])o[t]=all('SELECT * FROM '+t);o.usuarios=all('SELECT id,nome FROM usuario');o.fiscal={ambiente:process.env.FOCUS_AMBIENTE==='producao'?'producao':'homologacao',token:!!process.env.FOCUS_TOKEN};return send(200,o)}
  if(req.url.startsWith('/api/nota?')){const q=new URL(req.url,'http://x').searchParams;fiscal.arquivo(q.get('id'),q.get('arq')).then(a=>{res.writeHead(200,{'Content-Type':a.tipo||'application/octet-stream','Content-Disposition':`attachment; filename="${a.nome}"`});res.end(a.corpo)}).catch(e=>send(400,{erro:e.ok?e.message:'Falha ao baixar o arquivo'}));return}
  if(req.url==='/api/backup'){const f=backup('manual-'+Date.now()+'.db');res.writeHead(200,{'Content-Disposition':`attachment; filename="${path.basename(f)}"`});return res.end(fs.readFileSync(f))}
  return send(404,{})}
 let d='';req.on('data',c=>{d+=c;if(d.length>1e6)req.destroy()});
 req.on('end',async()=>{try{
  if(req.headers['content-type']!=='application/json')erro('Formato inválido');
  const b=JSON.parse(d||'{}'),rota=req.url.replace('/api/','');
  const entrar=(extra,uid)=>{const s=crypto.randomBytes(24).toString('hex');sessoes.set(s,{exp:Date.now()+432e5,uid});send(200,extra||{},{'Set-Cookie':`sid=${s};HttpOnly;SameSite=Strict;Path=/${nuvem?';Secure;Max-Age=43200':''}`})};
  if(rota==='login'||rota==='recuperar'){const total=get('SELECT COUNT(*) n FROM usuario').n,u=get('SELECT * FROM usuario WHERE lower(nome)=lower(?)',String(b.nome||'').trim()),senha=String(b.senha||''),ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress).split(',')[0].trim();
   const recentes=()=>(falhas.get(ip)||[]).filter(t=>t>Date.now()-9e5),falhou=()=>falhas.set(ip,[...recentes(),Date.now()]);
   if(recentes().length>=5)erro('Muitas tentativas. Aguarde 15 minutos.');
   if((!total||rota==='recuperar')&&senha.length<8)erro('A senha precisa de 8 ou mais caracteres');
   if(!total){if(nuvem&&(!process.env.SETUP_TOKEN||b.token!==process.env.SETUP_TOKEN))erro('Código de instalação incorreto');if(!String(b.nome||'').trim())erro('Informe o usuário');const rec=crypto.randomBytes(8).toString('hex'),id=run('INSERT INTO usuario(nome,hash,rec) VALUES(?,?,?)',String(b.nome).trim(),hash(senha),hash(rec)).lastInsertRowid;return entrar({rec},Number(id))}
   if(rota==='recuperar'){if(!u||!confere(String(b.codigo||'').trim(),u.rec)){falhou();erro('Usuário ou código de recuperação incorreto')}run('UPDATE usuario SET hash=? WHERE id=?',hash(senha),u.id);for(const[k,v]of sessoes)if(v.uid===u.id)sessoes.delete(k);return entrar({},u.id)}
   if(!u||!confere(senha,u.hash)){falhou();erro('Usuário ou senha incorretos')}return entrar({},u.id)}
  if(!logado)return send(401,{erro:'Faça login'});
  if(rota==='sair'){sessoes.delete(sid);return send(200,{})}
  if(!Object.hasOwn(API,rota))return send(404,{});
  const r=await API[rota](b,sessoes.get(sid).uid)||{};run('INSERT INTO log(data,acao) VALUES(?,?)',agora(),rota+(b.tabela?' '+b.tabela:'')+(b.id?' #'+b.id:''));send(200,r)
 }catch(e){console.error(e);send(400,{erro:e.ok?e.message:/UNIQUE/.test(e.message)?'Código já cadastrado':'Não foi possível concluir. Confira os dados.'})}})
});
const PORTA=process.env.PORT||3000;server.listen(PORTA,nuvem?'0.0.0.0':'127.0.0.1',()=>console.log('Rodando na porta '+PORTA));
process.on('SIGTERM',()=>{try{db.close()}catch{}process.exit(0)});
module.exports=server;
