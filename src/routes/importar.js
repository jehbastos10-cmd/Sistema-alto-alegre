// POST /api/importar — importa transações a partir de planilha (xlsx ou csv)
// Formato aceito: mesma planilha gerada pelo "Baixar Excel geral" (aba Movimentações)
// Colunas reconhecidas (ordem livre, case-insensitive): Data, Tipo, Categoria, Descrição,
// Valor, Status, Vencimento, Forma de pagamento, Observações
const express = require('express');
const crypto = require('crypto');
const ExcelJS = require('exceljs');
const { pool } = require('../db');
const { autenticar } = require('../middleware/auth');

const router = express.Router();
router.use(autenticar);

// Registro de importações por checksum: evita importar a mesma planilha duas vezes.
async function garantirTabelaImportacoes() {
  await pool.query(`CREATE TABLE IF NOT EXISTS importacoes (
    id SERIAL PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    checksum VARCHAR(64) NOT NULL,
    inseridos INTEGER NOT NULL DEFAULT 0,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (usuario_id, checksum)
  )`);
}

const MAPA_HEADER = {
  'data': 'data', 'tipo': 'tipo', 'categoria': 'categoria', 'categoria ': 'categoria',
  'descrição': 'descricao', 'descricao': 'descricao', 'valor': 'valor', 'valor (r$)': 'valor',
  'status': 'status', 'vencimento': 'vencimento', 'forma de pagamento': 'forma_pagamento',
  'forma_pagamento': 'forma_pagamento', 'observações': 'observacoes', 'observacoes': 'observacoes'
};
const TIPOS = { receita: 'receita', 'receitas': 'receita', entrada: 'receita', despesa: 'despesa', 'despesas': 'despesa', saida: 'despesa', gasto: 'despesa' };
const STATUS = { pago: 'pago', paga: 'pago', 'paga ': 'pago', 'pago ': 'pago', pendente: 'pendente', pendentes: 'pendente', cancelado: 'cancelado' };
const FORMAS = { dinheiro: 'dinheiro', pix: 'pix', boleto: 'boleto', 'cartão': 'cartão', 'cartao': 'cartão', 'transferência': 'transferência', transferencia: 'transferência' };
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const BR_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

function dataValida(iso) {
  if (!ISO_DATE.test(iso)) return false;
  const d = new Date(iso + 'T12:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

function normalizarData(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') { // serial do Excel (data base 1899-12-30)
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return isNaN(d) ? null : d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  const br = s.match(BR_DATE);
  if (br) {
    const [, d, m, a] = br;
    const iso = `${a}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    return dataValida(iso) ? iso : null;
  }
  const iso = s.slice(0, 10);
  if (dataValida(iso)) return iso;
  const d = new Date(s);
  if (!isNaN(d)) {
    const utc = d.toISOString().slice(0, 10);
    if (dataValida(utc)) return utc;
  }
  return null;
}

function normalizarValor(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
  let s = String(v).replace(/[^\d,.-]/g, '').trim();
  if (!s) return null;
  if (s.includes(',') && (!s.includes('.') || s.lastIndexOf(',') > s.lastIndexOf('.'))) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    s = s.replace(/,/g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

function lerPlanilha(buffer, formato) {
  if (formato === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    return wb.xlsx.load(buffer).then(wb => {
      const sheet = wb.worksheets[0];
      if (!sheet) return [];
      const rows = [];
      sheet.eachRow({ includeEmpty: false }, row => {
        const valores = [];
        for (let i = 1; i <= sheet.columnCount; i++) {
          const cell = row.getCell(i);
          valores.push(cell && cell.text ? cell.text : '');
        }
        rows.push(valores);
      });
      return rows;
    });
  }
  // CSV: suporta ; ou , como separador
  const texto = buffer.toString('utf8').replace(/^\ufeff/, '');
  const linhas = texto.split(/\r?\n/).filter(l => l.trim() !== '');
  return linhas.map(linha => {
    const sep = (linha.split(';').length - 1) >= (linha.split(',').length - 1) ? ';' : ',';
    const campos = [];
    let atual = '', citado = false;
    for (const ch of linha) {
      if (ch === '"') { if (citado && atual.endsWith('"')) atual = atual.slice(0, -1); citado = !citado; atual += ch; }
      else if (ch === sep && !citado) { campos.push(atual.trim()); atual = ''; }
      else atual += ch;
    }
    campos.push(atual.trim());
    return campos.map(c => c.replace(/^"|"$/g, '').replace(/""/g, '"'));
  });
}

router.post('/', express.raw({ type: ['application/octet-stream'], limit: '10mb' }), async (req, res, next) => {
  const formato = req.query.formato === 'xlsx' ? 'xlsx' : 'csv';
  if (!req.body || !req.body.length) return res.status(400).json({ erro: 'Envie o arquivo da planilha.' });
  try {
    await garantirTabelaImportacoes();
    const checksum = crypto.createHash('sha256').update(req.body).digest('hex');
    const { rows: [previa] } = await pool.query(
      'SELECT criado_em FROM importacoes WHERE usuario_id=$1 AND checksum=$2', [req.usuario.id, checksum]);
    if (previa) {
      return res.status(409).json({ erro: `Esta planilha já foi importada em ${previa.criado_em.toLocaleString('pt-BR')}. Renomeie o arquivo (ou altere uma célula) se for uma nova importação.` });
    }
    const linhas = await lerPlanilha(req.body, formato);
    if (!linhas.length) return res.status(400).json({ erro: 'A planilha está vazia ou sem linhas de dados.' });

    const mapa = {};
    linhas[0].forEach((h, i) => {
      const chave = MAPA_HEADER[String(h).toLowerCase().trim()];
      if (chave) mapa[chave] = i;
    });
    if (mapa.data === undefined || mapa.tipo === undefined || mapa.valor === undefined || mapa.descricao === undefined) {
      return res.status(400).json({ erro: 'Planilha sem as colunas obrigatórias: Data, Tipo, Descrição e Valor.' });
    }
    const coluna = (linha, chave) => mapa[chave] === undefined ? '' : (linha[mapa[chave]] ?? '');

    // categorias do usuário (globais), por nome normalizado
    const { rows: cats } = await pool.query('SELECT id, nome, tipo FROM categorias');
    const catPorNome = new Map(cats.map(c => [c.nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''), c]));

    const validas = [], erros = [];
    linhas.slice(1).forEach((linha, idx) => {
      const n = idx + 2;
      const data = normalizarData(coluna(linha, 'data'));
      const valor = normalizarValor(coluna(linha, 'valor'));
      const tipo = TIPOS[String(coluna(linha, 'tipo')).toLowerCase().trim()];
      const descricao = String(coluna(linha, 'descricao')).trim();
      const statusBruto = String(coluna(linha, 'status')).toLowerCase().trim();
      const status = STATUS[statusBruto] || 'pago';
      const vencimento = mapa.vencimento !== undefined ? normalizarData(coluna(linha, 'vencimento')) : null;
      const formaBruta = String(coluna(linha, 'forma_pagamento')).toLowerCase().trim();
      const forma = FORMAS[formaBruta] || 'dinheiro';
      const observacoes = mapa.observacoes !== undefined ? String(coluna(linha, 'observacoes')).trim() || null : null;

      if (!descricao && valor === null && !data) return; // linha vazia — ignora
      if (!dataValida(data || '')) { erros.push(`Linha ${n}: data inválida "${coluna(linha, 'data')}".`); return; }
      if (!tipo) { erros.push(`Linha ${n}: tipo inválido "${coluna(linha, 'tipo')}" (use Receita ou Despesa).`); return; }
      if (valor === null) { erros.push(`Linha ${n}: valor inválido "${coluna(linha, 'valor')}".`); return; }
      if (descricao.length > 200) { erros.push(`Linha ${n}: descrição muito longa (máx. 200).`); return; }
      if (vencimento && !dataValida(vencimento)) { erros.push(`Linha ${n}: vencimento inválido.`); return; }

      let categoria_id = null;
      const nomeCat = String(coluna(linha, 'categoria')).trim();
      if (nomeCat) {
        const c = catPorNome.get(nomeCat.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
        if (c && c.tipo === tipo) categoria_id = c.id;
        else erros.push(`Linha ${n}: categoria "${nomeCat}" não encontrada para ${tipo} — lançada sem categoria.`);
      }
      validas.push([req.usuario.id, tipo, categoria_id, descricao, valor, data, vencimento, status, forma, observacoes, null]);
    });

    const client = await pool.connect();
    let inseridos = 0;
    try {
      await client.query('BEGIN');
      for (const l of validas) {
        await client.query(
          `INSERT INTO transacoes (usuario_id, tipo, categoria_id, descricao, valor, data, vencimento, status, forma_pagamento, observacoes, caixa)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, l);
        inseridos++;
      }
      await client.query('COMMIT');
      await pool.query('INSERT INTO importacoes (usuario_id, checksum, inseridos) VALUES ($1,$2,$3) ON CONFLICT (usuario_id, checksum) DO NOTHING', [req.usuario.id, checksum, inseridos]);
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally { client.release(); }

    res.json({ ok: true, inseridos, ignorados: erros.length, erros: erros.slice(0, 20) });
  } catch (e) { next(e); }
});

module.exports = router;
