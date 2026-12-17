const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const money = (v, zero = false) => (typeof v === 'number' || typeof v === 'string') && String(v).trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= (zero ? 0 : 0.01) && Number(v) <= 9999999999.99 && /^\d+(\.\d{1,2})?$/.test(String(v));
const integer = (v, min = 1, max = 2147483647) => /^\d+$/.test(String(v)) && Number.isSafeInteger(Number(v)) && Number(v) >= min && Number(v) <= max;
function date(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T12:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v && Number(v.slice(0, 4)) >= 1900;
}
function period(query) {
  const ano = query.ano === undefined ? new Date().getFullYear() : query.ano;
  const mes = query.mes || null;
  if (!integer(ano, 1900, 9998) || (mes !== null && !integer(mes, 1, 12))) throw Object.assign(new Error('Período inválido.'), { status: 400 });
  const a = Number(ano), m = mes === null ? null : Number(mes);
  const de = `${a}-${m ? String(m).padStart(2, '0') : '01'}-01`;
  const ate = m ? `${a}-${String(m).padStart(2, '0')}-${new Date(Date.UTC(a, m, 0)).getUTCDate()}` : `${a}-12-31`;
  return { ano: a, mes: m, de, ate };
}
// Lista única de formas de pagamento aceitas em todo o sistema (transações, gado, contas, importação).
const FORMAS_PAGAMENTO = ['dinheiro', 'pix', 'boleto', 'cartão', 'transferência', 'crediário'];
const formaPagamento = v => FORMAS_PAGAMENTO.includes(v);
// Parte 18 — caixas fixos do sistema.
const CAIXAS = ['gado', 'recorrente'];
const caixaValido = v => CAIXAS.includes(v);
module.exports = { text, money, integer, date, period, FORMAS_PAGAMENTO, formaPagamento, CAIXAS, caixaValido };
