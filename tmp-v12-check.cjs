require('dotenv').config();
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const base = 'http://localhost:3001';
let token, txId, saleId;
async function api(path, method='GET', body) {
  const r = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? {'Content-Type':'application/json'} : {}) }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json(); if (!r.ok) throw Error(`${method} ${path}: ${d.erro || r.status}`); return d;
}
function assert(ok, message) { if (!ok) throw Error(message); }
(async()=>{
  try {
    const login=await api('/api/auth/login','POST',{username:process.env.SEED_USERNAME,password:process.env.SEED_PASSWORD}); token=login.token;
    const {rows:[cat]}=await pool.query("SELECT id FROM categorias WHERE lower(trim(nome))='leite' AND tipo='receita'");
    const {rows:[other]}=await pool.query("SELECT id FROM categorias WHERE tipo='receita' AND lower(trim(nome))<>'leite' ORDER BY id LIMIT 1");
    const now=new Date(), date=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
    const tx=await api('/api/transacoes','POST',{tipo:'receita',categoria_id:cat.id,descricao:'QA parte 12 leite 400',valor:400,data:date,status:'pago',forma_pagamento:'pix'}); txId=tx.id;
    let d=await api(`/api/leite?de=${date}&ate=${date}`);
    let v=d.vendas.find(x=>x.transacao_id===txId); assert(v && Number(v.litros)===100 && v.litros_calculados,'Lançamento financeiro não refletiu 100 L calculados.');
    let duplicate=await pool.query('SELECT count(*)::int n FROM transacoes WHERE usuario_id=$1 AND valor=400 AND descricao=$2',[login.usuario.id,'QA parte 12 leite 400']); assert(duplicate.rows[0].n===1,'Receita duplicada em transações.');
    const sale=await api('/api/leite/vendas','POST',{litros:null,valor:410,preco_litro:4,data:date,status:'pago',forma_pagamento:'pix'}); saleId=sale.id;
    d=await api(`/api/leite?de=${date}&ate=${date}`); v=d.vendas.find(x=>x.id===saleId); assert(v && Number(v.litros)===102.5 && v.litros_calculados,'Venda pelo valor não calculou 102,50 L.');
    await api(`/api/leite/vendas/${saleId}`,'PUT',{litros:null,valor:420,litros_calculados:true,preco_litro:4,data:date,status:'pago',forma_pagamento:'pix'});
    d=await api(`/api/leite?de=${date}&ate=${date}`); v=d.vendas.find(x=>x.id===saleId); assert(Number(v.litros)===105 && Number(v.valor)===420,'Edição da venda não sincronizou litros/valor.');
    await api(`/api/leite/vendas/${saleId}`,'DELETE'); saleId=null;
    const edited={tipo:'receita',categoria_id:cat.id,descricao:'QA parte 12 leite 440',valor:440,data:date,status:'pago',forma_pagamento:'pix'};
    await api(`/api/transacoes/${txId}`,'PUT',edited); d=await api(`/api/leite?de=${date}&ate=${date}`); v=d.vendas.find(x=>x.transacao_id===txId); assert(Number(v.litros)===110,'Edição financeira não recalculou litros.');
    await api(`/api/transacoes/${txId}`,'PUT',{...edited,categoria_id:other.id}); d=await api(`/api/leite?de=${date}&ate=${date}`); assert(!d.vendas.some(x=>x.transacao_id===txId),'Troca de categoria não removeu venda do módulo Leite.');
    await api(`/api/transacoes/${txId}`,'PUT',edited); d=await api(`/api/leite?de=${date}&ate=${date}`); assert(d.vendas.some(x=>x.transacao_id===txId),'Troca para Leite não reintegrou venda.');
    await api(`/api/transacoes/${txId}`,'DELETE'); txId=null;
    console.log('PASS: 400→100 L; venda 410→102,50 L; edição; exclusão bilateral; categoria fora/dentro de Leite; sem duplicar transação.');
  } finally {
    if (saleId) await pool.query('DELETE FROM leite_vendas WHERE id=$1',[saleId]).catch(()=>{});
    if (txId) await pool.query('DELETE FROM transacoes WHERE id=$1 AND descricao LIKE $2',[txId,'QA parte 12 leite%']).catch(()=>{});
    await pool.end();
  }
})().catch(e=>{console.error(e.message);process.exitCode=1;});
