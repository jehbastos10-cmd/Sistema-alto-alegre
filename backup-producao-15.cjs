// Parte 15 — BACKUP de PRODUÇÃO sem tocar no .env local.
// A conexão de produção vem EXCLUSIVAMENTE da variável de ambiente PROD_DATABASE_URL,
// passada por linha de comando. O .env local nunca é lido para esta operação.
// Uso:
//   powershell:  $env:PROD_DATABASE_URL='postgres://...'; node backup-producao-15.cjs; Remove-Item Env:PROD_DATABASE_URL
require('node:child_process').spawnSync; // noop
const { spawnSync } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

const prod = process.env.PROD_DATABASE_URL;
if (!prod) { console.error('Defina PROD_DATABASE_URL na sessão do terminal (não no .env).'); process.exit(1); }

let url;
try { url = new URL(prod); } catch { console.error('PROD_DATABASE_URL inválida.'); process.exit(1); }
const host = url.hostname;
const local = host === 'localhost' || host === '127.0.0.1';
console.log('Destino do backup:', local ? 'local' : 'produção', `(host: ${host})`);

mkdirSync('artifacts', { recursive: true });
const output = path.resolve('artifacts', `producao-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
const result = spawnSync(process.env.PG_DUMP_PATH || 'pg_dump', ['--format=custom', '--no-owner', '--no-acl', '--file', output], {
  env: {
    ...process.env,
    DATABASE_URL: undefined,          // garante que nenhum processo derive conexão do .env
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: url.searchParams.get('sslmode') || 'require'
  },
  stdio: ['ignore', 'inherit', 'inherit']
});
if (result.error) { console.error('pg_dump não executou. Configure PG_DUMP_PATH.'); process.exitCode = 1; }
else if (result.status !== 0) process.exitCode = result.status || 1;
else console.log('Backup concluído:', output);
