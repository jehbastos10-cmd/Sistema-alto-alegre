// Parte 15 — PRÉVIA somente leitura em PRODUÇÃO, sem tocar no .env local.
// A conexão vem EXCLUSIVAMENTE da variável de ambiente PROD_DATABASE_URL, por linha de comando.
// Nada é alterado: só SELECT. Mostra "produção" ou "local" no destino, sem segredo.
require('dotenv').config({ quiet: true }); // carrega .env, mas é SOBRESCRITO abaixo pela conexão explícita
const { Pool } = require('pg');

const prod = process.env.PROD_DATABASE_URL;
const local = process.env.DATABASE_URL;
if (!prod) { console.error('Defina PROD_DATABASE_URL na sessão do terminal (não no .env).'); process.exit(1); }

const pUrl = new URL(prod);
const pLocal = local ? new URL(local) : null;
const ehMesmoBanco = pLocal && pUrl.hostname === pLocal.hostname && pUrl.pathname === pLocal.pathname;
if (ehMesmoBanco) { console.error('PROD_DATABASE_URL aponta para o mesmo banco do .env local. Operação cancelada.'); process.exit(1); }

const destino = (pUrl.hostname === 'localhost' || pUrl.hostname === '127.0.0.1') ? 'local' : 'produção';
console.log('Destino da prévia:', destino, `(host: ${pUrl.hostname})`);

const SEM_ACENTO = `translate(lower(t.descricao), 'áàãâäéèêëíìîïóòõôöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')`;

const pool = new Pool({
  connectionString: prod,
  ssl: { rejectUnauthorized: true },
  max: 1,
  connectionTimeoutMillis: 10000,
  statement_timeout: 20000
});

(async () => {
  // modo somente leitura nesta sessão
  await pool.query('SET default_transaction_read_only = on; SET transaction_read_only = on;');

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

  const DUVIDA = /(queijo|manteiga|iogurte|racao|ração|bezerro|bezerra|compra|despesa|frete|tanque|equipamento|laticinio|laticínio)/;
  const automaticos = rows.filter(r => !DUVIDA.test(r.descricao.toLowerCase()));
  const duvidosos = rows.filter(r => DUVIDA.test(r.descricao.toLowerCase()));

  const fmt = r => `#${r.id} | ${r.data} | R$ ${Number(r.valor).toFixed(2).padStart(9)} | ${String(r.descricao).slice(0, 45).padEnd(45)} | cat: ${r.categoria_atual} | litros: ${r.preco_vigente ? (r.valor / r.preco_vigente).toFixed(2) : 'SEM PREÇO NA DATA'}`;

  console.log(`\n=== ENTRAM AUTOMÁTICO (${automaticos.length}) ===`);
  automaticos.forEach(r => console.log(fmt(r)));
  console.log(`\n=== DÚVIDA — só com sua decisão (${duvidosos.length}) ===`);
  duvidosos.forEach(r => console.log(fmt(r)));
  console.log('\nNada foi alterado (sessão em modo somente leitura). Lista prévia para aprovação.');
})().catch(e => { console.error('ERRO:', e.message); process.exitCode = 1; })
  .finally(() => pool.end());
