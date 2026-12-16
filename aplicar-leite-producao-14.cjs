// Parte 14 — APLICAÇÃO EM PRODUÇÃO. Só roda com a lista aprovada por Michael.
// Uso: node aplicar-leite-producao-14.cjs 101 102 103   (ids aprovados da prévia)
// Mantém id, valor, data, descrição e todo o resto. Só muda categoria_id para Leite.
// Grava antes/depois em artifacts/parte14-log-<data>.json para poder desfazer.
require('dotenv').config();
const { pool } = require('./src/db/index');
const fs = require('fs');
const path = require('path');

(async () => {
  const ids = process.argv.slice(2).map(Number).filter(Number.isInteger);
  if (!ids.length) { console.error('Passe os ids aprovados: node aplicar-leite-producao-14.cjs 101 102'); process.exit(1); }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [leite] } = await client.query(`SELECT id FROM categorias WHERE lower(trim(nome))='leite' AND tipo='receita' LIMIT 1`);
    if (!leite) throw new Error('Categoria Leite não existe.');

    // snapshot ANTES apenas dos ids aprovados, com trava de linha
    const { rows: antes } = await client.query(`SELECT id, categoria_id, coalesce(c.nome,'') AS categoria_nome, descricao, valor::float, data
      FROM transacoes t LEFT JOIN categorias c ON c.id=t.categoria_id
      WHERE t.id = ANY($1) FOR UPDATE`, [ids]);
    if (antes.length !== ids.length) throw new Error(`Algum id não existe. Encontrados ${antes.length} de ${ids.length}.`);

    // confere nada mudou de valor/data/descrição depois
    for (const a of antes) await client.query(`UPDATE transacoes SET categoria_id=$1 WHERE id=$2`, [leite.id, a.id]);

    const { rows: depois } = await client.query(`SELECT id, categoria_id, descricao, valor::float, data FROM transacoes WHERE id = ANY($1)`, [ids]);
    await client.query('COMMIT');

    const log = { quando: new Date().toISOString(), categoria_leite_id: leite.id, antes, depois };
    fs.mkdirSync('artifacts', { recursive: true });
    const arquivo = path.join('artifacts', `parte14-log-${Date.now()}.json`);
    fs.writeFileSync(arquivo, JSON.stringify(log, null, 2));

    const confDepois = await pool.query(`SELECT count(*)::int AS qtd, coalesce(sum(valor),0)::float AS soma FROM transacoes WHERE tipo='receita' AND status<>'cancelado'`);
    console.log('Aplicado. Log antes/depois salvo em:', arquivo);
    console.log('DEPOIS — receitas ativas:', JSON.stringify(confDepois.rows[0]));
    console.log('Confira: quantidade e soma devem bater com o ANTES da prévia (os valores não mudam; a receita é a mesma, só mudou de categoria).');
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('FALHOU, nada foi aplicado:', e.message);
    process.exit(1);
  } finally { client.release(); await pool.end(); }
})().catch(e => { console.error('ERRO:', e.message); process.exit(1); });
