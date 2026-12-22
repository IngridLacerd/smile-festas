// Integração com a Focus NFe (NF-e, NFC-e, devolução, cancelamento). O token fica só em variável de ambiente.
const BASE=()=>process.env.FOCUS_URL||(process.env.FOCUS_AMBIENTE==='producao'?'https://api.focusnfe.com.br':'https://homologacao.focusnfe.com.br');
const AUTH=()=>'Basic '+Buffer.from((process.env.FOCUS_TOKEN||'')+':').toString('base64');
const d2=v=>(+v).toFixed(2),PAG={Dinheiro:'01','Cartão de crédito':'03','Cartão de débito':'04',Pix:'17',Transferência:'18',Outros:'99'};
const dig=v=>String(v||'').replace(/\D/g,''),hora=a=>a().replace(' ','T')+'-03:00';
module.exports=({get,all,run,erro,agora})=>{
async function foco(metodo,rota,corpo){if(!process.env.FOCUS_TOKEN)erro('Configure a variável FOCUS_TOKEN no Railway (token da Focus NFe).');
 const r=await fetch(BASE()+rota,{method:metodo,headers:{Authorization:AUTH(),'Content-Type':'application/json'},body:corpo?JSON.stringify(corpo):undefined}).catch(()=>erro('Não foi possível falar com a Focus NFe. Tente novamente.'));
 const t=await r.text();let j;try{j=JSON.parse(t)}catch{j={mensagem:t.slice(0,300)}}return{ok:r.ok,http:r.status,j}}
function dados(v,tipo){const em=get('SELECT * FROM empresa LIMIT 1')||{};
 for(const k of['cnpj','ie','regime','endereco','numero','bairro','municipio','uf','cep'])if(!String(em[k]||'').trim())erro('Complete a tela Empresa: falta '+k);
 const cl=v.cliente_id?get('SELECT * FROM clientes WHERE id=?',v.cliente_id):null,doc=dig(cl?.documento);
 if(tipo==='nfe'){if(!cl)erro('A NF-e exige cliente cadastrado');if(![11,14].includes(doc.length))erro('Cliente sem CPF/CNPJ válido');for(const k of['endereco','bairro','cidade','estado','cep'])if(!String(cl[k]||'').trim())erro('Complete o cadastro do cliente: falta '+k)}
 const its=all('SELECT vi.*,p.codigo,p.nome,p.ncm,p.cfop,p.csosn,p.origem,p.unidade_fiscal,p.pis_cofins FROM venda_itens vi JOIN produtos p ON p.id=vi.produto_id WHERE vi.venda_id=?',v.id);
 for(const i of its)for(const k of['ncm','cfop','csosn','origem','pis_cofins'])if(!String(i[k]??'').trim())erro(`Produto ${i.codigo}: falta ${k.toUpperCase()} (confirme com o contador)`);
 const bruto=its.reduce((a,i)=>a+i.qtd*i.preco,0);let resto=v.desconto||0;
 const items=its.map((i,n)=>{const vb=+(i.qtd*i.preco).toFixed(2),ds=n===its.length-1?resto:+((v.desconto||0)*vb/bruto).toFixed(2),u=i.unidade_fiscal||'UN';resto=+(resto-ds).toFixed(2);
  return{numero_item:String(n+1),codigo_produto:i.codigo,descricao:i.nome,codigo_ncm:dig(i.ncm),cfop:i.cfop,unidade_comercial:u,quantidade_comercial:String(i.qtd),valor_unitario_comercial:d2(i.preco),valor_bruto:d2(vb),valor_desconto:d2(ds),unidade_tributavel:u,quantidade_tributavel:String(i.qtd),valor_unitario_tributavel:d2(i.preco),inclui_no_total:'1',icms_origem:String(i.origem),icms_situacao_tributaria:String(i.csosn),pis_situacao_tributaria:String(i.pis_cofins),cofins_situacao_tributaria:String(i.pis_cofins)}});
 const p={natureza_operacao:'Venda',data_emissao:hora(agora),tipo_documento:'1',finalidade_emissao:'1',modalidade_frete:'9',forma_pagamento:'0',presenca_comprador:tipo==='nfce'?'1':'9',consumidor_final:doc.length===14?'0':'1',
  cnpj_emitente:dig(em.cnpj),nome_emitente:em.nome,logradouro_emitente:em.endereco,numero_emitente:em.numero,bairro_emitente:em.bairro,municipio_emitente:em.municipio,uf_emitente:em.uf,cep_emitente:dig(em.cep),inscricao_estadual_emitente:dig(em.ie),regime_tributario_emitente:String(em.regime),telefone_emitente:dig(em.fone),
  valor_produtos:d2(bruto),valor_desconto:d2(v.desconto||0),valor_total:d2(v.total),items,formas_pagamento:[{forma_pagamento:PAG[v.pagamento]||'99',valor_pagamento:d2(v.total)}]};
 const hom=process.env.FOCUS_AMBIENTE!=='producao'&&!process.env.FOCUS_URL;
 if(cl){p.nome_destinatario=hom?'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL':cl.nome;p[doc.length===14?'cnpj_destinatario':'cpf_destinatario']=doc}
 else if(hom&&tipo==='nfce')p.nome_destinatario='NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL';
 if(tipo==='nfe'){const m=/^(.*?)[,\s-]+(\d+[A-Za-z]?)\s*$/.exec(cl.endereco);Object.assign(p,{logradouro_destinatario:m?m[1]:cl.endereco,numero_destinatario:m?m[2]:'S/N',bairro_destinatario:cl.bairro,municipio_destinatario:cl.cidade,uf_destinatario:cl.estado,cep_destinatario:dig(cl.cep),indicador_inscricao_estadual_destinatario:String(cl.ind_ie||'9'),local_destino:cl.estado===em.uf?'1':'2'});
  for(const k of['icms_base_calculo','icms_valor_total','icms_valor_total_desonerado','icms_base_calculo_st','icms_valor_total_st','valor_frete','valor_seguro','valor_total_ii','valor_ipi','valor_pis','valor_cofins','valor_outras_despesas'])p[k]='0'}
 return p}
async function enviar(id,tipo,ref,p){const r=await foco('POST',`/v2/${tipo}?ref=${ref}`,p);
 if(!r.ok){run("UPDATE notas SET status='rejeitada',mensagem=? WHERE id=?",String(r.j.mensagem||r.j.codigo||r.http),id);return{id,status:'rejeitada',mensagem:r.j.mensagem}}
 await new Promise(x=>setTimeout(x,4000));return consultar({id})}
async function emitir(b){const v=get('SELECT * FROM vendas WHERE id=?',b.venda_id)||erro('Venda não encontrada');if(v.status==='Cancelada')erro('Venda cancelada');
 const tipo=b.tipo==='nfce'?'nfce':'nfe';if(get("SELECT 1 FROM notas WHERE venda_id=? AND finalidade=1 AND status IN ('enviando','processando','autorizada')",v.id))erro('Esta venda já tem nota emitida ou em processamento');
 const p=dados(v,tipo),ref=`smile-${v.id}-${Date.now()}`,id=run("INSERT INTO notas(ref,venda_id,tipo,finalidade,status,payload,criada) VALUES(?,?,?,1,'enviando',?,?)",ref,v.id,tipo,JSON.stringify(p),agora()).lastInsertRowid;
 return enviar(Number(id),tipo,ref,p)}
async function consultar(b){const n=get('SELECT * FROM notas WHERE id=?',b.id)||erro('Nota não encontrada');const{j}=await foco('GET',`/v2/${n.tipo}/${n.ref}`);
 const st={autorizado:'autorizada',cancelado:'cancelada',erro_autorizacao:'rejeitada',denegado:'rejeitada',processando_autorizacao:'processando'}[j.status]||n.status;
 run('UPDATE notas SET status=?,chave=?,numero=?,serie=?,mensagem=?,xml=?,danfe=? WHERE id=?',st,j.chave_nfe||n.chave,j.numero||n.numero,j.serie||n.serie,String(j.mensagem_sefaz||j.mensagem||''),j.caminho_xml_nota_fiscal||n.xml,j.caminho_danfe||n.danfe,n.id);return{id:n.id,status:st,mensagem:j.mensagem_sefaz||j.mensagem}}
async function cancelar(b){const n=get('SELECT * FROM notas WHERE id=?',b.id)||erro('Nota não encontrada');if(n.status!=='autorizada')erro('Só é possível cancelar nota autorizada');
 const j=String(b.justificativa||'').trim();if(j.length<15)erro('A justificativa precisa de 15 ou mais caracteres');
 const r=await foco('DELETE',`/v2/${n.tipo}/${n.ref}`,{justificativa:j});if(!r.ok)erro('Cancelamento recusado: '+(r.j.mensagem||r.http));return consultar({id:n.id})}
async function devolver(b){const o=get('SELECT * FROM notas WHERE id=?',b.id)||erro('Nota não encontrada');if(o.tipo!=='nfe'||o.finalidade!==1||o.status!=='autorizada')erro('A devolução parte de uma NF-e de venda autorizada');
 if(get("SELECT 1 FROM notas WHERE orig=? AND status IN ('enviando','processando','autorizada')",o.id))erro('Esta nota já tem devolução emitida ou em processamento');
 const cf=String(b.cfop||'').trim();if(!/^[123]\d{3}$/.test(cf))erro('Informe o CFOP de devolução (ex.: 1202), confirmado com o contador');
 const p=JSON.parse(o.payload);Object.assign(p,{natureza_operacao:'Devolução de venda',tipo_documento:'0',finalidade_emissao:'4',data_emissao:hora(agora),notas_referenciadas:[{chave_nfe:o.chave}],formas_pagamento:[{forma_pagamento:'90',valor_pagamento:'0.00'}]});p.items=p.items.map(i=>({...i,cfop:cf}));
 const ref=`smile-dev-${o.id}-${Date.now()}`,id=run("INSERT INTO notas(ref,venda_id,tipo,finalidade,status,payload,criada,orig) VALUES(?,?,'nfe',4,'enviando',?,?,?)",ref,o.venda_id,JSON.stringify(p),agora(),o.id).lastInsertRowid;
 return enviar(Number(id),'nfe',ref,p)}
async function arquivo(id,qual){const n=get('SELECT * FROM notas WHERE id=?',id)||erro('Nota não encontrada'),c=qual==='xml'?n.xml:n.danfe;if(!c)erro('Arquivo indisponível');
 const r=await fetch(BASE()+c,{headers:{Authorization:AUTH()}});return{tipo:r.headers.get('content-type'),corpo:Buffer.from(await r.arrayBuffer()),nome:`${n.tipo}-${n.numero||n.id}.${qual==='xml'?'xml':'pdf'}`}}
return{emitir,devolver,consultar,cancelar,arquivo}};
