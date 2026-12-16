// Parte 15 — APLICAÇÃO em PRODUÇÃO (roda SÓ depois da aprovação da lista).
// Conexão EXCLUSIVAMENTE pela variável de ambiente PROD_DATABASE_URL (linha de comando).
// .env local não é usado como fallback para a conexão de produção.
// Uso:
//   $env:PROD_DATABASE_URL='postgres://...'; node aplicar-producao-15.cjs 101 102; Remove-Item Env:PROD_DATABASE_URL
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const prod = process.env.PROD_DATABASE_URL;
if (!prod) { console.error('Defina PROD_DATABASE_URL na sessão do terminal (não no .env).'); process.exit(1); }
const ids = process.argv.slice(2).map(Number).filter(Number.isInteger);
if (!ids.length) { console.error('Passe os ids aprovados da prévia: node aplicar-producao-15.cjs 101 102'); process.exit(1); }

const pUrl = new URL(prod);
const destino = (pUrl.hostname === 'localhost' || pUrl.hostname === '127.0.0.1') ? 'local' : 'produção';
console.log('Destino da aplicação:', destino, `(host: ${pUrl.hostname})`);

const pool = new Pool({
  connectionString: prod,
  ssl: { rejectUnauthorized: true },
  max: 1,
  connectionTimeoutMillis: 10000,
  statement_timeout: 20000
});

(async () => {
  const antesTot = await pool.query(`SELECT count(*)::int AS qtd, coalesce(sum(valor),0)::float AS soma FROM transacoes WHERE tipo='receita' AND status<>'cancelado'`);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [leite] } = await client.query(`SELECT id FROM categorias WHERE lower(trim(nome))='leite' AND tipo='receita' LIMIT 1`);
    if (!leite) throw new Error('Categoria Leite não existe em produção.');

    const { rows: antes } = await client.query(`SELECT id, categoria_id, coalesce(c.nome,'') AS categoria_nome, descricao, valor::float, data
      FROM transacoes t LEFT JOIN categorias c ON c.id=t.categoria_id
      WHERE t.id = ANY($1) FOR UPDATE`, [ids]);
    if (antes.length !== ids.length) throw new Error(`Algum id não existe. Encontrados ${antes.length} de ${ids.length}.`);

    for (const a of antes) await client.query(`UPDATE transacoes SET categoria_id=$1 WHERE id=$2`, [leite.id, a.id]);
    await client.query('COMMIT');

    const log = { quando: new Date().toISOString(), categoria_leite_id: leite.id, antes };
    fs.mkdirSync('artifacts', { recursive: true });
    const arquivo = path.join('artifacts', `parte15-log-${Date.now()}.json`);
    fs.writeFileSync(arquivo, JSON.stringify(log, null, 2));

    const depoisTot = await pool.query(`SELECT count(*)::int AS qtd, coalesce(sum(valor),0)::float AS soma FROM transacoes WHERE tipo='receita' AND status<>'cancelado'`);
    console.log('Aplicado. Log antes/depois:', arquivo);
    console.log('ANTES :', JSON.stringify(antesTot.rows[0]));
    console.log('DEPOIS:', JSON.stringify(depoisTot.rows[0]));
    console.log('Quantidade e soma devem ser iguais antes e depois (só mudou a categoria).');
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('FALHOU, nada foi aplicado:', e.message);
    process.exitCode = 1;
  } finally { client.release(); await pool.end(); }
})().catch(e => { console.error('ERRO:', e.message); process.exit(1); });
