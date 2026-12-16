// Parte 15 — CONFERÊNCIA do banco LOCAL após a operação. Só leitura. Mostra "local" e a soma.
require('dotenv').config({ quiet: true });
const { Pool } = require('pg');
const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
if (!url || !['localhost', '127.0.0.1'].includes(url.hostname)) { console.error('Este script é exclusivo do banco LOCAL.'); process.exit(1); }
console.log('Destino da conferência: local (host: ' + url.hostname + ')');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
(async () => {
  const r = await pool.query(`SELECT count(*)::int AS qtd, coalesce(sum(valor),0)::float AS soma FROM transacoes`);
  console.log('LOCAL:', JSON.stringify(r.rows[0]));
  const d = await pool.query(`SELECT t.data, t.valor::float FROM transacoes t JOIN categorias c ON c.id=t.categoria_id WHERE lower(trim(c.nome))='leite' AND t.status<>'cancelado' ORDER BY t.data`);
  console.log('Leite local:', JSON.stringify(d.rows));
})().catch(e => { console.error('ERRO:', e.message); process.exit(1); }).finally(() => pool.end());
