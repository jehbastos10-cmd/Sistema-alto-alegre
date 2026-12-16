// Prepara usuário inicial e categorias sem alterar dados financeiros existentes.
const bcrypt = require('bcryptjs');
const { pool } = require('./index');
const { init } = require('./init');

const CATEGORIAS_RECEITA = [
  ['Leite', '#2e7d32'], ['Gado de corte', '#6d4c41'], ['Soja', '#f9a825'],
  ['Milho', '#ef6c00'], ['Café', '#5d4037'], ['Outras receitas', '#00897b']
];
const CATEGORIAS_DESPESA = [
  ['Ração', '#c62828'], ['Combustível', '#455a64'], ['Salários', '#1565c0'],
  ['Manutenção', '#7b1fa2'], ['Insumos', '#ad1457'], ['Impostos', '#e65100'],
  ['Energia', '#fbc02d'], ['Outras despesas', '#546e7a']
];

async function seed() {
  const username = process.env.SEED_USERNAME?.trim();
  const password = process.env.SEED_PASSWORD;
  const nomeConfigurado = process.env.SEED_NOME?.trim();
  const nome = (nomeConfigurado && nomeConfigurado.toLowerCase() !== 'administrador' ? nomeConfigurado : 'Jessica').slice(0, 120);
  if (!username || username.length > 60 || !password || password.length < 12 || password.length > 200 || password === 'altoalegre123') throw new Error('Configure SEED_USERNAME e uma SEED_PASSWORD exclusiva com 12 a 200 caracteres.');
  await init();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [user] } = await client.query(
      'INSERT INTO usuarios (username,password_hash,nome) VALUES ($1,$2,$3) ON CONFLICT (username) DO UPDATE SET nome=EXCLUDED.nome RETURNING id',
      [username, await bcrypt.hash(password, 12), nome]
    );
    await client.query(
      'INSERT INTO leite_precos (usuario_id,preco_litro,vigencia) VALUES ($1,4.00,CURRENT_DATE) ON CONFLICT (usuario_id,vigencia) DO NOTHING',
      [user.id]
    );
    if (process.env.RESET_ADMIN_PASSWORD === '1') {
      const { rows: [user] } = await client.query('SELECT id,password_hash FROM usuarios WHERE username=$1 FOR UPDATE', [username]);
      if (!(await bcrypt.compare(password, user.password_hash))) {
        await client.query('UPDATE usuarios SET password_hash=$1 WHERE id=$2', [await bcrypt.hash(password, 12), user.id]);
        await client.query('UPDATE usuarios SET nome=$1 WHERE id=$2', [nome, user.id]);
        await client.query('DELETE FROM sessoes WHERE usuario_id=$1', [user.id]);
        console.log('Senha do usuário configurado redefinida; sessões antigas revogadas. Remova RESET_ADMIN_PASSWORD após recuperar o acesso.');
      }
    }
    for (const [tipo, cats] of [['receita', CATEGORIAS_RECEITA], ['despesa', CATEGORIAS_DESPESA]]) {
      for (const [nome, cor] of cats) await client.query('INSERT INTO categorias (nome,tipo,cor) VALUES ($1,$2,$3) ON CONFLICT (nome,tipo) DO NOTHING', [nome,tipo,cor]);
    }
    await client.query('COMMIT');
    console.log('Usuário inicial e categorias conferidos; dados financeiros preservados.');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}
if (require.main === module) seed().then(() => pool.end()).catch(e => { console.error(e.message); pool.end(); process.exitCode = 1; });
module.exports = { seed };
