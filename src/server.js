require('dotenv').config();
const express = require('express');
const path = require('path');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const { pool } = require('./db');
const { prepararBanco } = require('./db/auto-init');
const app = express();
app.disable('x-powered-by');
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
app.use(compression());
app.use(express.json({ limit: '200kb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin && req.headers.origin !== `${req.protocol}://${req.get('host')}`) return res.status(403).json({ erro: 'Origem não permitida.' });
  next();
});
// Monitoramento frequente não consulta PostgreSQL: permite que bancos serverless
// suspendam o processamento quando não há uso real, preservando a franquia.
app.get('/live', (req, res) => res.json({ status: 'ok' }));
app.get('/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ status: 'ok', database: 'ok' }); }
  catch { res.status(503).json({ status: 'unavailable', database: 'unavailable' }); }
});
app.use('/api/auth', require('./routes/auth'));
app.use('/api/transacoes', require('./routes/transacoes'));
app.use('/api', require('./routes/financeiro'));
app.use('/api/planejamento', require('./routes/planejamento'));
app.use('/api/gado', require('./routes/gado'));
app.use('/api/leite', require('./routes/leite'));
app.use('/api/silagem', require('./routes/silagem'));
app.use('/api/equipamentos', require('./routes/equipamentos'));
app.use('/api/checklist', require('./routes/checklist'));
app.use('/api/contas-pagar', require('./routes/contas-pagar'));
app.use('/api/importar', require('./routes/importar'));
// Atalhos sem o prefixo /api usados pelo frontend e por integrações externas:
// /transacoes/:id, /gado e /api/contas (visão de contas/parcelas).
app.use('/transacoes', require('./routes/transacoes'));
app.use('/gado', require('./routes/gado'));
app.use('/api/contas', require('./routes/contas-pagar'));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ erro: 'Rota não encontrada.' });
  if (path.extname(req.path)) return res.status(404).end();
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const invalid = ['22P02', '22007', '22008', '23503', '23514', '22003', '23505'].includes(err.code);
  const status = err.status || (invalid ? 400 : 500);
  console.error('Falha na requisição:', err.code || err.message);
  res.status(status).json({ erro: status === 400 ? 'Dados inválidos.' : status === 413 ? 'Requisição muito grande.' : 'Não foi possível concluir a operação.' });
});
async function start(port = process.env.PORT || 3000) {
  if (!process.env.DATABASE_URL) throw new Error('Configure DATABASE_URL.');
  await prepararBanco();
  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => { console.log(`Fazenda Alto Alegre na porta ${server.address().port}`); resolve(server); });
    server.on('error', reject);
  });
}
if (require.main === module) {
  start().then(server => {
    for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
      server.close(() => pool.end().then(() => process.exit(0)));
      setTimeout(() => process.exit(1), 10000).unref();
    });
  }).catch(e => { console.error('Falha ao iniciar:', e.code || e.message); pool.end().finally(() => { process.exitCode = 1; }); });
}
module.exports = { app, start };
