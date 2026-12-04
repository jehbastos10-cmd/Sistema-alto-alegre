const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { randomUUID } = require('crypto');
const { text } = require('../validation');
const rateLimit = require('express-rate-limit');
const { pool } = require('../db');
const { autenticar, JWT_SECRET } = require('../middleware/auth');

const router = express.Router();
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, message: { erro: 'Muitas tentativas. Tente novamente em 15 minutos.' } });

function nomeUsuarioConfigurado() {
  const nome = process.env.SEED_NOME?.trim();
  return (nome && nome.toLowerCase() !== 'administrador' ? nome : 'Jessica').slice(0, 120);
}

// POST /api/auth/login
router.post('/login', loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  if (!text(username, 60) || !text(password, 200)) return res.status(400).json({ erro: 'Informe usuário e senha válidos.' });
  try {
    const { rows } = await pool.query('SELECT * FROM usuarios WHERE username = $1', [username.trim()]);
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ erro: 'Usuário ou senha inválidos.' });
    }
    // Mantém o nome exibido alinhado com SEED_NOME (corrige registros criados antes dessa variável existir).
    const nomeConfigurado = nomeUsuarioConfigurado();
    if (nomeConfigurado !== user.nome) {
      await pool.query('UPDATE usuarios SET nome=$1 WHERE id=$2', [nomeConfigurado, user.id]);
      user.nome = nomeConfigurado;
    }
    const token = jwt.sign({ id: user.id, username: user.username, nome: user.nome }, JWT_SECRET, {
      jwtid: randomUUID(),
      expiresIn: process.env.JWT_EXPIRES || '12h'
    });
    const payload = jwt.decode(token);
    await pool.query('DELETE FROM sessoes WHERE expira_em <= now()');
    await pool.query('INSERT INTO sessoes (id,usuario_id,expira_em) VALUES ($1,$2,$3)', [payload.jti, user.id, new Date(payload.exp * 1000)]);
    res.cookie('token', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', maxAge: (payload.exp - payload.iat) * 1000 });
    res.json({ token, usuario: { id: user.id, username: user.username, nome: user.nome } });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Erro no servidor.' });
  }
});

// POST /api/auth/logout
router.post('/logout', autenticar, async (req, res, next) => {
  try { await pool.query('DELETE FROM sessoes WHERE id=$1', [req.usuario.jti]); } catch (e) { return next(e); }
  res.clearCookie('token', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict' });
  res.json({ ok: true });
});

// GET /api/auth/me
router.get('/me', autenticar, async (req, res, next) => {
  try {
    const nomeConfigurado = nomeUsuarioConfigurado();
    const { rows: [user] } = await pool.query('SELECT nome FROM usuarios WHERE id=$1', [req.usuario.id]);
    if (user && user.nome !== nomeConfigurado) {
      await pool.query('UPDATE usuarios SET nome=$1 WHERE id=$2', [nomeConfigurado, req.usuario.id]);
      req.usuario.nome = nomeConfigurado;
    }
    res.json({ usuario: req.usuario });
  } catch (e) { next(e); }
});

module.exports = router;
