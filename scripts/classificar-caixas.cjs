// Parte 18 — dois caixas: classificar lançamentos antigos pela categoria.
// Uso:
//   node scripts/classificar-caixas.cjs previa   → prévia somente leitura (não muda nada)
//   node scripts/classificar-caixas.cjs aplicar  → aplica com backup antes (nunca apaga nem recria; só define o caixa)
// Dúvidas ficam registradas e são decididas uma por uma (campo caixa fica vazio).
const { pool } = require('../src/db');

// Regras de classificação pela categoria (as mesmas do endpoint de sugestão).
const REGRA_GADO = ['gado', 'gado de corte', 'venda de gado', 'compra de gado'];
const REGRA_RECORRENTE_RECEITA = ['leite', 'aluguel', 'aluguéis'];

async function previaOuAplicar(aplicar) {
  const client = await pool.connect();
  try {
    if (aplicar) {
      console.log('→ Gerando backup da tabela transacoes antes de aplicar…');
      const { rows: backup } = await client.query(
        'SELECT id, caixa FROM transacoes WHERE usuario_id IS NOT NULL ORDER BY id');
      const fs = require('fs');
      const nome = `backup-caixas-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
      fs.writeFileSync(nome, JSON.stringify(backup, null, 2));
      console.log(`  Backup salvo em ${nome} (${backup.length} linhas).`);
    }
    const { rows } = await client.query(`
      SELECT t.id, t.tipo, t.descricao, t.valor::float AS valor, coalesce(c.nome,'') AS categoria
      FROM transacoes t LEFT JOIN categorias c ON c.id=t.categoria_id
      WHERE t.caixa IS NULL ORDER BY t.data, t.id`);
    if (!rows.length) { console.log('Nenhum lançamento antigo sem caixa. Nada a fazer.'); return; }
    const duvidas = [];
    const mudancas = [];
    for (const t of rows) {
      const nome = t.categoria.trim().toLowerCase();
      let caixa = null;
      if (REGRA_GADO.some(r => nome.includes(r))) caixa = 'gado';
      else if (t.tipo === 'receita' && REGRA_RECORRENTE_RECEITA.some(r => nome.includes(r))) caixa = 'recorrente';
      else if (t.tipo === 'receita' && nome === 'gado') caixa = 'gado';
      if (caixa) mudancas.push({ ...t, caixa });
      else duvidas.push(t);
    }
    console.log(`\nPRÉVIA DE CLASSIFICAÇÃO (${aplicar ? 'APLICANDO' : 'somente leitura'})`);
    console.log('='.repeat(60));
    for (const m of mudancas)
      console.log(`#${m.id} [${m.categoria || 'sem categoria'}] ${m.descricao} — R$ ${m.valor} → ${m.caixa === 'gado' ? 'Caixa do Gado' : 'Caixa Recorrente'}`);
    console.log(`\n${duvidas.length} lançamento(s) ficam para decisão, um por um (caixa fica vazio):`);
    for (const d of duvidas.slice(0, 50))
      console.log(`#${d.id} [${d.tipo}] [${d.categoria || 'sem categoria'}] ${d.descricao} — R$ ${d.valor}`);
    if (duvidas.length > 50) console.log(`… e mais ${duvidas.length - 50}.`);
    if (!aplicar) { console.log('\nPrévia somente leitura. Nada foi alterado.'); return; }
    await client.query('BEGIN');
    for (const m of mudancas)
      await client.query('UPDATE transacoes SET caixa=$1, atualizado_em=now() WHERE id=$2', [m.caixa, m.id]);
    await client.query('COMMIT');
    console.log(`\n✅ ${mudancas.length} lançamento(s) classificado(s). Valores, datas e descrições intactos.`);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => { });
    console.error('Falha:', e.message);
    process.exitCode = 1;
  } finally { client.release(); await pool.end(); }
}

const modo = process.argv[2];
if (modo === 'previa') previaOuAplicar(false);
else if (modo === 'aplicar') previaOuAplicar(true);
else { console.log('Use: node scripts/classificar-caixas.cjs previa|aplicar'); process.exit(1); }
