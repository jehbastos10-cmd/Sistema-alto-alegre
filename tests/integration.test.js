const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { Pool } = require('pg');
test('integração HTTP + PostgreSQL real', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (!url.pathname.endsWith('_test')) throw new Error('Use um banco exclusivo com nome terminado em _test.');
  const admin = new Pool({ connectionString: url.href });
  const schema = 'review_' + randomBytes(6).toString('hex');
  await admin.query(`CREATE SCHEMA ${schema}`);
  url.searchParams.set('options', `-c search_path=${schema}`);
  process.env.DATABASE_URL = url.href;
  process.env.JWT_SECRET = randomBytes(48).toString('hex');
  process.env.SEED_USERNAME = 'review_admin';
  process.env.SEED_PASSWORD = randomBytes(24).toString('hex');
  process.env.SEED_NOME = 'Administrador';
  process.env.NODE_ENV = 'test';
  const { start } = require('../src/server');
  const { pool } = require('../src/db');
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  server = await start(0);
  let base = `http://127.0.0.1:${server.address().port}`;
  let token, cookie, recCat, milkCat, desCat, transaction, pending, maintenanceEquipmentId;
  const call = async (path, method = 'GET', body, auth = token) => {
    const r = await fetch(base + path, { method, headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = r.headers.get('content-type')?.includes('application/json') ? await r.json() : await r.text();
    return { status: r.status, data, headers: r.headers };
  };
  const movement = (extra = {}) => ({ tipo: 'receita', categoria_id: recCat, descricao: 'Venda de leite', valor: '1000.10', data: '2026-11-04', status: 'pago', forma_pagamento: 'pix', ...extra });
  await t.test('servidor, health, arquivos e rotas protegidas', async () => {
    assert.equal((await call('/health')).data.database, 'ok');
    assert.equal((await call('/live')).data.status, 'ok');
    assert.equal((await call('/')).status, 200);
    assert.equal((await call('/img/inexistente.svg')).status, 404);
    for (const p of ['/api/dashboard','/api/lembretes','/api/previsao-caixa','/api/transacoes','/api/relatorios','/api/resultados','/api/planejamento/categorias','/api/planejamento/metas','/api/planejamento/orcamentos','/api/planejamento/projetadas','/api/planejamento/projetos','/api/silagem','/api/equipamentos']) assert.equal((await call(p)).status, 401, p);
    assert.equal((await call('/api/saldo-inicial','PUT',{valor:0,data_base:'2026-11-04'},null)).status,401);
    assert.equal((await call('/api/silagem/estoque-minimo','PUT',{estoque_minimo_kg:0},null)).status,401);
    assert.equal((await call('/api/contas')).status,401);
  });
  await t.test('login inválido, válido, cookie HttpOnly e sessão autenticada', async () => {
    assert.equal((await call('/api/auth/login','POST',{ username: {}, password: 'x' })).status,400);
    assert.equal((await call('/api/auth/login','POST',{ username: 'review_admin', password: 'incorreta' })).status,401);
    const r = await call('/api/auth/login','POST',{ username: process.env.SEED_USERNAME,password: process.env.SEED_PASSWORD });
    assert.equal(r.status,200); token=r.data.token; cookie=r.headers.get('set-cookie').split(';')[0];
    const precoInicial=await pool.query("SELECT p.preco_litro::float FROM leite_precos p JOIN usuarios u ON u.id=p.usuario_id WHERE u.username=$1 AND p.vigencia<=(now() AT TIME ZONE 'America/Sao_Paulo')::date ORDER BY p.vigencia DESC LIMIT 1",[process.env.SEED_USERNAME]);
    assert.equal(precoInicial.rows[0]?.preco_litro,4);
    assert.match(r.headers.get('set-cookie'),/HttpOnly/); assert.match(r.headers.get('set-cookie'),/SameSite=Strict/);
    assert.equal(r.data.usuario.nome,'Jessica');
    assert.equal((await call('/api/auth/me')).data.usuario.username,'review_admin');
    await pool.query("UPDATE usuarios SET nome='Administrador' WHERE username=$1", [process.env.SEED_USERNAME]);
    assert.equal((await call('/api/auth/me')).data.usuario.nome,'Jessica');
    assert.equal((await pool.query('SELECT nome FROM usuarios WHERE username=$1', [process.env.SEED_USERNAME])).rows[0].nome,'Jessica');
    const cookieRes=await fetch(base+'/api/auth/me',{headers:{cookie}}); assert.equal(cookieRes.status,200);
    assert.equal((await call('/api/auth/me','GET',undefined,'invalido')).status,401);
  });
  await t.test('categorias, CRUD, datas e validação de entradas', async () => {
    const cats=(await call('/api/planejamento/categorias')).data;
    recCat=cats.find(c=>c.tipo==='receita'&&c.nome.trim().toLowerCase()!=='leite').id;
    milkCat=cats.find(c=>c.tipo==='receita'&&c.nome.trim().toLowerCase()==='leite').id;
    desCat=cats.find(c=>c.tipo==='despesa').id;
    for (const extra of [{ valor: 'Infinity' }, { valor: -1 }, { descricao: ' ' }, { descricao: {} }, { data: '2026-02-30' }, { categoria_id: desCat }, { status: 'inventado' }, { observacoes: {} }]) assert.equal((await call('/api/transacoes','POST',movement(extra))).status,400,JSON.stringify(extra));
    const created=await call('/api/transacoes','POST',movement()); assert.equal(created.status,201); transaction=created.data;
    assert.equal(transaction.valor,1000.1); assert.equal(transaction.data,'2026-11-04');
    const updated=await call('/api/transacoes/'+transaction.id,'PUT',movement({ descricao: 'Venda editada' })); assert.equal(updated.status,200);
    assert.equal((await call('/api/transacoes/'+transaction.id)).data.descricao,'Venda editada');
    const historico=(await call('/api/transacoes/'+transaction.id+'/historico')).data.historico;
    assert.deepEqual(historico.map(x=>x.acao),['alterada','criada']);
    assert.equal(historico[0].antes.descricao,'Venda de leite');
    assert.equal(historico[0].depois.descricao,'Venda editada');
    const tmp=await call('/api/transacoes','POST',movement()); assert.equal((await call('/api/transacoes/'+tmp.data.id,'DELETE')).status,200);
    assert.equal((await call('/api/transacoes/'+tmp.data.id)).status,404);
    const historicoExclusao=(await call('/api/transacoes/'+tmp.data.id+'/historico')).data.historico;
    assert.deepEqual(historicoExclusao.map(x=>x.acao),['excluida','criada']);
  });
  await t.test('transferência altera apenas saldos e não receita, despesa ou lucro', async () => {
    const g=(await call('/api/transacoes','POST',movement({descricao:'Base caixa gado',valor:100,caixa:'gado'}))).data;
    const r=(await call('/api/transacoes','POST',movement({descricao:'Base caixa recorrente',valor:60,caixa:'recorrente'}))).data;
    const antes=(await call('/api/caixas/resultado?ano=2026&mes=11')).data;
    const resumoAntes=(await call('/api/dashboard?ano=2026&mes=11')).data.resumo;
    const mov=await call('/api/caixas/transferir','POST',{caixa_origem:'gado',caixa_destino:'recorrente',valor:10,data:'2026-11-22'});
    assert.equal(mov.status,201);
    const depois=(await call('/api/caixas/resultado?ano=2026&mes=11')).data;
    const resumoDepois=(await call('/api/dashboard?ano=2026&mes=11')).data.resumo;
    assert.equal(depois.gado.saldo_atual,antes.gado.saldo_atual-10);
    assert.equal(depois.recorrente.saldo_atual,antes.recorrente.saldo_atual+10);
    for (const caixa of ['gado','recorrente']) for (const campo of ['entradas','despesas','lucro']) assert.equal(depois[caixa][campo],antes[caixa][campo]);
    for (const campo of ['receitas','despesas','saldo']) assert.equal(resumoDepois[campo],resumoAntes[campo]);
    await call('/api/transacoes/'+mov.data.origem.id,'DELETE');
    await call('/api/transacoes/'+g.id,'DELETE'); await call('/api/transacoes/'+r.id,'DELETE');
  });
  await t.test('cálculos de caixa, pendências, categorias, filtros e série mensal', async () => {
    await call('/api/transacoes','POST',movement({ tipo:'despesa',categoria_id:desCat,valor:'200.05' }));
    pending=(await call('/api/transacoes','POST',movement({ tipo:'despesa',categoria_id:desCat,valor:'50.10',status:'pendente',vencimento:'2020-01-01' }))).data;
    await call('/api/transacoes','POST',movement({ valor: 30,status:'pendente' }));
    await call('/api/transacoes','POST',movement({ valor: 99999,status:'cancelado' }));
    await call('/api/transacoes','POST',movement({ valor: 777,data:'2025-11-04' }));
    await call('/api/transacoes','POST',movement({ valor: 888,data:'2026-12-01' }));
    const { rows: [categoriaVendaGado] } = await pool.query(
      "INSERT INTO categorias (nome,tipo,cor) VALUES ('VENDA DE GADO','receita','#6d4c41') ON CONFLICT (nome,tipo) DO UPDATE SET nome=EXCLUDED.nome RETURNING id");
    const vendaGado = await call('/api/transacoes','POST',movement({ categoria_id: categoriaVendaGado.id, valor: 5000 }));
    assert.equal(vendaGado.status,201);
    const linkedVenda = await call('/api/transacoes','POST',movement({ descricao:'Venda de rebanho vinculada',valor:3000 }));
    const { rows: [owner] } = await pool.query('SELECT id FROM usuarios WHERE username=$1',[process.env.SEED_USERNAME]);
    await pool.query(
      `INSERT INTO mov_gado (usuario_id,transacao_id,tipo,descricao,quantidade,valor,data)
       VALUES ($1,$2,'venda','Venda vinculada',1,3000,'2026-11-04')`, [owner.id,linkedVenda.data.id]);
    const vendaOvelhas = await call('/api/transacoes','POST',movement({ categoria_id: categoriaVendaGado.id, descricao:'Venda de ovelhas', valor:250 }));
    assert.equal(vendaOvelhas.status,201);
    await pool.query(
      `INSERT INTO mov_gado (usuario_id,transacao_id,tipo,descricao,quantidade,valor,data,especie)
       VALUES ($1,$2,'venda','Venda de ovelhas',1,250,'2026-11-04','ovino')`, [owner.id,vendaOvelhas.data.id]);
    const r=await call('/api/dashboard?ano=2026&mes=11'); assert.equal(r.status,200);
    assert.equal(r.data.resumo.receitas,1250.1); assert.equal(r.data.resumo.despesas,200.05); assert.ok(Math.abs(r.data.resumo.saldo-1050.05)<1e-9);
    assert.equal(r.data.resumo.aPagar,50.1); assert.equal(r.data.resumo.aReceber,undefined); assert.equal(r.data.resumo.pendentesQtd,1);
    assert.ok(r.data.serie12.every(s=>s.mes>='2025-12'&&s.mes<='2026-11'));
    assert.equal(r.data.serie12.find(s=>s.mes==='2026-11'&&s.tipo==='receita').total,1250.1);
    assert.equal(r.data.despesasPorCategoria[0].total,200.05);
    await pool.query('DELETE FROM mov_gado WHERE transacao_id=$1',[vendaOvelhas.data.id]);
    assert.equal((await call('/api/transacoes/'+vendaOvelhas.data.id,'DELETE')).status,200);
    const rows=(await call('/api/transacoes?de=2026-11-01&ate=2026-11-30')).data; assert.equal(rows.total,7);
    assert.equal((await call('/api/transacoes?porPagina=-1')).data.porPagina,1);
    assert.equal((await call('/api/dashboard?mes=13')).status,400);
    assert.equal((await call('/api/transacoes?de=2026-02-30')).status,400);
    assert.equal((await call('/api/dashboard?ano=2025&mes=11')).data.resumo.receitas,777);
    assert.equal((await call('/api/dashboard?ano=2026')).data.resumo.receitas,1888.1);
  });
  await t.test('relatórios e CSV seguro', async () => {
    const r=await call('/api/relatorios?ano=2026&mes=11'); assert.equal(r.status,200); assert.equal(r.data.resumo.receitas,9000.1); assert.equal(r.data.porMes['2026-11'].despesas,200.05);
    const x=(await call('/api/transacoes','POST',movement({ descricao:'=HYPERLINK("exemplo")',valor:1 }))).data;
    const csv=await call('/api/relatorios?ano=2026&mes=11&formato=csv'); assert.equal(csv.status,200); assert.match(csv.data,/'=HYPERLINK/); assert.match(csv.data,/2026-11-04/);
    await call('/api/transacoes/'+x.id,'DELETE');
  });
  await t.test('contas, baixa idempotente e resultados anuais', async () => {
    // Proteção da visão de contas: sem credenciais deve recusar (401), mesmo com filtros.
    assert.equal((await call('/api/contas?ano=2026&mes=11','GET',undefined,null)).status,401);
    assert.equal((await call('/api/transacoes/'+pending.id+'/pagar','PATCH',{paga_em:'2026-11-15'})).status,200);
    assert.equal((await call('/api/transacoes/'+pending.id)).data.data,'2026-11-15');
    assert.equal((await call('/api/transacoes/'+pending.id+'/pagar','PATCH')).status,404);
    assert.deepEqual((await call('/api/transacoes/'+pending.id+'/historico')).data.historico.map(x=>x.acao),['baixada','criada']);
    const results=await call('/api/resultados?ano=2026'); assert.equal(results.status,200); assert.equal(results.data.anual['2025'].receitas,777); assert.equal(results.data.anual['2026'].despesas,250.15);
  });
  await t.test('contas a pagar vinculam parcela e transação pela data efetiva', async () => {
    const c=await call('/api/contas-pagar','POST',{titulo:'Teste vínculo',valor_total:90,parcelas:1,primeiro_vencimento:'2026-11-20'});
    assert.equal(c.status,201);
    let list=(await call('/api/contas-pagar')).data.contas;
    const parcela=list.find(x=>x.id===c.data.id).parcelas[0];
    const baixas=await Promise.all([call('/api/contas-pagar/parcela/'+parcela.id+'/pagar','PATCH',{paga_em:'2026-11-15'}),call('/api/contas-pagar/parcela/'+parcela.id+'/pagar','PATCH',{paga_em:'2026-11-15'})]);
    assert.deepEqual(baixas.map(x=>x.status).sort(),[200,409]);
    list=(await call('/api/contas-pagar')).data.contas;
    const paga=list.find(x=>x.id===c.data.id).parcelas[0];
    assert.ok(paga.transacao_id); assert.equal(paga.paga_em,'2026-11-15');
    const t=(await call('/transacoes/'+paga.transacao_id)).data;
    assert.equal(t.data,'2026-11-15'); assert.equal(t.status,'pago');
    assert.equal((await call('/api/contas-pagar/parcela/'+parcela.id+'/estornar','PATCH')).status,200);
    assert.equal((await call('/transacoes/'+paga.transacao_id)).status,404);
    assert.equal((await call('/api/contas-pagar/'+c.data.id,'DELETE')).status,200);
  });
  await t.test('contas parceladas: fornecedor opcional, prévia, pagamento acima da parcela e excesso bloqueado', async () => {
    const criada=await call('/api/contas-pagar','POST',{titulo:'Conta Muse A1-A5',valor_total:597,parcelas:3,primeiro_vencimento:'2026-12-15'});
    assert.equal(criada.status,201);
    let list=(await call('/api/contas-pagar')).data.contas;
    let conta=list.find(x=>x.id===criada.data.id);
    assert.equal(conta.local,null);
    const primeira=conta.parcelas[0];

    const previaEdicao=await call('/api/contas-pagar/parcela/'+primeira.id+'/previsao-edicao','POST',{valor:219,vencimento:'2026-12-15',redistribuir:true});
    assert.equal(previaEdicao.status,200);
    assert.deepEqual(previaEdicao.data.depois.map(p=>p.valor),[219,179,199]);
    assert.equal(previaEdicao.data.total_novo,597);

    const edicao=await call('/api/contas-pagar/parcela/'+primeira.id+'/editar','PATCH',{valor:219,vencimento:'2026-12-15',redistribuir:true,motivo:'Teste Muse'});
    assert.equal(edicao.status,200);

    const previaPagamento=await call('/api/contas-pagar/parcela/'+primeira.id+'/previsao-pagamento','POST',{valor:250});
    assert.equal(previaPagamento.status,200);
    assert.equal(previaPagamento.data.restante_conta,347);
    assert.equal(previaPagamento.data.confirmar_excesso,false);

    const pagamento=await call('/api/contas-pagar/parcela/'+primeira.id+'/pagar','PATCH',{valor:250,paga_em:'2026-12-15',forma:'pix'});
    assert.equal(pagamento.status,200);
    list=(await call('/api/contas-pagar')).data.contas;
    conta=list.find(x=>x.id===criada.data.id);
    assert.equal(conta.pago,250);
    assert.equal(conta.falta,347);
    assert.equal(conta.parcelas.filter(p=>p.paga).length,1);
    assert.deepEqual(conta.parcelas.map(p=>p.saldo),[0,148,199]);

    const excesso=await call('/api/contas-pagar/parcela/'+conta.parcelas[1].id+'/previsao-pagamento','POST',{valor:700});
    assert.equal(excesso.status,200);
    assert.equal(excesso.data.confirmar_excesso,true);
    assert.equal(excesso.data.excedente,353);
    const tentativa=await call('/api/contas-pagar/parcela/'+conta.parcelas[1].id+'/pagar','PATCH',{valor:700,paga_em:'2026-12-15'});
    assert.equal(tentativa.status,409);

    const historico=await call('/api/contas-pagar/'+criada.data.id+'/historico');
    assert.equal(historico.status,200);
    assert.ok(historico.data.historico.some(h=>h.tipo==='edicao'));
    assert.ok(historico.data.historico.some(h=>h.tipo==='abatimento'));

    assert.equal((await call('/api/contas-pagar/parcela/'+primeira.id+'/estornar','PATCH')).status,200);
    assert.equal((await call('/api/contas-pagar/'+criada.data.id,'DELETE')).status,200);
  });
  await t.test('gado idempotente, silagem serializada e checklist preservado', async () => {
    // inventário inicial: 3 cabeças sem local, para permitir venda e testar a trava de saldo
    const entrada=(await call('/gado','POST',{tipo:'entrada',descricao:'Inventário teste',quantidade:3,data:'2026-11-15'}));
    assert.equal(entrada.status,201);
    const semSaldo=await call('/gado','POST',{tipo:'venda',descricao:'Venda sem saldo',quantidade:9,valor:25,data:'2026-11-16'});
    assert.equal(semSaldo.status,409);
    const key='8a304588-09e4-45c3-82ec-e9b03bc6417a';
    const move={tipo:'venda',descricao:'Venda idempotente teste',quantidade:1,valor:25,data:'2026-11-16'};
    const sendMove=()=>fetch(base+'/api/gado',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(move)});
    const pair=await Promise.all([sendMove(),sendMove()]); const bodies=await Promise.all(pair.map(r=>r.json()));
    assert.deepEqual(pair.map(r=>r.status).sort(),[200,201]);
    const firstBody=bodies[0]; assert.equal(bodies[1].id,firstBody.id);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM mov_gado WHERE chave_idempotencia=$1',[key])).rows[0].n,1);
    assert.equal((await call('/api/gado/'+firstBody.id,'DELETE')).status,200);
    const estoque=await call('/api/silagem','POST',{evento:'colheita',tipo:'milho',quantidade_toneladas:1,data:'2026-11-16'}); assert.equal(estoque.status,201);
    const retirada={evento:'uso',tipo:'milho',quantidade_toneladas:0.75,data:'2026-11-16'};
    const ret=await Promise.all([call('/api/silagem','POST',retirada),call('/api/silagem','POST',retirada)]);
    assert.deepEqual(ret.map(x=>x.status).sort(),[201,409]);
    assert.equal((await call('/api/silagem/estoque-minimo','PUT',{estoque_minimo_kg:-1})).status,400);
    assert.equal((await call('/api/silagem/estoque-minimo','PUT',{estoque_minimo_kg:300})).status,200);
    const silagemAtual=(await call('/api/silagem')).data;
    assert.equal(silagemAtual.resumo.estoque_kg,250);
    assert.equal(silagemAtual.resumo.estoque_baixo,true);
    const alertaSilagem=(await call('/api/lembretes')).data.lembretes.find(item=>item.tipo==='silagem');
    assert.equal(alertaSilagem.estoque_kg,250); assert.equal(alertaSilagem.estoque_minimo_kg,300);
    assert.equal((await call('/api/silagem/estoque-minimo','PUT',{estoque_minimo_kg:0})).status,200);
    assert.ok(!(await call('/api/lembretes')).data.lembretes.some(item=>item.tipo==='silagem'));
    assert.equal((await call('/api/silagem/'+estoque.data.id,'DELETE')).status,409); // sem confirmação
    assert.equal((await call('/api/silagem/'+estoque.data.id+'?confirmar=1','DELETE')).status,200); // com confirmação, registrado no histórico
    const item=(await call('/api/checklist','POST',{titulo:'Histórico permanente'})).data;
    await pool.query("UPDATE checklist SET feito=true, feito_em=now()-interval '3 days', expira_em=now()-interval '2 days' WHERE id=$1",[item.id]);
    // item arquivado há mais de 1 dia é apagado na primeira listagem (promessa da UI)
    assert.ok(!(await call('/api/checklist')).data.itens.some(x=>x.id===item.id));
    // item arquivado dentro do prazo continua no histórico
    const item2=(await call('/api/checklist','POST',{titulo:'Arquivado recente'})).data;
    await pool.query("UPDATE checklist SET feito=true, feito_em=now(), expira_em=now()+interval '20 hours' WHERE id=$1",[item2.id]);
    assert.ok((await call('/api/checklist')).data.itens.some(x=>x.id===item2.id));
    await pool.query('DELETE FROM checklist WHERE id=$1',[item2.id]);
  });
  await t.test('orçamentos, metas e despesas projetadas', async () => {
    const b=await call('/api/planejamento/orcamentos','POST',{categoria_id:desCat,ano:2026,mes:11,valor_limite:500}); assert.equal(b.status,201);
    assert.equal((await call('/api/planejamento/orcamentos?ano=2026&mes=11')).data[0].gasto,250.15);
    assert.equal((await call('/api/planejamento/orcamentos','POST',{categoria_id:desCat,ano:2026,mes:13,valor_limite:500})).status,400);
    const m=await call('/api/planejamento/metas','POST',{titulo:'Trator',valor_alvo:10000,valor_atual:100,prazo:'2027-01-01'}); assert.equal(m.status,201);
    assert.equal((await call('/api/planejamento/metas/'+m.data.id,'PUT',{valor_atual:200,concluida:false})).data.valor_atual,200);
    assert.equal((await call('/api/planejamento/metas/'+m.data.id,'PUT',{valor_atual:-10})).status,400);
    assert.equal((await call('/api/planejamento/metas','POST',{titulo:'inválida',valor_alvo:100,prazo:'2026-02-30'})).status,400);
    assert.equal((await call('/api/planejamento/metas/'+m.data.id,'DELETE')).status,200);
    const p=await call('/api/planejamento/projetadas','POST',{descricao:'Vacinação',valor:25,data_prevista:'2026-12-01',categoria_id:desCat}); assert.equal(p.status,201);
    const both=await Promise.all([call('/api/planejamento/projetadas/'+p.data.id+'/realizar','POST'),call('/api/planejamento/projetadas/'+p.data.id+'/realizar','POST')]); assert.deepEqual(both.map(r=>r.status).sort(),[201,404]);
    assert.equal((await call('/api/planejamento/projetadas')).data.length,0);
    assert.equal((await call('/api/planejamento/orcamentos/'+b.data.id,'DELETE')).status,200);
  });
  await t.test('projetos gerais da fazenda e etapas', async () => {
    const projeto=await call('/api/planejamento/projetos','POST',{titulo:'Irrigação',descricao:'Implantação do sistema de irrigação',orcamento_estimado:40000,prazo:'2027-03-01'});
    assert.equal(projeto.status,201);
    assert.equal((await call('/api/planejamento/projetos','POST',{titulo:' ',orcamento_estimado:-1})).status,400);
    assert.equal((await call('/api/planejamento/projetos','POST',{titulo:'Projeto inválido',prazo:'2026-02-30'})).status,400);
    const etapa=await call(`/api/planejamento/projetos/${projeto.data.id}/etapas`,'POST',{titulo:'Comprar maquinário',custo_estimado:12000,prazo:'2026-12-01'});
    assert.equal(etapa.status,201);
    assert.equal((await call(`/api/planejamento/projetos/${projeto.data.id}/etapas`,'POST',{titulo:'Etapa inválida',custo_estimado:-1})).status,400);
    assert.equal((await call('/api/planejamento/projetos/999999/etapas','POST',{titulo:'Etapa órfã'})).status,404);
    const gastoProjeto=await call('/api/transacoes','POST',movement({tipo:'despesa',categoria_id:desCat,descricao:'Compra vinculada à irrigação',valor:5000,projeto_id:projeto.data.id}));
    const contaProjeto=await call('/api/transacoes','POST',movement({tipo:'despesa',categoria_id:desCat,descricao:'Parcela da irrigação',valor:1000,status:'pendente',projeto_id:projeto.data.id}));
    const receitaProjeto=await call('/api/transacoes','POST',movement({projeto_id:projeto.data.id}));
    assert.deepEqual([gastoProjeto.status,contaProjeto.status,receitaProjeto.status],[201,201,400]);
    const list=(await call('/api/planejamento/projetos')).data;
    const saved=list.find(p=>p.id===projeto.data.id);
    assert.equal(saved.orcamento_estimado,40000); assert.equal(saved.custo_etapas,12000);
    assert.equal(saved.gasto_realizado,5000); assert.equal(saved.gasto_pendente,1000);
    assert.equal(saved.etapas[0].titulo,'Comprar maquinário');
    assert.equal((await call('/api/planejamento/projetos/etapas/'+etapa.data.id,'PUT',{concluida:true})).data.concluida,true);
    assert.equal((await call('/api/planejamento/projetos/etapas/'+etapa.data.id,'PUT',{concluida:'sim'})).status,400);
    const exportResponse=await fetch(base+'/api/relatorios/geral.xlsx',{headers:{Authorization:'Bearer '+token}});
    assert.equal(exportResponse.status,200);
    const workbook=new (require('exceljs').Workbook)();
    await workbook.xlsx.load(Buffer.from(await exportResponse.arrayBuffer()));
    assert.equal(workbook.getWorksheet('Projetos da fazenda').getCell(2,1).value,'Irrigação');
    assert.equal(workbook.getWorksheet('Projetos da fazenda').getCell(2,5).value,'Comprar maquinário');
    const movimentos=workbook.getWorksheet('Movimentações');
    assert.ok(movimentos.getRows(2,movimentos.rowCount-1).some(row=>row.getCell(4).value==='Compra vinculada à irrigação'&&row.getCell(5).value==='Irrigação'));
    assert.equal((await call('/api/transacoes/'+gastoProjeto.data.id,'DELETE')).status,200);
    assert.equal((await call('/api/transacoes/'+contaProjeto.data.id,'DELETE')).status,200);
    assert.equal((await call('/api/planejamento/projetos/etapas/'+etapa.data.id,'DELETE')).status,200);
    assert.equal((await call('/api/planejamento/projetos/'+projeto.data.id,'DELETE')).status,200);
    assert.equal((await call('/api/planejamento/projetos/'+projeto.data.id)).status,404);
  });
  await t.test('cadastro de equipamentos, histórico e alertas de manutenção', async () => {
    const { rows: [owner] } = await pool.query("SELECT id,(now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS hoje FROM usuarios WHERE username=$1",[process.env.SEED_USERNAME]);
    const transacoesAntes=(await pool.query('SELECT count(*)::int AS n FROM transacoes WHERE usuario_id=$1',[owner.id])).rows[0].n;
    const deslocar = dias => {
      const data = new Date(owner.hoje + 'T12:00:00Z');
      data.setUTCDate(data.getUTCDate() + dias);
      return data.toISOString().slice(0,10);
    };
    assert.equal((await call('/api/equipamentos','POST',{nome:' ',tipo:'maquina'})).status,400);
    assert.equal((await call('/api/equipamentos','POST',{nome:'Trator de teste',tipo:'maquina',horimetro_atual:-1})).status,400);
    const equipamento=await call('/api/equipamentos','POST',{nome:'Trator de teste',tipo:'maquina',marca_modelo:'Modelo teste',identificacao:'EQ-001',horimetro_atual:120});
    assert.equal(equipamento.status,201); maintenanceEquipmentId=equipamento.data.id;
    assert.equal((await call('/api/equipamentos/manutencoes','POST',{equipamento_id:maintenanceEquipmentId,titulo:'Sem prazo',tipo:'preventiva'})).status,400);
    const atingida=await call('/api/equipamentos/manutencoes','POST',{
      equipamento_id:maintenanceEquipmentId,titulo:'Revisão por horímetro',tipo:'preventiva',
      data_prevista:deslocar(8),horimetro_previsto:120
    });
    const porData=await call('/api/equipamentos/manutencoes','POST',{
      equipamento_id:maintenanceEquipmentId,titulo:'Troca programada',tipo:'preventiva',
      data_prevista:deslocar(5)
    });
    assert.deepEqual([atingida.status,porData.status],[201,201]);
    const lembretes=(await call('/api/lembretes')).data.lembretes.filter(item=>item.tipo==='manutencao');
    assert.equal(lembretes.find(item=>item.id===atingida.data.id).dias_restantes,0);
    assert.equal(lembretes.find(item=>item.id===porData.data.id).dias_restantes,5);
    assert.equal((await call(`/api/equipamentos/${maintenanceEquipmentId}/horimetro`,'PATCH',{horimetro_atual:100})).status,200);
    assert.ok(!(await call('/api/lembretes')).data.lembretes.some(item=>item.tipo==='manutencao'&&item.id===atingida.data.id));
    assert.equal((await call(`/api/equipamentos/${maintenanceEquipmentId}/horimetro`,'PATCH',{horimetro_atual:'-1'})).status,400);

    const historico=await call('/api/equipamentos/manutencoes','POST',{
      equipamento_id:maintenanceEquipmentId,titulo:'Serviço concluído',tipo:'corretiva',
      status:'concluida',data_realizada:owner.hoje,custo:350.75,horimetro_real:121.5
    });
    assert.equal(historico.status,201); assert.equal(historico.data.custo,350.75);
    assert.equal((await call('/api/equipamentos/manutencoes','POST',{
      equipamento_id:maintenanceEquipmentId,titulo:'Data futura inválida',tipo:'inspecao',
      status:'concluida',data_realizada:deslocar(1),custo:1
    })).status,400);
    assert.equal((await call('/api/equipamentos')).data.equipamentos.find(e=>e.id===maintenanceEquipmentId).horimetro_atual,121.5);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM transacoes WHERE usuario_id=$1',[owner.id])).rows[0].n,transacoesAntes);
    assert.equal((await call('/api/equipamentos/manutencoes/'+porData.data.id+'/concluir','PUT',{
      data_realizada:deslocar(-1),custo_real:125.5,horimetro_real:122
    })).status,200);
    assert.equal((await call('/api/equipamentos/manutencoes/'+porData.data.id,'DELETE')).status,409);
    assert.equal((await call('/api/equipamentos/manutencoes/'+atingida.data.id,'DELETE')).status,200);
    assert.equal((await call(`/api/equipamentos/${maintenanceEquipmentId}/arquivar`,'PATCH',{})).status,200);
    assert.equal((await call('/api/equipamentos/manutencoes','POST',{
      equipamento_id:maintenanceEquipmentId,titulo:'Não agendar arquivado',tipo:'preventiva',data_prevista:deslocar(2)
    })).status,404);
    assert.equal((await call('/api/equipamentos')).data.equipamentos.find(e=>e.id===maintenanceEquipmentId).ativo,false);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM manutencoes_equipamentos WHERE usuario_id=$1 AND equipamento_id=$2',[owner.id,maintenanceEquipmentId])).rows[0].n,2);
  });

  await t.test('lembretes de contas e prazos próximos ou vencidos', async () => {
    const { rows: [owner] } = await pool.query("SELECT id,(now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS hoje FROM usuarios WHERE username=$1",[process.env.SEED_USERNAME]);
    const deslocar = dias => {
      const data = new Date(owner.hoje + 'T12:00:00Z');
      data.setUTCDate(data.getUTCDate() + dias);
      return data.toISOString().slice(0,10);
    };
    const transacoes = [];
    let contaId, metaId, projetoId, projetoEtapaId, projetoSemEtapasId;
    try {
      const perto=await call('/api/transacoes','POST',movement({tipo:'despesa',categoria_id:desCat,descricao:'Lembrete em cinco dias',valor:30,status:'pendente',data:owner.hoje,vencimento:deslocar(5)}));
      const atrasada=await call('/api/transacoes','POST',movement({tipo:'despesa',categoria_id:desCat,descricao:'Lembrete vencido',valor:20,status:'pendente',data:owner.hoje,vencimento:deslocar(-2)}));
      const distante=await call('/api/transacoes','POST',movement({tipo:'despesa',categoria_id:desCat,descricao:'Lembrete fora da janela',valor:10,status:'pendente',data:owner.hoje,vencimento:deslocar(6)}));
      const receita=await call('/api/transacoes','POST',movement({descricao:'Receita pendente sem lembrete de conta',valor:15,status:'pendente',data:owner.hoje,vencimento:deslocar(2)}));
      assert.deepEqual([perto.status,atrasada.status,distante.status,receita.status],[201,201,201,201]);
      transacoes.push(perto.data.id,atrasada.data.id,distante.data.id,receita.data.id);

      const conta=await call('/api/contas-pagar','POST',{titulo:'Parcela com lembrete',valor_total:40,parcelas:1,primeiro_vencimento:deslocar(3)});
      assert.equal(conta.status,201); contaId=conta.data.id;
      const { rows: [parcela] }=await pool.query('SELECT id FROM parcelas_contas WHERE conta_id=$1',[contaId]);
      const meta=await call('/api/planejamento/metas','POST',{titulo:'Meta com prazo',valor_alvo:100,prazo:deslocar(4)});
      assert.equal(meta.status,201); metaId=meta.data.id;
      const projeto=await call('/api/planejamento/projetos','POST',{titulo:'Projeto com prazo',prazo:deslocar(4)});
      assert.equal(projeto.status,201); projetoSemEtapasId=projeto.data.id;
      const projetoEtapa=await call('/api/planejamento/projetos','POST',{titulo:'Etapa próxima'});
      assert.equal(projetoEtapa.status,201); projetoId=projetoEtapa.data.id;
      const etapa=await call(`/api/planejamento/projetos/${projetoId}/etapas`,'POST',{titulo:'Prazo de etapa',prazo:deslocar(2)});
      assert.equal(etapa.status,201); projetoEtapaId=etapa.data.id;

      const resposta=await call('/api/lembretes');
      assert.equal(resposta.status,200); assert.equal(resposta.data.dias_antecedencia,5);
      const lembretes=resposta.data.lembretes;
      const localizar=(tipo,id)=>lembretes.find(item=>item.tipo===tipo&&item.id===id);
      assert.equal(localizar('conta',perto.data.id).dias_restantes,5);
      assert.equal(localizar('conta',atrasada.data.id).dias_restantes,-2);
      assert.ok(!lembretes.some(item=>item.tipo==='conta'&&item.id===distante.data.id));
      assert.ok(!lembretes.some(item=>item.tipo==='conta'&&item.id===receita.data.id));
      assert.equal(localizar('parcela',parcela.id).dias_restantes,3);
      assert.equal(localizar('meta',metaId).dias_restantes,4);
      assert.equal(localizar('etapa',projetoEtapaId).dias_restantes,2);
      assert.equal(localizar('projeto',projetoSemEtapasId).dias_restantes,4);
    } finally {
      if (transacoes.length) await pool.query('DELETE FROM transacoes WHERE id=ANY($1::int[]) AND usuario_id=$2',[transacoes,owner.id]);
      if (contaId) await pool.query('DELETE FROM contas_pagar WHERE id=$1 AND usuario_id=$2',[contaId,owner.id]);
      if (metaId) await pool.query('DELETE FROM metas WHERE id=$1 AND usuario_id=$2',[metaId,owner.id]);
      for (const id of [projetoId,projetoSemEtapasId].filter(Boolean))
        await pool.query('DELETE FROM projetos_fazenda WHERE id=$1 AND usuario_id=$2',[id,owner.id]);
    }
  });
  await t.test('previsão de caixa inclui pendências e projeções sem duplicar parcelas pagas', async () => {
    const { rows: [owner] } = await pool.query("SELECT id,(now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS hoje FROM usuarios WHERE username=$1",[process.env.SEED_USERNAME]);
    const deslocar = dias => {
      const data = new Date(owner.hoje + 'T12:00:00Z');
      data.setUTCDate(data.getUTCDate() + dias);
      return data.toISOString().slice(0,10);
    };
    const antes=await call('/api/previsao-caixa');
    assert.equal(antes.status,200);
    const ids=[];
    let contaId, despesaProjetadaId;
    try {
      const receita=await call('/api/transacoes','POST',movement({descricao:'Previsão: recebimento',valor:200,status:'pendente',data:owner.hoje,vencimento:deslocar(7)}));
      const despesa=await call('/api/transacoes','POST',movement({tipo:'despesa',categoria_id:desCat,descricao:'Previsão: conta',valor:50,status:'pendente',data:owner.hoje,vencimento:deslocar(3)}));
      const atrasada=await call('/api/transacoes','POST',movement({tipo:'despesa',categoria_id:desCat,descricao:'Previsão: atrasada',valor:15,status:'pendente',data:owner.hoje,vencimento:deslocar(-2)}));
      const semVencimento=await call('/api/transacoes','POST',movement({tipo:'despesa',categoria_id:desCat,descricao:'Previsão: sem vencimento',valor:5,status:'pendente',data:owner.hoje}));
      const distante=await call('/api/transacoes','POST',movement({tipo:'despesa',categoria_id:desCat,descricao:'Previsão: fora do prazo',valor:45,status:'pendente',data:owner.hoje,vencimento:deslocar(31)}));
      assert.deepEqual([receita.status,despesa.status,atrasada.status,semVencimento.status,distante.status],[201,201,201,201,201]);
      ids.push(receita.data.id,despesa.data.id,atrasada.data.id,semVencimento.data.id,distante.data.id);

      const { rows: [vendaCat] } = await pool.query("SELECT id FROM categorias WHERE tipo='receita' AND lower(trim(nome))='venda de gado' LIMIT 1");
      const vendaGado=await call('/api/transacoes','POST',movement({categoria_id:vendaCat.id,descricao:'Previsão: venda de gado',valor:500,status:'pendente',data:owner.hoje,vencimento:deslocar(5)}));
      assert.equal(vendaGado.status,201); ids.push(vendaGado.data.id);
      await pool.query(
        `INSERT INTO mov_gado (usuario_id,transacao_id,tipo,descricao,quantidade,valor,data)
         VALUES ($1,$2,'venda','Venda prevista',1,500,$3)`, [owner.id,vendaGado.data.id,deslocar(5)]);

      const conta=await call('/api/contas-pagar','POST',{titulo:'Previsão: parcela',valor_total:80,parcelas:1,primeiro_vencimento:deslocar(10)});
      assert.equal(conta.status,201); contaId=conta.data.id;
      const projetada=await call('/api/planejamento/projetadas','POST',{descricao:'Previsão: planejada',valor:20,data_prevista:deslocar(15),categoria_id:desCat});
      assert.equal(projetada.status,201); despesaProjetadaId=projetada.data.id;

      const durante=await call('/api/previsao-caixa');
      assert.equal(durante.status,200);
      assert.equal(durante.data.horizonte_dias,30);
      assert.equal(durante.data.saldo_registrado,antes.data.saldo_registrado);
      assert.equal(durante.data.entradas_previstas,antes.data.entradas_previstas+200);
      assert.equal(durante.data.saidas_previstas,antes.data.saidas_previstas+170);
      assert.equal(durante.data.saldo_projetado,antes.data.saldo_projetado+30);
      assert.ok(!durante.data.itens.some(item=>item.descricao==='Previsão: venda de gado'));
      assert.ok(!durante.data.itens.some(item=>item.descricao==='Previsão: fora do prazo'));
      assert.ok(durante.data.itens.some(item=>item.descricao==='Previsão: atrasada'&&item.atrasado));
      assert.ok(durante.data.itens.some(item=>item.descricao==='Previsão: sem vencimento'&&item.sem_vencimento));
      assert.equal(durante.data.semanas.reduce((s,semana)=>s+semana.entradas,0),durante.data.entradas_previstas);
      assert.equal(durante.data.semanas.reduce((s,semana)=>s+semana.saidas,0),durante.data.saidas_previstas);

      const { rows: [parcela] }=await pool.query('SELECT id FROM parcelas_contas WHERE conta_id=$1',[contaId]);
      const baixa=await call('/api/contas-pagar/parcela/'+parcela.id+'/pagar','PATCH',{paga_em:owner.hoje});
      assert.equal(baixa.status,200); ids.push(baixa.data.transacao_id);
      const depois=await call('/api/previsao-caixa');
      assert.equal(depois.data.saldo_registrado,durante.data.saldo_registrado-80);
      assert.equal(depois.data.saidas_previstas,durante.data.saidas_previstas-80);
      assert.equal(depois.data.saldo_projetado,durante.data.saldo_projetado);

      const saldoInicial=await call('/api/saldo-inicial','PUT',{valor:1000,data_base:owner.hoje});
      assert.equal(saldoInicial.status,200);
      const comSaldoInicial=await call('/api/previsao-caixa');
      assert.equal(comSaldoInicial.data.saldo_registrado,1000);
      assert.deepEqual(comSaldoInicial.data.saldo_inicial,{configurado:true,valor:1000,data_base:owner.hoje});
      assert.equal((await call('/api/saldo-inicial','PUT',{valor:1000,data_base:deslocar(1)})).status,400);
      assert.equal((await call('/api/saldo-inicial','DELETE')).status,200);
      const semSaldoInicial=await call('/api/previsao-caixa');
      assert.equal(semSaldoInicial.data.saldo_registrado,antes.data.saldo_registrado-80);
    } finally {
      if (ids.length) {
        await pool.query('DELETE FROM mov_gado WHERE transacao_id=ANY($1::int[])',[ids]);
        await pool.query('DELETE FROM transacoes WHERE id=ANY($1::int[]) AND usuario_id=$2',[ids,owner.id]);
      }
      if (contaId) await pool.query('DELETE FROM contas_pagar WHERE id=$1 AND usuario_id=$2',[contaId,owner.id]);
      if (despesaProjetadaId) await pool.query('DELETE FROM despesas_projetadas WHERE id=$1 AND usuario_id=$2',[despesaProjetadaId,owner.id]);
    }
  });
  await t.test('isolamento por usuário, SQL injection e origem externa', async () => {
    const bcrypt=require('bcryptjs'); const jwt=require('jsonwebtoken'); const {randomUUID}=require('crypto');
    const u=(await pool.query("INSERT INTO usuarios (username,password_hash) VALUES ($1,$2) RETURNING id",['outro',await bcrypt.hash('unicaSenha12345',4)])).rows[0];
    const jti=randomUUID(); await pool.query("INSERT INTO sessoes VALUES ($1,$2,now()+interval '1 hour')",[jti,u.id]);
    const other=jwt.sign({id:u.id},process.env.JWT_SECRET,{jwtid:jti,expiresIn:'1h'});
    for (const method of ['GET','PUT','DELETE']) assert.equal((await call('/api/transacoes/'+transaction.id,method,method==='PUT'?movement():undefined,other)).status,404);
    if (maintenanceEquipmentId) {
      const maintenanceList=await call('/api/equipamentos','GET',undefined,other);
      assert.equal(maintenanceList.status,200);
      assert.ok(!maintenanceList.data.equipamentos.some(item=>item.id===maintenanceEquipmentId));
      assert.equal((await call(`/api/equipamentos/${maintenanceEquipmentId}`,'PUT',{
        nome:'Equipamento alheio',tipo:'maquina'
      },other)).status,404);
      assert.equal((await call(`/api/equipamentos/${maintenanceEquipmentId}/horimetro`,'PATCH',{
        horimetro_atual:999
      },other)).status,404);
    }
    const privateProject=(await call('/api/planejamento/projetos','POST',{titulo:'Projeto privado'})).data;
    assert.equal((await call('/api/planejamento/projetos/'+privateProject.id,'DELETE',undefined,other)).status,404);
    assert.equal((await call('/api/planejamento/projetos/'+privateProject.id,'DELETE')).status,200);
    assert.equal((await call('/api/transacoes?busca='+encodeURIComponent("' OR 1=1 --"))).data.total,0);
    const r=await fetch(base+'/api/transacoes',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Origin:'https://externo.invalid'},body:JSON.stringify(movement())}); assert.equal(r.status,403);
  });
  await t.test('falhas assíncronas retornam JSON sem derrubar servidor e health retorna 503',async()=>{
    const original=pool.query.bind(pool);
    pool.query=async(sql,...args)=>{ if(sql==='SELECT 1'||sql.startsWith('SELECT * FROM metas')) throw new Error('falha simulada'); return original(sql,...args); };
    try { assert.equal((await call('/live')).status,200); assert.equal((await call('/health')).status,503); assert.equal((await call('/api/planejamento/metas')).status,500); }
    finally { pool.query=original; }
    assert.equal((await call('/health')).status,200);
  });
  await t.test('reinício e seed repetido preservam dados financeiros e sessão',async()=>{
    const before=(await pool.query('SELECT count(*)::int AS n, sum(valor)::text AS total FROM transacoes')).rows[0];
    await pool.query("UPDATE usuarios SET nome='Administrador' WHERE username=$1", [process.env.SEED_USERNAME]);
    await new Promise(resolve=>server.close(resolve)); server=await start(0); base=`http://127.0.0.1:${server.address().port}`;
    assert.deepEqual((await pool.query('SELECT count(*)::int AS n, sum(valor)::text AS total FROM transacoes')).rows[0],before);
    assert.equal((await pool.query('SELECT nome FROM usuarios WHERE username=$1', [process.env.SEED_USERNAME])).rows[0].nome,'Jessica');
    assert.equal((await call('/api/transacoes/'+transaction.id)).data.descricao,'Venda editada');
  });
  await t.test('Leite sincroniza transações, preço histórico e litros calculados', async()=>{
    const { rows:[owner] }=await pool.query("SELECT id,(now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS hoje FROM usuarios WHERE username=$1",[process.env.SEED_USERNAME]);
    const hoje=owner.hoje, amanha=new Date(Date.parse(`${hoje}T00:00:00Z`)+86400000).toISOString().slice(0,10);
    const ano=Number(hoje.slice(0,4)),mes=Number(hoje.slice(5,7)),inicioMes=`${hoje.slice(0,8)}01`;
    const inicioSemana=new Date(Date.parse(`${hoje}T00:00:00Z`)-6*86400000).toISOString().slice(0,10);
    const ids=[],precos=[];
    const leche=(path,method,body)=>call('/api/leite'+path,method,body);
    try {
      const { rows:[precoAtual] }=await pool.query('SELECT id,preco_litro::float FROM leite_precos WHERE usuario_id=$1 AND vigencia<=$2 ORDER BY vigencia DESC LIMIT 1',[owner.id,hoje]);
      assert.equal(precoAtual.preco_litro,4);

      const semPreco=await call('/api/transacoes','POST',movement({categoria_id:milkCat,descricao:'Leite sem preço não salva',valor:400,data:'1900-01-01'}));
      assert.equal(semPreco.status,400);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM transacoes WHERE descricao='Leite sem preço não salva'")).rows[0].n,0);

      const legado=(await pool.query(`INSERT INTO transacoes(usuario_id,tipo,categoria_id,descricao,valor,data,status,forma_pagamento)
        VALUES($1,'receita',$2,'Leite legado sem preço',100,'1900-01-02','pago','dinheiro') RETURNING id`,[owner.id,milkCat])).rows[0];
      ids.push(legado.id);
      const antesPreco=(await leche(`?de=1900-01-02&ate=1900-01-02`)).data;
      const legadoEstimado=antesPreco.lancamentos.find(item=>item.transacao_id===legado.id);
      assert.equal(legadoEstimado.litros,25);
      assert.equal(legadoEstimado.preco_estimado,true);
      const precoAntigo=await leche('/precos','POST',{preco_litro:4,vigencia:'1900-01-01'});
      assert.equal(precoAntigo.status,201);precos.push(precoAntigo.data.id);
      const legadoIncluido=(await leche(`?de=1900-01-02&ate=1900-01-02`)).data.lancamentos.find(item=>item.transacao_id===legado.id);
      assert.equal(legadoIncluido.litros,25);
      assert.equal(legadoIncluido.preco_estimado,false);

      const qs=new URLSearchParams({ano:String(ano),mes:String(mes)});
      const [dashAntes,relAntes,resAntes]=await Promise.all([
        call('/api/dashboard?'+qs),call('/api/relatorios?'+qs),call('/api/resultados?'+qs)
      ]);
      const criada=await call('/api/transacoes','POST',movement({categoria_id:milkCat,descricao:'Teste parte 12 valor em Lançamentos',valor:400,data:hoje}));
      assert.equal(criada.status,201);ids.push(criada.data.id);
      const leiteHoje=(await leche(`?de=${hoje}&ate=${hoje}`)).data;
      const vendaLancamento=leiteHoje.vendas.find(item=>item.transacao_id===criada.data.id);
      assert.equal(vendaLancamento.litros,100);
      assert.equal(vendaLancamento.litros_calculados,true);
      assert.equal(leiteHoje.resumo.litros_vendidos,100);
      assert.equal(leiteHoje.resumo.valor_recebido,400);
      const leiteSemana=(await leche(`?de=${inicioSemana}&ate=${hoje}`)).data;
      const leiteMes=(await leche(`?de=${inicioMes}&ate=${hoje}`)).data;
      assert.equal(leiteSemana.resumo.litros_vendidos,100);
      assert.equal(leiteMes.resumo.valor_recebido,400);
      const [dashDepois,relDepois,resDepois]=await Promise.all([
        call('/api/dashboard?'+qs),call('/api/relatorios?'+qs),call('/api/resultados?'+qs)
      ]);
      assert.equal(dashDepois.data.resumo.receitas-dashAntes.data.resumo.receitas,400);
      assert.equal(relDepois.data.resumo.receitas-relAntes.data.resumo.receitas,400);
      assert.equal(resDepois.data.resumoPeriodo.receitas-resAntes.data.resumoPeriodo.receitas,400);

      const vendaPorValor=await leche('/vendas','POST',{litros:null,valor:410,preco_litro:4,data:hoje,status:'pago',forma_pagamento:'pix'});
      assert.equal(vendaPorValor.status,201);ids.push(vendaPorValor.data.transacao_id);
      assert.equal(vendaPorValor.data.litros,102.5);
      assert.equal((await call('/api/transacoes/'+vendaPorValor.data.transacao_id)).data.valor,410);
      const edicaoLeite=await leche('/vendas/'+vendaPorValor.data.id,'PUT',{
        litros:null,valor:500,litros_calculados:true,preco_litro:4,data:hoje,status:'pago',forma_pagamento:'pix'
      });
      assert.equal(edicaoLeite.status,200);
      assert.equal((await leche(`?de=${hoje}&ate=${hoje}`)).data.vendas.find(item=>item.transacao_id===vendaPorValor.data.transacao_id).litros,125);

      const mudanca=await call('/api/transacoes/'+criada.data.id,'PUT',movement({categoria_id:recCat,descricao:'Leite saiu da categoria',valor:400,data:hoje}));
      assert.equal(mudanca.status,200);
      assert.ok(!(await leche(`?de=${hoje}&ate=${hoje}`)).data.vendas.some(item=>item.transacao_id===criada.data.id));
      const voltou=await call('/api/transacoes/'+criada.data.id,'PUT',movement({categoria_id:milkCat,descricao:'Leite voltou para categoria',valor:500,data:hoje}));
      assert.equal(voltou.status,200);
      assert.equal((await leche(`?de=${hoje}&ate=${hoje}`)).data.vendas.find(item=>item.transacao_id===criada.data.id).litros,125);

      const manual=await leche('/vendas','POST',{litros:50,valor:200,preco_litro:4,data:hoje,status:'pago',forma_pagamento:'dinheiro'});
      assert.equal(manual.status,201);ids.push(manual.data.transacao_id);
      const manualEditado=await call('/api/transacoes/'+manual.data.transacao_id,'PUT',movement({categoria_id:milkCat,descricao:'Venda manual editada',valor:300,data:hoje}));
      assert.equal(manualEditado.status,200);
      const manualPersistido=(await leche(`?de=${hoje}&ate=${hoje}`)).data.vendas.find(item=>item.transacao_id===manual.data.transacao_id);
      assert.equal(manualPersistido.litros,50);
      assert.equal(manualPersistido.litros_calculados,false);
      assert.equal(manualPersistido.valor,300);

      const precoProgramado=await leche('/precos','POST',{preco_litro:5,vigencia:amanha});
      assert.equal(precoProgramado.status,201);precos.push(precoProgramado.data.id);
      const vendaProgramada=await call('/api/transacoes','POST',movement({categoria_id:milkCat,descricao:'Leite preço futuro',valor:500,data:amanha}));
      assert.equal(vendaProgramada.status,201);ids.push(vendaProgramada.data.id);
      let programada=(await leche(`?de=${amanha}&ate=${amanha}`)).data.vendas.find(item=>item.transacao_id===vendaProgramada.data.id);
      assert.equal(programada.litros,100);
      assert.equal(programada.preco_litro,5);
      const corrigido=await leche('/precos/'+precoProgramado.data.id,'PUT',{preco_litro:10,vigencia:amanha});
      assert.equal(corrigido.status,200);
      programada=(await leche(`?de=${amanha}&ate=${amanha}`)).data.vendas.find(item=>item.transacao_id===vendaProgramada.data.id);
      assert.equal(programada.litros,50);

      assert.equal((await call('/api/transacoes/'+criada.data.id,'DELETE')).status,200);
      assert.equal((await call('/api/transacoes/'+criada.data.id)).status,404);
      assert.ok(!(await leche(`?de=${hoje}&ate=${hoje}`)).data.vendas.some(item=>item.transacao_id===criada.data.id));
      assert.equal((await leche('/vendas/'+vendaPorValor.data.id,'DELETE')).status,200);
      assert.equal((await call('/api/transacoes/'+vendaPorValor.data.transacao_id)).status,404);
    } finally {
      if(ids.length) await pool.query('DELETE FROM transacoes WHERE id=ANY($1::int[]) AND usuario_id=$2',[ids,owner.id]);
      if(precos.length) await pool.query('DELETE FROM leite_precos WHERE id=ANY($1::int[]) AND usuario_id=$2',[precos,owner.id]);
    }
  });
  await t.test('navegador: login, dashboard, lançamento, edição, gráficos e responsividade',{skip:!process.env.TEST_BROWSER},async()=>{
    const { chromium }=require('playwright-core'); const fs=require('fs');
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined),headless:true});
    const page=await browser.newPage({viewport:{width:1440,height:1000}}); const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    try {
      await page.goto(base); await page.locator('#login-usuario').fill(process.env.SEED_USERNAME); await page.locator('#login-senha').fill(process.env.SEED_PASSWORD); await page.locator('#form-login button').click();
      await page.locator('#app').waitFor({state:'visible'}); await page.locator('#home-cartoes .home-cartao').first().waitFor();
      assert.match(await page.locator('#home-cartoes').innerText(),/Silagem em estoque[\s\S]*kg/);
      // Home é a página inicial do sistema; o dashboard segue acessível pelo menu.
      assert.equal(await page.locator('#pagina-home .pagina:visible, #pagina-home.ativo').count(),1);
      assert.equal(await page.locator('.pagina:visible').count(),1);
      assert.equal(await page.evaluate(()=>Object.values(graficos).filter(g=>g?.canvas).length),3);
      assert.equal(await page.evaluate(()=>esc('<img src=x onerror=alert(1)>')), '&lt;img src=x onerror=alert(1)&gt;');
      assert.equal(await page.evaluate(()=>localStorage.getItem('token')),null);
      const payload='<img src=x onerror="window.__xss=1">';
      const malicious=(await call('/api/transacoes','POST',movement({descricao:payload,valor:1}))).data;
      // A partir da Home, abre o lançamento pelo atalho do menu do Dashboard.
      await page.locator('a[data-pagina=dashboard]').click(); await page.locator('#cards-resumo .valor').first().waitFor();
      await page.locator('#filtro-ano').selectOption('2026'); await page.locator('#filtro-mes').selectOption('11');
      await page.locator('#btn-dashboard-trans').click(); await page.locator('#tr-desc').fill('Lançamento pelo dashboard'); await page.locator('#tr-valor').fill('123.45'); await page.locator('#tr-data').fill('2026-11-04'); await page.locator('#form-trans button[type=submit]').click();
      await page.locator('#modal-trans').waitFor({state:'hidden'}); await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('registrada'));
      await page.locator('a[data-pagina=transacoes]').click(); await page.getByRole('cell',{name:'Lançamento pelo dashboard',exact:true}).waitFor();
      const row=page.locator('#tabela-trans tbody tr').filter({hasText:'Lançamento pelo dashboard'}); await row.getByTitle('Editar').click(); await page.locator('#tr-desc').fill('Lançamento editado no navegador'); await page.locator('#form-trans button[type=submit]').click(); await page.locator('#modal-trans').waitFor({state:'hidden'}); await page.getByRole('cell',{name:'Lançamento editado no navegador',exact:true}).waitFor();
      assert.equal(await page.locator('#tabela-trans img').count(),0); assert.equal(await page.evaluate(()=>window.__xss),undefined);
      await call('/api/transacoes/'+malicious.id,'DELETE');
      await page.locator('a[data-pagina=relatorios]').click(); await page.locator('#tabela-rel tbody tr').first().waitFor();
      const download=page.waitForEvent('download'); await page.locator('#btn-rel-csv').click(); assert.match((await download).suggestedFilename(),/\.csv$/);
      await page.locator('a[data-pagina=planejamento]').click(); await page.locator('#orc-valor').fill('700'); await page.locator('#btn-orc-salvar').click(); await page.locator('#lista-orcamentos .linha-item').first().waitFor();
      await page.locator('[data-aba=metas]').click(); await page.locator('#meta-titulo').fill('Meta no navegador'); await page.locator('#meta-alvo').fill('500'); await page.locator('#meta-atual').fill('50'); await page.locator('#form-meta button').click(); await page.locator('#lista-metas strong').filter({hasText:'Meta no navegador'}).waitFor();
      await page.locator('[data-aba=projetadas]').click(); await page.locator('#proj-desc').fill('Projeção no navegador'); await page.locator('#proj-valor').fill('35'); await page.locator('#proj-data').fill('2026-12-01'); await page.locator('#form-proj button').click(); await page.getByText('Projeção no navegador',{exact:true}).waitFor();
      for(const p of ['home','relatorios','planejamento','contas','resultados','dashboard']) { await page.locator(`a[data-pagina=${p}]`).click(); await page.waitForTimeout(200); assert.equal(await page.locator('.pagina:visible').count(),1); }
      await page.waitForTimeout(1200);
      assert.equal(await page.evaluate(()=>graficos.linha.data.labels.length),12);
      fs.mkdirSync('artifacts',{recursive:true}); await page.screenshot({path:'artifacts/dashboard-desktop.png',fullPage:true});
      await page.setViewportSize({width:390,height:844}); await page.waitForTimeout(800); await page.screenshot({path:'artifacts/dashboard-mobile.png',fullPage:true});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await page.locator('#btn-menu').click(); await page.locator('#btn-logout').click(); await page.locator('#tela-login').waitFor({state:'visible'});
      assert.equal(errors.length,0,errors.join('\n'));
    } finally { await browser.close(); }
  });
  await t.test('recuperação explícita da senha preserva dados e revoga somente sessões do usuário', async()=>{
    const {seed}=require('../src/db/seed');
    const bcrypt=require('bcryptjs');
    const originalPassword=process.env.SEED_PASSWORD;
    const snapshot=async()=>{
      const result={};
      for(const table of ['transacoes','metas','orcamentos','despesas_projetadas']) result[table]=(await pool.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
      return result;
    };
    const before=await snapshot();
    const user=(await pool.query('SELECT id,password_hash FROM usuarios WHERE username=$1',[process.env.SEED_USERNAME])).rows[0];
    const otherSessions=(await pool.query('SELECT * FROM sessoes WHERE usuario_id<>$1 ORDER BY id',[user.id])).rows;
    process.env.SEED_PASSWORD=randomBytes(24).toString('hex');
    await seed();
    assert.equal(await bcrypt.compare(originalPassword,(await pool.query('SELECT password_hash FROM usuarios WHERE id=$1',[user.id])).rows[0].password_hash),true);
    assert.equal((await call('/api/auth/me')).status,200);
    process.env.RESET_ADMIN_PASSWORD='1';
    try { await seed(); } finally { delete process.env.RESET_ADMIN_PASSWORD; }
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual((await pool.query('SELECT * FROM sessoes WHERE usuario_id<>$1 ORDER BY id',[user.id])).rows,otherSessions);
    assert.equal((await call('/api/auth/me')).status,401);
    assert.equal((await call('/api/auth/login','POST',{username:process.env.SEED_USERNAME,password:originalPassword},null)).status,401);
    const login=await call('/api/auth/login','POST',{username:process.env.SEED_USERNAME,password:process.env.SEED_PASSWORD},null);
    assert.equal(login.status,200);token=login.data.token;cookie=login.headers.get('set-cookie').split(';')[0];
    // Repetir a recuperação com a mesma senha não deve desconectar o usuário novamente.
    process.env.RESET_ADMIN_PASSWORD='1';
    try { await seed(); } finally { delete process.env.RESET_ADMIN_PASSWORD; }
    assert.equal((await call('/api/auth/me')).status,200);
  });
  await t.test('token expirado rejeitado', async()=>{
    const jwt=require('jsonwebtoken'); const expired=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:-1});
    assert.equal((await call('/api/auth/me','GET',undefined,expired)).status,401);
  });
  await t.test('logout revoga token e cookie no servidor',async()=>{
    assert.equal((await call('/api/auth/logout','POST')).status,200);
    assert.equal((await call('/api/auth/me')).status,401);
    const r=await fetch(base+'/api/auth/me',{headers:{cookie}}); assert.equal(r.status,401);
  });
  await t.test('limite de tentativas de login',async()=>{
    let last;
    for(let i=0;i<11;i++) last=await call('/api/auth/login','POST',{username:'inexistente',password:'incorreta'},null);
    assert.equal(last.status,429);
  });
});
