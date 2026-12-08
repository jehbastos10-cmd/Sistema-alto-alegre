/* ===== Fazenda Alto Alegre — frontend ===== */
'use strict';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

// Olho para mostrar/ocultar a senha na tela de login.
(() => {
  const botao = $('#alternar-senha'), campo = $('#login-senha');
  if (!botao || !campo) return;
  const olho = botao.querySelector('svg');
  const ABERTO = '<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>';
  const FECHADO = '<path d="M2 12s3.5-6.5 10-6.5c1.7 0 3.2.3 4.6.8L22 12s-3.5 6.5-10 6.5c-1.7 0-3.2-.3-4.6-.8L2 12Z"/><path d="m4 4 16 16"/>';
  botao.addEventListener('click', () => {
    const mostrar = campo.type === 'password';
    campo.type = mostrar ? 'text' : 'password';
    botao.setAttribute('aria-pressed', String(mostrar));
    botao.setAttribute('aria-label', mostrar ? 'Ocultar senha' : 'Mostrar senha');
    botao.title = mostrar ? 'Ocultar senha' : 'Mostrar senha';
    olho.innerHTML = mostrar ? ABERTO : FECHADO;
  });
})();
const BRL = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const valorBR = v => {
  const texto = String(v || '').trim().replace(/\s/g, '');
  if (!texto) return 0;
  // Aceita 130000, 130.000, 130000,50 e 130.000,50.
  const normalizado = texto.includes(',')
    ? texto.replace(/\./g, '').replace(',', '.')
    : texto.replace(/\./g, '');
  return Number(normalizado);
};
function aplicarMascaraNumerica(campo, finalizar = false) {
  if (!campo?.dataset?.numFormat) return;
  const tipo = campo.dataset.numFormat;
  const casas = tipo === 'moeda' || tipo === 'decimal2' ? 2 : tipo === 'decimal' ? 3 : 0;
  const antes = campo.value.slice(0, campo.selectionStart ?? campo.value.length);
  const digitosAntes = (antes.match(/\d/g) || []).length;
  const texto = campo.value.replace(/[^\d,]/g, '');
  let separador = texto.indexOf(',');
  if (!casas) separador = -1;
  let inteiro = separador < 0 ? texto : texto.slice(0, separador);
  let decimal = separador < 0 ? '' : texto.slice(separador + 1).replace(/,/g, '').slice(0, casas);
  if (!casas) inteiro = texto.replace(/,/g, '');
  inteiro = inteiro.replace(/^0+(?=\d)/, '');
  if (tipo === 'moeda' && finalizar && inteiro && separador < 0) decimal = '00';
  const agrupado = inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  campo.value = agrupado + (separador >= 0 || (tipo === 'moeda' && finalizar && inteiro) ? `,${decimal}` : '');
  if (typeof campo.setSelectionRange === 'function') {
    let pos = campo.value.length, vistos = 0;
    for (let i = 0; i < campo.value.length; i++) {
      if (/\d/.test(campo.value[i])) vistos++;
      if (vistos >= digitosAntes) { pos = i + 1; break; }
    }
    if (antes.includes(',') && campo.value.includes(',')) {
      const casasAntes = (antes.split(',')[1].match(/\d/g) || []).length;
      pos = campo.value.indexOf(',') + 1 + casasAntes;
    }
    campo.setSelectionRange(pos, pos);
  }
}
document.addEventListener('input', e => aplicarMascaraNumerica(e.target));
document.addEventListener('change', e => aplicarMascaraNumerica(e.target, true));
document.addEventListener('focusout', e => aplicarMascaraNumerica(e.target, true));
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const fmtData = d => d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—';

localStorage.removeItem('token'); // Migração: a sessão passa a usar somente cookie HttpOnly.
let usuario = null;
let categorias = [];
let projetosDisponiveis = [];
let editandoId = null;
let editandoCategoriaId = null;
let paginaTrans = 1;
let filtrosTrans = {};
let graficos = {};
let dashboardRequest = 0;
let transacoesRequest = 0;
let chaveOperacaoGado = sessionStorage.getItem('chaveOperacaoGado') || null;

/* ---------- API ---------- */
async function api(caminho, opts = {}) {
  const res = await fetch('/api' + caminho, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  if (res.status === 401 && caminho !== '/auth/login') { sair(); throw new Error('Sessão expirada'); }
  const dados = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(dados.erro || 'Erro na requisição');
  return dados;
}

/* ---------- Toast ---------- */
let toastTimer;
function toast(msg, erro = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (erro ? ' erro' : '');
  t.setAttribute('role', erro ? 'alert' : 'status');
  t.setAttribute('aria-live', erro ? 'assertive' : 'polite');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.hidden = true, 3200);
}

function confirmarAcao(mensagem, { titulo = 'Confirmar ação', botao = 'Confirmar', perigo = true } = {}) {
  const modal = $('#modal-confirmacao');
  const confirmar = $('#btn-confirmacao-aceitar');
  $('#modal-confirmacao-titulo').textContent = titulo;
  $('#modal-confirmacao-mensagem').textContent = mensagem;
  confirmar.textContent = botao;
  confirmar.classList.toggle('btn-perigo', perigo);
  confirmar.classList.toggle('btn-primario', !perigo);
  modal.returnValue = '';
  return new Promise(resolve => {
    modal.addEventListener('close', () => resolve(modal.returnValue === 'confirm'), { once: true });
    modal.showModal();
  });
}

function solicitarValor({ titulo, descricao, rotulo = 'Valor (R$)', placeholder = 'Ex.: 250,00', formato = 'moeda' }) {
  const modal = $('#modal-valor');
  const campo = $('#modal-valor-campo');
  $('#modal-valor-titulo').textContent = titulo;
  $('#modal-valor-descricao').textContent = descricao;
  $('#modal-valor-rotulo').textContent = rotulo;
  campo.value = '';
  campo.placeholder = placeholder;
  campo.dataset.numFormat = formato;
  modal.returnValue = '';
  return new Promise(resolve => {
    modal.addEventListener('close', () => resolve(modal.returnValue === 'confirm' ? campo.value : null), { once: true });
    modal.showModal();
    campo.focus();
  });
}

/* ---------- Login ---------- */
$('#form-login').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const dados = await api('/auth/login', { method: 'POST', body: { username: $('#login-usuario').value, password: $('#login-senha').value } });
    usuario = dados.usuario;
    await iniciarApp();
  } catch (err) {
    const p = $('#login-erro'); p.textContent = err.message; p.hidden = false;
  }
});

function sair() {
  localStorage.removeItem('token'); usuario = null;
  fecharMenuPerfil();
  document.body.classList.remove('menu-mobile-aberto');
  $('#sidebar').classList.remove('aberto'); $('#veu-mobile').hidden = true;
  definirMenuMobileAberto(false, false);
  $('#app').hidden = true; $('#tela-login').hidden = false;
  Object.values(graficos).forEach(g => g && g.destroy()); graficos = {};
}
async function encerrarSessao() {
  try { await api('/auth/logout', { method: 'POST' }); sair(); }
  catch (e) { toast(e.message, true); }
}
$('#btn-logout').addEventListener('click', encerrarSessao);
$('#btn-perfil-sair').addEventListener('click', encerrarSessao);

function chaveFotoPerfil() {
  return `fazenda:foto-perfil:${usuario.id}`;
}
function atualizarPerfil() {
  $('#perfil-menu-nome').textContent = usuario?.nome || usuario?.username || 'Usuário';
  $('#perfil-menu-usuario').textContent = usuario?.username ? `@${usuario.username}` : '';
  const foto = usuario?.id ? localStorage.getItem(chaveFotoPerfil()) : null;
  $('#home-avatar-foto').hidden = !foto;
  $('#home-avatar-icone').hidden = Boolean(foto);
  if (foto) $('#home-avatar-foto').src = foto;
  $('#btn-perfil-foto').textContent = foto ? 'Alterar foto de perfil' : 'Adicionar foto de perfil';
  $('#btn-perfil-remover').hidden = !foto;
}
function fecharMenuPerfil(restaurarFoco = false) {
  const aberto = !$('#menu-perfil').hidden;
  $('#menu-perfil').hidden = true;
  $('#btn-perfil').setAttribute('aria-expanded', 'false');
  $('.topo').classList.remove('perfil-aberto');
  if (aberto && restaurarFoco) $('#btn-perfil').focus();
}
$('#btn-perfil').addEventListener('click', () => {
  const abrir = $('#menu-perfil').hidden;
  $('#menu-perfil').hidden = !abrir;
  $('#btn-perfil').setAttribute('aria-expanded', String(abrir));
  $('.topo').classList.toggle('perfil-aberto', abrir);
  if (abrir) {
    $('.topo').classList.remove('periodo-aberto');
    $('#home-periodo-abrir').setAttribute('aria-expanded', 'false');
  }
});
$('#btn-perfil-foto').addEventListener('click', () => $('#input-perfil-foto').click());
$('#input-perfil-foto').addEventListener('change', async event => {
  const input = event.currentTarget;
  const arquivo = input.files[0];
  if (!arquivo) return;
  try {
    const foto = await criarFotoPerfil(arquivo);
    localStorage.setItem(chaveFotoPerfil(), foto);
    atualizarPerfil();
    fecharMenuPerfil();
    toast('Foto de perfil atualizada.');
  } catch (erro) {
    toast(erro.message || 'Não foi possível salvar a foto de perfil.', true);
  } finally {
    input.value = '';
  }
});
$('#btn-perfil-remover').addEventListener('click', () => {
  localStorage.removeItem(chaveFotoPerfil());
  atualizarPerfil();
  toast('Foto de perfil removida.');
});
document.addEventListener('click', event => {
  if (!$('#menu-perfil').hidden && !$('#menu-perfil').contains(event.target) && !$('#btn-perfil').contains(event.target)) {
    fecharMenuPerfil();
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('#menu-perfil').hidden) fecharMenuPerfil(true);
});
async function criarFotoPerfil(arquivo) {
  const tiposPermitidos = ['image/jpeg', 'image/png', 'image/webp'];
  if (!tiposPermitidos.includes(arquivo.type)) throw new Error('Use uma imagem JPG, PNG ou WebP.');
  if (arquivo.size > 5 * 1024 * 1024) throw new Error('A foto deve ter no máximo 5 MB.');

  const dados = await new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onerror = () => reject(new Error('Não foi possível ler o arquivo da imagem.'));
    leitor.onload = () => resolve(leitor.result);
    leitor.readAsDataURL(arquivo);
  });
  if (typeof dados !== 'string') throw new Error('Não foi possível ler o arquivo da imagem.');

  const imagem = new Image();
  await new Promise((resolve, reject) => {
    imagem.onload = resolve;
    imagem.onerror = () => reject(new Error('Imagem inválida ou formato não suportado.'));
    imagem.src = dados;
  });
  if (!imagem.naturalWidth || !imagem.naturalHeight || imagem.naturalWidth * imagem.naturalHeight > 25000000) {
    throw new Error('A resolução da imagem é muito grande.');
  }

  const escala = Math.min(1, 320 / Math.max(imagem.naturalWidth, imagem.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(imagem.naturalWidth * escala));
  canvas.height = Math.max(1, Math.round(imagem.naturalHeight * escala));
  const contexto = canvas.getContext('2d');
  if (!contexto) throw new Error('Não foi possível processar essa imagem.');
  contexto.drawImage(imagem, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

/* ---------- Navegação ---------- */
const TITULOS = { home: 'Home', dashboard: 'Dashboard', transacoes: 'Transações', relatorios: 'Relatórios', planejamento: 'Planejamento da Fazenda', gado: 'Gado & Rebanho', silagem: 'Controle de Silagem', equipamentos: 'Manutenção', checklist: 'Checklist Diário', contas: 'Contas a Pagar', resultados: 'Resultados' };
function sincronizarNavegacaoMobile(pag) {
  const atalhos = ['home', 'transacoes', 'relatorios'];
  $$('#mobile-nav [data-pagina]').forEach(botao => {
    const ativo = botao.dataset.pagina === pag;
    botao.classList.toggle('ativo', ativo);
    if (ativo) botao.setAttribute('aria-current', 'page');
    else botao.removeAttribute('aria-current');
  });
  const menu = $('#mobile-nav-menu');
  const menuAtivo = !atalhos.includes(pag);
  menu.classList.toggle('ativo', menuAtivo);
  if (menuAtivo) menu.setAttribute('aria-current', 'page');
  else menu.removeAttribute('aria-current');
}
function definirMenuMobileAberto(aberto, restaurarFoco = true) {
  $('#btn-menu').setAttribute('aria-expanded', String(aberto));
  $('#mobile-nav-menu').setAttribute('aria-expanded', String(aberto));
  const mobile = window.matchMedia('(max-width: 860px)').matches;
  document.body.classList.toggle('menu-mobile-aberto', aberto && mobile);
  if (aberto && mobile) requestAnimationFrame(() => $('#sidebar nav a.ativo')?.focus());
  else if (restaurarFoco && mobile && $('#sidebar').contains(document.activeElement)) $('#mobile-nav-menu').focus();
}
$$('.sidebar nav a').forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  $$('.sidebar nav a').forEach(x => x.classList.remove('ativo'));
  a.classList.add('ativo');
  $$('.pagina').forEach(p => p.classList.remove('ativo'));
  const pag = a.dataset.pagina;
  document.body.dataset.pagina = pag;
  $('#pagina-' + pag).classList.add('ativo');
  $('#titulo-pagina').textContent = pag === 'home' ? 'Fazenda Alto Alegre' : TITULOS[pag];
  const icone = { home: '🏡', dashboard: '📊', transacoes: '💰', relatorios: '📈', planejamento: '🎯', gado: '🐄', silagem: '🌾', equipamentos: '🛠️', checklist: '✅', contas: '📅', resultados: '🏆' }[pag];
  $('#titulo-pagina').dataset.icone = icone || '';
  $('#sidebar').classList.remove('aberto'); $('#veu-mobile').hidden = true;
  definirMenuMobileAberto(false);
  sincronizarNavegacaoMobile(pag);
  carregarPagina(pag);
}));
$$('#mobile-nav [data-pagina]').forEach(botao => botao.addEventListener('click', () => {
  $(`.sidebar nav a[data-pagina="${botao.dataset.pagina}"]`)?.click();
}));
$('#btn-menu').addEventListener('click', () => { $('#sidebar').classList.add('aberto'); $('#veu-mobile').hidden = false; definirMenuMobileAberto(true); });
$('#mobile-nav-menu').addEventListener('click', () => $('#btn-menu').click());
$('#veu-mobile').addEventListener('click', () => { $('#sidebar').classList.remove('aberto'); $('#veu-mobile').hidden = true; definirMenuMobileAberto(false); });

function carregarPagina(pag) {
  document.body.dataset.pagina = pag;
  const carregadores = {
    home: carregarHome,
    dashboard: carregarDashboard, transacoes: carregarTransacoes, relatorios: gerarRelatorio,
    planejamento: carregarPlanejamento, gado: carregarGado, silagem: carregarSilagem, equipamentos: carregarEquipamentos, checklist: carregarChecklist, contas: carregarContas, resultados: carregarResultados
  };
  const pagina = $('#pagina-' + pag);
  pagina?.setAttribute('aria-busy', 'true');
  const carregamento = Promise.resolve((carregadores[pag] || (() => Promise.resolve()))())
    .catch(e => toast(e.message, true))
    .finally(() => pagina?.removeAttribute('aria-busy'));
  if (pag === 'relatorios') carregarArmazenamento();
  return carregamento;
}

/* ---------- Período ---------- */
function periodoAtual() {
  return { mes: $('#filtro-mes').value || null, ano: $('#filtro-ano').value };
}
function initPeriodo() {
  const hoje = new Date();
  const selMes = $('#filtro-mes'), selAno = $('#filtro-ano');
  // Sempre inicia no mês e ano atuais (independe de como a última sessão terminou).
  selMes.innerHTML = '<option value="">Ano inteiro</option>' + MESES.map((m, i) => `<option value="${i + 1}" ${i === hoje.getMonth() ? 'selected' : ''}>${m}</option>`).join('');
  const anos = new Set(Array.from({ length: hoje.getFullYear() - 1900 + 6 }, (_, i) => hoje.getFullYear() + 5 - i));
  selAno.innerHTML = [...anos].sort((a, b) => b - a).map(a => `<option value="${a}">${a}</option>`).join('');
  selAno.value = String(hoje.getFullYear());
  atualizarPeriodoHome();
  selMes.onchange = selAno.onchange = () => {
    paginaTrans = 1;
    Object.keys(graficos).forEach(k => { graficos[k]?.destroy(); delete graficos[k]; });
    atualizarPeriodoHome();
    const pagina = paginaAtiva();
    if (pagina === 'home') $('#home-saldo-card').classList.add('home-month-updating');
    carregarPagina(pagina).finally(() => {
      if (pagina === 'home') setTimeout(() => $('#home-saldo-card').classList.remove('home-month-updating'), 220);
    });
  };
}
function atualizarPeriodoHome() {
  const mes = Number($('#filtro-mes').value);
  const ano = $('#filtro-ano').value;
  $('#home-periodo-rotulo').textContent = mes ? `${MESES[mes - 1]} ${ano}` : `Ano ${ano}`;
}
function navegarMesHome(delta) {
  const ano = Number($('#filtro-ano').value);
  const mesAtual = Number($('#filtro-mes').value) || new Date().getMonth() + 1;
  const proximo = new Date(ano, mesAtual - 1 + delta, 1);
  $('#filtro-ano').value = String(proximo.getFullYear());
  $('#filtro-mes').value = String(proximo.getMonth() + 1);
  $('#filtro-mes').dispatchEvent(new Event('change', { bubbles: true }));
}
$('#home-mes-anterior').addEventListener('click', () => navegarMesHome(-1));
$('#home-mes-proximo').addEventListener('click', () => navegarMesHome(1));
$('#home-periodo-abrir').addEventListener('click', event => {
  const aberto = $('.topo').classList.toggle('periodo-aberto');
  event.currentTarget.setAttribute('aria-expanded', String(aberto));
  if (aberto) fecharMenuPerfil();
});
document.addEventListener('click', event => {
  const topo = $('.topo');
  if (!topo.classList.contains('periodo-aberto') || topo.contains(event.target)) return;
  topo.classList.remove('periodo-aberto');
  $('#home-periodo-abrir').setAttribute('aria-expanded', 'false');
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !$('.topo').classList.contains('periodo-aberto')) return;
  $('.topo').classList.remove('periodo-aberto');
  $('#home-periodo-abrir').setAttribute('aria-expanded', 'false');
  $('#home-periodo-abrir').focus();
});
function paginaAtiva() { return $('.sidebar nav a.ativo')?.dataset.pagina || 'home'; }

/* ===================== HOME ===================== */
let homeRequest = 0;
const ICONES_HOME = {
  gado: '<path d="M3 12V8l3-2h10l4 3v6h-3"/><path d="M7 15h7"/><circle cx="7" cy="16" r="2"/><circle cx="17" cy="16" r="2"/><path d="M6 6 4 4m13 2 2-2"/>',
  silagem: '<path d="M12 21V10"/><path d="M12 14c-5 0-8-3-8-8 5 0 8 3 8 8Zm0 3c0-5 3-8 8-8 0 5-3 8-8 8Z"/>',
  tarefas: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4.5h6M8 11l2 2 5-5m-5 9h5"/>',
  conta: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 3v6m8-6v6M4 10h16"/>',
  projeto: '<path d="M4 19V5m0 1h13l-2.5 3L17 12H4"/>',
  manutencao: '<path d="M14 6a5 5 0 0 0-6 6l-4 4a2 2 0 0 0 3 3l4-4a5 5 0 0 0 6-6l-3 3-3-3 3-3Z"/>',
  padrao: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>'
};
function iconHome(nome) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONES_HOME[nome] || ICONES_HOME.padrao}</svg>`;
}
function statCardHome({ icone, rotulo, valor, unidade, detalhe, pagina, acao = false }) {
  return `<a class="card home-cartao home-cartao--${icone}" href="#" data-pagina="${pagina}">
    <span class="home-cartao-topo">
      <span class="home-cartao-icone">${iconHome(icone)}</span>
      <svg class="home-cartao-seta" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
    </span>
    <span class="home-cartao-conteudo">
      <small>${esc(rotulo)}</small>
      <span class="home-cartao-valor"><strong class="home-stat-value">${esc(valor)}</strong><span class="home-cartao-unidade">${esc(unidade)}</span></span>
      <span class="home-cartao-apoio${acao ? ' acao' : ''}">${esc(detalhe)}${acao ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>' : ''}</span>
    </span>
  </a>`;
}
function skeletonsHome() {
  return '<div class="card home-stat-skeleton" aria-hidden="true"></div>'.repeat(3);
}
async function carregarHome() {
  const requestId = ++homeRequest;
  const agora = new Date();
  const hora = agora.getHours();
  const saudacao = hora < 6 ? 'Boa madrugada' : hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  const nome = (usuario?.nome || usuario?.username || 'produtor').split(' ')[0];
  $('#home-saudacao').textContent = `${saudacao}, ${nome}.`;
  $('#home-frase').textContent = agora.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, c => c.toUpperCase());
  $('#pagina-home').classList.add('home-loading');
  $('#home-cartoes').setAttribute('aria-busy', 'true');
  $('#home-cartoes').innerHTML = skeletonsHome();
  $('#home-lembretes-lista').setAttribute('aria-busy', 'true');
  $('#home-lembretes-lista').innerHTML = '<span class="home-lembrete-skeleton" aria-hidden="true"></span><span class="home-lembrete-skeleton" aria-hidden="true"></span><span class="home-lembrete-skeleton" aria-hidden="true"></span>';
  $('#home-lembretes-contagem').hidden = true;

  const { mes, ano } = periodoAtual();
  const qs = new URLSearchParams({ ano });
  if (mes) qs.set('mes', mes);
  let dash, gado, silagem, tarefas;
  try {
    [dash, gado, silagem, tarefas] = await Promise.all([
      api('/dashboard?' + qs), api('/gado'), api('/silagem'), api('/checklist').catch(() => ({ itens: [] }))
    ]);
  } catch (err) {
    if (requestId === homeRequest) {
      $('#pagina-home').classList.remove('home-loading');
      $('#home-cartoes').removeAttribute('aria-busy');
      $('#home-cartoes').innerHTML = '<p class="home-loading-error">Não foi possível carregar os indicadores.</p>';
      $('#home-lembretes-lista').removeAttribute('aria-busy');
      $('#home-lembretes-lista').innerHTML = '<p class="home-lembretes-vazio">Não foi possível carregar os lembretes.</p>';
      $('#home-lembretes-contagem').textContent = 'Indisponível';
      $('#home-lembretes-contagem').hidden = false;
    }
    throw err;
  }
  if (requestId !== homeRequest) return;

  const r = dash.resumo || {};
  const aPagar = r.aPagar ?? 0;
  const rebanho = gado.rebanho?.cabecas ?? 0;
  const locais = (gado.por_local || []).filter(l => l.cabecas > 0).length;
  const siloKg = Number(silagem.resumo?.estoque_kg ?? (silagem.saldo ?? silagem.total ?? 0) * 1000);
  const tarefasAbertas = (tarefas.itens || tarefas || []).filter(i => !i.feito).length;

  $('#home-saldo-valor').textContent = BRL(r.receitas ?? 0);
  $('#home-saldo-pendente').textContent = BRL(aPagar);
  $('#home-saldo-receitas').textContent = BRL(r.receitas ?? 0);
  $('#home-saldo-despesas').textContent = BRL(r.despesas ?? 0);
  const receitas = Math.max(0, Number(r.receitas) || 0);
  const despesas = Math.max(0, Number(r.despesas) || 0);
  const totalMovimentado = receitas + despesas;
  const proporcaoReceitas = totalMovimentado ? receitas / totalMovimentado * 100 : 50;
  $('#home-proporcao-receitas').style.width = `${proporcaoReceitas}%`;
  $('#home-proporcao-despesas').style.width = `${100 - proporcaoReceitas}%`;
  $('#home-proporcao').setAttribute('aria-label', `Receitas ${BRL(receitas)}; despesas ${BRL(despesas)}`);
  $('#home-cartoes').innerHTML = [
    statCardHome({
      icone: 'gado', rotulo: 'Rebanho',
      valor: Number(rebanho).toLocaleString('pt-BR'),
      unidade: Number(rebanho) === 1 ? 'cabeça' : 'cabeças',
      detalhe: Number(rebanho) === 0 ? 'Cadastrar rebanho' : locais ? `${locais} ${locais === 1 ? 'local' : 'locais'}` : 'Sem local',
      pagina: 'gado', acao: Number(rebanho) === 0
    }),
    statCardHome({
      icone: 'silagem', rotulo: 'Silagem', valor: siloKg.toLocaleString('pt-BR'), unidade: 'kg',
      detalhe: siloKg === 0 ? 'Registrar silagem' : 'Em estoque',
      pagina: 'silagem', acao: siloKg === 0
    }),
    statCardHome({
      icone: 'tarefas', rotulo: 'Tarefas', valor: String(tarefasAbertas), unidade: 'abertas',
      detalhe: tarefasAbertas ? 'Ver checklist' : 'Criar tarefa',
      pagina: 'checklist', acao: tarefasAbertas === 0
    })
  ].join('');
  $('#home-cartoes').removeAttribute('aria-busy');
  $('#pagina-home').classList.remove('home-loading');
  $('#home-atualizado').textContent = 'Atualizado às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  try {
    const resposta = await api('/lembretes');
    if (requestId !== homeRequest) return;
    const lembretes = resposta.lembretes || [];
    const total = Number(resposta.total) || 0;
    const contagem = $('#home-lembretes-contagem');
    contagem.hidden = total === 0;
    contagem.textContent = total
      ? `${total > lembretes.length ? `${lembretes.length} de ` : ''}${total} ${total === 1 ? 'lembrete' : 'lembretes'}`
      : 'Tudo em dia';
    $('#home-lembretes-lista').setAttribute('aria-busy', 'false');
    $('#home-lembretes-lista').innerHTML = lembretes.length ? `
      <div class="home-lembretes-itens" id="home-lembretes-itens">${lembretes.map(lembrete => {
        const estoqueSilagem = lembrete.tipo === 'silagem';
        const manutencao = lembrete.tipo === 'manutencao';
        const dias = Number(lembrete.dias_restantes);
        const financeiro = ['conta', 'parcela'].includes(lembrete.tipo);
        const tipo = estoqueSilagem ? 'Estoque de silagem' : { conta: 'Conta a pagar', parcela: 'Parcela', etapa: 'Etapa do projeto', projeto: 'Projeto', meta: 'Meta', manutencao: 'Manutenção' }[lembrete.tipo] || 'Lembrete';
        const status = estoqueSilagem ? 'Abaixo do mínimo' : dias < 0
          ? `${financeiro ? 'Atrasada' : 'Prazo vencido'} há ${Math.abs(dias)} ${Math.abs(dias) === 1 ? 'dia' : 'dias'}`
          : dias === 0 ? (financeiro ? 'Vence hoje' : 'Prazo hoje')
          : dias === 1 ? (financeiro ? 'Vence amanhã' : 'Prazo amanhã')
          : `${financeiro ? 'Vence' : 'Prazo'} em ${dias} dias`;
        const prioridade = estoqueSilagem ? 'estoque-baixo' : dias < 0 ? 'atrasado' : dias === 0 ? 'vence-hoje' : 'proximo';
        const detalhes = estoqueSilagem
          ? `Estoque: ${Number(lembrete.estoque_kg).toLocaleString('pt-BR')} kg · mínimo: ${Number(lembrete.estoque_minimo_kg).toLocaleString('pt-BR')} kg`
          : `${tipo} · ${fmtData(lembrete.vencimento)}${manutencao && lembrete.horimetro_previsto != null ? ` · ${Number(lembrete.horimetro_previsto).toLocaleString('pt-BR')} h` : ''}${!manutencao && lembrete.valor != null ? ` · ${BRL(lembrete.valor)}` : ''}`;
        const icone = estoqueSilagem ? 'silagem' : manutencao ? 'manutencao' : financeiro ? 'conta' : 'projeto';
        return `<a class="home-lembrete-item" href="#" data-pagina="${esc(lembrete.pagina)}">
          <span class="home-lembrete-icone">${iconHome(icone)}</span>
          <span class="home-lembrete-conteudo">
            <strong>${esc(lembrete.titulo)}</strong>
            <small>${esc(detalhes)}</small>
          </span>
          <span class="home-lembrete-status ${prioridade}">${esc(status)}</span>
        </a>`;
      }).join('')}</div>
      ${lembretes.length > 3 ? `<button type="button" class="home-lembretes-ver-todos" id="home-lembretes-ver-todos" data-total="${total}" aria-expanded="false">Ver todos (${total})</button>` : ''}
      ${total > lembretes.length ? `<p class="home-lembretes-mais" id="home-lembretes-mais" hidden>Exibindo os ${lembretes.length} lembretes mais próximos.</p>` : ''}`
      : '<p class="home-lembretes-vazio"><span class="home-vazio-icone" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg></span><strong>Tudo em dia</strong></p>';
  } catch (err) {
    if (requestId !== homeRequest) return;
    $('#home-lembretes-lista').setAttribute('aria-busy', 'false');
    $('#home-lembretes-contagem').textContent = 'Indisponível';
    $('#home-lembretes-contagem').hidden = false;
    $('#home-lembretes-lista').innerHTML = '<p class="home-lembretes-vazio">Não foi possível carregar os lembretes.</p>';
    throw err;
  }
}
$('#btn-home-trans')?.addEventListener('click', () => { abrirModal(null); });
function navegarDaHome(pagina) {
  $(`.sidebar nav a[data-pagina="${pagina}"]`)?.click();
}
$('#home-cartoes').addEventListener('click', event => {
  const cartao = event.target.closest('a[data-pagina]');
  if (!cartao) return;
  event.preventDefault();
  navegarDaHome(cartao.dataset.pagina);
});
$('#home-saldo-card').addEventListener('click', event => {
  event.preventDefault();
  navegarDaHome(event.currentTarget.dataset.pagina);
});
$('#home-lembretes-lista').addEventListener('click', event => {
  const verTodos = event.target.closest('#home-lembretes-ver-todos');
  if (verTodos) {
    const itens = $('#home-lembretes-itens');
    const expandido = verTodos.getAttribute('aria-expanded') === 'true';
    itens.classList.toggle('expandido', !expandido);
    verTodos.setAttribute('aria-expanded', String(!expandido));
    verTodos.textContent = expandido ? `Ver todos (${verTodos.dataset.total})` : 'Mostrar menos';
    const nota = $('#home-lembretes-mais');
    if (nota) nota.hidden = expandido;
    return;
  }
  const link = event.target.closest('a[data-pagina]');
  if (!link) return;
  event.preventDefault();
  navegarDaHome(link.dataset.pagina);
});
let homeToqueY = null;
let homeAtualizandoPorGesto = false;
$('#pagina-home').addEventListener('touchstart', event => {
  if (paginaAtiva() !== 'home' || window.scrollY > 0 || event.touches.length !== 1) return;
  if (event.target.closest('button, a, input, select, textarea')) return;
  homeToqueY = event.touches[0].clientY;
}, { passive: true });
$('#pagina-home').addEventListener('touchmove', event => {
  if (homeToqueY === null || homeAtualizandoPorGesto) return;
  const distancia = event.touches[0].clientY - homeToqueY;
  if (distancia > 35) {
    $('#home-refresh-indicator').hidden = false;
    $('#home-refresh-indicator').textContent = distancia > 75 ? 'Solte para atualizar' : 'Puxe para atualizar';
  }
}, { passive: true });
$('#pagina-home').addEventListener('touchend', event => {
  if (homeToqueY === null) return;
  const distancia = event.changedTouches[0].clientY - homeToqueY;
  homeToqueY = null;
  if (distancia < 75 || homeAtualizandoPorGesto) {
    $('#home-refresh-indicator').hidden = true;
    return;
  }
  homeAtualizandoPorGesto = true;
  $('#home-refresh-indicator').hidden = false;
  $('#home-refresh-indicator').textContent = 'Atualizando…';
  carregarPagina('home').finally(() => {
    homeAtualizandoPorGesto = false;
    $('#home-refresh-indicator').hidden = true;
  });
}, { passive: true });
$('#pagina-home').addEventListener('touchcancel', () => {
  homeToqueY = null;
  $('#home-refresh-indicator').hidden = true;
}, { passive: true });

/* ===================== DASHBOARD ===================== */
async function carregarDashboard() {
  const requestId = ++dashboardRequest;
  const { mes, ano } = periodoAtual();
  const qs = new URLSearchParams({ ano }); if (mes) qs.set('mes', mes);
  const [d, previsao] = await Promise.all([
    api('/dashboard?' + qs),
    api('/previsao-caixa')
  ]);
  // rebanho em paralelo; quando chegar, atualiza o card sem redesenhar tudo
  api('/gado').then(g => {
    window._rebanhoCache = g.rebanho.cabecas; window._rebanhoReceita = g.rebanho.vendas_valor;
    const cardRebanho = $('#cards-resumo .card-resumo.azul .valor');
    if (cardRebanho && requestId === dashboardRequest) cardRebanho.textContent = g.rebanho.cabecas < 0 ? 'Pendente' : `${g.rebanho.cabecas} cabeças`;
  }).catch(() => {});
  const r = d.resumo;
  const pct = v => v == null ? '—' : `${v >= 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(1)}% vs. período anterior`;
  window._dashAtualizado = new Date();
  $('#dash-atualizado').textContent = `Atualizado às ${window._dashAtualizado.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;

  $('#cards-resumo').innerHTML = `
    <div class="card card-resumo kpi-card kpi-receitas">
      <div class="kpi-topo"><span class="kpi-icone" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 17 10 11l4 4 6-8"/><path d="M14 7h6v6"/></svg></span><span class="rotulo">Receitas no período</span></div>
      <div class="valor valor-rec">${BRL(r.receitas)}</div>
      <div class="detalhe ${r.variacaoReceitas >= 0 ? 'pos' : 'neg'}">${pct(r.variacaoReceitas)}</div>
    </div>
    <div class="card card-resumo kpi-card kpi-despesas">
      <div class="kpi-topo"><span class="kpi-icone" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 7h16v13H4z"/><path d="M4 7l2-3h12l2 3M8 12h8"/><path d="m9 16 2 2 4-4"/></svg></span><span class="rotulo">Despesas no período</span></div>
      <div class="valor valor-des">${BRL(r.despesas)}</div>
      <div class="detalhe ${r.variacaoDespesas <= 0 ? 'pos' : 'neg'}">${pct(r.variacaoDespesas)}</div>
    </div>
    <div class="card card-resumo kpi-card kpi-saldo">
      <div class="kpi-topo"><span class="kpi-icone" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3v18M5 7h14M7 7l-4 7h8L7 7Zm10 0-4 7h8l-4-7ZM8 21h8"/></svg></span><span class="rotulo">Saldo do período</span></div>
      <div class="valor">${BRL(r.saldo)}</div>
      <div class="detalhe ${r.saldo >= 0 ? 'pos' : 'neg'}">${r.saldo >= 0 ? 'Saldo positivo' : 'Saldo negativo'}</div>
    </div>
    <div class="card card-resumo dourado kpi-card kpi-pendentes">
      <div class="kpi-topo"><span class="kpi-icone" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span><span class="rotulo">Contas pendentes</span></div>
      <div class="valor">${r.pendentesQtd}</div>
      <div class="detalhe">Total a pagar: ${BRL(r.aPagar)}</div>
    </div>
    <div class="card card-resumo azul kpi-card kpi-rebanho">
      <div class="kpi-topo"><span class="kpi-icone" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 10 2 7m18 3 2-3M5 10c0-2 2-4 7-4s7 2 7 4v6c0 2-2 3-4 3H9c-2 0-4-1-4-3z"/><path d="M8 12h.01M16 12h.01M9 16h6"/></svg></span><span class="rotulo">Rebanho atual</span></div>
      <div class="valor">${window._rebanhoCache == null ? '…' : window._rebanhoCache < 0 ? 'Pendente' : `${window._rebanhoCache} cabeças`}</div>
      <div class="detalhe">${Number(window._rebanhoCache) < 0 ? 'Faça o inventário inicial' : `Vendas no período: ${BRL(window._rebanhoReceita || 0)}`}</div>
    </div>`;

  renderPrevisaoCaixa(previsao);

  $('#lista-pendentes').innerHTML = d.pendentesProximas.length ? d.pendentesProximas.map(t => `
    <div class="linha-item"><div class="info"><strong>${esc(t.descricao)}</strong>
      <small>Pagar · venc. ${fmtData(t.vencimento)}</small></div>
      <span class="valor-${t.tipo === 'despesa' ? 'des' : 'rec'}">${BRL(t.valor)}</span></div>`).join('')
    : '<p>Nenhuma conta pendente. 🎉</p>';

  const serie = [...d.serie12];
  const final = Number(mes) || 12;
  for (let i = 11; i >= 0; i--) {
    const dt = new Date(Date.UTC(Number(ano), final - 1 - i, 1));
    const chave = dt.toISOString().slice(0, 7);
    if (!serie.some(s => s.mes === chave)) serie.push({ mes: chave, tipo: 'receita', total: 0 });
  }
  grafLinha(serie);
  grafCategorias(d.despesasPorCategoria);
  grafSaldo(serie);
}

function renderPrevisaoCaixa(previsao) {
  const saldoInicial = previsao.saldo_inicial;
  $('#previsao-caixa-resumo').innerHTML = `
    <div><span>Saldo registrado até hoje</span><strong>${BRL(previsao.saldo_registrado)}</strong></div>
    <div><span>Entradas previstas</span><strong class="valor-rec">${BRL(previsao.entradas_previstas)}</strong></div>
    <div><span>Saídas previstas</span><strong class="valor-des">${BRL(previsao.saidas_previstas)}</strong></div>
    <div><span>Saldo estimado em 30 dias</span><strong class="${previsao.saldo_projetado < 0 ? 'negativo' : ''}">${BRL(previsao.saldo_projetado)}</strong></div>`;

  const alerta = $('#previsao-caixa-alerta');
  alerta.classList.toggle('negativo', Boolean(previsao.primeiro_dia_negativo));
  alerta.textContent = previsao.primeiro_dia_negativo
    ? previsao.primeiro_dia_negativo === previsao.hoje
      ? 'Atenção: o saldo registrado já está negativo hoje.'
      : `Atenção: o saldo projetado pode ficar negativo a partir de ${fmtData(previsao.primeiro_dia_negativo)}.`
    : 'Nenhum saldo negativo projetado neste período.';

  $('#saldo-inicial-resumo').textContent = saldoInicial.configurado
    ? `Saldo inicial configurado em ${fmtData(saldoInicial.data_base)}`
    : 'Configurar saldo inicial';
  $('#saldo-inicial-valor').value = saldoInicial.configurado ? saldoInicial.valor : '';
  $('#saldo-inicial-data').value = saldoInicial.data_base || previsao.hoje;
  $('#btn-saldo-inicial-limpar').disabled = !saldoInicial.configurado;

  $('#previsao-caixa-semanas').innerHTML = previsao.semanas.map(semana => `
    <div class="previsao-semana">
      <div class="previsao-semana-periodo"><strong>Semana ${semana.numero}</strong><small>${fmtData(semana.inicio)} a ${fmtData(semana.fim)}</small></div>
      <div class="previsao-semana-fluxo"><span>Entradas <strong>${BRL(semana.entradas)}</strong></span><span>Saídas <strong>${BRL(semana.saidas)}</strong></span></div>
      <div class="previsao-semana-saldo ${semana.saldo_acumulado < 0 ? 'negativo' : ''}"><small>Saldo ao final</small><strong>${BRL(semana.saldo_acumulado)}</strong></div>
    </div>`).join('');

  $('#previsao-caixa-detalhes-titulo').textContent = `Ver lançamentos considerados (${previsao.itens.length})`;
  $('#previsao-caixa-itens').innerHTML = previsao.itens.length ? previsao.itens.map(item => `
    <div class="previsao-item">
      <div><strong>${esc(item.descricao)}</strong><small>${item.sem_vencimento ? 'Sem vencimento · ' : item.atrasado ? 'Atrasado · ' : ''}${fmtData(item.data)} · ${esc(item.origem)}</small></div>
      <span class="valor-${item.tipo === 'despesa' ? 'des' : 'rec'}">${item.tipo === 'despesa' ? '−' : '+'} ${BRL(item.valor)}</span>
    </div>`).join('') : '<p>Nenhuma movimentação prevista cadastrada para este período.</p>';
}

$('#form-saldo-inicial').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/saldo-inicial', {
      method: 'PUT',
      body: {
        valor: Number($('#saldo-inicial-valor').value),
        data_base: $('#saldo-inicial-data').value
      }
    });
    toast('Saldo inicial salvo.');
    await carregarDashboard();
  } catch (err) { toast(err.message, true); }
});

$('#btn-saldo-inicial-limpar').addEventListener('click', async () => {
  try {
    await api('/saldo-inicial', { method: 'DELETE' });
    toast('A previsão voltou a usar os lançamentos históricos.');
    await carregarDashboard();
  } catch (err) { toast(err.message, true); }
});

function dadosSerie(serie) {
  const mapa = {};
  for (const s of serie) {
    mapa[s.mes] = mapa[s.mes] || { rec: 0, des: 0 };
    if (s.tipo === 'receita') mapa[s.mes].rec += s.total; else mapa[s.mes].des += s.total;
  }
  const chaves = Object.keys(mapa).sort();
  return { chaves, receitas: chaves.map(k => mapa[k].rec), despesas: chaves.map(k => mapa[k].des), saldos: chaves.map(k => mapa[k].rec - mapa[k].des) };
}
const rotuloMes = k => MESES[parseInt(k.slice(5)) - 1].slice(0, 3) + '/' + k.slice(2, 4);

const opcoesGrafico = (escala = true) => ({
  responsive: true, maintainAspectRatio: false,
  plugins: { legend: { labels: { boxWidth: 14 } } },
  scales: escala ? {
    x: { ticks: { autoSkip: true, maxTicksLimit: 6, minRotation: 0, maxRotation: 0, padding: 6, font: { size: 10 } } },
    y: { ticks: { callback: v => 'R$ ' + v.toLocaleString('pt-BR') } }
  } : {}
});

const opcoesDashboardGrafico = () => ({
  ...opcoesGrafico(),
  interaction: { mode: 'index', intersect: false },
  animation: { duration: 450 },
  plugins: {
    legend: {
      position: 'bottom',
      labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8, padding: 18, color: '#52665a', font: { size: 11, weight: '600' } }
    },
    tooltip: {
      backgroundColor: '#173c2d', titleColor: '#fff', bodyColor: '#e8f0e9',
      borderColor: 'rgba(255,255,255,.14)', borderWidth: 1, padding: 12, cornerRadius: 9,
      callbacks: { label: item => `${item.dataset.label}: ${BRL(item.parsed.y)}` }
    }
  },
  scales: {
    x: {
      grid: { display: false },
      border: { display: false },
      ticks: { autoSkip: true, maxTicksLimit: 6, minRotation: 0, maxRotation: 0, padding: 10, color: '#78867d', font: { size: 10 } }
    },
    y: {
      border: { display: false, dash: [3, 4] },
      grid: { color: 'rgba(39,76,53,.08)' },
      ticks: { color: '#78867d', padding: 8, callback: value => 'R$ ' + Number(value).toLocaleString('pt-BR') }
    }
  }
});

function grafLinha(serie) {
  const { chaves, receitas, despesas } = dadosSerie(serie);
  graficos.linha?.destroy();
  graficos.linha = new Chart($('#graf-linha'), {
    type: 'line',
    data: {
      labels: chaves.map(rotuloMes), datasets: [
        { label: 'Receitas', data: receitas, borderColor: '#276747', backgroundColor: 'rgba(39,103,71,.10)', fill: true, tension: .35, borderWidth: 2.5, pointRadius: 2, pointHoverRadius: 5, pointBackgroundColor: '#fff', pointBorderWidth: 2 },
        { label: 'Despesas', data: despesas, borderColor: '#c2a15c', backgroundColor: 'rgba(194,161,92,.10)', fill: true, tension: .35, borderWidth: 2.5, pointRadius: 2, pointHoverRadius: 5, pointBackgroundColor: '#fff', pointBorderWidth: 2 }]
    },
    options: opcoesDashboardGrafico()
  });
}
function grafCategorias(cats) {
  graficos.cat?.destroy();
  graficos.cat = new Chart($('#graf-categorias'), {
    type: 'doughnut',
    data: { labels: cats.map(c => c.nome), datasets: [{ data: cats.map(c => c.total), backgroundColor: cats.map(c => c.cor || '#888'), borderWidth: 3, borderColor: '#fffefa', borderRadius: 4, spacing: 2 }] },
    options: {
      responsive: true, maintainAspectRatio: false, cutout: '70%',
      plugins: {
        legend: { position: 'bottom', labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8, padding: 14, color: '#52665a', font: { size: 10, weight: '600' } } },
        tooltip: {
          backgroundColor: '#173c2d', titleColor: '#fff', bodyColor: '#e8f0e9',
          borderColor: 'rgba(255,255,255,.14)', borderWidth: 1, padding: 12, cornerRadius: 9,
          callbacks: { label: item => `${item.label}: ${BRL(item.parsed)}` }
        }
      }
    }
  });
}
function grafSaldo(serie) {
  const { chaves, saldos } = dadosSerie(serie);
  graficos.saldo?.destroy();
  graficos.saldo = new Chart($('#graf-saldo'), {
    type: 'bar',
    data: { labels: chaves.map(rotuloMes), datasets: [{ label: 'Saldo', data: saldos, backgroundColor: saldos.map(v => v >= 0 ? '#347451' : '#a85b4b'), borderRadius: 5, borderSkipped: false, maxBarThickness: 26 }] },
    options: opcoesDashboardGrafico()
  });
}

/* ===================== TRANSAÇÕES ===================== */
$('#btn-nova-trans').addEventListener('click', () => abrirModal(null));
$('#btn-dashboard-trans').addEventListener('click', () => abrirModal(null));
let transWizard = null;
const dataHojeLocal = () => {
  const hoje = new Date();
  return `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
};
function iniciarWizardTransacao(valores = {}, tipoFixo = false) {
  transWizard = {
    tipo: valores.tipo || 'receita',
    data: valores.data || dataHojeLocal(),
    categoria_id: valores.categoria_id || '',
    descricao: valores.descricao || '',
    valor: valores.valor != null ? String(valores.valor).replace('.', ',') : '',
    status: valores.status || 'pago',
    vencimento: valores.vencimento || '',
    forma_pagamento: valores.forma_pagamento || 'dinheiro',
    projeto_id: valores.projeto_id || '',
    observacoes: valores.observacoes || '',
    tipoFixo,
    passo: 0
  };
  renderizarPassoTransacao();
  $('#modal-trans-wizard').showModal();
}
function passosTransacao() {
  const passos = [];
  if (!transWizard.tipoFixo) passos.push({
    campo: 'tipo', titulo: 'Qual é o tipo de lançamento?', dica: 'Escolha se o dinheiro entra ou sai da fazenda.',
    tipo: 'select', opcoes: [['receita', '📈 Receita / entrada'], ['despesa', '📉 Despesa / saída']]
  });
  passos.push(
    { campo: 'data', titulo: 'Em que dia aconteceu?', dica: 'Escolha a data da movimentação.', tipo: 'date' },
    { campo: 'descricao', titulo: 'O que aconteceu?', dica: 'Dê um nome curto para identificar este lançamento.', tipo: 'text', placeholder: 'Ex.: Venda de leite' },
    { campo: 'categoria_id', titulo: 'Qual categoria combina?', dica: 'A categoria ajuda a organizar seus relatórios.', tipo: 'select', opcional: true, opcoes: [['', 'Sem categoria'], ...categorias.filter(c => c.tipo === transWizard.tipo).map(c => [String(c.id), c.nome])] },
    { campo: 'valor', titulo: 'Qual foi o valor?', dica: 'Informe o valor em reais.', tipo: 'text', placeholder: 'Ex.: 1.250,00', formato: 'moeda' },
    { campo: 'status', titulo: 'Como está esse lançamento?', dica: 'Você pode registrar algo que já foi pago ou ainda está pendente.', tipo: 'select', opcoes: [['pago', '✅ Pago'], ['pendente', '⏳ Pendente'], ['cancelado', '🚫 Cancelado']] }
  );
  if (transWizard.status === 'pendente') passos.push({
    campo: 'vencimento', titulo: 'Quando vence?', dica: 'Se não houver vencimento, deixe esta data em branco.', tipo: 'date', opcional: true
  });
  passos.push({
    campo: 'forma_pagamento', titulo: 'Como foi pago ou será pago?', dica: 'Escolha a forma de pagamento.', tipo: 'select',
    opcoes: [['dinheiro', '💵 Dinheiro'], ['pix', '📲 PIX'], ['boleto', '🧾 Boleto'], ['cartão', '💳 Cartão'], ['transferência', '🏦 Transferência']]
  });
  if (transWizard.tipo === 'despesa') passos.push({
    campo: 'projeto_id', titulo: 'Quer vincular a um projeto?', dica: 'Esta etapa é opcional.', tipo: 'select', opcional: true,
    opcoes: [['', 'Sem projeto'], ...projetosDisponiveis.map(p => [String(p.id), p.titulo])]
  });
  passos.push({
    campo: 'observacoes', titulo: 'Deseja adicionar uma observação?', dica: 'Opcional: inclua algum detalhe que queira guardar.', tipo: 'text', opcional: true, placeholder: 'Escreva uma observação'
  });
  return passos;
}
function renderizarPassoTransacao() {
  const passos = passosTransacao();
  const final = transWizard.passo >= passos.length;
  const total = passos.length + 1;
  const posicao = Math.min(transWizard.passo + 1, total);
  const campo = $('#trans-wizard-campo');
  $('#trans-wizard-selo').textContent = editandoId ? 'EDITAR LANÇAMENTO · PASSO A PASSO' : 'NOVO LANÇAMENTO · PASSO A PASSO';
  $('#trans-wizard-progresso').style.width = `${posicao / total * 100}%`;
  $('#trans-wizard-voltar').hidden = transWizard.passo === 0;
  $('#trans-wizard-continuar').textContent = final ? 'Salvar lançamento' : 'Continuar';
  if (final) {
    const nomeCategoria = categorias.find(c => String(c.id) === String(transWizard.categoria_id))?.nome || 'Sem categoria';
    const nomeProjeto = projetosDisponiveis.find(p => String(p.id) === String(transWizard.projeto_id))?.titulo;
    $('#trans-wizard-titulo').textContent = 'Tudo certo para salvar?';
    $('#trans-wizard-descricao').textContent = 'Confira o resumo do lançamento antes de confirmar.';
    campo.innerHTML = `<div class="trans-wizard-resumo">
      <span>${transWizard.tipo === 'receita' ? '📈 Entrada' : '📉 Saída'} · ${esc(fmtData(transWizard.data))}</span>
      <strong>${esc(transWizard.descricao)}</strong>
      <b>${esc(BRL(valorBR(transWizard.valor)))}</b>
      <small>${esc(nomeCategoria)} · ${transWizard.status === 'pago' ? 'Pago' : transWizard.status === 'pendente' ? 'Pendente' : 'Cancelado'}</small>
      ${transWizard.vencimento ? `<small>Vencimento: ${esc(fmtData(transWizard.vencimento))}</small>` : ''}
      ${nomeProjeto ? `<small>Projeto: ${esc(nomeProjeto)}</small>` : ''}
      ${transWizard.observacoes ? `<small>${esc(transWizard.observacoes)}</small>` : ''}
    </div>`;
    return;
  }
  const passo = passos[transWizard.passo];
  $('#trans-wizard-titulo').textContent = passo.titulo;
  $('#trans-wizard-descricao').textContent = passo.dica;
  const atual = transWizard[passo.campo] ?? '';
  const rotulo = passo.campo === 'data' ? 'Data' : passo.campo === 'valor' ? 'Valor (R$)' : passo.campo === 'descricao' ? 'Descrição' : passo.campo === 'vencimento' ? 'Data de vencimento' : passo.campo === 'observacoes' ? 'Observação' : 'Selecione uma opção';
  let controle;
  if (passo.tipo === 'select') {
    controle = `<select id="trans-wizard-resposta" aria-label="${esc(passo.titulo)}" ${passo.opcional ? '' : 'required'}>
      ${passo.opcoes.map(([valor, texto]) => `<option value="${esc(valor)}" ${String(valor) === String(atual) ? 'selected' : ''}>${esc(texto)}</option>`).join('')}
    </select>`;
  } else {
    controle = `<input id="trans-wizard-resposta" type="${passo.tipo}" aria-label="${esc(passo.titulo)}"
      ${passo.formato ? `data-num-format="${passo.formato}" inputmode="decimal"` : ''}
      ${passo.opcional ? '' : 'required'} placeholder="${esc(passo.placeholder || '')}" value="${esc(atual)}">`;
  }
  campo.innerHTML = passo.campo === 'categoria_id'
    ? `<div class="trans-wizard-categoria">
        <label class="trans-wizard-label" for="trans-wizard-resposta">${esc(rotulo)}${controle}</label>
        <button type="button" class="trans-wizard-add-categoria" id="trans-wizard-add-categoria">＋ Criar categoria</button>
        <div class="trans-wizard-categoria-form" id="trans-wizard-categoria-form" hidden>
          <label for="trans-wizard-categoria-nome">Nome da nova categoria
            <input id="trans-wizard-categoria-nome" type="text" maxlength="80" placeholder="Ex.: Venda de ovos">
          </label>
          <label for="trans-wizard-categoria-cor">Cor da categoria
            <input id="trans-wizard-categoria-cor" type="color" value="#2e7d32">
          </label>
          <p id="trans-wizard-categoria-erro" class="trans-wizard-categoria-erro" role="alert" hidden></p>
          <div class="trans-wizard-categoria-acoes">
            <button type="button" class="btn" id="trans-wizard-categoria-cancelar">Agora não</button>
            <button type="button" class="btn btn-primario" id="trans-wizard-categoria-salvar">Adicionar categoria</button>
          </div>
        </div>
      </div>`
    : `<label class="trans-wizard-label" for="trans-wizard-resposta">${esc(rotulo)}${controle}</label>`;
  const resposta = $('#trans-wizard-resposta');
  resposta.focus();
  if (passo.formato) aplicarMascaraNumerica(resposta);
  if (passo.campo === 'categoria_id') {
    const painel = $('#trans-wizard-categoria-form');
    $('#trans-wizard-add-categoria').addEventListener('click', () => {
      painel.hidden = false;
      $('#trans-wizard-categoria-nome').focus();
    });
    $('#trans-wizard-categoria-cancelar').addEventListener('click', () => { painel.hidden = true; });
    $('#trans-wizard-categoria-salvar').addEventListener('click', async event => {
      const nome = $('#trans-wizard-categoria-nome').value.trim();
      const erro = $('#trans-wizard-categoria-erro');
      if (!nome) {
        erro.textContent = 'Digite um nome para a categoria.';
        erro.hidden = false;
        $('#trans-wizard-categoria-nome').focus();
        return;
      }
      const botao = event.currentTarget;
      botao.disabled = true;
      erro.hidden = true;
      try {
        const categoria = await api('/planejamento/categorias', {
          method: 'POST',
          body: { nome, tipo: transWizard.tipo, cor: $('#trans-wizard-categoria-cor').value }
        });
        categorias.push(categoria);
        transWizard.categoria_id = String(categoria.id);
        renderizarListaCategorias();
        renderizarPassoTransacao();
      } catch (err) {
        erro.textContent = err.message;
        erro.hidden = false;
      } finally {
        botao.disabled = false;
      }
    });
  }
}
$('#form-trans-wizard').addEventListener('submit', async event => {
  event.preventDefault();
  const passos = passosTransacao();
  if (transWizard.passo < passos.length) {
    const passo = passos[transWizard.passo];
    const resposta = $('#trans-wizard-resposta');
    const valor = resposta.value.trim();
    if (!passo.opcional && !valor) return toast('Preencha esta informação para continuar.', true);
    if (passo.campo === 'descricao' && !valor) return toast('Informe uma descrição para o lançamento.', true);
    if (passo.campo === 'valor' && valorBR(valor) <= 0) return toast('Informe um valor maior que zero.', true);
    transWizard[passo.campo] = valor;
    transWizard.passo++;
    renderizarPassoTransacao();
    return;
  }
  const corpo = {
    tipo: transWizard.tipo, categoria_id: transWizard.categoria_id || null,
    projeto_id: transWizard.tipo === 'despesa' ? transWizard.projeto_id || null : null,
    descricao: transWizard.descricao.trim(), valor: valorBR(transWizard.valor),
    data: transWizard.data, vencimento: transWizard.vencimento || null,
    status: transWizard.status, forma_pagamento: transWizard.forma_pagamento,
    observacoes: transWizard.observacoes.trim() || null
  };
  try {
    await api(editandoId ? '/transacoes/' + editandoId : '/transacoes', { method: editandoId ? 'PUT' : 'POST', body: corpo });
    $('#modal-trans-wizard').close();
    toast(editandoId ? 'Transação atualizada! ✨' : 'Transação registrada! 🎉');
    carregarPagina(paginaAtiva());
  } catch (err) { toast(err.message, true); }
});
$('#trans-wizard-voltar').addEventListener('click', () => {
  if (transWizard?.passo > 0) {
    transWizard.passo--;
    renderizarPassoTransacao();
  }
});
$('#trans-wizard-cancelar').addEventListener('click', () => $('#modal-trans-wizard').close());
['busca-trans', 'filtro-tipo', 'filtro-status', 'filtro-cat-trans'].forEach(id =>
  $('#' + id).addEventListener('input', () => {
    paginaTrans = 1;
    if (id === 'busca-trans') {
      clearTimeout(window._buscaTransTimer);
      window._buscaTransTimer = setTimeout(() => carregarTransacoes().catch(e => toast(e.message, true)), 250);
    } else carregarTransacoes().catch(e => toast(e.message, true));
  }));

async function preencherCategorias() {
  const [listaCategorias, projetos] = await Promise.all([
    api('/planejamento/categorias'),
    api('/planejamento/projetos')
  ]);
  categorias = listaCategorias;
  preencherSelectProjetos(projetos);
  const porTipo = t => categorias.filter(c => c.tipo === t);
  $('#filtro-cat-trans').innerHTML = '<option value="">Todas as categorias</option>' + categorias.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join('');
  $('#rel-cat').innerHTML = '<option value="">Todas as categorias</option>' + categorias.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join('');
  $('#orc-cat').innerHTML = porTipo('despesa').map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join('');
  $('#proj-cat').innerHTML = '<option value="">Sem categoria</option>' + porTipo('despesa').map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join('');
  renderizarListaCategorias();
}

function renderizarListaCategorias() {
  $('#lista-categorias').innerHTML = categorias.length ? categorias.map(c => `<div class="linha-item">
    <span class="pill-cat" style="background:${corSegura(c.cor)}">${esc(c.nome)}</span>
    <span>${c.tipo === 'receita' ? 'Receita' : 'Despesa'}</span>
    <div class="acoes-linha">
      <button type="button" class="btn" title="Editar categoria" aria-label="Editar ${esc(c.nome)}" data-acao="editarCategoria" data-id="${c.id}">Editar</button>
      <button type="button" class="btn btn-perigo" title="Excluir categoria" aria-label="Excluir ${esc(c.nome)}" data-acao="excluirCategoria" data-id="${c.id}">Excluir</button>
    </div>
  </div>`).join('') : '<p>Nenhuma categoria cadastrada.</p>';
}

function preencherSelectProjetos(projetos) {
  projetosDisponiveis = projetos;
}

function cancelarEdicaoCategoria() {
  editandoCategoriaId = null;
  $('#form-categoria').reset();
  $('#categoria-cor').value = '#2e7d32';
  $('#form-categoria button[type="submit"]').textContent = 'Adicionar categoria';
  $('#btn-cancelar-categoria').hidden = true;
}

$('#form-categoria').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const corpo = {
      nome: $('#categoria-nome').value.trim(), tipo: $('#categoria-tipo').value, cor: $('#categoria-cor').value
    };
    if (editandoCategoriaId) {
      await api('/planejamento/categorias/' + editandoCategoriaId, { method: 'PUT', body: corpo });
      cancelarEdicaoCategoria();
      toast('Categoria atualizada.');
    } else {
      await api('/planejamento/categorias', { method: 'POST', body: corpo });
      e.target.reset(); $('#categoria-cor').value = '#2e7d32';
      toast('Categoria adicionada.');
    }
    await preencherCategorias();
  } catch (err) { toast(err.message, true); }
});
$('#btn-cancelar-categoria').addEventListener('click', cancelarEdicaoCategoria);
window.editarCategoria = id => {
  const categoria = categorias.find(c => c.id === id);
  if (!categoria) return toast('Categoria não encontrada.', true);
  editandoCategoriaId = id;
  $('#categoria-nome').value = categoria.nome;
  $('#categoria-tipo').value = categoria.tipo;
  $('#categoria-cor').value = corSegura(categoria.cor);
  $('#form-categoria button[type="submit"]').textContent = 'Salvar alterações';
  $('#btn-cancelar-categoria').hidden = false;
  $('#categoria-nome').focus();
};
window.excluirCategoria = async id => {
  const categoria = categorias.find(c => c.id === id);
  if (!categoria || !await confirmarAcao(
    `A categoria “${categoria.nome}” será excluída. Orçamentos associados também serão removidos; transações e despesas projetadas ficarão sem categoria.`,
    { titulo: 'Excluir categoria', botao: 'Excluir' })) return;
  await api('/planejamento/categorias/' + id, { method: 'DELETE' });
  if (editandoCategoriaId === id) cancelarEdicaoCategoria();
  await preencherCategorias();
  toast('Categoria excluída.');
};

async function carregarTransacoes() {
  const requestId = ++transacoesRequest;
  filtrosTrans = {
    busca: $('#busca-trans').value, tipo: $('#filtro-tipo').value,
    status: $('#filtro-status').value, categoria: $('#filtro-cat-trans').value
  };
  const qs = new URLSearchParams({ pagina: paginaTrans, ...Object.fromEntries(Object.entries(filtrosTrans).filter(([, v]) => v)) });
  const { de, ate } = datasPeriodo(); qs.set('de', de); qs.set('ate', ate);
  const d = await api('/transacoes?' + qs);
  if (requestId !== transacoesRequest) return;
  window._transCache = Object.fromEntries(d.transacoes.map(t => [t.id, t]));
  $('#tabela-trans tbody').innerHTML = d.transacoes.map(linhaTrans).join('') ||
    '<tr><td colspan="7" style="text-align:center;color:#6b7d6f">Nenhuma transação encontrada.</td></tr>';
  $('#transacoes-cards').innerHTML = d.transacoes.length
    ? d.transacoes.map(cartaoTrans).join('')
    : '<p class="transacoes-vazio">Nenhuma transação encontrada.</p>';
  renderPaginacao(d.total, d.pagina, d.porPagina);
}

function linhaTrans(t) {
  const rec = t.tipo === 'receita';
  return `<tr>
    <td>${fmtData(t.data)}</td>
    <td><strong>${esc(t.descricao)}</strong>${t.projeto_titulo ? `<br><small class="transacao-projeto">Projeto: ${esc(t.projeto_titulo)}</small>` : ''}${t.observacoes ? `<br><small style="color:#6b7d6f">${esc(t.observacoes)}</small>` : ''}</td>
    <td><span class="pill-cat" style="background:${corSegura(t.categoria_cor)}">${esc(t.categoria_nome || '—')}</span></td>
    <td>${esc(t.forma_pagamento)}</td>
    <td><span class="tag ${t.status}">${t.status}</span></td>
    <td class="valor-${rec ? 'rec' : 'des'}">${rec ? '+' : '−'} ${BRL(t.valor)}</td>
    <td><div class="acoes-linha">
      <button title="Editar" data-acao="abrirModal" data-id="${t.id}">✏️</button>
      <button title="Duplicar (para lançamentos recorrentes)" data-acao="duplicarTrans" data-id="${t.id}">📋</button>
      <button title="Excluir" data-acao="excluirTrans" data-id="${t.id}">🗑️</button>
    </div></td></tr>`;
}

function cartaoTrans(t) {
  const rec = t.tipo === 'receita';
  const statusLabels = { pago: 'Pago', pendente: 'Pendente', cancelado: 'Cancelado' };
  const statusClasse = ['pago', 'pendente', 'cancelado'].includes(t.status) ? t.status : '';
  const data = String(t.data || '').slice(0, 10);
  return `<article class="transacao-card">
    <div class="transacao-card-topo">
      <time datetime="${esc(data)}">${fmtData(t.data)}</time>
      <span class="tag ${statusClasse}">${esc(statusLabels[t.status] || t.status || '—')}</span>
    </div>
    <h3>${esc(t.descricao)}</h3>
    <strong class="transacao-card-valor valor-${rec ? 'rec' : 'des'}">${rec ? '+' : '−'} ${BRL(t.valor)}</strong>
    <div class="transacao-card-marcadores">
      <span class="transacao-tipo ${rec ? 'entrada' : 'saida'}">${rec ? 'Entrada' : 'Saída'}</span>
      <span class="pill-cat" style="background:${corSegura(t.categoria_cor)}">${esc(t.categoria_nome || '—')}</span>
      ${t.projeto_titulo ? `<span class="transacao-projeto">Projeto: ${esc(t.projeto_titulo)}</span>` : ''}
    </div>
    <dl class="transacao-card-detalhes">
      <div><dt>Forma de pagamento</dt><dd>${esc(t.forma_pagamento || '—')}</dd></div>
      ${t.vencimento ? `<div><dt>Vencimento</dt><dd>${fmtData(t.vencimento)}</dd></div>` : ''}
    </dl>
    ${t.observacoes ? `<details class="transacao-card-observacoes"><summary>Observações</summary><p>${esc(t.observacoes)}</p></details>` : ''}
    <div class="transacao-card-acoes">
      <button type="button" title="Editar" aria-label="Editar ${esc(t.descricao)}" data-acao="abrirModal" data-id="${t.id}">✏️</button>
      <button type="button" title="Duplicar (para lançamentos recorrentes)" aria-label="Duplicar ${esc(t.descricao)}" data-acao="duplicarTrans" data-id="${t.id}">📋</button>
      <button type="button" title="Excluir" aria-label="Excluir ${esc(t.descricao)}" data-acao="excluirTrans" data-id="${t.id}">🗑️</button>
    </div>
  </article>`;
}

function renderPaginacao(total, pag, por) {
  const pags = Math.max(1, Math.ceil(total / por));
  let html = `<span>${total} registro(s)</span>`;
  const paginas = [...new Set([1, ...Array.from({ length: 5 }, (_, i) => pag - 2 + i).filter(i => i >= 1 && i <= pags), pags])].sort((a,b) => a-b);
  for (const i of paginas)
    html += `<button class="${i === pag ? 'ativo' : ''}" data-acao="irPagina" data-id="${i}">${i}</button>`;
  $('#paginacao').innerHTML = html;
}
window.irPagina = p => { paginaTrans = p; carregarTransacoes(); };

function abrirModal(id, opcoes = {}) {
  editandoId = id || null;
  if (!id) {
    iniciarWizardTransacao(opcoes.valores || opcoes, Boolean(opcoes.tipoFixo));
    return;
  }
  const t = window._transCache?.[id];
  if (!t) return;
  iniciarWizardTransacao({
    tipo: t.tipo, categoria_id: t.categoria_id || '', descricao: t.descricao,
    valor: t.valor, data: String(t.data).slice(0, 10),
    vencimento: t.vencimento ? String(t.vencimento).slice(0, 10) : '',
    status: t.status, forma_pagamento: t.forma_pagamento,
    projeto_id: t.projeto_id || '', observacoes: t.observacoes || ''
  });
}
window.abrirModal = abrirModal;
window.registrarCustoProjeto = id => {
  if (!projetosDisponiveis.some(projeto => String(projeto.id) === String(id))) return toast('Projeto não encontrado.', true);
  abrirModal(null, { tipo: 'despesa', projeto_id: String(id), tipoFixo: true });
};

// Importação de planilha de transações (xlsx ou csv)
$$('#btn-importar, #btn-importar-rel').forEach(btn => btn.addEventListener('click', () => {
  $('#form-importar').reset();
  const resultado = $('#imp-resultado'); resultado.hidden = true; resultado.innerHTML = '';
  $('#btn-imp-enviar').disabled = false;
  $('#modal-importar').showModal();
}));
$('#btn-imp-cancelar').addEventListener('click', () => $('#modal-importar').close());
$('#form-importar').addEventListener('submit', async e => {
  e.preventDefault();
  const arquivo = $('#imp-arquivo').files[0];
  if (!arquivo) return;
  const formato = arquivo.name.toLowerCase().endsWith('.xlsx') ? 'xlsx' : 'csv';
  const botao = $('#btn-imp-enviar');
  botao.disabled = true; botao.textContent = 'Importando...';
  try {
    const res = await fetch('/api/importar?formato=' + formato, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: await arquivo.arrayBuffer()
    });
    const dados = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(dados.erro || 'Falha ao importar a planilha.');
    const box = $('#imp-resultado');
    box.hidden = false;
    box.innerHTML = `<strong>✅ ${dados.inseridos} transação(ões) importada(s).</strong>` +
      (dados.ignorados ? `<br><small>${dados.ignorados} linha(s) ignorada(s):</small><ul class="imp-erros">${dados.erros.map(e2 => `<li>${esc(e2)}</li>`).join('')}</ul>` : '');
    toast(dados.inseridos ? `${dados.inseridos} transação(ões) importada(s)!` : 'Nenhuma linha válida na planilha.', !dados.inseridos);
    if (dados.inseridos) {
      await Promise.all([carregarTransacoes(), gerarRelatorio(), carregarArmazenamento()]);
    }
  } catch (err) {
    toast(err.message, true);
  } finally {
    botao.disabled = false; botao.textContent = 'Importar';
  }
});

window.excluirTrans = async id => {
  if (!await confirmarAcao('Esta transação será removida do financeiro.', { titulo: 'Excluir transação', botao: 'Excluir' })) return;
  try { await api('/transacoes/' + id, { method: 'DELETE' }); toast('Transação excluída.'); carregarTransacoes(); }
  catch (err) { toast(err.message, true); }
};

// Duplica uma transação no fluxo guiado, usando a data de hoje.
window.duplicarTrans = id => {
  const t = window._transCache?.[id];
  if (!t) return;
  abrirModal(null, {
    tipo: t.tipo, categoria_id: t.categoria_id || '', descricao: t.descricao,
    valor: t.valor, data: dataHojeLocal(), status: 'pago',
    forma_pagamento: t.forma_pagamento, observacoes: t.observacoes || ''
  });
};

/* ===================== RELATÓRIOS ===================== */
$('#btn-rel-gerar').addEventListener('click', gerarRelatorio);
$('#btn-rel-csv').addEventListener('click', exportarCSV);
$('#rel-cat').addEventListener('change', () => gerarRelatorio().catch(e => toast(e.message, true)));

async function gerarRelatorio() {
  const { mes, ano } = periodoAtual();
  const tipo = $('#rel-tipo').value;
  if (tipo === 'mes' && !mes) throw new Error('Selecione um mês ou escolha relatório anual.');
  const qs = new URLSearchParams({ ano }); if (tipo === 'mes' && mes) qs.set('mes', mes);
  if ($('#rel-cat').value) qs.set('categoria', $('#rel-cat').value);
  const r = await api('/relatorios?' + qs);
  const nomeCat = $('#rel-cat').selectedOptions[0]?.textContent;
  $('#rel-resumo').innerHTML = `
    <div class="card card-resumo"><div class="rotulo">Receitas</div><div class="valor valor-rec">${BRL(r.resumo.receitas)}</div></div>
    <div class="card card-resumo vermelho"><div class="rotulo">Despesas</div><div class="valor valor-des">${BRL(r.resumo.despesas)}</div></div>
    <div class="card card-resumo ${r.resumo.receitas - r.resumo.despesas >= 0 ? 'dourado' : 'vermelho'}"><div class="rotulo">Resultado</div><div class="valor">${BRL(r.resumo.receitas - r.resumo.despesas)}</div></div>`;
  $('#tabela-rel tbody').innerHTML = r.transacoes.map(t => `
    <tr><td>${fmtData(t.data)}</td><td>${esc(t.descricao)}</td><td>${esc(t.categoria || '—')}</td>
    <td>${t.tipo}</td><td class="valor-${t.tipo === 'receita' ? 'rec' : 'des'}">${BRL(t.valor)}</td></tr>`).join('');
  window._relAtual = r;
  graficos.relCat?.destroy();
  const entradas = Object.entries(r.porCategoria);
  graficos.relCat = new Chart($('#graf-rel-cat'), {
    type: 'bar',
    data: {
      labels: entradas.map(([n]) => n), datasets: [
        { label: 'Receitas', data: entradas.map(([, v]) => v.receitas), backgroundColor: '#2e7d32', borderRadius: 6 },
        { label: 'Despesas', data: entradas.map(([, v]) => v.despesas), backgroundColor: '#c0392b', borderRadius: 6 }]
    },
    options: opcoesGrafico()
  });
}

function exportarCSV() {
  if (!window._relAtual) return toast('Gere o relatório primeiro.', true);
  // Exporta exatamente o período e o filtro do relatório gerado (não os controles da tela).
  const { ano, mes } = window._relAtual.periodo || {};
  if (!ano) return toast('Gere o relatório primeiro.', true);
  const qs = new URLSearchParams({ ano, formato: 'csv' });
  if (mes) qs.set('mes', mes);
  if (window._relAtual.filtroCategoria) qs.set('categoria', window._relAtual.filtroCategoria);

  // precisa do header Authorization: busca como blob
  fetch('/api/relatorios?' + qs)
    .then(async r => { if (!r.ok) throw new Error('Falha ao exportar relatório.'); return r.blob(); }).then(b => {
      const url = URL.createObjectURL(b);
      const link = document.createElement('a');
      link.href = url; link.download = `relatorio-${ano}${mes ? '-' + String(mes).padStart(2, '0') : ''}.csv`;
      link.click(); URL.revokeObjectURL(url);
    }).catch(e => toast(e.message, true));
}

$('#btn-rel-excel').addEventListener('click', async () => {
  try {
    const res = await fetch('/api/relatorios/geral.xlsx');
    if (!res.ok) {
      if (res.status === 401) sair();
      const dados = await res.json().catch(() => ({}));
      throw new Error(dados.erro || 'Falha ao baixar o Excel geral.');
    }
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a'); link.href = url;
    link.download = `fazenda-alto-alegre-relatorio-geral-${new Date().toISOString().slice(0, 10)}.xlsx`;
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Excel geral baixado. Guarde o arquivo antes de limpar os dados.');
  } catch (e) { toast(e.message, true); }
});

const modalApagar = $('#modal-apagar-dados');
$('#btn-apagar-dados').addEventListener('click', () => { $('#form-apagar-dados').reset(); modalApagar.showModal(); });
$('#btn-cancelar-apagar').addEventListener('click', () => modalApagar.close());
$('#form-apagar-dados').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const resultado = await api('/dados-financeiros', { method: 'DELETE', body: { confirmacao: $('#confirmacao-apagar').value } });
    modalApagar.close();
    toast(`Dados apagados: ${resultado.removidos.transacoes} movimentações, ${resultado.removidos.orcamentos} orçamentos, ${resultado.removidos.metas} metas, ${resultado.removidos.despesasProjetadas} despesas previstas e ${resultado.removidos.projetos} projetos.`);
    await Promise.all([carregarDashboard(), carregarTransacoes(), carregarPlanejamento(), carregarContas(), carregarResultados(), gerarRelatorio(), carregarArmazenamento()]);
  } catch (err) { toast(err.message, true); }
});

/* ===================== PLANEJAMENTO ===================== */
$$('.sub-abas [data-aba]').forEach(b => b.addEventListener('click', () => {
  $$('.sub-abas [data-aba]').forEach(x => x.classList.remove('ativo')); b.classList.add('ativo');
  $$('#pagina-planejamento .aba').forEach(a => a.classList.remove('ativo'));
  $('#aba-' + b.dataset.aba).classList.add('ativo');
}));

async function carregarPlanejamento() {
  const { ano, mes } = periodoAtual();
  const mesNum = parseInt(mes);
  if (!mesNum) { $('#lista-orcamentos').innerHTML = '<p>Selecione um mês para consultar os orçamentos.</p>'; }
  const [orcs, metas, proj, projetos] = await Promise.all([
    mesNum ? api(`/planejamento/orcamentos?ano=${ano}&mes=${mesNum}`) : Promise.resolve([]),
    api('/planejamento/metas'), api('/planejamento/projetadas'), api('/planejamento/projetos')
  ]);
  preencherSelectProjetos(projetos);

  $('#lista-orcamentos').innerHTML = orcs.length ? orcs.map(o => {
    const p = o.valor_limite ? Math.min(100, (o.gasto / o.valor_limite) * 100) : 0;
    const estourou = o.gasto > o.valor_limite;
    return `<div class="linha-item">
      <div class="info" style="flex:1">
        <strong>${esc(o.categoria_nome)}</strong>
        <small>${BRL(o.gasto)} de ${BRL(o.valor_limite)} ${estourou ? '— ⚠️ limite estourado' : ''}</small>
        <div class="barra-progresso"><div class="${estourou ? 'estourado' : ''}" style="width:${p}%"></div></div>
      </div>
      <button class="btn btn-perigo" data-acao="excluirOrc" data-id="${o.id}">Excluir</button></div>`;
  }).join('') : '<p>' + (mesNum ? 'Nenhum orçamento para este período.' : 'Selecione um mês para consultar os orçamentos.') + '</p>';

  $('#lista-metas').innerHTML = metas.length ? metas.map(m => {
    const p = Math.min(100, (m.valor_atual / m.valor_alvo) * 100);
    return `<div class="linha-item">
      <div class="info" style="flex:1">
        <strong>${m.concluida ? '✅' : '🎯'} ${esc(m.titulo)}</strong>
        <small>${BRL(m.valor_atual)} de ${BRL(m.valor_alvo)} · prazo: ${fmtData(m.prazo)}</small>
        <div class="barra-progresso"><div style="width:${p}%"></div></div>
      </div>
      <div class="acoes-linha">
        <button title="+ valor guardado" data-acao="aportarMeta" data-id="${m.id}">➕</button>
        <button title="Excluir" data-acao="excluirMeta" data-id="${m.id}">🗑️</button></div></div>`;
  }).join('') : '<p>Nenhuma meta cadastrada.</p>';

  $('#lista-projetadas').innerHTML = proj.length ? proj.map(p => `
    <div class="linha-item">
      <div class="info"><strong>${esc(p.descricao)}</strong><small>Previsto: ${fmtData(p.data_prevista)}${p.categoria_nome ? ' · ' + esc(p.categoria_nome) : ''}</small></div>
      <div class="acoes-linha"><span class="valor-des">${BRL(p.valor)}</span>
      <button title="Transformar em despesa" data-acao="realizarProj" data-id="${p.id}">✅</button>
      <button title="Excluir" data-acao="excluirProj" data-id="${p.id}">🗑️</button></div></div>`).join('')
    : '<p>Nenhuma despesa projetada.</p>';

  const etapaProjeto = $('#etapa-projeto');
  const projetoSelecionado = etapaProjeto.value;
  etapaProjeto.innerHTML = projetos.length
    ? projetos.map(p => `<option value="${p.id}">${esc(p.titulo)}</option>`).join('')
    : '<option value="">Crie um projeto antes de adicionar etapas</option>';
  if (projetos.some(p => String(p.id) === projetoSelecionado)) etapaProjeto.value = projetoSelecionado;
  ['etapa-titulo', 'etapa-custo', 'etapa-prazo'].forEach(id => { $('#' + id).disabled = !projetos.length; });
  etapaProjeto.disabled = !projetos.length;
  $('#btn-etapa-projeto').disabled = !projetos.length;
  $('#lista-projetos').innerHTML = projetos.length ? projetos.map(p => {
    const total = Number(p.total_etapas) || 0;
    const concluidas = Number(p.etapas_concluidas) || 0;
    const progresso = total ? Math.round(concluidas / total * 100) : 0;
    const orcamento = Number(p.orcamento_estimado) || 0;
    const realizado = Number(p.gasto_realizado) || 0;
    const pendente = Number(p.gasto_pendente) || 0;
    const comprometido = realizado + pendente;
    const saldoOrcamento = orcamento - comprometido;
    const percentualCusto = orcamento > 0 ? Math.min(100, comprometido / orcamento * 100) : 0;
    const acimaOrcamento = orcamento > 0 && comprometido > orcamento;
    const status = !total ? 'Aguardando etapas' : concluidas === total ? 'Concluído' : concluidas ? 'Em andamento' : 'Não iniciado';
    const etapas = p.etapas.length ? p.etapas.map(etapa => `
      <li class="projeto-etapa">
        <button class="projeto-etapa-status" title="${etapa.concluida ? 'Reabrir etapa' : 'Concluir etapa'}"
          data-acao="alternarEtapaProjeto" data-id="${etapa.id}" data-concluida="${etapa.concluida}">${etapa.concluida ? '✓' : '○'}</button>
        <div class="projeto-etapa-info">
          <strong class="${etapa.concluida ? 'concluida' : ''}">${esc(etapa.titulo)}</strong>
          <small>${etapa.prazo ? 'Prazo: ' + esc(fmtData(etapa.prazo)) : 'Sem prazo'} · Custo previsto: ${BRL(etapa.custo_estimado)}</small>
        </div>
        <button class="projeto-etapa-excluir" title="Excluir etapa" data-acao="excluirEtapaProjeto" data-id="${etapa.id}">🗑️</button>
      </li>`).join('') : '<li class="projeto-etapas-vazio">Nenhuma etapa cadastrada.</li>';
    return `<article class="projeto-fazenda-card">
      <div class="projeto-fazenda-topo">
        <div><h3>${esc(p.titulo)}</h3><span class="projeto-fazenda-status">${status}</span></div>
        <button class="btn btn-perigo" data-acao="excluirProjeto" data-id="${p.id}">Excluir projeto</button>
      </div>
      ${p.descricao ? `<p class="projeto-fazenda-descricao">${esc(p.descricao)}</p>` : ''}
      <div class="projeto-fazenda-resumo">
        <span>Orçamento: <strong>${orcamento ? BRL(orcamento) : 'Não informado'}</strong></span>
        <span>Realizado: <strong>${BRL(realizado)}</strong></span>
        <span>Em aberto: <strong>${BRL(pendente)}</strong></span>
        <span>${orcamento ? 'Disponível após compromissos' : 'Custos previstos nas etapas'}: <strong class="${saldoOrcamento < 0 ? 'negativo' : ''}">${orcamento ? BRL(saldoOrcamento) : BRL(p.custo_etapas)}</strong></span>
        <span>Prazo: <strong>${p.prazo ? esc(fmtData(p.prazo)) : 'Sem prazo'}</strong></span>
        <span>Etapas: <strong>${concluidas}/${total}</strong></span>
        ${orcamento ? `<span>Custos previstos nas etapas: <strong>${BRL(p.custo_etapas)}</strong></span>` : ''}
      </div>
      ${orcamento ? `<small class="projeto-custo-legenda">${acimaOrcamento ? '⚠️ Orçamento comprometido ultrapassado' : 'Orçamento comprometido (realizado + em aberto)'}</small>
        <div class="barra-progresso projeto-fazenda-progresso projeto-orcamento-progresso"><div class="${acimaOrcamento ? 'estourado' : ''}" style="width:${percentualCusto}%"></div></div>` : ''}
      <button type="button" class="btn btn-primario projeto-registrar-custo" data-acao="registrarCustoProjeto" data-id="${p.id}">Registrar despesa neste projeto</button>
      <ul class="projeto-etapas">${etapas}</ul>
    </article>`;
  }).join('') : '<p class="projeto-fazenda-vazio">Ainda não há projetos. Cadastre um plano para organizar objetivos, custos, prazos e etapas da fazenda.</p>';
}

$('#form-projeto').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/planejamento/projetos', {
      method: 'POST', body: {
        titulo: $('#projeto-titulo').value,
        descricao: $('#projeto-descricao').value.trim() || undefined,
        orcamento_estimado: $('#projeto-orcamento').value ? valorBR($('#projeto-orcamento').value) : 0,
        prazo: $('#projeto-prazo').value || null
      }
    });
    e.target.reset(); toast('Projeto criado!'); await carregarPlanejamento();
  } catch (err) { toast(err.message, true); }
});

$('#form-etapa-projeto').addEventListener('submit', async e => {
  e.preventDefault();
  const projetoId = $('#etapa-projeto').value;
  try {
    await api(`/planejamento/projetos/${projetoId}/etapas`, {
      method: 'POST', body: {
        titulo: $('#etapa-titulo').value,
        custo_estimado: $('#etapa-custo').value ? valorBR($('#etapa-custo').value) : 0,
        prazo: $('#etapa-prazo').value || null
      }
    });
    e.target.reset(); $('#etapa-projeto').value = projetoId; toast('Etapa adicionada!'); await carregarPlanejamento();
  } catch (err) { toast(err.message, true); }
});

window.alternarEtapaProjeto = async (id, concluida) => {
  await api('/planejamento/projetos/etapas/' + id, { method: 'PUT', body: { concluida } });
  await carregarPlanejamento();
};
window.excluirEtapaProjeto = async id => {
  if (!await confirmarAcao('A etapa será removida do projeto.', { titulo: 'Excluir etapa', botao: 'Excluir' })) return;
  await api('/planejamento/projetos/etapas/' + id, { method: 'DELETE' }); await carregarPlanejamento();
};
window.excluirProjeto = async id => {
  if (!await confirmarAcao('O projeto e todas as suas etapas serão removidos.', { titulo: 'Excluir projeto', botao: 'Excluir' })) return;
  await api('/planejamento/projetos/' + id, { method: 'DELETE' }); await carregarPlanejamento();
};

$('#btn-orc-salvar').addEventListener('click', async () => {
  const { ano, mes } = periodoAtual();
  if (!mes) return toast('Selecione um mês para salvar o orçamento.', true);
  try {
    await api('/planejamento/orcamentos', {
      method: 'POST', body: {
        categoria_id: $('#orc-cat').value, ano: parseInt(ano), mes: parseInt(mes) || new Date().getMonth() + 1,
        valor_limite: valorBR($('#orc-valor').value)
      }
    });
    $('#orc-valor').value = ''; toast('Orçamento salvo!'); carregarPlanejamento();
  } catch (err) { toast(err.message, true); }
});
window.excluirOrc = async id => {
  if (!await confirmarAcao('O orçamento será removido.', { titulo: 'Excluir orçamento', botao: 'Excluir' })) return;
  await api('/planejamento/orcamentos/' + id, { method: 'DELETE' }); carregarPlanejamento();
};

$('#form-meta').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/planejamento/metas', {
      method: 'POST', body: {
        titulo: $('#meta-titulo').value, valor_alvo: valorBR($('#meta-alvo').value),
        valor_atual: valorBR($('#meta-atual').value), prazo: $('#meta-prazo').value || null
      }
    });
    e.target.reset(); toast('Meta criada!'); carregarPlanejamento();
  } catch (err) { toast(err.message, true); }
});
window.aportarMeta = async id => {
  const v = await solicitarValor({ titulo: 'Adicionar aporte', descricao: 'Informe quanto deseja guardar nesta meta.' });
  if (v == null) return;
  const aporte = valorBR(v);
  if (!Number.isFinite(aporte) || aporte <= 0) return toast('Informe um valor válido para o aporte.', true);
  try {
    await api('/planejamento/metas/' + id + '/aportar', { method: 'POST', body: { valor: aporte } });
    toast('Aporte registrado!'); carregarPlanejamento();
  } catch (err) { toast(err.message, true); }
};
window.excluirMeta = async id => {
  if (!await confirmarAcao('A meta será removida do planejamento.', { titulo: 'Excluir meta', botao: 'Excluir' })) return;
  await api('/planejamento/metas/' + id, { method: 'DELETE' }); carregarPlanejamento();
};

$('#form-proj').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/planejamento/projetadas', {
      method: 'POST', body: {
        descricao: $('#proj-desc').value, valor: valorBR($('#proj-valor').value),
        data_prevista: $('#proj-data').value, categoria_id: $('#proj-cat').value || null
      }
    });
    e.target.reset(); toast('Despesa projetada adicionada!'); carregarPlanejamento();
  } catch (err) { toast(err.message, true); }
});
window.excluirProj = async id => {
  if (!await confirmarAcao('A despesa projetada será removida.', { titulo: 'Excluir projeção', botao: 'Excluir' })) return;
  await api('/planejamento/projetadas/' + id, { method: 'DELETE' }); carregarPlanejamento();
};
window.realizarProj = async id => {
  const proj = await api('/planejamento/projetadas');
  const p = proj.find(x => x.id === id);
  if (!p || !await confirmarAcao('A projeção será lançada como despesa nos relatórios.', { titulo: 'Registrar despesa', botao: 'Registrar', perigo: false })) return;
  await api('/planejamento/projetadas/' + id + '/realizar', { method: 'POST' });
  toast('Despesa registrada!'); carregarPlanejamento();
};

/* ===================== ARMAZENAMENTO ===================== */
async function carregarArmazenamento() {
  try {
    const d = await api('/armazenamento');
    const pct = Math.min(100, d.percentual);
    const fill = $('#barra-armaz-fill');
    fill.style.width = Math.max(pct, 2) + '%'; // mínimo visível de 2%
    fill.className = 'barra-armaz-fill ' + (pct >= 90 ? 'critico' : pct >= 70 ? 'atencao' : '');
    $('#armaz-texto').textContent = `${String(d.usado_mb).replace('.', ',')} MB usados de ${d.limite_mb} MB (${String(d.percentual).replace('.', ',')}%)`;
    $('#armaz-tabelas').innerHTML = d.tabelas && d.tabelas.length
      ? d.tabelas.filter(t => t.registros > 0).map(t =>
          `<span class="pill-cat" style="background:#ecefe8;color:#1b4332">${esc(t.nome)}: ${t.registros} reg. · ${String(t.mb).replace('.', ',')} MB</span>`).join(' ')
      : '';
  } catch (e) { $('#armaz-texto').textContent = 'Não foi possível consultar o armazenamento.'; }
}
setInterval(() => { if (paginaAtiva() === 'relatorios') carregarArmazenamento(); }, 60000);

/* ===================== GADO & REBANHO ===================== */
let tipoMovGado = 'venda'; // entrada | venda | saida
let especieMovGado = 'bovino'; // bovino | ovino

$$('#pagina-gado [data-gado]').forEach(b => b.addEventListener('click', () => {
  $$('#pagina-gado [data-gado]').forEach(x => x.classList.remove('ativo')); b.classList.add('ativo');
  $$('#pagina-gado .aba').forEach(a => a.classList.remove('ativo'));
  $(`#aba-${b.dataset.gado}`).classList.add('ativo');
  if (b.dataset.gado === 'relatorio') renderRelatorioGado();
}));

const ESPECIE_NOMES = { bovino: 'gado', ovino: 'ovelhas' };
function preencherCategoriaPorEspecie(especie, selecionada) {
  const CATEG_POR_ESPECIE = {
    bovino: [['nao_informada', 'Não informada'], ['bezerro', 'Bezerro'], ['bezerra', 'Bezerra'], ['novilha', 'Novilha'], ['vaca_leiteira', 'Vaca leiteira'], ['vaca_seca', 'Vaca seca'], ['touro', 'Touro'], ['boi', 'Boi'], ['outros', 'Outros']],
    ovino: [['nao_informada', 'Não informada'], ['cordeiro', 'Cordeiro'], ['borrego', 'Borrego'], ['ovelha', 'Ovelha'], ['carneiro', 'Carneiro'], ['outros', 'Outros']]
  };
  const sel = $('#gado-categoria');
  sel.innerHTML = CATEG_POR_ESPECIE[especie].map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
  sel.value = CATEG_POR_ESPECIE[especie].some(([v]) => v === selecionada) ? selecionada : 'nao_informada';
}
function abrirMovGado(tipo, opcoes = {}) {
  tipoMovGado = tipo;
  especieMovGado = opcoes.especie || especieMovGado || 'bovino';
  $('#form-gado').reset();
  $('#gado-especie').value = especieMovGado;
  preencherCategoriaPorEspecie(especieMovGado, $('#gado-categoria').value);
  $('#gado-data').value = new Date().toISOString().slice(0, 10);
  const semCompra = tipo === 'entrada' && opcoes.semCompra === true;
  const esp = ESPECIE_NOMES[especieMovGado];
  const titulos = {
    entrada: `➕ Entrada de ${esp} (compra ou inventário inicial)`,
    venda: `➖ Venda de ${esp}`,
    saida: `⚠️ Saída de ${esp} (morte, consumo, transferência)`
  };
  $('#gado-modal-titulo').textContent = semCompra ? `➕ Adicionar ${esp} sem compra` : titulos[tipo];
  $('#gado-desc').placeholder = semCompra
    ? 'Ex.: Nascimento, inventário inicial ou transferência recebida'
    : especieMovGado === 'ovino' ? 'Ex.: Compra de 20 ovelhas do Sr. João' : 'Ex.: Compra de 20 bois magros do Sr. João';
  if (opcoes.localId) $('#gado-local').value = String(opcoes.localId);
  // venda exige valor; entrada pode ter custo opcional; saída não tem valor
  $('#lbl-gado-valor').style.display = tipo === 'saida' || semCompra ? 'none' : '';
  $('#gado-valor').required = tipo === 'venda';
  $('#lbl-gado-parceiro span').textContent = semCompra ? 'Origem (opcional)' : tipo === 'entrada' ? 'Vendedor/fornecedor' : 'Comprador';
  $('#lbl-gado-forma').style.display = tipo === 'saida' || semCompra ? 'none' : '';
  $('#btn-salvar-gado').textContent = semCompra ? 'Adicionar ao rebanho' : 'Salvar';
  $('#modal-gado').showModal();
}
$('#btn-entrada-gado').addEventListener('click', () => abrirMovGado('entrada'));
$('#btn-venda-gado').addEventListener('click', () => abrirMovGado('venda'));
$('#btn-saida-gado').addEventListener('click', () => abrirMovGado('saida'));
$('#btn-entrada-ovino').addEventListener('click', () => abrirMovGado('entrada', { especie: 'ovino' }));
$('#btn-venda-ovino').addEventListener('click', () => abrirMovGado('venda', { especie: 'ovino' }));
$('#btn-saida-ovino').addEventListener('click', () => abrirMovGado('saida', { especie: 'ovino' }));
$('#btn-sem-compra-gado').addEventListener('click', () => abrirMovGado('entrada', { semCompra: true }));
$('#btn-sem-compra-ovino').addEventListener('click', () => abrirMovGado('entrada', { semCompra: true, especie: 'ovino' }));
$('#gado-especie').addEventListener('change', () => {
  especieMovGado = $('#gado-especie').value;
  preencherCategoriaPorEspecie(especieMovGado);
  const esp = ESPECIE_NOMES[especieMovGado];
  const titulos = {
    entrada: `➕ Entrada de ${esp} (compra ou inventário inicial)`,
    venda: `➖ Venda de ${esp}`,
    saida: `⚠️ Saída de ${esp} (morte, consumo, transferência)`
  };
  $('#gado-modal-titulo').textContent = titulos[tipoMovGado];
});
$('#btn-cancelar-gado').addEventListener('click', () => $('#modal-gado').close());

// ---------- Locais (fazendas/currais) ----------
$('#btn-novo-local').addEventListener('click', () => { $('#form-local').reset(); $('#modal-local').showModal(); });
$('#btn-cancelar-local').addEventListener('click', () => $('#modal-local').close());
$('#form-local').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/gado/locais', { method: 'POST', body: { nome: $('#local-nome').value, tipo: $('#local-tipo').value } });
    $('#modal-local').close(); toast('Local cadastrado!'); carregarGado();
  } catch (err) { toast(err.message, true); }
});
window.excluirLocal = async id => {
  if (!await confirmarAcao('Os movimentos permanecem, mas ficarão sem local associado.', { titulo: 'Excluir local', botao: 'Excluir' })) return;
  try { await api('/gado/locais/' + id, { method: 'DELETE' }); toast('Local excluído.'); carregarGado(); }
  catch (err) { toast(err.message, true); }
};
window.adicionarGadoLocal = id => abrirMovGado('entrada', { localId: id, semCompra: true });
function abrirModalLocalRebanho(card) {
  const id = Number(card.dataset.localId);
  const cabecas = Number(card.dataset.cabecas) || 0;
  $('#modal-local-rebanho-titulo').textContent = card.querySelector('.local-identidade strong').textContent;
  $('#modal-local-rebanho-tipo').textContent = card.querySelector('.local-identidade span').textContent;
  $('#modal-local-rebanho-total').textContent = `${cabecas.toLocaleString('pt-BR')} ${cabecas === 1 ? 'cabeça' : 'cabeças'}`;
  $('#modal-local-rebanho-cena').innerHTML = card.querySelector('.pasto-cena').innerHTML;
  $('#btn-adicionar-gado-modal').dataset.localId = String(id);
  try { $('#modal-local-rebanho').showModal(); }
  catch (err) { toast(err.message || 'Não foi possível abrir este local.', true); }
}
$('#btn-fechar-modal-local-rebanho').addEventListener('click', () => $('#modal-local-rebanho').close());
$('#btn-adicionar-gado-modal').addEventListener('click', () => {
  const id = Number($('#btn-adicionar-gado-modal').dataset.localId);
  $('#modal-local-rebanho').close();
  window.adicionarGadoLocal(id);
});

$('#form-gado').addEventListener('submit', async e => {
  e.preventDefault();
  chaveOperacaoGado ||= crypto.randomUUID();
  sessionStorage.setItem('chaveOperacaoGado', chaveOperacaoGado);
  try {
    await api('/gado', { method: 'POST', headers: { 'Idempotency-Key': chaveOperacaoGado }, body: {
      tipo: tipoMovGado, especie: especieMovGado, descricao: $('#gado-desc').value, quantidade: valorBR($('#gado-qtd').value),
      sexo: $('#gado-sexo').value, categoria: $('#gado-categoria').value,
      peso_medio_arrobas: $('#gado-peso').value ? valorBR($('#gado-peso').value) : null, valor: valorBR($('#gado-valor').value),
      data: $('#gado-data').value, parceiro: $('#gado-parceiro').value.trim() || null,
      forma_pagamento: $('#gado-forma').value, observacoes: $('#gado-obs').value || null,
      local_id: $('#gado-local').value || null
    } });
    chaveOperacaoGado = null;
    sessionStorage.removeItem('chaveOperacaoGado');
    $('#modal-gado').close();
    toast(tipoMovGado === 'entrada' ? 'Gado adicionado ao rebanho!' : tipoMovGado === 'venda' ? 'Venda registrada! Receita lançada nos relatórios.' : 'Saída registrada.');
    carregarGado();
  } catch (err) { toast(err.message, true); }
});

window.excluirMovGado = async id => {
  if (!await confirmarAcao('O movimento e a transação financeira vinculada, se houver, serão removidos.', { titulo: 'Excluir movimento', botao: 'Excluir' })) return;
  try { await api('/gado/' + id, { method: 'DELETE' }); toast('Movimento excluído.'); carregarGado(); }
  catch (err) { toast(err.message, true); }
};

async function carregarGado() {
  const d = await api('/gado');
  const r = d.rebanho;
  window._rebanhoCache = r.cabecas; window._rebanhoReceita = r.vendas_valor; // mantém o dashboard sincronizado
  window._movGadoCache = d.movimentos; // alimenta o relatório sem nova consulta
  window._locaisCache = d.locais || [];
  $('#gado-resumo').innerHTML = `
    <div class="card card-resumo"><div class="rotulo">🐮 Rebanho atual</div><div class="valor">${r.cabecas < 0 ? 'Pendente' : `${r.cabecas} cabeças`}</div><div class="detalhe">${r.cabecas < 0 ? 'Faça o inventário inicial para informar o total real.' : 'Entradas menos vendas e saídas'}</div></div>
    <div class="card card-resumo dourado"><div class="rotulo">➕ Entradas (total)</div><div class="valor">${r.entradas}</div></div>
    <div class="card card-resumo vermelho"><div class="rotulo">➖ Saídas (total)</div><div class="valor">${r.saidas}</div></div>
    <div class="card card-resumo azul"><div class="rotulo">💰 Receita com vendas</div><div class="valor valor-rec">${BRL(r.vendas_valor)}</div></div>`;
  // lista de fazendas/currais com quantidade de cabeças
  const pl = d.por_local || [];
  const vacaSvg = '<svg viewBox="0 0 64 48" aria-hidden="true"><path d="M10 15 6 8l12 3m30 4 8-7 1 13" fill="#f8f5e8" stroke="#3b493d" stroke-width="2" stroke-linejoin="round"/><path d="M13 15q2-6 10-6h20q8 0 10 8l-2 13H15z" fill="#fffdf4" stroke="#3b493d" stroke-width="2"/><path d="M22 11q4 0 7 7-3 5-10 3l-4-4zm21 1q-5 1-6 7 5 4 11 0l2-4z" fill="#725a45"/><path d="M46 18q9-4 13 3l-2 11-10 2-6-7z" fill="#fffdf4" stroke="#3b493d" stroke-width="2"/><ellipse cx="55" cy="29" rx="5" ry="3" fill="#dfa697"/><circle cx="52" cy="22" r="1.5" fill="#26372e"/><path d="M20 29v12m8-11v11m14-11v11m7-10v9" stroke="#3b493d" stroke-width="3" stroke-linecap="round"/><path d="M13 17Q5 19 8 27" fill="none" stroke="#3b493d" stroke-width="2" stroke-linecap="round"/></svg>';
  $('#lista-locais-rebanho').innerHTML = pl.length ? pl.map(l => {
    const cabecas = Number(l.cabecas) || 0;
    const visiveis = Math.min(Math.max(Math.trunc(cabecas), 0), 10);
    const restantes = Math.max(Math.trunc(cabecas) - visiveis, 0);
    return `
    <article class="local-pasto" data-local-id="${l.id}" data-cabecas="${cabecas}">
      <div class="local-pasto-abrir" role="button" tabindex="0" aria-label="Abrir ${esc(l.nome)}, ${cabecas} ${cabecas === 1 ? 'cabeça' : 'cabeças'}">
        <header class="local-pasto-cabecalho"><div class="local-identidade"><strong>${esc(l.nome)}</strong><span>${esc(l.tipo)}</span></div>
          <div class="local-contagem"><b>${cabecas.toLocaleString('pt-BR')}</b><span>${cabecas === 1 ? 'cabeça' : 'cabeças'}</span></div>
        </header>
        <div class="pasto-cena" role="img" aria-label="${cabecas} ${cabecas === 1 ? 'cabeça' : 'cabeças'} em ${esc(l.nome)}">
          <div class="pasto-sol"></div><div class="pasto-morro"></div><div class="pasto-cerca"></div>
          ${visiveis ? `<div class="pasto-vacas">${vacaSvg.repeat(visiveis)}${restantes ? `<span class="pasto-mais">+${restantes}</span>` : ''}</div>` : '<span class="pasto-vazio">Pasto vazio</span>'}
          <div class="pasto-grama"></div>
        </div>
      </div>
      <footer class="local-pasto-acoes">${cabecas < 0 ? '<span class="local-alerta">Saldo negativo · revise as movimentações</span>' : '<span class="local-legenda">Rebanho neste local</span>'}
        <div class="local-botoes"><button type="button" class="btn btn-local-adicionar" data-acao="adicionarGadoLocal" data-id="${l.id}">+ Adicionar gado</button>
        <button type="button" class="btn btn-perigo" data-acao="excluirLocal" data-id="${l.id}">Excluir</button></div></footer>
    </article>`;
  }).join('')
    : '<p>Nenhum local cadastrado. Clique em “📍 Novo local” para criar fazendas e currais.</p>';
  $$('#lista-locais-rebanho .local-pasto-abrir').forEach(area => {
    const card = area.closest('.local-pasto');
    card.addEventListener('click', event => {
      if (!event.target.closest('button')) abrirModalLocalRebanho(card);
    });
    area.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); abrirModalLocalRebanho(card); }
    });
  });
  $$('#lista-locais-rebanho [data-acao="adicionarGadoLocal"]').forEach(button => {
    button.addEventListener('click', () => {
      try { window.adicionarGadoLocal(Number(button.dataset.id)); }
      catch (err) { toast(err.message || 'Não foi possível abrir o formulário.', true); }
    });
  });
  // atualiza selects de local (modal gado + silagem)
  const opts = '<option value="">— sem local —</option>' + pl.map(l => `<option value="${l.id}">${esc(l.nome)}</option>`).join('');
  for (const sel of [$('#gado-local'), $('#sil-local'), $('#plantio-local')]) { const v = sel.value; sel.innerHTML = opts; sel.value = v; }
  const TAGS = { entrada: '<span class="tag pago">entrada</span>', venda: '<span class="tag atrasada">venda</span>', saida: '<span class="tag cancelado">saída</span>' };
  renderResumoEspecies(d);
  renderAbaOvinos(d);
  // filtros do histórico (tipo, espécie e ano)
  const fTipo = $('#filtro-tipo-gado').value, fAno = $('#filtro-ano-gado').value, fEsp = $('#filtro-especie-gado').value;
  const anosDisp = [...new Set(d.movimentos.map(m => m.data.slice(0, 4)))].sort().reverse();
  if ($('#filtro-ano-gado').options.length !== anosDisp.length + 1) {
    $('#filtro-ano-gado').innerHTML = '<option value="">Todos os anos</option>' + anosDisp.map(a => `<option value="${a}">${a}</option>`).join('');
  }
  const visiveis = d.movimentos.filter(m => (!fTipo || m.tipo === fTipo) && (!fAno || m.data.startsWith(fAno)) &&
    (!fEsp || (m.especie || 'bovino') === fEsp));
  $('#tabela-gado tbody').innerHTML = visiveis.length ? visiveis.map(g => `
    <tr><td>${fmtData(g.data)}</td><td>${TAGS[g.tipo]}</td><td><strong>${esc(g.descricao)}</strong>${g.observacoes ? `<small><br>${esc(g.observacoes)}</small>` : ''}</td>
    <td>${g.quantidade}</td><td>${g.peso_medio_arrobas ? Number(g.peso_medio_arrobas).toFixed(1) : '—'}</td>
    <td>${esc(g.parceiro || '—')}</td>
    <td>${esc(g.local_nome || '—')}</td>
    <td class="valor-${g.valor > 0 ? (g.tipo === 'venda' ? 'rec' : 'des') : ''}">${g.valor > 0 ? BRL(g.valor) : '—'}</td>
    <td><button class="btn btn-perigo" data-acao="excluirMovGado" data-id="${g.id}">Excluir</button></td></tr>`).join('')
    : '<tr><td colspan="9">Nenhum movimento encontrado com esses filtros.</td></tr>';
}

$('#filtro-tipo-gado').addEventListener('change', () => carregarGado().catch(e => toast(e.message, true)));
$('#filtro-especie-gado').addEventListener('change', () => carregarGado().catch(e => toast(e.message, true)));
$('#filtro-ano-gado').addEventListener('change', () => carregarGado().catch(e => toast(e.message, true)));

function renderResumoEspecies(d) {
  const el = $('#card-resumo-especies');
  if (!el) return;
  const porEspecie = d.por_especie || { bovino: 0, ovino: 0 };
  const bovino = Number(porEspecie.bovino) || 0, ovino = Number(porEspecie.ovino) || 0;
  el.innerHTML = `<h3>🐑 Ovinos e 🐄 bovinos</h3><p>
    <strong>🐄 Bovinos:</strong> ${bovino.toLocaleString('pt-BR')} ${bovino === 1 ? 'cabeça' : 'cabeças'} ·
    <strong>🐑 Ovinos:</strong> ${ovino.toLocaleString('pt-BR')} ${ovino === 1 ? 'cabeça' : 'cabeças'}
    — registros antigos (antes desta atualização) contam como bovinos.</p>`;
}
function renderAbaOvinos(d) {
  const resumo = $('#ovinos-resumo');
  if (resumo) {
    const ovino = Number((d.por_especie || {}).ovino) || 0;
    const movsOv = d.movimentos.filter(m => (m.especie || 'bovino') === 'ovino');
    const entradas = movsOv.filter(m => m.tipo === 'entrada').reduce((a, m) => a + m.quantidade, 0);
    const vendas = movsOv.filter(m => m.tipo === 'venda').reduce((a, m) => a + m.quantidade, 0);
    const receita = movsOv.filter(m => m.tipo === 'venda').reduce((a, m) => a + Number(m.valor), 0);
    resumo.innerHTML = `
      <div class="card card-resumo"><div class="rotulo">🐑 Rebanho ovino atual</div><div class="valor">${ovino < 0 ? 'Pendente' : `${ovino} ${ovino === 1 ? 'cabeça' : 'cabeças'}`}</div><div class="detalhe">Entradas menos vendas e saídas</div></div>
      <div class="card card-resumo dourado"><div class="rotulo">➕ Entradas (total)</div><div class="valor">${entradas}</div></div>
      <div class="card card-resumo azul"><div class="rotulo">💰 Receita com vendas</div><div class="valor valor-rec">${BRL(receita)}</div></div>
      <div class="card card-resumo vermelho"><div class="rotulo">➖ Vendidas</div><div class="valor">${vendas}</div></div>`;
  }
  const corpo = $('#tabela-ovinos tbody');
  if (!corpo) return;
  const TAGS = { entrada: '<span class="tag pago">entrada</span>', venda: '<span class="tag atrasada">venda</span>', saida: '<span class="tag cancelado">saída</span>' };
  const movs = (d.movimentos || []).filter(m => (m.especie || 'bovino') === 'ovino');
  corpo.innerHTML = movs.length ? movs.map(g => `
    <tr><td>${fmtData(g.data)}</td><td>${TAGS[g.tipo]}</td><td><strong>${esc(g.descricao)}</strong>${g.observacoes ? `<small><br>${esc(g.observacoes)}</small>` : ''}</td>
    <td>${g.quantidade}</td><td>${g.peso_medio_arrobas ? Number(g.peso_medio_arrobas).toFixed(1) : '—'}</td>
    <td>${esc(g.parceiro || '—')}</td><td>${esc(g.local_nome || '—')}</td>
    <td class="valor-${g.valor > 0 ? (g.tipo === 'venda' ? 'rec' : 'des') : ''}">${g.valor > 0 ? BRL(g.valor) : '—'}</td>
    <td><button class="btn btn-perigo" data-acao="excluirMovGado" data-id="${g.id}">Excluir</button></td></tr>`).join('')
    : '<tr><td colspan="9">Nenhum movimento de ovinos registrado.</td></tr>';
}
// ---------- Relatório do rebanho: calculado no navegador com os dados já carregados ----------
$('#rel-gado-ano').addEventListener('change', renderRelatorioGado);

function renderRelatorioGado() {
  const movs = window._movGadoCache || [];
  const sel = $('#rel-gado-ano');
  const anos = [...new Set(movs.map(m => m.data.slice(0, 4)))].sort().reverse();
  if (sel.options.length !== anos.length + 1) sel.innerHTML = '<option value="">Todos os anos</option>' + anos.map(a => `<option value="${a}">${a}</option>`).join('');
  const anoSel = sel.value;
  const filtrados = movs.filter(m => !anoSel || m.data.startsWith(anoSel));
  const resumo = { entradas: 0, entradas_valor: 0, vendas_qtd: 0, vendas_valor: 0, saidas: 0, media_peso: null };
  const pesos = [];
  const porMes = new Map();
  for (const m of filtrados) {
    const mes = m.data.slice(0, 7);
    const linha = porMes.get(mes) || { entradas: 0, vendas: 0, saidas: 0 };
    if (m.tipo === 'entrada') { resumo.entradas += m.quantidade; resumo.entradas_valor += Number(m.valor); linha.entradas += m.quantidade; if (m.peso_medio_arrobas) pesos.push(Number(m.peso_medio_arrobas)); }
    else if (m.tipo === 'venda') { resumo.vendas_qtd += m.quantidade; resumo.vendas_valor += Number(m.valor); linha.vendas += m.quantidade; if (m.peso_medio_arrobas) pesos.push(Number(m.peso_medio_arrobas)); }
    else { resumo.saidas += m.quantidade; linha.saidas += m.quantidade; }
    porMes.set(mes, linha);
  }
  resumo.media_peso = pesos.length ? (pesos.reduce((a, b) => a + b, 0) / pesos.length).toFixed(1) : null;
  $('#rel-gado-resumo').innerHTML = `
    <div class="card card-resumo dourado"><div class="rotulo">➕ Cabeças que entraram</div><div class="valor">${resumo.entradas}</div><div class="detalhe">Investido: ${BRL(resumo.entradas_valor)}</div></div>
    <div class="card card-resumo"><div class="rotulo">➖ Vendidas</div><div class="valor">${resumo.vendas_qtd}</div><div class="detalhe">Receita: ${BRL(resumo.vendas_valor)}</div></div>
    <div class="card card-resumo vermelho"><div class="rotulo">⚠️ Outras saídas</div><div class="valor">${resumo.saidas}</div><div class="detalhe">Mortes/consumo</div></div>
    <div class="card card-resumo azul"><div class="rotulo">⚖️ Peso médio</div><div class="valor">${resumo.media_peso ? resumo.media_peso + ' @' : '—'}</div><div class="detalhe">Das entradas e vendas</div></div>`;
  // gráfico mensal: barras lado a lado (entradas positivas, saídas negativas)
  const chaves = [...porMes.keys()].sort();
  graficos.gadoMensal?.destroy();
  graficos.gadoMensal = new Chart($('#graf-gado-mensal'), {
    type: 'bar',
    data: { labels: chaves.map(rotuloMes), datasets: [
      { label: 'Entradas', data: chaves.map(k => porMes.get(k).entradas), backgroundColor: '#2e7d32', borderRadius: 4 },
      { label: 'Vendas', data: chaves.map(k => -porMes.get(k).vendas), backgroundColor: '#c0392b', borderRadius: 4 },
      { label: 'Saídas', data: chaves.map(k => -porMes.get(k).saidas), backgroundColor: '#f2b705', borderRadius: 4 }
    ] },
    options: { responsive: true, maintainAspectRatio: false,
      scales: { y: { beginAtZero: true, ticks: { callback: v => Math.round(v) }, title: { display: true, text: 'Cabeças' } } },
      plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${Math.abs(c.raw)} cabeças` } } } }
  });
}

/* ===================== SILAGEM ===================== */
const SIL_TAGS = { colheita: '<span class="tag pago">colheita</span>', producao: '<span class="tag pago">produção</span>', uso: '<span class="tag atrasada">uso</span>', perda: '<span class="tag cancelado">perda</span>', plantio: '<span class="tag pago">plantio</span>' };
const UNIDADES_PLANTIO = { hectares: 'ha', kg: 'kg', sacos: 'sacos', mudas: 'mudas', metros: 'm' };

async function carregarSilagem() {
  const d = await api('/silagem');
  const r = d.resumo;
  $('#silagem-minimo-kg').value = d.configuracao.estoque_minimo_kg;
  const fmtT = v => `${v.toFixed(2).replace('.', ',')} t`;
  $('#silagem-resumo').innerHTML = `
    <div class="card card-resumo ${r.estoque_baixo ? 'vermelho' : ''}"><div class="rotulo">🌾 Silagem em estoque</div><div class="valor">${fmtT(r.estoque_t)}</div><div class="detalhe">${r.estoque_kg.toLocaleString('pt-BR')} kg${d.configuracao.alerta_ativo ? ` · mínimo ${r.estoque_minimo_kg.toLocaleString('pt-BR')} kg` : ''}${r.estoque_baixo ? ' · estoque baixo' : ''}</div></div>
    <div class="card card-resumo dourado"><div class="rotulo">📦 Sacos em estoque</div><div class="valor">${r.sacos_estoque.toLocaleString('pt-BR')}</div><div class="detalhe">${r.sacos_produzidos.toLocaleString('pt-BR')} produzidos · ${r.sacos_usados.toLocaleString('pt-BR')} usados</div></div>
    <div class="card card-resumo azul"><div class="rotulo">🐄 Total produzido</div><div class="valor">${fmtT(r.produzido_t)}</div><div class="detalhe">Usado: ${fmtT(r.usado_t)}</div></div>
    <div class="card card-resumo vermelho"><div class="rotulo">⚠️ Perdas & custo</div><div class="valor">${fmtT(r.perdido_t)}</div><div class="detalhe">Custo total: ${BRL(r.custo_total)}${r.custo_por_tonelada ? ` · ${BRL(r.custo_por_tonelada)}/t` : ''}</div></div>
    <div class="card card-resumo dourado"><div class="rotulo">🌱 Investimento em plantios</div><div class="valor">${BRL(r.investimento_plantios || 0)}</div></div>`;
  const linhasSilagem = [
    ...d.registros.map(s => ({ ...s, registroPlantio: false })),
    ...(d.plantios || []).map(p => ({ ...p, evento: 'plantio', tipo: p.cultura, registroPlantio: true }))
  ].sort((a, b) => String(b.data).localeCompare(String(a.data)) || Number(b.id) - Number(a.id));
  $('#tabela-silagem tbody').innerHTML = linhasSilagem.length ? linhasSilagem.map(s => {
    if (s.registroPlantio) return `
    <tr><td>${fmtData(s.data)}</td><td>${SIL_TAGS.plantio}</td><td><strong>${esc(s.tipo)}</strong>${s.observacoes ? `<small><br>${esc(s.observacoes)}</small>` : ''}</td>
    <td>${esc(s.local_nome || '—')}</td><td>${Number(s.quantidade).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${UNIDADES_PLANTIO[s.unidade] || esc(s.unidade)}</td><td>—</td><td>—</td>
    <td class="valor-des">${Number(s.investimento) > 0 ? BRL(s.investimento) : '—'}</td>
    <td><button class="btn btn-perigo" data-acao="excluirPlantio" data-id="${s.id}">Excluir</button></td></tr>`;
    const kg = s.peso_kg != null ? Number(s.peso_kg) : (s.sacos && s.kg_por_saco ? s.sacos * s.kg_por_saco : null);
    return `
    <tr><td>${fmtData(s.data)}</td><td>${SIL_TAGS[s.evento]}</td><td><strong>${esc(s.tipo)}</strong>${s.observacoes ? `<small><br>${esc(s.observacoes)}</small>` : ''}</td>
    <td>${esc(s.local_nome || '—')}</td>
    <td>${s.sacos ? Number(s.sacos).toLocaleString('pt-BR') + (s.kg_por_saco ? ` × ${Number(s.kg_por_saco)} kg` : '') : '—'}</td>
    <td>${kg ? `${kg.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} kg` : '—'}</td>
    <td>${Number(s.quantidade_toneladas).toFixed(2).replace('.', ',')} t</td>
    <td class="valor-des">${Number(s.custo) > 0 ? BRL(s.custo) : '—'}</td>
    <td><span class="tag pago" title="O histórico de silagem é preservado; registre uma perda ou correção como nova movimentação.">🔒 fixo</span></td></tr>`;
  }).join('')
    : '<tr><td colspan="9">Nenhum registro de silagem. Clique em “+ Registrar silagem”.</td></tr>';
}

// conversão ao vivo: sacos × kg/saco → toneladas
function silAtualizarConversao() {
  const sacos = valorBR($('#sil-sacos').value), kg = valorBR($('#sil-kg').value);
  const el = $('#sil-conversao');
  if (sacos > 0 && kg > 0) el.innerHTML = `✅ <strong>${sacos} sacos × ${kg} kg = <span class="valor-rec">${((sacos * kg) / 1000).toFixed(2).replace('.', ',')} toneladas</span></strong> (calculado automaticamente)`;
  else el.textContent = 'Preencha sacos + kg/saco (a tonelada é calculada sozinha) ou informe toneladas direto.';
}
$('#sil-sacos').addEventListener('input', silAtualizarConversao);
$('#sil-kg').addEventListener('input', silAtualizarConversao);

$('#form-silagem-minimo').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/silagem/estoque-minimo', {
      method: 'PUT',
      body: { estoque_minimo_kg: Number($('#silagem-minimo-kg').value) }
    });
    toast('Limite mínimo de silagem salvo.');
    await carregarSilagem();
  } catch (err) { toast(err.message, true); }
});

$('#btn-nova-silagem').addEventListener('click', () => {
  $('#form-silagem').reset();
  $('#sil-data').value = new Date().toISOString().slice(0, 10);
  silAtualizarConversao();
  $('#modal-silagem').showModal();
});
$('#btn-cancelar-silagem').addEventListener('click', () => $('#modal-silagem').close());
$('#form-silagem').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/silagem', { method: 'POST', body: {
      evento: $('#sil-evento').value, tipo: $('#sil-tipo').value,
      sacos: $('#sil-sacos').value ? valorBR($('#sil-sacos').value) : null, kg_por_saco: $('#sil-kg').value ? valorBR($('#sil-kg').value) : null,
      quantidade_toneladas: $('#sil-qtd').value ? valorBR($('#sil-qtd').value) : null,
      custo: valorBR($('#sil-custo').value), data: $('#sil-data').value, local_id: $('#sil-local').value || null,
      observacoes: $('#sil-obs').value || null
    } });
    $('#modal-silagem').close(); toast('Silagem registrada!'); carregarSilagem();
  } catch (err) { toast(err.message, true); }
});
$('#btn-novo-plantio').addEventListener('click', () => {
  $('#form-plantio').reset();
  $('#plantio-data').value = new Date().toISOString().slice(0, 10);
  $('#modal-plantio').showModal();
});
$('#btn-cancelar-plantio').addEventListener('click', () => $('#modal-plantio').close());
$('#form-plantio').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/silagem/plantios', { method: 'POST', body: {
      cultura: $('#plantio-cultura').value, quantidade: valorBR($('#plantio-quantidade').value),
      unidade: $('#plantio-unidade').value, data: $('#plantio-data').value,
      investimento: valorBR($('#plantio-investimento').value), local_id: $('#plantio-local').value || null,
      observacoes: $('#plantio-obs').value || null
    } });
    $('#modal-plantio').close(); toast('Plantio registrado!'); carregarSilagem();
  } catch (err) { toast(err.message, true); }
});
window.excluirSilagem = async id => {
  if (!await confirmarAcao('Este registro de silagem será removido.', { titulo: 'Excluir registro', botao: 'Excluir' })) return;
  try { await api('/silagem/' + id, { method: 'DELETE' }); toast('Registro excluído.'); carregarSilagem(); }
  catch (err) { toast(err.message, true); }
};
window.excluirPlantio = async id => {
  if (!await confirmarAcao('Este registro de plantio será removido.', { titulo: 'Excluir plantio', botao: 'Excluir' })) return;
  try { await api('/silagem/plantios/' + id, { method: 'DELETE' }); toast('Plantio excluído.'); carregarSilagem(); }
  catch (err) { toast(err.message, true); }
};

/* ===================== MANUTENÇÃO ===================== */
const TIPOS_EQUIPAMENTO_LABEL = { maquina: 'Máquina', veiculo: 'Veículo', poco: 'Poço', irrigacao: 'Irrigação', outro: 'Outro' };
const TIPOS_MANUTENCAO_LABEL = { preventiva: 'Preventiva', corretiva: 'Corretiva', inspecao: 'Inspeção', outro: 'Outro' };
let equipamentosCache = [];
let manutencoesCache = [];

async function carregarEquipamentos() {
  const dados = await api('/equipamentos');
  equipamentosCache = dados.equipamentos || [];
  manutencoesCache = dados.manutencoes || [];
  const ativos = equipamentosCache.filter(e => e.ativo);
  const agendadas = manutencoesCache.filter(m => m.status === 'agendada');
  const custoTotal = manutencoesCache.filter(m => m.status === 'concluida').reduce((total, m) => total + Number(m.custo || 0), 0);
  $('#equipamentos-resumo').innerHTML = `
    <div class="card card-resumo"><div class="rotulo">🚜 Equipamentos ativos</div><div class="valor">${ativos.length}</div><div class="detalhe">Máquinas e estruturas cadastradas</div></div>
    <div class="card card-resumo dourado"><div class="rotulo">📅 Serviços pendentes</div><div class="valor">${agendadas.length}</div><div class="detalhe">Agendados por data ou horímetro</div></div>
    <div class="card card-resumo azul"><div class="rotulo">🧾 Custos registrados</div><div class="valor">${BRL(custoTotal)}</div><div class="detalhe">Histórico de manutenções concluídas</div></div>`;

  const equipamentoSelecionado = $('#man-equipamento').value;
  $('#man-equipamento').innerHTML = ativos.length
    ? ativos.map(e => `<option value="${e.id}">${esc(e.nome)}${e.identificacao ? ` · ${esc(e.identificacao)}` : ''}</option>`).join('')
    : '<option value="">Cadastre um equipamento primeiro</option>';
  if (ativos.some(e => String(e.id) === equipamentoSelecionado)) $('#man-equipamento').value = equipamentoSelecionado;
  $('#form-manutencao button[type="submit"]').disabled = !ativos.length;

  $('#lista-equipamentos').innerHTML = equipamentosCache.length ? equipamentosCache.map(e => `
    <article class="linha-item manutencao-item">
      <div class="info">
        <strong>${esc(e.nome)}</strong>
        <small>${esc(TIPOS_EQUIPAMENTO_LABEL[e.tipo] || e.tipo)}${e.marca_modelo ? ` · ${esc(e.marca_modelo)}` : ''}${e.identificacao ? ` · ${esc(e.identificacao)}` : ''}</small>
        <small>${e.horimetro_atual == null ? 'Horímetro não informado' : `Horímetro atual: ${Number(e.horimetro_atual).toLocaleString('pt-BR')} h`}${e.observacoes ? ` · ${esc(e.observacoes)}` : ''}</small>
      </div>
      <div class="acoes-linha">
        ${e.ativo ? `<button class="btn" data-acao="editarEquipamento" data-id="${e.id}">Editar</button>
          <button class="btn" data-acao="atualizarHorimetro" data-id="${e.id}">Atualizar horímetro</button>
          <button class="btn btn-perigo" data-acao="arquivarEquipamento" data-id="${e.id}">Arquivar</button>` : '<span class="tag cancelado">Arquivado</span>'}
      </div>
    </article>`).join('') : '<p class="lista-vazia">Nenhum equipamento cadastrado.</p>';

  $('#lista-manutencoes').innerHTML = manutencoesCache.length ? manutencoesCache.map(m => {
    const programacao = [
      m.data_prevista ? `Prevista para ${fmtData(m.data_prevista)}` : '',
      m.horimetro_previsto == null ? '' : `aos ${Number(m.horimetro_previsto).toLocaleString('pt-BR')} h`
    ].filter(Boolean).join(' · ');
    const realizada = m.status === 'concluida'
      ? `Realizada em ${fmtData(m.data_realizada)} · custo ${BRL(m.custo)}${m.horimetro_real == null ? '' : ` · ${Number(m.horimetro_real).toLocaleString('pt-BR')} h`}`
      : programacao;
    return `<article class="linha-item manutencao-item ${m.status === 'concluida' ? 'manutencao-concluida' : ''}">
      <div class="info">
        <strong>${esc(m.equipamento_nome)} · ${esc(m.titulo)}</strong>
        <small>${esc(TIPOS_MANUTENCAO_LABEL[m.tipo] || m.tipo)} · ${m.status === 'concluida' ? 'Concluída' : 'Agendada'}${m.equipamento_ativo ? '' : ' · Equipamento arquivado'}</small>
        <small>${esc(realizada || 'Sem data ou horímetro definido')}${m.observacoes ? ` · ${esc(m.observacoes)}` : ''}</small>
      </div>
      ${m.status === 'agendada' ? `<div class="acoes-linha">
        <button class="btn btn-primario" data-acao="concluirManutencao" data-id="${m.id}">Concluir</button>
        ${m.equipamento_ativo ? `<button class="btn btn-perigo" data-acao="excluirManutencao" data-id="${m.id}">Cancelar</button>` : ''}
      </div>` : ''}
    </article>`;
  }).join('') : '<p class="lista-vazia">Nenhuma manutenção registrada. Agende a próxima revisão ou registre um serviço concluído.</p>';
}

function atualizarCamposStatusManutencao() {
  const concluida = $('#man-status').value === 'concluida';
  $('#man-campos-agendamento').hidden = concluida;
  $('#man-campos-conclusao').hidden = !concluida;
  $('#man-data-realizada').required = concluida;
  $('#man-custo').required = concluida;
  if (concluida && !$('#man-data-realizada').value) $('#man-data-realizada').value = new Date().toISOString().slice(0, 10);
}
$('#man-status').addEventListener('change', atualizarCamposStatusManutencao);

function valorDecimalOpcional(seletor) {
  const valor = $(seletor).value.trim();
  return valor ? valorBR(valor) : null;
}

$('#form-equipamento').addEventListener('submit', async e => {
  e.preventDefault();
  const formulario = e.currentTarget;
  const id = formulario.dataset.id;
  try {
    await api(id ? `/equipamentos/${id}` : '/equipamentos', {
      method: id ? 'PUT' : 'POST',
      body: {
        nome: $('#equip-nome').value, tipo: $('#equip-tipo').value,
        marca_modelo: $('#equip-marca').value || null, identificacao: $('#equip-identificacao').value || null,
        horimetro_atual: valorDecimalOpcional('#equip-horimetro'), observacoes: $('#equip-observacoes').value || null
      }
    });
    formulario.reset();
    delete formulario.dataset.id;
    $('#btn-salvar-equipamento').textContent = 'Cadastrar equipamento';
    $('#btn-cancelar-edicao-equipamento').hidden = true;
    toast(id ? 'Equipamento atualizado.' : 'Equipamento cadastrado.');
    await carregarEquipamentos();
  } catch (err) { toast(err.message, true); }
});

$('#btn-cancelar-edicao-equipamento').addEventListener('click', () => {
  $('#form-equipamento').reset();
  delete $('#form-equipamento').dataset.id;
  $('#btn-salvar-equipamento').textContent = 'Cadastrar equipamento';
  $('#btn-cancelar-edicao-equipamento').hidden = true;
});

$('#form-manutencao').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const concluida = $('#man-status').value === 'concluida';
    const dados = {
      equipamento_id: Number($('#man-equipamento').value), titulo: $('#man-titulo').value,
      tipo: $('#man-tipo').value, status: concluida ? 'concluida' : 'agendada',
      data_prevista: concluida ? null : $('#man-data-prevista').value || null,
      horimetro_previsto: concluida ? null : valorDecimalOpcional('#man-horimetro-previsto'),
      data_realizada: concluida ? $('#man-data-realizada').value : null,
      custo: concluida ? valorBR($('#man-custo').value) : 0,
      horimetro_real: concluida ? valorDecimalOpcional('#man-horimetro-real') : null,
      observacoes: $('#man-observacoes').value || null
    };
    await api('/equipamentos/manutencoes', { method: 'POST', body: dados });
    $('#form-manutencao').reset();
    atualizarCamposStatusManutencao();
    toast(concluida ? 'Manutenção registrada no histórico.' : 'Manutenção agendada.');
    await carregarEquipamentos();
  } catch (err) { toast(err.message, true); }
});

window.editarEquipamento = id => {
  const equipamento = equipamentosCache.find(e => Number(e.id) === Number(id));
  if (!equipamento) return toast('Não foi possível localizar este equipamento.', true);
  const form = $('#form-equipamento');
  form.dataset.id = String(id);
  $('#equip-nome').value = equipamento.nome;
  $('#equip-tipo').value = equipamento.tipo;
  $('#equip-marca').value = equipamento.marca_modelo || '';
  $('#equip-identificacao').value = equipamento.identificacao || '';
  $('#equip-horimetro').value = equipamento.horimetro_atual == null ? '' : String(equipamento.horimetro_atual).replace('.', ',');
  $('#equip-observacoes').value = equipamento.observacoes || '';
  $('#btn-salvar-equipamento').textContent = 'Salvar equipamento';
  $('#btn-cancelar-edicao-equipamento').hidden = false;
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('#equip-nome').focus();
};

window.atualizarHorimetro = async id => {
  const equipamento = equipamentosCache.find(e => Number(e.id) === Number(id));
  if (!equipamento) return toast('Não foi possível localizar este equipamento.', true);
  const valor = await solicitarValor({
    titulo: 'Atualizar horímetro',
    descricao: `Informe a leitura atual de ${equipamento.nome}.`,
    rotulo: 'Horímetro atual (h)',
    placeholder: 'Ex.: 2.450,5',
    formato: 'decimal2'
  });
  if (valor === null) return;
  const leitura = valorBR(valor);
  try {
    await api(`/equipamentos/${id}/horimetro`, { method: 'PATCH', body: { horimetro_atual: leitura } });
    toast('Horímetro atualizado.');
    await carregarEquipamentos();
  } catch (err) { toast(err.message, true); }
};

window.arquivarEquipamento = async id => {
  const equipamento = equipamentosCache.find(e => Number(e.id) === Number(id));
  if (!equipamento || !await confirmarAcao(`Arquivar ${equipamento.nome}? O histórico será preservado, mas novos serviços não poderão ser agendados.`, { titulo: 'Arquivar equipamento', botao: 'Arquivar' })) return;
  try {
    await api(`/equipamentos/${id}/arquivar`, { method: 'PATCH', body: {} });
    toast('Equipamento arquivado. O histórico foi preservado.');
    await carregarEquipamentos();
  } catch (err) { toast(err.message, true); }
};

window.excluirManutencao = async id => {
  if (!await confirmarAcao('Somente o agendamento será removido. Serviços concluídos permanecem no histórico.', { titulo: 'Cancelar manutenção', botao: 'Cancelar agendamento' })) return;
  try {
    await api(`/equipamentos/manutencoes/${id}`, { method: 'DELETE' });
    toast('Agendamento cancelado.');
    await carregarEquipamentos();
  } catch (err) { toast(err.message, true); }
};

window.abrirConclusaoManutencao = id => {
  const manutencao = manutencoesCache.find(m => Number(m.id) === Number(id));
  if (!manutencao) return toast('Não foi possível localizar esta manutenção.', true);
  $('#man-concluir-id').value = String(id);
  $('#man-concluir-titulo').textContent = `${manutencao.equipamento_nome} · ${manutencao.titulo}`;
  $('#man-concluir-data').value = new Date().toISOString().slice(0, 10);
  $('#man-concluir-custo').value = '0,00';
  $('#man-concluir-horimetro').value = '';
  $('#modal-concluir-manutencao').showModal();
};

$('#btn-cancelar-concluir-manutencao').addEventListener('click', () => $('#modal-concluir-manutencao').close());
$('#form-concluir-manutencao').addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('#man-concluir-id').value;
  try {
    await api(`/equipamentos/manutencoes/${id}/concluir`, {
      method: 'PUT',
      body: {
        data_realizada: $('#man-concluir-data').value,
        custo_real: valorBR($('#man-concluir-custo').value),
        horimetro_real: valorDecimalOpcional('#man-concluir-horimetro')
      }
    });
    $('#modal-concluir-manutencao').close();
    toast('Manutenção concluída e salva no histórico.');
    await carregarEquipamentos();
  } catch (err) { toast(err.message, true); }
});

/* ===================== CHECKLIST ===================== */
async function carregarChecklist() {
  const d = await api('/checklist');
  window._checklistCache = d.itens;
  const pendentes = d.itens.filter(i => !i.feito), feitos = d.itens.filter(i => i.feito);
  const item = i => `
    <div class="linha-item">
      <div class="info"><strong style="${i.feito ? 'text-decoration:line-through;opacity:.6' : ''}">${esc(i.titulo)}</strong>
        ${i.feito ? `<small>✅ concluído — mantido no histórico</small>` : ''}</div>
      <div class="acoes-linha">
        <button class="btn" data-acao="editarCheck" data-id="${i.id}">✏️ Editar</button>
        <button class="btn ${i.feito ? '' : 'btn-primario'}" data-acao="toggleCheck" data-id="${i.id}" data-feito="${i.feito ? 1 : 0}">${i.feito ? 'Reabrir' : '✅ Feito'}</button>
        <button class="btn btn-perigo" data-acao="excluirCheck" data-id="${i.id}">🗑️</button>
      </div>
    </div>`;
  $('#lista-checklist').innerHTML = `
    <h3>📌 Pendentes (${pendentes.length})</h3>
    ${pendentes.length ? pendentes.map(item).join('') : '<p>Nada pendente. 🎉</p>'}
    <h3 style="margin-top:16px">🗂️ Arquivados — apagam sozinhos após 1 dia (${feitos.length})</h3>
    ${feitos.length ? feitos.map(item).join('') : '<p>Nenhum item arquivado.</p>'}`;
}

$('#form-checklist').addEventListener('submit', async e => {
  e.preventDefault();
  try { await api('/checklist', { method: 'POST', body: { titulo: $('#check-titulo').value } }); $('#check-titulo').value = ''; carregarChecklist(); }
  catch (err) { toast(err.message, true); }
});
window.editarCheck = id => {
  const item = (window._checklistCache || []).find(i => Number(i.id) === Number(id));
  if (!item) return toast('Não foi possível localizar este item.', true);
  $('#form-editar-checklist').dataset.id = String(id);
  $('#check-editar-titulo').value = item.titulo;
  $('#modal-editar-checklist').showModal();
  $('#check-editar-titulo').focus();
};
$('#btn-cancelar-editar-check').addEventListener('click', () => $('#modal-editar-checklist').close());
$('#form-editar-checklist').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/checklist/' + e.currentTarget.dataset.id, { method: 'PATCH', body: { titulo: $('#check-editar-titulo').value } });
    $('#modal-editar-checklist').close(); toast('Item atualizado.'); carregarChecklist();
  } catch (err) { toast(err.message, true); }
});

window.toggleCheck = async (id, el, jaFeito) => {
  try { await api('/checklist/' + id, { method: 'PATCH', body: { feito: !jaFeito } }); carregarChecklist(); }
  catch (err) { toast(err.message, true); }
};
window.excluirCheck = async id => {
  try { await api('/checklist/' + id, { method: 'DELETE' }); toast('Item apagado.'); carregarChecklist(); }
  catch (err) { toast(err.message, true); }
};
$('#btn-apagar-checklist').addEventListener('click', async () => {
  if (!await confirmarAcao('Todos os itens do checklist serão removidos permanentemente.', { titulo: 'Apagar checklist', botao: 'Apagar' })) return;
  try { const r = await api('/checklist', { method: 'DELETE' }); toast(`Checklist limpo: ${r.removidos} itens removidos.`); carregarChecklist(); }
  catch (err) { toast(err.message, true); }
});

/* ===================== CONTAS A PAGAR (PARCELADAS) ===================== */
async function carregarContasPagar() {
  const { ano } = periodoAtual();
  const d = await api('/contas-pagar?ano=' + ano);
  const totalFalta = d.contas.reduce((s, c) => s + c.falta, 0);
  const totalPago = d.contas.reduce((s, c) => s + c.pago, 0);
  const emAtraso = d.contas.flatMap(c => c.parcelas).filter(p => !p.paga && p.vencimento && p.vencimento < new Date().toISOString().slice(0,10)).length;
  $('#contas-resumo').innerHTML = `
    <div class="card card-resumo vermelho"><div class="rotulo">💸 Falta pagar</div><div class="valor">${BRL(totalFalta)}</div></div>
    <div class="card card-resumo"><div class="rotulo">✅ Já pago</div><div class="valor valor-rec">${BRL(totalPago)}</div></div>
    <div class="card card-resumo dourado"><div class="rotulo">⏰ Parcelas em atraso</div><div class="valor">${emAtraso}</div></div>`;
  $('#lista-contas-pagar').innerHTML = d.contas.length ? d.contas.map(c => `
    <div class="card">
      <div class="linha-item">
        <div class="info"><strong>${esc(c.titulo)}</strong>${c.local ? `<small> · 📍 ${esc(c.local)}</small>` : ''}${c.em_atraso ? ` <span class="tag atrasada">⏰ ${c.em_atraso} em atraso</span>` : ''}
          <small>${c.total_parcelas}× de ${BRL(c.valor_total / c.total_parcelas)} — falta ${BRL(c.falta)} de ${BRL(c.valor_total)}${c.proximo_vencimento ? ` · próximo venc. ${fmtData(c.proximo_vencimento)}` : ''}</small></div>
      <div class="progresso-parcelas" title="${c.total_parcelas - c.parcelas.filter(p => p.paga).length} de ${c.total_parcelas} pagas"><div class="progresso-fill" style="width:${Math.round(c.pago / c.valor_total * 100)}%"></div></div>
        <button class="btn btn-perigo" data-acao="excluirContaPagar" data-id="${c.id}">Excluir</button>
      </div>
      <div class="parcelas-grid">
        ${c.parcelas.map(p => `
          <div class="parcela-linha ${p.paga ? 'paga' : ''}">
            <span>#${p.numero}</span><span>${fmtData(p.vencimento)}</span><span>${BRL(p.valor)}</span>
            ${p.paga
              ? `<span class="tag-paga">✅ paga ${fmtData(p.paga_em)}</span><button class="btn" data-acao="estornarParcela" data-id="${p.id}">Estornar</button>`
              : `<select class="parcela-forma"><option value="dinheiro">Dinheiro</option><option value="pix">PIX</option><option value="boleto">Boleto</option><option value="transferência">Transferência</option><option value="crediário">Crediário</option></select>
                 <button class="btn btn-primario" data-acao="pagarParcela" data-id="${p.id}">Pagar</button>`}
          </div>`).join('')}
      </div>
    </div>`).join('') : '<p class="card">Nenhuma conta a pagar cadastrada em ' + esc(ano) + '. Clique em “+ Adicionar conta”.</p>';
}

$('#btn-nova-conta').addEventListener('click', () => {
  $('#form-conta').reset(); $('#cp-parcelas').value = 1;
  $('#cp-venc').value = new Date().toISOString().slice(0, 10);
  $('#modal-conta').showModal();
});
$('#btn-cancelar-conta').addEventListener('click', () => $('#modal-conta').close());

$('#form-conta').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/contas-pagar', { method: 'POST', body: {
      titulo: $('#cp-titulo').value, valor_total: valorBR($('#cp-valor').value),
      parcelas: valorBR($('#cp-parcelas').value), primeiro_vencimento: $('#cp-venc').value,
      local: $('#cp-local').value.trim() || null, forma: $('#cp-forma').value,
      observacoes: $('#cp-obs').value || null
    } });
    $('#modal-conta').close();
    toast('Conta adicionada! As parcelas entram no painel de contas a pagar.');
    carregarContas();
  } catch (err) { toast(err.message, true); }
});

window.pagarParcela = async (id, el) => {
  const forma = el?.closest('.parcela-linha')?.querySelector('.parcela-forma')?.value || 'dinheiro';
  try {
    await api('/contas-pagar/parcela/' + id + '/pagar', { method: 'PATCH', body: { forma } });
    toast('Parcela paga! Despesa lançada em todos os relatórios.');
    carregarContas(); carregarPagina('dashboard');
  } catch (e) { toast(e.message, true); }
};

window.estornarParcela = async id => {
  if (!await confirmarAcao('A despesa vinculada será removida dos relatórios.', { titulo: 'Estornar parcela', botao: 'Estornar' })) return;
  try { await api('/contas-pagar/parcela/' + id + '/estornar', { method: 'PATCH' }); toast('Parcela estornada.'); carregarContas(); }
  catch (e) { toast(e.message, true); }
};

window.excluirContaPagar = async id => {
  if (!await confirmarAcao('A conta, as parcelas e as despesas já pagas vinculadas serão removidas.', { titulo: 'Excluir conta e parcelas', botao: 'Excluir' })) return;
  try { await api('/contas-pagar/' + id, { method: 'DELETE' }); toast('Conta excluída.'); carregarContas(); }
  catch (e) { toast(e.message, true); }
};

/* ===================== CONTAS A PAGAR ===================== */
async function carregarContas() { return carregarContasPagar(); }

/* ===================== RESULTADOS ===================== */
async function carregarResultados() {
  const { ano: anoTexto, mes } = periodoAtual();
  const ano = Number(anoTexto);
  const params = new URLSearchParams({ ano: anoTexto });
  if (mes) params.set('mes', mes);
  const r = await api('/resultados?' + params);
  const { [ano - 1]: anoAnt, [ano]: anoAt } = r.anual;
  const resumo = r.resumoPeriodo;
  const periodoRotulo = mes ? `${MESES[Number(mes) - 1]} de ${ano}` : `Ano de ${ano}`;
  const variacao = resumo.variacaoReceitas == null ? '—' : `${resumo.variacaoReceitas >= 0 ? '▲' : '▼'} ${Math.abs(resumo.variacaoReceitas).toFixed(1)}%`;
  $('#res-resultados').innerHTML = `
    <div class="card card-resumo"><div class="rotulo">📈 Margem de ${periodoRotulo}</div><div class="valor">${resumo.margem == null ? '—' : resumo.margem.toFixed(1) + '%'}</div></div>
    <div class="card card-resumo dourado"><div class="rotulo">🗓️ Receitas no período</div><div class="valor valor-rec">${BRL(resumo.receitas)}</div></div>
    <div class="card card-resumo vermelho"><div class="rotulo">🗓️ Despesas no período</div><div class="valor valor-des">${BRL(resumo.despesas)}</div></div>
    <div class="card card-resumo azul"><div class="rotulo">↔️ Variação de receitas vs. mesmo período anterior</div><div class="valor">${variacao}</div></div>`;

  // completa meses sem movimento no intervalo ano-1..ano para o eixo ficar contínuo
  const mapaSerie = new Map(r.serie.map(s => [s.mes, s]));
  const serieCompleta = [];
  for (let m = 1; m <= 24; m++) {
    const a = ano - 1 + Math.floor((m - 1) / 12), mm = ((m - 1) % 12) + 1;
    const chave = `${a}-${String(mm).padStart(2, '0')}`;
    serieCompleta.push(mapaSerie.get(chave) || { mes: chave, receitas: 0, despesas: 0, saldo: 0, margem: 0 });
  }
  const chaves = serieCompleta.map(s => rotuloMes(s.mes));
  const saldoSerie = serieCompleta.map(s => s.saldo);
  graficos.desemp?.destroy();
  graficos.desemp = new Chart($('#graf-desemp'), {
    type: 'bar',
    data: {
      labels: chaves, datasets: [{
        label: 'Saldo mensal', data: saldoSerie,
        backgroundColor: saldoSerie.map(v => v >= 0 ? '#2e7d32' : '#c0392b'), borderRadius: 6
      }]
    },
    options: opcoesGrafico()
  });
  graficos.anual?.destroy();
  graficos.anual = new Chart($('#graf-anual'), {
    type: 'bar',
    data: {
      labels: [String(ano - 1), String(ano)], datasets: [
        { label: 'Receitas', data: [anoAnt?.receitas || 0, anoAt?.receitas || 0], backgroundColor: '#2e7d32', borderRadius: 6 },
        { label: 'Despesas', data: [anoAnt?.despesas || 0, anoAt?.despesas || 0], backgroundColor: '#c0392b', borderRadius: 6 }]
    },
    options: opcoesGrafico()
  });
}

/* ---------- Utilidades ---------- */
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function corSegura(cor) { return /^#[0-9a-f]{6}$/i.test(cor || '') ? cor : '#888888'; }

/* ---------- Inicialização ---------- */
async function iniciarApp() {
  $('#tela-login').hidden = true; $('#app').hidden = false;
  atualizarPerfil();
  const hoje = new Date();
  const dataHoje = hoje.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  $('#ola-usuario').textContent = 'Olá, ' + (usuario?.nome || usuario?.username || '') + ' · ' + dataHoje.charAt(0).toUpperCase() + dataHoje.slice(1);
  initPeriodo();
  const pag = paginaAtiva();
  $('#titulo-pagina').textContent = pag === 'home' ? 'Fazenda Alto Alegre' : TITULOS[pag];
  $('#titulo-pagina').dataset.icone = { home: '🏡', dashboard: '📊', transacoes: '💰', relatorios: '📈', planejamento: '🎯', gado: '🐄', silagem: '🌾', equipamentos: '🛠️', checklist: '✅', contas: '📅', resultados: '🏆' }[pag] || '';
  await preencherCategorias();
  await carregarPagina(pag);
  mostrarDicaDiaria();
}

function mostrarDicaDiaria() {
  if (!usuario?.id) return;
  const agora = new Date();
  const data = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(agora.getDate()).padStart(2, '0')}`;
  const chave = `fazenda:dica-diaria:${usuario.id}`;
  if (localStorage.getItem(chave) === data) return;

  const dicas = [
    'Anote receitas e despesas assim que acontecerem. Registros em dia ajudam a entender melhor para onde vai o dinheiro da fazenda.',
    'Reserve alguns minutos para conferir as contas com vencimento próximo e evitar surpresas no caixa.',
    'Mantenha o calendário sanitário do rebanho atualizado e alinhe os cuidados com o médico-veterinário responsável.',
    'Registre a quantidade de ração e silagem utilizada. Acompanhar o consumo facilita o planejamento dos próximos meses.',
    'Uma revisão preventiva dos equipamentos pode evitar paradas inesperadas bem no meio do trabalho.',
    'Defina uma prioridade para a fazenda hoje. Pequenos avanços consistentes também constroem grandes resultados.',
    'Confira o estoque de insumos antes de fazer novas compras. Um bom planejamento ajuda a reduzir desperdícios.',
    'Anote a data e os detalhes de cada manejo. Um histórico organizado facilita acompanhar a evolução do rebanho.',
    'Cada dia de trabalho bem planejado aproxima a fazenda dos seus objetivos. Siga firme!',
    'Converse com a equipe sobre as tarefas do dia. Informação compartilhada ajuda o trabalho a fluir melhor.'
  ];
  const semente = `${usuario.id}:${data}`;
  let hash = 0;
  for (const caractere of semente) hash = (hash * 31 + caractere.charCodeAt(0)) >>> 0;

  $('#modal-dica-diaria-mensagem').textContent = dicas[hash % dicas.length];
  $('#modal-dica-diaria').showModal();
  localStorage.setItem(chave, data);
}

// retoma sessão
(async () => {
  try {
    const d = await api('/auth/me');
    usuario = d.usuario;
    await iniciarApp();
  } catch { sair(); }
})();

window.addEventListener('unhandledrejection', event => { event.preventDefault(); toast(event.reason?.message || 'Não foi possível concluir a operação.', true); });
function datasPeriodo() {
  const { ano, mes } = periodoAtual();
  return { de: `${ano}-${mes ? String(mes).padStart(2, '0') : '01'}-01`, ate: mes ? `${ano}-${String(mes).padStart(2,'0')}-${new Date(Number(ano),Number(mes),0).getDate()}` : `${ano}-12-31` };
}

document.addEventListener('click', event => {
  const button = event.target.closest('button[data-acao]');
  if (!button) return;
  const actions = { abrirModal, excluirTrans: window.excluirTrans, irPagina: window.irPagina,
    excluirOrc: window.excluirOrc, aportarMeta: window.aportarMeta, excluirMeta: window.excluirMeta,
    realizarProj: window.realizarProj, excluirProj: window.excluirProj,
    excluirProjeto: window.excluirProjeto, excluirEtapaProjeto: window.excluirEtapaProjeto,
    editarCategoria: window.editarCategoria, excluirCategoria: window.excluirCategoria };
  const actions2 = { excluirMovGado: window.excluirMovGado, pagarParcela: window.pagarParcela,
    estornarParcela: window.estornarParcela, excluirContaPagar: window.excluirContaPagar,
    duplicarTrans: window.duplicarTrans, excluirLocal: window.excluirLocal,
    excluirSilagem: window.excluirSilagem, excluirPlantio: window.excluirPlantio,
    editarCheck: window.editarCheck, excluirCheck: window.excluirCheck,
    editarEquipamento: window.editarEquipamento, atualizarHorimetro: window.atualizarHorimetro,
    arquivarEquipamento: window.arquivarEquipamento, excluirManutencao: window.excluirManutencao,
    concluirManutencao: window.abrirConclusaoManutencao };
  if (button.dataset.acao === 'alternarEtapaProjeto')
    return Promise.resolve(window.alternarEtapaProjeto(Number(button.dataset.id), button.dataset.concluida !== 'true')).catch(e => toast(e.message, true));
  if (button.dataset.acao === 'toggleCheck')
    return Promise.resolve(window.toggleCheck(Number(button.dataset.id), button, button.dataset.feito === '1')).catch(e => toast(e.message, true));
  const action = actions[button.dataset.acao] || actions2[button.dataset.acao];
  if (action) Promise.resolve(action(Number(button.dataset.id))).catch(e => toast(e.message, true));
});
