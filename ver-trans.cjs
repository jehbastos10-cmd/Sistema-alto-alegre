require('dotenv').config();
const { pool } = require('./src/db/index');
(async () => {
  const r = await pool.query(`SELECT t.id,t.data,t.descricao,t.valor::float,t.tipo,c.nome AS categoria
    FROM transacoes t LEFT JOIN categorias c ON c.id=t.categoria_id ORDER BY t.id DESC LIMIT 25`);
  r.rows.forEach(x => console.log(`${x.id} | ${x.data} | ${x.tipo} | R$ ${x.valor} | cat:${x.categoria || '—'} | ${x.descricao}`));
  await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });
