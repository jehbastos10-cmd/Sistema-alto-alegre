// Parte 14 — PRÉVIA somente leitura para PRODUÇÃO. Não altera nada.
// Uso: coloque a DATABASE_URL de produção no .env e rode:  node previa-producao-14.cjs
require('dotenv').config();
const { pool } = require('./src/db/index');
const SEM_ACENTO = `translate(lower(t.descricao), 'áàãâäéèêëíìîïóòõôöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')`;

(async () => {
  if (!process.env.DATABASE_URL) { console.error('Defina DATABASE_URL no .env antes de rodar.'); process.exit(1); }
  const onde = process.env.DATABASE_URL.split('@')[1] || '?'; // só host, sem segredo
  console.log('Conectado em:', onde);

  const antes = await pool.query(`SELECT count(*)::int AS qtd, coalesce(sum(valor),0)::float AS soma FROM transacoes WHERE tipo='receita' AND status<>'cancelado'`);
  console.log('ANTES — receitas ativas:', JSON.stringify(antes.rows[0]));

  const { rows } = await pool.query(`
    SELECT t.id, t.data, t.descricao, t.valor::float AS valor, t.status,
           coalesce(c.nome,'—(sem categoria)') AS categoria_atual,
           (SELECT preco_litro::float FROM leite_precos p
             WHERE p.usuario_id=t.usuario_id AND p.vigencia<=t.data
             ORDER BY vigencia DESC LIMIT 1) AS preco_vigente
    FROM transacoes t
    LEFT JOIN categorias c ON c.id=t.categoria_id
    WHERE t.tipo='receita' AND t.status<>'cancelado'
      AND ${SEM_ACENTO} LIKE '%leite%'
      AND (t.categoria_id IS NULL OR t.categoria_id NOT IN (SELECT c2.id FROM categorias c2 WHERE lower(trim(c2.nome))='leite'))
    ORDER BY t.data, t.id`);

  const DUVIDA = /(queijo|manteiga|iogurte|racao|ração|bezerro|bezerra|compra|despesa|frete|tanque|equipamento|laticinio|laticínio|queijos)/;
  const automaticos = rows.filter(r => !DUVIDA.test(r.descricao.toLowerCase()));
  const duvidosos = rows.filter(r => DUVIDA.test(r.descricao.toLowerCase()));

  const fmt = r => `#${r.id} | ${r.data} | R$ ${Number(r.valor).toFixed(2).padStart(9)} | ${String(r.descricao).slice(0, 45).padEnd(45)} | cat: ${r.categoria_atual} | litros: ${r.preco_vigente ? (r.valor / r.preco_vigente).toFixed(2) : 'SEM PREÇO NA DATA'}`;

  console.log(`\n=== ENTRAM AUTOMÁTICO (${automaticos.length}) ===`);
  automaticos.forEach(r => console.log(fmt(r)));
  console.log(`\n=== DÚVIDA — só com sua decisão (${duvidosos.length}) ===`);
  duvidosos.forEach(r => console.log(fmt(r)));
  console.log('\nNada foi alterado. Esta é só a lista prévia para aprovação.');
  await pool.end();
})().catch(e => { console.error('ERRO:', e.message); process.exit(1); });
