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
  if (campo.value.includes('-')) {
    campo.setCustomValidity('Valores negativos não são permitidos.');
    toast('Valores negativos não são permitidos.', true);
    return;
  }
  campo.setCustomValidity('');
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
  if (!res.ok) {
    const erro = new Error(dados.erro || 'Erro na requisição');
    Object.assign(erro, dados);
    throw erro;
  }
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
  $('#btn-perfil').classList.toggle('com-foto', Boolean(foto));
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
const TITULOS = { home: 'Home', dashboard: 'Dashboard', transacoes: 'Transações', relatorios: 'Relatórios', planejamento: 'Planejamento da Fazenda', gado: 'Gado & Rebanho', leite: 'Leite', silagem: 'Controle de Silagem', equipamentos: 'Manutenção', checklist: 'Checklist Diário', contas: 'Contas a Pagar', resultados: 'Resultados' };
const PAGINAS_VALIDAS = new Set(Object.keys(TITULOS));
let navegacaoPorHistorico = false;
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
  menu.dataset.pageLabel = menuAtivo ? (TITULOS[pag] || pag) : '';
  const paginaAtual = $('#mobile-nav-page');
  paginaAtual.textContent = menuAtivo ? (TITULOS[pag] || pag) : '';
  paginaAtual.hidden = true;
  const rotuloMenu = menu.querySelector('span');
  if (rotuloMenu) rotuloMenu.textContent = menuAtivo ? (TITULOS[pag] || pag) : 'Menu';
  menu.setAttribute('aria-label', menuAtivo ? `Menu: ${TITULOS[pag]}` : 'Abrir menu');
}
$('#mobile-nav-novo')?.addEventListener('click', () => iniciarWizardTransacao());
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
  const paginaAnterior = document.body.dataset.pagina;
  if (paginaAnterior === 'transacoes' && a.dataset.pagina !== 'transacoes') limparFiltrosTransacoes(false);
  $$('.sidebar nav a').forEach(x => x.classList.remove('ativo'));
  a.classList.add('ativo');
  $$('.pagina').forEach(p => p.classList.remove('ativo'));
  const pag = a.dataset.pagina;
  if (!navegacaoPorHistorico && PAGINAS_VALIDAS.has(pag) && location.hash !== `#${pag}`) history.pushState({ pagina: pag }, '', `#${pag}`);
  document.body.dataset.pagina = pag;
  if (pag !== 'leite') {
    const formLeite = $('#form-leite-preco');
    if (formLeite) {
      formLeite.hidden = true;
      const listaLeite = $('#leite-precos-lista');
      if (listaLeite) listaLeite.hidden = false;
      if ($('#leite-preco-editar-id')) $('#leite-preco-editar-id').value = '';
      if ($('#leite-novo-preco')) $('#leite-novo-preco').value = '';
      if ($('#leite-vigencia')) $('#leite-vigencia').value = '';
    }
  }
  $('#pagina-' + pag).classList.add('ativo');
  $('#titulo-pagina').textContent = pag === 'home' ? 'Fazenda Alto Alegre' : TITULOS[pag];
  const icone = { home: '🏡', dashboard: '📊', transacoes: '💰', relatorios: '📈', planejamento: '🎯', gado: '🐄', leite: '🥛', silagem: '🌾', equipamentos: '🛠️', checklist: '✅', contas: '📅', resultados: '🏆' }[pag];
  $('#titulo-pagina').dataset.icone = icone || '';
  $('#sidebar').classList.remove('aberto'); $('#veu-mobile').hidden = true;
  definirMenuMobileAberto(false);
  sincronizarNavegacaoMobile(pag);
  carregarPagina(pag);
  if (window.matchMedia('(max-width: 860px)').matches) {
    requestAnimationFrame(() => window.scrollTo({ top: 0, left: 0, behavior: 'auto' }));
  }
}));
window.addEventListener('popstate', () => {
  const pagina = location.hash.slice(1);
  const link = PAGINAS_VALIDAS.has(pagina) ? $(`.sidebar nav a[data-pagina="${pagina}"]`) : $('.sidebar nav a[data-pagina="home"]');
  if (!link) return;
  navegacaoPorHistorico = true;
  link.click();
  navegacaoPorHistorico = false;
});
$$('#mobile-nav [data-pagina]').forEach(botao => botao.addEventListener('click', () => {
  $(`.sidebar nav a[data-pagina="${botao.dataset.pagina}"]`)?.click();
}));
$('#btn-menu').addEventListener('click', () => { $('#sidebar').classList.add('aberto'); $('#veu-mobile').hidden = false; definirMenuMobileAberto(true); });
$('#mobile-nav-menu').addEventListener('click', () => $('#btn-menu').click());
$('#veu-mobile').addEventListener('click', () => { $('#sidebar').classList.remove('aberto'); $('#veu-mobile').hidden = true; definirMenuMobileAberto(false); });
document.addEventListener('pointerdown', event => {
  if (!document.body.classList.contains('menu-mobile-aberto')) return;
  if ($('#sidebar').contains(event.target) || $('#veu-mobile').contains(event.target)) return;
  $('#sidebar').classList.remove('aberto');
  $('#veu-mobile').hidden = true;
  definirMenuMobileAberto(false);
}, true);

function carregarPagina(pag) {
  document.body.dataset.pagina = pag;
  const carregadores = {
    home: carregarHome,
    dashboard: carregarDashboard, transacoes: carregarTransacoes, relatorios: gerarRelatorio,
    planejamento: carregarPlanejamento, gado: carregarGado, leite: carregarLeite, silagem: carregarSilagem, equipamentos: carregarEquipamentos, checklist: carregarChecklist, contas: carregarContas, resultados: carregarResultados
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
  const anos = new Set(Array.from({ length: 11 }, (_, i) => hoje.getFullYear() + 5 - i));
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
  leite: '<path d="M12 3v3l3 3v10a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2V9l3-3Z"/><path d="M9 13h6"/>',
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
  const textoSaudacao = `${saudacao}, ${nome}.`;
  const textoData = agora.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, c => c.toUpperCase());
  $('#home-saudacao').textContent = textoSaudacao;
  $('#home-frase').textContent = textoData;
  $('#home-saudacao-desktop').textContent = textoSaudacao;
  $('#home-frase-desktop').textContent = textoData;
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
  const variacao = r.variacaoReceitas == null ? 'Sem comparação de receitas' : `${Number(r.variacaoReceitas) >= 0 ? '+' : ''}${Number(r.variacaoReceitas).toLocaleString('pt-BR',{maximumFractionDigits:1})}% em receitas vs. período anterior`;
  $('#home-operacional-resumo').textContent = `${variacao} · ${BRL(aPagar)} a pagar · ${tarefasAbertas} ${tarefasAbertas === 1 ? 'tarefa aberta' : 'tarefas abertas'}`;

  $('#home-saldo-valor').textContent = BRL(r.receitas ?? 0);
  $('#home-saldo-pendente').textContent = BRL(aPagar);
  $('#home-mes-entradas').textContent = BRL(r.receitas ?? 0);
  $('#home-mes-despesas').textContent = BRL(r.despesas ?? 0);
  $('#home-mes-lucro').textContent = BRL(r.saldo ?? ((Number(r.receitas) || 0) - (Number(r.despesas) || 0)));
  $('#home-mes-lucro').classList.toggle('negativo', Number(r.saldo ?? ((Number(r.receitas) || 0) - (Number(r.despesas) || 0))) < 0);
  // Parte 18 — saldos dos dois caixas na Home (com fallback silencioso).
  api('/caixas/saldos').then(cx => {
    if (requestId !== homeRequest) return;
    $('#home-caixa-gado').textContent = BRL(cx.gado);
    $('#home-caixa-recorrente').textContent = BRL(cx.recorrente);
    $('#home-caixa-total').textContent = BRL(cx.total);
    // Sem caixa definido: igual ao Dashboard, só aparece quando houver.
    const semCaixaItem = $('#home-caixa-sem-item');
    if (semCaixaItem) {
      semCaixaItem.hidden = !(Number(cx.sem_caixa) || 0);
      $('#home-caixa-sem').textContent = BRL(cx.sem_caixa || 0);
        $('#home-sem-caixa-aviso').hidden = !(Number(cx.sem_caixa) || 0);
        $('#home-sem-caixa-valor').textContent = BRL(cx.sem_caixa || 0);
    }
  }).catch(() => {});
  // Parte 19 — resultado de cada caixa no período escolhido.
  const qsCaixas = new URLSearchParams({ ano });
  if (mes) qsCaixas.set('mes', mes);
  api('/caixas/resultado?' + qsCaixas).then(rk => {
    if (requestId !== homeRequest) return;
    for (const [chave, dado] of [['hcg', rk.gado], ['hcr', rk.recorrente]]) {
      $(`#${chave}-entradas`).textContent = BRL(dado.entradas);
      $(`#${chave}-despesas`).textContent = BRL(dado.despesas);
      $(`#${chave}-lucro`).textContent = BRL(dado.lucro);
      $(`#${chave}-saldo`).textContent = BRL(dado.saldo_atual);
      $(`#${chave}-lucro`).classList.toggle('negativo', Number(dado.lucro) < 0);
    }
  }).catch(() => {});
  const receitas = Math.max(0, Number(r.receitas) || 0);
  const despesas = Math.max(0, Number(r.despesas) || 0);
  const totalMovimentado = receitas + despesas;
  const proporcaoReceitas = totalMovimentado ? receitas / totalMovimentado * 100 : 0;
  $('#home-proporcao-receitas').style.width = `${proporcaoReceitas}%`;
  $('#home-proporcao-despesas').style.width = `${totalMovimentado ? 100 - proporcaoReceitas : 0}%`;
  $('#home-proporcao').classList.toggle('vazio', totalMovimentado === 0);
  $('#home-proporcao').setAttribute('aria-label', totalMovimentado ? `Receitas ${BRL(receitas)}; despesas ${BRL(despesas)}` : 'Sem movimentação');
  $('#home-cartoes').innerHTML = [
    statCardHome({
      icone: 'gado', rotulo: 'Rebanho',
      valor: Number(rebanho).toLocaleString('pt-BR'),
      unidade: Number(rebanho) === 1 ? 'cabeça' : 'cabeças',
      detalhe: Number(rebanho) === 0 ? 'Cadastrar rebanho' : locais ? `${locais} ${locais === 1 ? 'local' : 'locais'}` : 'Sem local',
      pagina: 'gado', acao: Number(rebanho) === 0
    }),
    statCardHome({
      icone: 'leite', rotulo: 'Leite',
      valor: BRL(dash.leite?.recebido || 0), unidade: `${Number(dash.leite?.litros || 0).toLocaleString('pt-BR')} L`,
      detalhe: Number(dash.leite?.a_receber || 0) > 0 ? `${BRL(dash.leite.a_receber)} a receber` : 'Valor recebido no mês',
      pagina: 'leite', acao: false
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
  try {
    const mesAtual = Number(mes) || null;
    const anoAtual = Number(ano) || new Date().getFullYear();
    const mesInicial = mesAtual || 1;
    const mesFinal = mesAtual || 12;
    const paramsRecentes = new URLSearchParams({ porPagina: '4', de: `${anoAtual}-${String(mesInicial).padStart(2, '0')}-01`, ate: `${anoAtual}-${String(mesFinal).padStart(2, '0')}-${String(new Date(anoAtual, mesFinal, 0).getDate()).padStart(2, '0')}` });
    const recentes = await api('/transacoes?' + paramsRecentes);
    if (requestId !== homeRequest) return;
    const lista = recentes.transacoes || [];
    $('#home-ultimos').hidden = false;
    $('#home-ultimos-periodo').textContent = mesAtual ? `${MESES[mesAtual - 1]} ${anoAtual}` : `Lançamentos de ${anoAtual}`;
    $('#home-ultimos-lista').innerHTML = lista.map(t => `
      <div class="home-ultimo-item">
        <span><strong>${esc(t.descricao || 'Lançamento')}</strong><small>${fmtData(t.data)} · ${esc(t.categoria_nome || 'Sem categoria')}</small></span>
        <strong class="${t.tipo === 'receita' ? 'valor-rec' : 'valor-des'}">${t.tipo === 'receita' ? '+' : '−'} ${BRL(t.valor)}</strong>
      </div>`).join('') || '<p class="home-ultimos-vazio">Nenhum lançamento neste período.</p>';
  } catch {
    $('#home-ultimos').hidden = true;
  }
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
document.querySelector('.home-atalhos-campo')?.addEventListener('click', event => {
  const atalho = event.target.closest('[data-atalho-campo]')?.dataset.atalhoCampo;
  if (!atalho) return;
  if (atalho === 'leite') {
    const categoriaLeite = categorias.find(c => c.tipo === 'receita' && c.nome.trim().toLowerCase() === 'leite');
    iniciarWizardTransacao({ tipo: 'receita', descricao: 'Leite', categoria_id: categoriaLeite?.id || '', forma_pagamento: 'dinheiro' }, true);
  } else if (atalho === 'despesa') {
    iniciarWizardTransacao({ tipo: 'despesa', forma_pagamento: 'dinheiro' }, true);
  } else {
    navegarDaHome('checklist');
    setTimeout(() => $('#check-titulo')?.focus(), 100);
  }
});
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
  const pct = v => v == null ? 'Sem comparação' : `${v >= 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(1)}% vs. período anterior`;
  window._dashAtualizado = new Date();
  $('#dash-atualizado').textContent = `Atualizado às ${window._dashAtualizado.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  api('/backup-status').then(b => {
    $('#dash-backup').textContent = b.ultimo_backup ? `Último backup: ${b.ultimo_backup.replace('T', ' ').slice(0, 16)}` : 'Nenhum backup registrado';
  }).catch(() => {});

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
      <div class="detalhe ${r.saldo === 0 ? '' : r.saldo > 0 ? 'pos' : 'neg'}">${r.saldo === 0 ? 'Saldo zerado' : r.saldo > 0 ? 'Saldo positivo' : 'Saldo negativo'}</div>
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
    </div>
    <div class="card card-resumo azul kpi-card kpi-leite">
      <div class="kpi-topo"><span class="kpi-icone" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3v3l3 3v10a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2V9l3-3Z"/><path d="M9 13h6"/></svg></span><span class="rotulo">Leite no período</span></div>
      <div class="valor">${Number(d.leite?.litros || 0).toLocaleString('pt-BR')} L</div>
      <div class="detalhe">A receber: ${BRL(d.leite?.a_receber || 0)}</div>
    </div>`;

  renderPrevisaoCaixa(previsao);

  // Parte 18 — saldos por caixa na Dashboard + formulários de saldos iniciais e transferência.
  try {
    const cx = await api('/caixas/saldos');
    if (requestId !== dashboardRequest) return;
    $('#caixas-resumo').innerHTML = `
      <div class="caixa-resumo-gado"><span>🐄 Caixa do Gado</span><strong>${BRL(cx.gado)}</strong></div>
      <div class="caixa-resumo-recorrente"><span>🔁 Caixa Recorrente</span><strong>${BRL(cx.recorrente)}</strong></div>
      <div class="caixa-resumo-total"><span>Total geral</span><strong>${BRL(cx.total)}</strong></div>
      ${cx.sem_caixa ? `<div class="caixa-resumo-sem"><span>Sem caixa definido</span><strong>${BRL(cx.sem_caixa)}</strong></div>` : ''}`;
    $('#caixas-iniciais-resumo').textContent = cx.data_base
      ? `Saldos iniciais configurados em ${fmtData(cx.data_base)}`
      : 'Configurar saldos iniciais dos caixas';
    $('#caixa-gado-inicial').value = cx.saldo_inicial.gado ?? '';
    $('#caixa-recorrente-inicial').value = cx.saldo_inicial.recorrente ?? '';
    $('#caixas-data-base').value = cx.data_base || cx.hoje;
  } catch {}
  // Parte 19 — resultado de cada caixa no período escolhido.
  try {
    const rk = await api('/caixas/resultado?' + qs);
    if (requestId !== dashboardRequest) return;
    const linha = (titulo, d, classe = '') => `
      <div class="caixa-resultado-bloco ${classe}">
        <strong>${titulo}</strong>
        <span>Entradas: <em class="pos">${BRL(d.entradas)}</em></span>
        <span>Despesas: <em class="neg">${BRL(d.despesas)}</em></span>
        <span>Lucro: <em>${BRL(d.lucro)}</em></span>
        <span>Saldo atual: <em>${BRL(d.saldo_atual)}</em></span>
      </div>`;
    $('#caixas-resultado').innerHTML = `
      <p class="caixa-resultado-nota">Entradas, despesas e lucro seguem o período escolhido; saldo atual é o saldo de hoje, e não muda com o mês.</p>
      <div class="caixa-resultado-grade">
        ${linha('🐄 Caixa do Gado', rk.gado, 'caixa-resultado-gado')}
        ${linha('🔁 Caixa Recorrente', rk.recorrente, 'caixa-resultado-recorrente')}
        ${linha('Σ Total geral', rk.total, 'caixa-resultado-total')}
        ${rk.sem_caixa && (rk.sem_caixa.entradas || rk.sem_caixa.despesas || rk.sem_caixa.saldo_atual) ? linha('• Sem caixa definido', rk.sem_caixa, 'caixa-resultado-sem') : ''}
      </div>`;
  } catch {}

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
  grafCategorias(Number(d.resumo?.despesas) > 0 ? d.despesasPorCategoria : []);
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

// Parte 18 — saldos iniciais divididos por caixa.
$('#form-caixas-iniciais')?.addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await api('/caixas/saldos-iniciais', {
      method: 'PUT',
      body: {
        gado: Number($('#caixa-gado-inicial').value),
        recorrente: Number($('#caixa-recorrente-inicial').value),
        data_base: $('#caixas-data-base').value
      }
    });
    toast('Saldos iniciais dos caixas salvos.');
    await carregarDashboard();
  } catch (err) { toast(err.message, true); }
});

// Parte 18 — transferência entre caixas.
$('#form-transferir-caixa')?.addEventListener('submit', async e => {
  e.preventDefault();
  const origem = $('#transfer-origem').value, destino = $('#transfer-destino').value;
  if (origem === destino) return toast('Escolha caixas diferentes para a transferência.', true);
  try {
    await api('/caixas/transferir', {
      method: 'POST',
      body: {
        caixa_origem: origem,
        caixa_destino: destino,
        valor: Number($('#transfer-valor').value),
        data: $('#transfer-data').value || dataHojeLocal()
      }
    });
    toast('Transferência registrada. O total geral não muda.');
    $('#transfer-valor').value = '';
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
  plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, boxHeight: 10, padding: 12, color: '#52665a', font: { size: window.innerWidth < 480 ? 12 : 10, weight: '600' } } } },
  scales: escala ? {
    x: { ticks: { autoSkip: false, maxTicksLimit: 12, minRotation: 0, maxRotation: 0, padding: 6, font: { size: window.innerWidth < 480 ? 12 : 10 } } },
    y: { beginAtZero: true, ticks: { callback: v => 'R$ ' + v.toLocaleString('pt-BR'), font: { size: window.innerWidth < 480 ? 12 : 10 } } }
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
      ticks: { autoSkip: true, maxTicksLimit: window.innerWidth < 430 ? 5 : 12, minRotation: 0, maxRotation: 0, padding: 6, color: '#78867d', font: { size: 10 } }
    },
    y: {
      border: { display: false, dash: [3, 4] },
      grid: { color: 'rgba(39,76,53,.08)' },
      ticks: { color: '#78867d', padding: 8, callback: value => 'R$ ' + Number(value).toLocaleString('pt-BR') }
    }
  }
});

const resultadosRotuloRecente = {
  id: 'resultados-rotulo-recente',
  afterDatasetsDraw(chart) {
    const ctx = chart.ctx;
    ctx.save();
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillStyle = '#263d2e';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    chart.data.datasets.forEach((dataset, datasetIndex) => {
      let index = dataset.data.length - 1;
      while (index >= 0 && dataset.data[index] === null) index--;
      if (index < 0) return;
      const value = Number(dataset.data[index]);
      const bar = chart.getDatasetMeta(datasetIndex).data[index];
      if (!bar || !Number.isFinite(value) || value === 0) return;
      const { x, y } = bar.getProps(['x', 'y'], true);
      const label = new Intl.NumberFormat('pt-BR', {
        style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1
      }).format(value);
      ctx.fillText(label, x, value > 0 ? y - 9 : y + 12);
    });
    ctx.restore();
  }
};

function setGraficoVazio(canvasId, vazio) {
  const canvas = $('#' + canvasId);
  if (!canvas) return;
  canvas.hidden = vazio;
  let aviso = canvas.parentElement.querySelector('.grafico-vazio');
  if (!aviso) {
    aviso = document.createElement('div');
    aviso.className = 'grafico-vazio';
    aviso.textContent = 'Sem dados';
    canvas.parentElement.appendChild(aviso);
  }
  aviso.hidden = !vazio;
}
function grafLinha(serie) {
  const { chaves, receitas, despesas } = dadosSerie(serie);
  const vazio = receitas.every(v => v === 0) && despesas.every(v => v === 0);
  setGraficoVazio('graf-linha', vazio);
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
  const vazio = !cats.length || cats.every(c => Number(c.total) === 0);
  setGraficoVazio('graf-categorias', vazio);
  graficos.cat?.destroy();
  if (vazio) {
    const aviso = $('#graf-categorias').parentElement.querySelector('.grafico-vazio');
    if (aviso) aviso.textContent = 'Sem despesas neste período';
    graficos.cat = null;
    return;
  }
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
  setGraficoVazio('graf-saldo', saldos.every(v => v === 0));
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
    caixa: valores.caixa !== undefined ? valores.caixa : null,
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
    { campo: 'categoria_id', titulo: 'Qual categoria combina?', dica: 'Selecione uma categoria para organizar seus relatórios.', tipo: 'select', opcoes: [['', 'Selecione uma categoria'], ...categorias.filter(c => c.tipo === transWizard.tipo).map(c => [String(c.id), c.nome])] },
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
  passos.push({
    campo: 'caixa', titulo: 'Qual caixa?',
    dica: transWizard.tipo === 'receita' ? 'Em qual caixa o dinheiro entra.' : 'De qual caixa o dinheiro sai.',
    tipo: 'select',
    opcoes: [
      ...(transWizard.tipo === 'despesa' ? [['', '— escolha de onde saiu —']] : []),
      ['gado', '🐄 Caixa do Gado'], ['recorrente', '🔁 Caixa Recorrente']
    ]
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
  $('#trans-wizard-continuar').disabled = false;
  $('#trans-wizard-selo').textContent = editandoId ? 'EDITAR LANÇAMENTO · PASSO A PASSO' : 'NOVO LANÇAMENTO · PASSO A PASSO';
  $('#trans-wizard-progresso').style.width = `${posicao / total * 100}%`;
  $('#trans-wizard-voltar').hidden = transWizard.passo === 0;
  $('#trans-wizard-continuar').textContent = final ? 'Salvar lançamento' : 'Continuar';
  if (final) {
    const nomeCategoria = categorias.find(c => String(c.id) === String(transWizard.categoria_id))?.nome || 'Sem categoria';
    const nomeProjeto = projetosDisponiveis.find(p => String(p.id) === String(transWizard.projeto_id))?.titulo;
    const ehLeite = transWizard.tipo === 'receita' && nomeCategoria.trim().toLowerCase() === 'leite' && transWizard.status !== 'cancelado';
    if (ehLeite && !transWizard.precosLeite) {
      $('#trans-wizard-continuar').disabled = true;
      campo.innerHTML = '<span>Consultando o preço vigente na data…</span>';
      api('/leite?' + new URLSearchParams({ de: transWizard.data, ate: transWizard.data })).then(d => {
        transWizard.precosLeite = d.precos;
        renderizarPassoTransacao();
      }).catch(err => { campo.innerHTML = `<span>${esc(err.message)}</span>`; });
      return;
    }
    const precoLeite = ehLeite ? precoLeiteNaData(transWizard.precosLeite || [], transWizard.data) : null;
    const litrosLeite = precoLeite ? valorBR(transWizard.valor) / Number(precoLeite.preco_litro) : null;
    if (ehLeite && !precoLeite) $('#trans-wizard-continuar').disabled = true;
    $('#trans-wizard-titulo').textContent = 'Tudo certo para salvar?';
    $('#trans-wizard-descricao').textContent = 'Confira o resumo do lançamento antes de confirmar.';
    campo.innerHTML = `<div class="trans-wizard-resumo">
      <span>${transWizard.tipo === 'receita' ? '📈 Entrada' : '📉 Saída'} · ${esc(fmtData(transWizard.data))}</span>
      <strong>${esc(transWizard.descricao)}</strong>
      <b>${esc(BRL(valorBR(transWizard.valor)))}</b>
      ${ehLeite ? (precoLeite ? `<small>Leite: valor ${esc(BRL(valorBR(transWizard.valor)))} · preço usado ${esc(BRL(precoLeite.preco_litro))}/L · ${esc(BRL(valorBR(transWizard.valor)))} ÷ ${esc(BRL(precoLeite.preco_litro))} = ${Number(litrosLeite).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L calculados pelo valor${precoLeite.estimado ? ' · estimativa pelo primeiro preço cadastrado' : ''}</small>` : '<small>Cadastre um preço na tela Leite antes de salvar.</small>') : ''}
      <small>${esc(nomeCategoria)} · ${transWizard.status === 'pago' ? 'Pago' : transWizard.status === 'pendente' ? 'Pendente' : 'Cancelado'}${transWizard.caixa ? ` · ${transWizard.caixa === 'gado' ? 'Caixa do Gado' : 'Caixa Recorrente'}` : ''}</small>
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
    controle = `<select id="trans-wizard-resposta" aria-label="${esc(passo.titulo)}">
      ${passo.opcoes.map(([valor, texto]) => `<option value="${esc(valor)}" ${String(valor) === String(atual) ? 'selected' : ''}>${esc(texto)}</option>`).join('')}
    </select>`;
  } else {
    controle = `<input id="trans-wizard-resposta" type="${passo.tipo}" aria-label="${esc(passo.titulo)}"
      ${passo.formato ? `data-num-format="${passo.formato}" inputmode="decimal"` : ''}
      placeholder="${esc(passo.placeholder || '')}" value="${esc(atual)}">`;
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
    if (passo.campo === 'valor' && (valor.includes('-') || valorBR(valor) <= 0)) {
      resposta.value = '';
      resposta.focus();
      return toast('Valores negativos não são permitidos. Corrija o valor para continuar.', true);
    }
    transWizard[passo.campo] = valor;
    // Sugestão automática de caixa pela categoria (parte 18): sempre pode trocar depois.
    if (passo.campo === 'categoria_id' && transWizard.caixa == null) {
      transWizard.passo++;
      renderizarPassoTransacao();
      api('/transacoes/sugestao-caixa?' + new URLSearchParams({ categoria_id: String(valor) }))
        .then(s => {
          if (s?.caixa && transWizard.caixa == null) {
            transWizard.caixa = s.caixa;
            // re-renderiza se o passo do caixa ainda estiver na tela, para pré-selecionar
            const passosAtuais = passosTransacao();
            if (passosAtuais[transWizard.passo]?.campo === 'caixa') renderizarPassoTransacao();
          }
        }).catch(() => {});
      return;
    }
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
    caixa: transWizard.caixa || null,
    observacoes: transWizard.observacoes.trim() || null
  };
  try {
    await api(editandoId ? '/transacoes/' + editandoId : '/transacoes', { method: editandoId ? 'PUT' : 'POST', body: corpo });
    $('#modal-trans-wizard').close();
    toast(editandoId ? 'Transação atualizada! ✨' : 'Transação registrada! 🎉');
    carregarPagina(paginaAtiva());
    if (paginaAtiva() === 'leite') carregarLeite();
  } catch (err) { toast(err.message, true); }
});
// Em telas touch, o teclado virtual pode consumir o primeiro toque como blur.
// Submeter explicitamente no clique mantém o mesmo fluxo e validações do formulário.
let wizardTouchSubmitAt = 0;
function submeterWizardNoToque(event) {
  if (event.currentTarget.disabled || performance.now() - wizardTouchSubmitAt < 500) return;
  if (event.cancelable) event.preventDefault();
  wizardTouchSubmitAt = performance.now();
  $('#form-trans-wizard').requestSubmit(event.currentTarget);
}
$('#trans-wizard-continuar').addEventListener('touchstart', submeterWizardNoToque, { capture: true, passive: false });
$('#trans-wizard-continuar').addEventListener('pointerdown', event => {
  if (!['touch', 'pen'].includes(event.pointerType) || event.currentTarget.disabled) return;
  submeterWizardNoToque(event);
}, { capture: true });
$('#trans-wizard-continuar').addEventListener('click', event => {
  if (event.detail === 0) return;
  event.preventDefault();
  if (performance.now() - wizardTouchSubmitAt < 500) return;
  $('#form-trans-wizard').requestSubmit(event.currentTarget);
}, { capture: true });
$('#trans-wizard-voltar').addEventListener('click', () => {
  if (transWizard?.passo > 0) {
    transWizard.passo--;
    renderizarPassoTransacao();
  }
});
$('#trans-wizard-cancelar').addEventListener('click', () => $('#modal-trans-wizard').close());
function limparFiltrosTransacoes(recarregar = true) {
  $('#busca-trans').value = '';
  $('#filtro-tipo').value = '';
  $('#filtro-status').value = '';
  $('#filtro-cat-trans').value = '';
  if ($('#filtro-caixa')) $('#filtro-caixa').value = '';
  paginaTrans = 1;
  if (recarregar) carregarTransacoes().catch(e => toast(e.message, true));
}
$('#btn-limpar-filtros-trans').addEventListener('click', () => limparFiltrosTransacoes());
$('#btn-filtros-trans')?.addEventListener('click', () => {
  const botao = $('#btn-filtros-trans');
  const painel = $('#filtros-transacoes');
  const aberto = botao.getAttribute('aria-expanded') === 'true';
  botao.setAttribute('aria-expanded', String(!aberto));
  painel.classList.toggle('aberto', !aberto);
});
['busca-trans', 'filtro-tipo', 'filtro-status', 'filtro-cat-trans', 'filtro-caixa'].forEach(id =>
  $('#' + id)?.addEventListener('input', () => {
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
  $('#lista-categorias').innerHTML = categorias.length ? categorias.map(c => c.sistema ? `<div class="linha-item">
    <span class="pill-cat" style="background:${corSegura(c.cor)}">${esc(c.nome)}</span>
    <span>${c.tipo === 'receita' ? 'Receita' : 'Despesa'}</span>
    <span class="tag pago" title="Categoria fixa do sistema, usada pelo módulo Leite.">🔒 fixa</span>
  </div>` : `<div class="linha-item">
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
  if (categoria.sistema) return toast('A categoria Leite é fixa e não pode ser editada.', true);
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
  if (!categoria) return toast('Categoria não encontrada.', true);
  if (categoria.sistema) return toast('A categoria Leite é fixa e não pode ser excluída.', true);
  if (!await confirmarAcao(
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
    status: $('#filtro-status').value, categoria: $('#filtro-cat-trans').value,
    caixa: $('#filtro-caixa')?.value || ''
  };
  const qs = new URLSearchParams({ pagina: paginaTrans, ...Object.fromEntries(Object.entries(filtrosTrans).filter(([, v]) => v)) });
  const { de, ate } = datasPeriodo(); qs.set('de', de); qs.set('ate', ate);
  const d = await api('/transacoes?' + qs);
  if (requestId !== transacoesRequest) return;
  window._transCache = Object.fromEntries(d.transacoes.map(t => [t.id, t]));
  $('#tabela-trans tbody').innerHTML = d.transacoes.map(linhaTrans).join('') ||
    '<tr><td colspan="8" style="text-align:center;color:#6b7d6f">Nenhuma transação encontrada.</td></tr>';
  $('#transacoes-cards').innerHTML = d.transacoes.length
    ? d.transacoes.map(cartaoTrans).join('')
    : '<p class="transacoes-vazio">Nenhuma transação encontrada.</p>';
  renderPaginacao(d.total, d.pagina, d.porPagina);
}

const rotuloCaixa = c => c === 'gado' ? '🐄 Gado' : c === 'recorrente' ? '🔁 Recorrente' : '—';
function linhaTrans(t) {
  const rec = t.tipo === 'receita';
  return `<tr>
    <td>${fmtData(t.data)}</td>
    <td><strong>${esc(t.descricao)}</strong>${t.projeto_titulo ? `<br><small class="transacao-projeto">Projeto: ${esc(t.projeto_titulo)}</small>` : ''}${t.observacoes ? `<br><small style="color:#6b7d6f">${esc(t.observacoes)}</small>` : ''}</td>
    <td><span class="pill-cat" style="background:${corSegura(t.categoria_cor)}">${esc(t.categoria_nome || '—')}</span></td>
    <td>${esc(t.forma_pagamento)}</td>
    <td>${rotuloCaixa(t.caixa)}</td>
    <td><span class="tag ${t.status}">${t.status}</span></td>
    <td class="valor-${rec ? 'rec' : 'des'}">${rec ? '+' : '−'} ${BRL(t.valor)}</td>
    <td><div class="acoes-linha">
      <button title="Ver histórico" data-acao="historicoTransacao" data-id="${t.id}">◷</button>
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
      <div><dt>Caixa</dt><dd>${rotuloCaixa(t.caixa) === '—' ? '—' : t.caixa === 'gado' ? 'Caixa do Gado' : 'Caixa Recorrente'}</dd></div>
      ${t.vencimento ? `<div><dt>Vencimento</dt><dd>${fmtData(t.vencimento)}</dd></div>` : ''}
    </dl>
    ${t.observacoes ? `<details class="transacao-card-observacoes"><summary>Observações</summary><p>${esc(t.observacoes)}</p></details>` : ''}
    <div class="transacao-card-acoes">
      <button type="button" title="Ver histórico" aria-label="Ver histórico de ${esc(t.descricao)}" data-acao="historicoTransacao" data-id="${t.id}"><span aria-hidden="true">◷</span><span>Histórico</span></button>
      <button type="button" title="Editar" aria-label="Editar ${esc(t.descricao)}" data-acao="abrirModal" data-id="${t.id}"><span aria-hidden="true">✏️</span><span>Editar</span></button>
      <button type="button" title="Duplicar (para lançamentos recorrentes)" aria-label="Duplicar ${esc(t.descricao)}" data-acao="duplicarTrans" data-id="${t.id}"><span aria-hidden="true">📋</span><span>Duplicar</span></button>
      <button type="button" title="Excluir" aria-label="Excluir ${esc(t.descricao)}" data-acao="excluirTrans" data-id="${t.id}"><span aria-hidden="true">🗑️</span><span>Excluir</span></button>
    </div>
  </article>`;
}
window.historicoTransacao = async id => {
  try {
    const { historico = [] } = await api(`/transacoes/${id}/historico`);
    let dialog = document.getElementById('modal-historico-transacao');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'modal-historico-transacao';
      dialog.className = 'modal-padrao';
      document.body.append(dialog);
    }
    const labels = { criada: 'Lançamento criado', alterada: 'Lançamento alterado', excluida: 'Lançamento excluído', baixada: 'Conta baixada' };
    const data = value => value ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : '';
    const resumo = item => item ? `${item.descricao || 'Lançamento'} · ${BRL(item.valor || 0)} · ${fmtData(item.data)}` : '';
    dialog.innerHTML = `<form method="dialog"><h3>Histórico do lançamento</h3>${historico.length ? `<ol class="historico-transacao-lista">${historico.map(item => `<li><strong>${esc(labels[item.acao] || item.acao)}</strong><time>${esc(data(item.criado_em))} · ${esc(item.autor || 'Usuário')}</time>${item.antes ? `<p>Antes: ${esc(resumo(item.antes))}</p>` : ''}${item.depois ? `<p>Depois: ${esc(resumo(item.depois))}</p>` : ''}</li>`).join('')}</ol>` : '<p>Nenhuma alteração registrada desde a ativação do histórico.</p>'}<div class="modal-acoes"><button class="btn btn-primario">Fechar</button></div></form>`;
    dialog.showModal();
  } catch (error) { toast(error.message || 'Não foi possível carregar o histórico.', true); }
};

function renderPaginacao(total, pag, por) {
  const pags = Math.max(1, Math.ceil(total / por));
  let html = `<span>${total} registro(s)</span>`;
  const paginas = [...new Set([1, ...Array.from({ length: 5 }, (_, i) => pag - 2 + i).filter(i => i >= 1 && i <= pags), pags])].sort((a,b) => a-b);
  for (const i of paginas)
    html += `<button class="${i === pag ? 'ativo' : ''}" data-acao="irPagina" data-id="${i}">${i}</button>`;
  $('#paginacao').innerHTML = html;
}
window.irPagina = p => { paginaTrans = p; carregarTransacoes(); };

let edicaoLeitePreviewRequest = 0;
let edicaoLeitePodeSalvar = true;
function precoLeiteNaData(precos, data) {
  const ordenados = [...precos].sort((a, b) => String(a.vigencia).slice(0, 10).localeCompare(String(b.vigencia).slice(0, 10)));
  const dataFormatada = String(data).slice(0, 10);
  const anteriores = ordenados.filter(p => String(p.vigencia).slice(0, 10) <= dataFormatada);
  const preco = anteriores.length ? anteriores[anteriores.length - 1] : ordenados[0];
  return preco ? { ...preco, estimado: !anteriores.length } : null;
}
async function atualizarPreviewEdicaoLeite() {
  const preview = $('#edit-trans-leite-preview');
  const submit = $('#form-editar-transacao button[type="submit"]');
  const categoria = categorias.find(c => String(c.id) === $('#edit-trans-categoria').value);
  const ehLeite = categoria?.tipo === 'receita' && String(categoria.nome).trim().toLowerCase() === 'leite';
  const status = $('#edit-trans-status').value;
  const requestId = ++edicaoLeitePreviewRequest;
  if (!ehLeite || status === 'cancelado') {
    edicaoLeitePodeSalvar = true;
    submit.disabled = false;
    preview.hidden = true;
    return;
  }
  edicaoLeitePodeSalvar = false;
  submit.disabled = true;
  preview.hidden = false;
  preview.textContent = 'Consultando o preço vigente na data…';
  try {
    let leite = leiteCache;
    if (!leite?.precos || !Array.isArray(leite.vendas)) leite = await api('/leite?' + new URLSearchParams({ de: $('#edit-trans-data').value, ate: $('#edit-trans-data').value }));
    if (requestId !== edicaoLeitePreviewRequest) return;
    leiteCache = leite;
    const data = $('#edit-trans-data').value;
    const vigente = precoLeiteNaData(leite.precos, data);
    if (!vigente) {
      preview.textContent = 'Sem preço vigente nessa data. Cadastre o preço histórico na tela Leite antes de salvar.';
      return;
    }
    const valor = valorBR($('#edit-trans-valor').value);
    const preco = Number(vigente.preco_litro);
    const transacaoId = Number($('#edit-trans-id').value);
    const vendas = leite.vendas || [];
    const venda = vendas.find(item => Number(item.transacao_id ?? item.transacaoId) === transacaoId);
    const litros = venda && !venda.litros_calculados
      ? `${Number(venda.litros).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} L medidos; quantidade preservada`
      : `${(valor / preco).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L calculados pelo valor`;
    const calculo = venda && !venda.litros_calculados ? litros : `${BRL(valor)} ÷ ${BRL(preco)} = ${litros}`;
    preview.textContent = `Valor ${BRL(valor)} · preço ${vigente.estimado ? 'estimado pelo primeiro cadastrado' : 'vigente'} ${BRL(preco)}/L · ${calculo}.`;
    edicaoLeitePodeSalvar = true;
    submit.disabled = false;
  } catch (error) {
    if (requestId !== edicaoLeitePreviewRequest) return;
    preview.textContent = `Não foi possível consultar o preço vigente: ${error.message}`;
  }
}

function abrirModal(id, opcoes = {}) {
  editandoId = id || null;
  if (!id) {
    iniciarWizardTransacao(opcoes.valores || opcoes, Boolean(opcoes.tipoFixo));
    return;
  }
  const t = window._transCache?.[id];
  if (!t) {
    // cache ausente (ex.: vindo da página Leite): busca a transação na API
    api('/transacoes/' + id).then(trans => {
      window._transCache = window._transCache || {};
      window._transCache[id] = trans;
      abrirModal(id, opcoes);
    }).catch(e => toast(e.message, true));
    return;
  }
  $('#edit-trans-id').value = String(t.id);
  $('#edit-trans-descricao').value = t.descricao;
  $('#edit-trans-categoria').innerHTML = '<option value="">Selecione uma categoria</option>' + categorias.filter(c => c.tipo === t.tipo).map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join('');
  $('#edit-trans-categoria').value = t.categoria_id ? String(t.categoria_id) : '';
  $('#edit-trans-valor').value = String(Number(t.valor).toFixed(2)).replace('.', ',');
  $('#edit-trans-data').value = String(t.data).slice(0, 10);
  $('#edit-trans-status').value = t.status;
  $('#edit-trans-forma').value = t.forma_pagamento || 'dinheiro';
  $('#edit-trans-caixa').value = t.caixa || '';
  $('#modal-editar-transacao').showModal();
  atualizarPreviewEdicaoLeite();
}
window.abrirModal = abrirModal;
['edit-trans-categoria','edit-trans-data','edit-trans-status'].forEach(id =>
  $('#' + id).addEventListener('change', atualizarPreviewEdicaoLeite));
$('#edit-trans-valor').addEventListener('input', atualizarPreviewEdicaoLeite);
$('#btn-cancelar-editar-trans').addEventListener('click', () => $('#modal-editar-transacao').close());
$('#form-editar-transacao').addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('#edit-trans-id').value;
  const valor = valorBR($('#edit-trans-valor').value);
  if (!Number.isFinite(valor) || valor <= 0) return toast('Informe um valor maior que zero.', true);
  if (!$('#edit-trans-categoria').value) return toast('Selecione uma categoria antes de salvar.', true);
  if (!edicaoLeitePodeSalvar) return toast('Aguarde a validação do preço vigente do Leite antes de salvar.', true);
  const atual = window._transCache?.[id];
  try {
    await api('/transacoes/' + id, {
      method: 'PUT',
      body: {
        tipo: atual?.tipo,
        descricao: $('#edit-trans-descricao').value.trim(),
        categoria_id: $('#edit-trans-categoria').value || null,
        valor,
        data: $('#edit-trans-data').value,
        vencimento: atual?.vencimento ? String(atual.vencimento).slice(0,10) : null,
        status: $('#edit-trans-status').value,
        forma_pagamento: $('#edit-trans-forma').value,
        caixa: $('#edit-trans-caixa').value || null,
        projeto_id: atual?.projeto_id || null,
        observacoes: atual?.observacoes || null
      }
    });
    $('#modal-editar-transacao').close();
    toast('Lançamento atualizado.');
    carregarPagina(paginaAtiva());
    if (paginaAtiva() === 'leite') await carregarLeite();
  } catch (err) { toast(err.message, true); }
});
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
    <td>${t.tipo}</td><td class="valor-${t.tipo === 'receita' ? 'rec' : 'des'}">${BRL(t.valor)}</td></tr>`).join('')
    || '<tr><td colspan="5"><div class="estado-vazio"><strong>Nenhum lançamento no período</strong><span>Cadastre uma transação para preencher o detalhamento.</span><button type="button" class="btn btn-primario" id="btn-relatorio-nova-transacao">Nova transação</button></div></td></tr>';
  window._relAtual = r;
  graficos.relCat?.destroy();
  const entradas = Object.entries(r.porCategoria);
  setGraficoVazio('graf-rel-cat', entradas.length === 0);
  graficos.relCat = new Chart($('#graf-rel-cat'), {
    type: 'bar',
    data: {
      labels: entradas.map(([n]) => n), datasets: [
        { label: 'Receitas', data: entradas.map(([, v]) => v.receitas), backgroundColor: '#2e7d32', borderRadius: 6, maxBarThickness: 26 },
        { label: 'Despesas', data: entradas.map(([, v]) => v.despesas), backgroundColor: '#c0392b', borderRadius: 6, maxBarThickness: 26 }]
    },
    options: opcoesGrafico()
  });
}
$('#tabela-rel')?.addEventListener('click', event => {
  if (event.target.closest('#btn-relatorio-nova-transacao')) iniciarWizardTransacao();
});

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
    api('/backup-status', { method: 'POST', body: {} }).catch(() => {});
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
    let prazoTexto = `prazo: ${fmtData(m.prazo)}`;
    if (m.prazo) {
      const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
      const prazo = new Date(m.prazo + 'T12:00:00');
      const meses = Math.max(0, (prazo.getFullYear() - hoje.getFullYear()) * 12 + prazo.getMonth() - hoje.getMonth());
      const falta = Math.max(0, Number(m.valor_alvo) - Number(m.valor_atual));
      const mensal = meses > 0 ? falta / meses : falta;
      prazoTexto += ` · ${meses > 0 ? `faltam ${meses} meses · guardar ${BRL(mensal)} por mês` : falta > 0 && prazo < hoje ? `prazo vencido · falta ${BRL(falta)}` : falta > 0 ? `falta ${BRL(falta)}` : 'meta concluída'}`;
    } else {
      prazoTexto = 'sem data-alvo';
    }
    return `<div class="linha-item">
      <div class="info" style="flex:1">
        <strong>${m.concluida ? '✅' : '🎯'} ${esc(m.titulo)}</strong>
        <small>${BRL(m.valor_atual)} de ${BRL(m.valor_alvo)} · ${prazoTexto}</small>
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
  const valor = valorBR($('#orc-valor').value);
  if (!Number.isFinite(valor) || valor <= 0) return toast('Informe um valor maior que zero para o orçamento.', true);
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
    const resto = Math.max(0, Number(d.usado_mb) - Number(d.total_tabelas_mb || 0));
    $('#armaz-texto').textContent = `${String(d.usado_mb).replace('.', ',')} MB usados de ${d.limite_mb} MB (${String(d.percentual).replace('.', ',')}%). A soma das 8 maiores tabelas é ${String(d.total_tabelas_mb || 0).replace('.', ',')} MB; os ${String(resto.toFixed(2)).replace('.', ',')} MB restantes incluem índices e espaços internos do banco.`;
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
      caixa: $('#gado-caixa')?.value || null,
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
  if (String(id).startsWith('animal_')) return toast('Cadastros por brinco são excluídos na tabela do Rebanho, na linha do animal.', true);
  if (!await confirmarAcao('O movimento e a transação financeira vinculada, se houver, serão removidos.', { titulo: 'Excluir movimento', botao: 'Excluir' })) return;
  try { await api('/gado/' + id, { method: 'DELETE' }); toast('Movimento excluído.'); carregarGado(); }
  catch (err) { toast(err.message, true); }
};

let animalBrincoOrdemAsc=true;
function renderAnimaisGado() {
  const busca=String($('#buscar-brinco')?.value||'').trim();
  let animais=[...(window._animaisGadoCache||[])];
  if(busca) animais=animais.filter(a=>String(a.numero_brinco).toLowerCase().includes(busca.toLowerCase()));
  animais.sort((a,b)=>animalBrincoOrdemAsc
    ? String(a.numero_brinco).localeCompare(String(b.numero_brinco),undefined,{numeric:true})
    : String(b.numero_brinco).localeCompare(String(a.numero_brinco),undefined,{numeric:true}));
  const corpo=$('#tabela-animais-gado tbody');
  if(!corpo)return;
  const todosAnimais=window._animaisGadoCache||[];
  if(!todosAnimais.length&&!busca){
    corpo.innerHTML='<tr><td colspan="7"><div class="estado-vazio"><strong>Nenhum animal cadastrado</strong><span>Cadastre o primeiro animal ou registre uma entrada no rebanho.</span><div class="estado-vazio-acoes"><button type="button" class="btn btn-primario" id="btn-cadastrar-animal-vazio">Cadastrar primeiro animal</button><button type="button" class="btn" id="btn-entrada-gado-vazio">Registrar entrada</button></div></div></td></tr>';
    return;
  }
  corpo.innerHTML=animais.length?animais.map(a=>`
    <tr><td><strong>${esc(a.numero_brinco)}</strong></td><td>${esc(a.nome||'—')}</td>
    <td>${esc(a.sexo==='macho'?'Macho':a.sexo==='femea'?'Fêmea':'Não informado')}</td><td>${esc(a.raca||'—')}</td>
    <td>${esc(a.local_nome||'—')}</td><td>${esc(a.status)}</td>
    <td><button class="btn" data-acao="trocarBrincoAnimal" data-id="${a.id}">Trocar brinco</button>
    ${a.status==='ativo'?`<button class="btn btn-dourado" data-acao="venderAnimal" data-id="${a.id}">Vender</button>`:''}
    <button class="btn" data-acao="historicoAnimal" data-id="${a.id}">Histórico</button>
    <button class="btn btn-perigo" data-acao="excluirAnimal" data-id="${a.id}">Excluir</button></td></tr>`).join('')
    : `<tr><td colspan="7">${busca?'Nenhum animal encontrado para essa busca.':'Nenhum animal ativo com esses filtros.'}</td></tr>`;
}
$('#buscar-brinco')?.addEventListener('input',renderAnimaisGado);
$('#ordenar-brinco')?.addEventListener('click',()=>{animalBrincoOrdemAsc=!animalBrincoOrdemAsc;renderAnimaisGado();});
$('#btn-cadastrar-animal')?.addEventListener('click',()=>{
  $('#form-animal-gado').reset();
  $('#modal-animal-gado').showModal();
});
$('#tabela-animais-gado')?.addEventListener('click', event => {
  if (event.target.closest('#btn-cadastrar-animal-vazio')) $('#btn-cadastrar-animal').click();
  if (event.target.closest('#btn-entrada-gado-vazio')) $('#btn-entrada-gado').click();
});
$('#btn-cancelar-animal')?.addEventListener('click',()=>$('#modal-animal-gado').close());
async function salvarAnimal(body) {
  try {
    await api('/gado/animais',{method:'POST',body});
    $('#modal-animal-gado').close();
    toast('Animal cadastrado.');
    await carregarGado();
  } catch(err) {
    if(err.reaproveitamento) {
      if(await confirmarAcao(err.erro,{titulo:'Reaproveitar brinco',botao:'Reaproveitar'})){
        try {await api('/gado/animais',{method:'POST',body:{...body,confirmar_reaproveitamento:true}});$('#modal-animal-gado').close();toast('Animal cadastrado com brinco reaproveitado.');await carregarGado();}
        catch(e2){toast(e2.message,true);}
      }
    } else toast(err.message,true);
  }
}
$('#form-animal-gado')?.addEventListener('submit',async e=>{
  e.preventDefault();
  await salvarAnimal({
    numero_brinco:$('#animal-brinco').value,
    nome:$('#animal-nome').value||null,
    especie:$('#animal-especie').value,
    sexo:$('#animal-sexo').value,
    raca:$('#animal-raca').value||null,
    local_id:$('#animal-local').value||null,
    data_nascimento:$('#animal-nascimento').value||null,
    idade_estimada:valorBR($('#animal-idade').value)||null,
    origem:$('#animal-origem').value,
    data_compra:$('#animal-data-compra').value||null,
    valor_compra:valorBR($('#animal-valor-compra').value)||0,
    peso_inicial:valorBR($('#animal-peso').value)||null,
    mae_brinco:$('#animal-mae').value||null
  });
});
window.trocarBrincoAnimal=async id=>{
  const animal=(window._animaisGadoCache||[]).find(a=>String(a.id)===String(id)); if(!animal)return;
  $('#troca-animal-id').value=String(id);$('#troca-brinco-novo').value='';$('#troca-brinco-observacao').value='';
  $('#modal-troca-brinco').showModal();
};
$('#btn-cancelar-troca-brinco')?.addEventListener('click',()=>$('#modal-troca-brinco').close());
async function trocarBrinco(body,id) {
  try {await api('/gado/animais/'+id+'/brinco',{method:'PATCH',body});$('#modal-troca-brinco').close();toast('Brinco trocado.');await carregarGado();}
  catch(err){
    if(err.reaproveitamento&&await confirmarAcao(err.erro,{titulo:'Reaproveitar brinco',botao:'Reaproveitar'})){
      try{await api('/gado/animais/'+id+'/brinco',{method:'PATCH',body:{...body,confirmar_reaproveitamento:true}});$('#modal-troca-brinco').close();toast('Brinco reaproveitado.');await carregarGado();}catch(e2){toast(e2.message,true);}
    }else if(!err.reaproveitamento)toast(err.message,true);
  }
}
$('#form-troca-brinco')?.addEventListener('submit',async e=>{
  e.preventDefault();await trocarBrinco({numero_brinco:$('#troca-brinco-novo').value,observacao:$('#troca-brinco-observacao').value},$('#troca-animal-id').value);
});
window.venderAnimal=async id=>{
  $('#venda-animal-id').value=String(id);$('#venda-animal-data').value=dataHojeLocal();$('#venda-animal-valor').value='';$('#venda-animal-comprador').value='';
  $('#venda-animal-gerar-receita').checked=true;$('#modal-venda-animal').showModal();
};
$('#btn-cancelar-venda-animal')?.addEventListener('click',()=>$('#modal-venda-animal').close());
$('#form-venda-animal')?.addEventListener('submit',async e=>{
  e.preventDefault();
  try{
    await api('/gado/animais/'+$('#venda-animal-id').value+'/vender',{method:'PATCH',body:{
      data:$('#venda-animal-data').value,valor:valorBR($('#venda-animal-valor').value),
      comprador:$('#venda-animal-comprador').value,forma_pagamento:$('#venda-animal-forma').value,
      gerar_receita:$('#venda-animal-gerar-receita').checked
    }});
    $('#modal-venda-animal').close();toast($('#venda-animal-forma').value==='crediário'?'Venda registrada. Crediário: entra no caixa quando receber.':'Venda registrada. Dinheiro entra no Caixa do Gado.');await carregarGado();
  }catch(err){toast(err.message,true);}
});
window.historicoAnimal=async id=>{
  const animal=(window._animaisGadoCache||[]).find(a=>String(a.id)===String(id));
  const itens=(window._historicoAnimaisCache||[]).filter(h=>String(h.animal_id)===String(id));
  const horaLocal=t=>{const d=new Date(t);if(Number.isNaN(d.getTime()))return '—';return d.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});};
  $('#lista-historico-animal').innerHTML=`<h4>${esc(animal?`${animal.numero_brinco}${animal.nome?' · '+animal.nome:''}`:'Animal')}</h4>`+(itens.length?itens.map(h=>`<article class="historico-item"><strong>${esc(h.tipo.replaceAll('_',' '))}</strong><small>${esc(h.usuario_nome||'Usuário')} · ${esc(horaLocal(h.criado_em))}</small><p>${esc(h.descricao)}</p></article>`).join('')
    :'<p>Nenhuma movimentação registrada.</p>');
  $('#modal-historico-animal').showModal();
};
$('#btn-fechar-historico-animal')?.addEventListener('click',()=>$('#modal-historico-animal').close());
window.excluirAnimal=async id=>{
  if(!await confirmarAcao('Este animal e a receita vinculada, se houver, serão removidos.',{titulo:'Excluir animal',botao:'Excluir'}))return;
  try{await api('/gado/animais/'+id,{method:'DELETE'});toast('Animal excluído.');await carregarGado();}catch(err){toast(err.message,true);}
};

async function carregarGado() {
  const d = await api('/gado');
  let animaisData={animais:[],historico:[]};
  try { animaisData=await api('/gado/animais'); } catch(e) {}
  window._animaisGadoCache = animaisData.animais || [];
  window._animaisCacheGado = animaisData.animais || [];
  window._historicoAnimaisCache = animaisData.historico || [];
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
  for (const sel of [$('#gado-local'), $('#animal-local'), $('#sil-local'), $('#plantio-local')]) { const v = sel.value; sel.innerHTML = opts; sel.value = v; }
  const TAGS = { entrada: '<span class="tag pago">entrada</span>', venda: '<span class="tag atrasada">venda</span>', saida: '<span class="tag cancelado">saída</span>' };
  renderAnimaisGado();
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
  const atual = new Date().getFullYear();
  const anos = [...new Set([
    ...Array.from({ length: 11 }, (_, i) => String(atual + 5 - i)),
    ...movs.map(m => m.data.slice(0, 4))
  ])].sort().reverse();
  if (sel.options.length !== anos.length + 1) sel.innerHTML = '<option value="">Todos os anos</option>' + anos.map(a => `<option value="${a}">${a}</option>`).join('');
  const anoSel = sel.value;
  const filtrados = movs.filter(m => !anoSel || String(m.data).slice(0, 4) === anoSel);
  const resumo = { entradas: 0, entradas_valor: 0, vendas_qtd: 0, vendas_valor: 0, saidas: 0, media_peso: null, cadastros: 0, brincos_usados: [], brincos_livres: [] };
  resumo.cadastros = filtrados.filter(m => m.movimento_brinco).length;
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
  // os movimentos de brinco já entram via _movGadoCache (movimento_brinco);
  // aqui apenas listamos os brincos em uso e livres.
  const animaisCache = window._animaisCacheGado || [];
  resumo.brincos_usados = [...new Set(animaisCache.filter(a => a.status === 'ativo').map(a => String(a.numero_brinco)))];
  resumo.brincos_livres = [...new Set(animaisCache.filter(a => a.status !== 'ativo').map(a => String(a.numero_brinco)))];
  const brincosTexto = resumo.brincos_usados.length
    ? `Em uso: ${resumo.brincos_usados.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join(', ')}`
    : 'Nenhum brinco em uso';
  const livresTexto = resumo.brincos_livres.length
    ? `Livres para reaproveitar: ${resumo.brincos_livres.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join(', ')}`
    : 'Nenhum brinco livre';
  $('#rel-gado-brincos').innerHTML = `<h3>🏷️ Brincos</h3><p><small>${esc(brincosTexto)}</small><br><small>${esc(livresTexto)}</small></p><p><small>Cadastros por brinco contam como entrada: <strong>${resumo.cadastros}</strong> neste período.</small></p>`;
  $('#rel-gado-resumo').innerHTML = `
    <div class="card card-resumo dourado"><div class="rotulo">➕ Cabeças que entraram</div><div class="valor">${resumo.entradas}</div><div class="detalhe">Investido: ${BRL(resumo.entradas_valor)} · inclui ${resumo.cadastros} cadastro(s) por brinco</div></div>
    <div class="card card-resumo"><div class="rotulo">➖ Vendidas</div><div class="valor">${resumo.vendas_qtd}</div><div class="detalhe">Receita: ${BRL(resumo.vendas_valor)}</div></div>
    <div class="card card-resumo vermelho"><div class="rotulo">⚠️ Outras saídas</div><div class="valor">${resumo.saidas}</div><div class="detalhe">Mortes/consumo</div></div>
    <div class="card card-resumo azul"><div class="rotulo">⚖️ Peso médio</div><div class="valor">${resumo.media_peso ? resumo.media_peso + ' @' : '—'}</div><div class="detalhe">Das entradas e vendas</div></div>`;
  // gráfico mensal: barras lado a lado (entradas positivas, saídas negativas)
  const chaves = [...porMes.keys()].sort();
  setGraficoVazio('graf-gado-mensal', chaves.length === 0);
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
  const porEspecie = new Map([['bovino', 0], ['ovino', 0]]);
  for (const m of filtrados) {
    const especie = m.especie || 'bovino';
    porEspecie.set(especie, porEspecie.get(especie) + (m.tipo === 'entrada' ? m.quantidade : m.tipo === 'venda' || m.tipo === 'saida' ? -m.quantidade : 0));
  }
  const especies = [['Bovinos', porEspecie.get('bovino')], ['Ovinos', porEspecie.get('ovino')]];
  const especieVazia = especies.every(([, total]) => total <= 0);
  setGraficoVazio('graf-gado-especie', especieVazia);
  graficos.gadoEspecie?.destroy();
  graficos.gadoEspecie = new Chart($('#graf-gado-especie'), {
    type: 'doughnut',
    data: {
      labels: especies.map(([nome]) => nome),
      datasets: [{ data: especies.map(([, total]) => Math.max(0, total)), backgroundColor: ['#276747', '#c2a15c'], borderWidth: 3, borderColor: '#fffefa' }]
    },
    options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom' } } }
  });
}

/* ===================== LEITE ===================== */
let leiteCache = null;
let leiteGrafico = null;

function diasPeriodoLeite(qtd) {
  const fim = new Date();
  const inicio = new Date(); inicio.setDate(inicio.getDate() - (qtd - 1));
  return { de: inicio.toISOString().slice(0, 10), ate: fim.toISOString().slice(0, 10) };
}

const fimPreview = document.createDocumentFragment && null; // noop para linters antigos

async function carregarLeite() {
  const qtd = Number($('#leite-periodo')?.value || 14);
  const d = await api('/leite?' + new URLSearchParams(diasPeriodoLeite(qtd)));
  leiteCache = d;

  // Preço de referência em destaque
  const precoAtual = d.preco_atual == null ? null : Number(d.preco_atual);
  $('#leite-preco-atual').textContent = precoAtual == null ? 'Sem preço' : BRL(precoAtual) + '/L';
  $('#leite-preco-vigencia').textContent = d.preco_atual_vigencia
    ? `Vale desde ${fmtData(d.preco_atual_vigencia)}` + (d.proximo_preco ? ` · próximo: ${BRL(d.proximo_preco.preco_litro)} desde ${fmtData(String(d.proximo_preco.vigencia).slice(0,10))}` : '')
    : 'Cadastre um preço para calcular litros';

  // Dashboard do período
  const r = d.resumo;
  $('#leite-resumo').innerHTML = `
    <div class="card card-resumo azul"><div class="rotulo">💵 Valor recebido no período</div><div class="valor">${BRL(r.valor)}</div><div class="detalhe">${r.lancamentos} lançamento(s)</div></div>
    <div class="card card-resumo dourado"><div class="rotulo">🥛 Litros calculados</div><div class="valor">${Number(r.litros).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} L</div><div class="detalhe">valor ÷ preço${r.preco_estimado ? ` · ${r.preco_estimado} estimativa(s) usando o primeiro preço cadastrado` : ' cadastrado para a data'}${r.sem_preco ? ` · ${r.sem_preco} sem preço cadastrado` : ''}</div></div>`;

  // Gráfico por dia
  const ctx = $('#leite-grafico');
  const labels = d.diario.map(x => fmtData(x.data));
  const valores = d.diario.map(x => Number(x.valor));
  const litrosDia = d.diario.map(x => Number(x.litros));
  // com 1 dia só, barra fica estreita e a linha ganha pontos grandes para ser legível
  const umDia = labels.length <= 2;
  if (leiteGrafico) leiteGrafico.destroy();
  if (typeof Chart !== 'undefined') {
    leiteGrafico = new Chart(ctx, {
      type: 'bar',
      data: { labels, datasets: [
        { label: 'Valor recebido (R$)', data: valores, backgroundColor: '#276747', borderColor: '#1f4d33', borderWidth: 1, borderRadius: 4, yAxisID: 'y', order: 2, barPercentage: umDia ? 0.35 : 0.9, categoryPercentage: umDia ? 0.5 : 0.8 },
        { type: 'line', label: 'Litros', data: litrosDia, borderColor: '#8a6d1f', backgroundColor: '#8a6d1f', borderWidth: 2, tension: 0.3, yAxisID: 'y1', pointRadius: umDia ? 7 : 4, pointHoverRadius: umDia ? 9 : 6, pointBackgroundColor: '#8a6d1f', order: 1, showLine: !umDia }
      ] },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { boxWidth: 14, font: { size: 12 } } },
          tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${c.dataset.yAxisID === 'y1' ? Number(c.parsed.y).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' L' : BRL(c.parsed.y)}` } },
          datalabels: undefined
        },
        scales: {
          y: { beginAtZero: true, ticks: { callback: v => 'R$ ' + v } },
          y1: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, ticks: { callback: v => v + ' L' } },
          x: { ticks: { maxRotation: 0, autoSkip: true } }
        }
      }
    });
  }

  // Aviso apenas quando não existe nenhum preço cadastrado para calcular.
  const semPreco = d.sem_preco || [];
  const aviso = $('#leite-sem-preco');
  aviso.hidden = !semPreco.length;
  aviso.innerHTML = semPreco.length
    ? `<strong>${semPreco.length} lançamento(s) de Leite sem preço cadastrado — litros não calculados:</strong><ul>${semPreco.map(t => `<li>${fmtData(t.data)} · ${esc(t.descricao)} · ${BRL(t.valor)}</li>`).join('')}</ul><span>Cadastre um preço para calcular os litros.</span>`
    : '';

  // Histórico de lançamentos — atualiza dashboard e histórico na hora após criar/editar/excluir
  const tbody = $('#tabela-leite tbody');
  tbody.innerHTML = d.lancamentos.length ? d.lancamentos.map(t => `
    <tr><td>${fmtData(t.data)}</td><td class="valor-rec">${BRL(t.valor)}</td>
    <td>${t.preco_litro == null ? '—' : BRL(t.preco_litro)}${t.preco_estimado ? ' <span class="tag" title="Não há preço cadastrado para essa data; foi usado o primeiro preço disponível.">estimado</span>' : ''}</td>
    <td><strong>${t.litros == null ? '—' : Number(t.litros).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' L'}</strong>${t.preco_litro == null ? ' <span class="tag cancelado">sem preço</span>' : ''}</td>
    <td><div class="acoes-linha">
      <button class="btn" data-acao="editarTransacaoLeite" data-id="${t.transacao_id}">Editar</button>
      <button class="btn btn-perigo" data-acao="excluirTransacaoLeite" data-id="${t.transacao_id}">Excluir</button>
    </div></td></tr>`).join('')
    : '<tr><td colspan="5">Nenhum lançamento categoria Leite.</td></tr>';

  // Histórico de preços (recolhido) — somente a vigência atual leva a marca "em vigor"
  const lista = $('#leite-precos-lista');
  if (!lista.hidden) {
    const hojeLocal = dataHojeLocal();
    const vigenciaAtual = d.preco_atual_vigencia ? String(d.preco_atual_vigencia).slice(0, 10) : null;
    lista.innerHTML = d.precos.length ? d.precos.map(p => {
      const vig = String(p.vigencia).slice(0, 10);
      const emVigor = vigenciaAtual && vig === vigenciaAtual;
      const futuro = vig > hojeLocal;
      const marca = emVigor ? ' · <strong>em vigor</strong>' : futuro ? ' · programado' : ' · histórico';
      return `
      <div class="linha-item"><div class="info"><strong>${BRL(p.preco_litro)} por litro</strong><small>Vigência a partir de ${fmtData(vig)}${marca}</small></div>
      <div class="acoes-linha">
        <button class="btn" data-acao="editarLeitePreco" data-id="${p.id}">Corrigir</button>
        <button class="btn btn-perigo" data-acao="excluirLeitePreco" data-id="${p.id}">Excluir</button>
      </div></div>`;
    }).join('')
      : '<p class="lista-vazia">Sem histórico de preço.</p>';
  }
}

$('#leite-periodo')?.addEventListener('change', () => carregarLeite());

$('#btn-mudar-preco-leite')?.addEventListener('click', () => {
  const form = $('#form-leite-preco'), lista = $('#leite-precos-lista');
  const abrindo = form.hidden;
  form.hidden = !abrindo;
  lista.hidden = !abrindo;
  if (abrindo) {
    if (!$('#leite-vigencia').value) $('#leite-vigencia').value = dataHojeLocal();
    if (!$('#leite-novo-preco').value && leiteCache?.preco_atual != null)
      $('#leite-novo-preco').value = Number(leiteCache.preco_atual).toFixed(2).replace('.', ',');
    lista.innerHTML = '';
    carregarLeite();
  } else {
    $('#leite-preco-editar-id').value = '';
    $('#leite-novo-preco').value = ''; $('#leite-vigencia').value = '';
    $('#form-leite-preco button[type="submit"]').textContent = 'Salvar preço';
    $('#btn-cancelar-leite-preco').hidden = true;
  }
});

window.editarLeitePreco = id => {
  const preco = (leiteCache?.precos || []).find(p => String(p.id) === String(id));
  if (!preco) return toast('Preço não encontrado.', true);
  $('#leite-preco-editar-id').value = String(id);
  $('#leite-novo-preco').value = Number(preco.preco_litro).toFixed(2).replace('.', ',');
  $('#leite-vigencia').value = String(preco.vigencia).slice(0, 10);
  $('#form-leite-preco button[type="submit"]').textContent = 'Salvar correção';
  $('#btn-cancelar-leite-preco').hidden = false;
};

window.excluirLeitePreco = async id => {
  const preco = (leiteCache?.precos || []).find(p => String(p.id) === String(id));
  if (!preco) return toast('Preço não encontrado.', true);
  if (!await confirmarAcao(`O preço de ${BRL(preco.preco_litro)} com vigência em ${fmtData(preco.vigencia)} será removido. Lançamentos dessa data ficam sem litros calculados até você cadastrar outro preço histórico.`, { titulo: 'Excluir preço', botao: 'Excluir' })) return;
  try { await api('/leite/precos/' + id, { method: 'DELETE' }); toast('Preço removido.'); await carregarLeite(); }
  catch (err) { toast(err.message, true); }
};

$('#form-leite-preco')?.addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const idEdicao = $('#leite-preco-editar-id').value;
    if (idEdicao) {
      await api('/leite/precos/' + idEdicao, { method: 'PUT', body: { preco_litro: valorBR($('#leite-novo-preco').value), vigencia: $('#leite-vigencia').value } });
      toast('Preço corrigido.');
    } else {
      await api('/leite/precos', { method: 'POST', body: { preco_litro: valorBR($('#leite-novo-preco').value), vigencia: $('#leite-vigencia').value } });
      toast('Preço salvo. Vale a partir da vigência; lançamentos anteriores mantêm o preço da própria data.');
    }
    $('#leite-preco-editar-id').value = '';
    $('#leite-novo-preco').value = ''; $('#leite-vigencia').value = '';
    $('#form-leite-preco button[type="submit"]').textContent = 'Salvar preço';
    $('#btn-cancelar-leite-preco').hidden = true;
    await carregarLeite();
  } catch (err) { toast(err.message, true); }
});
$('#btn-cancelar-leite-preco')?.addEventListener('click', () => {
  $('#leite-preco-editar-id').value = '';
  $('#leite-novo-preco').value = ''; $('#leite-vigencia').value = '';
  $('#form-leite-preco button[type="submit"]').textContent = 'Salvar preço';
  $('#btn-cancelar-leite-preco').hidden = true;
});

// Histórico Leite → editar/excluir o lançamento e recarregar a página Leite na hora
window.editarTransacaoLeite = id => { abrirModal(id); };
window.excluirTransacaoLeite = async id => {
  if (!await confirmarAcao('Esta transação será removida do financeiro e sairá do dashboard e histórico de Leite.', { titulo: 'Excluir lançamento', botao: 'Excluir' })) return;
  try {
    await api('/transacoes/' + id, { method: 'DELETE' });
    toast('Lançamento excluído.');
    await carregarLeite();
  } catch (err) { toast(err.message, true); }
};


/* ===================== SILAGEM ===================== */
const SIL_TAGS = { colheita: '<span class="tag pago">colheita</span>', producao: '<span class="tag pago">produção</span>', uso: '<span class="tag atrasada">uso</span>', perda: '<span class="tag cancelado">perda</span>', plantio: '<span class="tag pago">plantio</span>' };
const UNIDADES_PLANTIO = { hectares: 'ha', kg: 'kg', sacos: 'sacos', mudas: 'mudas', metros: 'm' };

async function carregarSilagem() {
  const d = await api('/silagem');
  window._silagemCache = d.registros;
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
    <td><div class="acoes-linha"><button class="btn" data-acao="editarSilagem" data-id="${s.id}">Editar</button>
    <button class="btn btn-perigo" data-acao="excluirSilagem" data-id="${s.id}">Excluir</button></div></td></tr>`;
  }).join('')
    : '<tr><td colspan="9"><div class="estado-vazio"><strong>Nenhum registro de silagem</strong><span>Comece registrando a produção ou o uso de silagem.</span><button type="button" class="btn btn-primario" id="btn-nova-silagem-vazio">Registrar silagem</button></div></td></tr>';
}
$('#tabela-silagem')?.addEventListener('click', event => {
  if (event.target.closest('#btn-nova-silagem-vazio')) $('#btn-nova-silagem').click();
});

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
$('#btn-cancelar-silagem').addEventListener('click', () => {
  $('#form-silagem').reset();
  delete $('#form-silagem').dataset.id;
  $('#silagem-editar-id').value = '';
  $('#form-silagem button[type="submit"]').textContent = 'Salvar';
  $('#btn-cancelar-edicao-silagem').hidden = true;
  $('#modal-silagem').close();
});
$('#btn-cancelar-edicao-silagem').addEventListener('click', () => {
  $('#form-silagem').reset();
  $('#silagem-editar-id').value = '';
  $('#form-silagem button[type="submit"]').textContent = 'Salvar';
  $('#btn-cancelar-edicao-silagem').hidden = true;
});
$('#form-silagem').addEventListener('submit', async e => {
  e.preventDefault();
  const idEdicao = $('#silagem-editar-id').value;
  try {
    const corpo = {
      evento: $('#sil-evento').value, tipo: $('#sil-tipo').value,
      sacos: $('#sil-sacos').value ? valorBR($('#sil-sacos').value) : null, kg_por_saco: $('#sil-kg').value ? valorBR($('#sil-kg').value) : null,
      quantidade_toneladas: $('#sil-qtd').value ? valorBR($('#sil-qtd').value) : null,
      custo: valorBR($('#sil-custo').value), data: $('#sil-data').value, local_id: $('#sil-local').value || null,
      observacoes: $('#sil-obs').value || null
    };
    if (idEdicao) {
      await api('/silagem/' + idEdicao, { method: 'PUT', body: corpo });
      $('#modal-silagem').close();
      $('#silagem-editar-id').value = '';
      $('#form-silagem button[type="submit"]').textContent = 'Salvar';
      $('#btn-cancelar-edicao-silagem').hidden = true;
      toast('Registro atualizado.');
    } else {
      await api('/silagem', { method: 'POST', body: corpo });
      $('#modal-silagem').close(); toast('Silagem registrada!');
    }
    carregarSilagem();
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
  if (!await confirmarAcao('Este registro será removido do estoque e a exclusão ficará registrada no histórico. Para corrigir sem remover, use Editar.', { titulo: 'Excluir registro de silagem', botao: 'Excluir' })) return;
  try { await api('/silagem/' + id + '?confirmar=1', { method: 'DELETE' }); toast('Registro excluído, com registro no histórico.'); carregarSilagem(); }
  catch (err) { toast(err.message, true); }
};
window.editarSilagem = id => {
  const registro = (window._silagemCache || []).find(s => String(s.id) === String(id));
  if (!registro) return toast('Registro não encontrado.', true);
  $('#silagem-editar-id').value = String(id);
  $('#sil-evento').value = registro.evento;
  $('#sil-tipo').value = registro.tipo;
  $('#sil-sacos').value = registro.sacos != null ? String(registro.sacos) : '';
  $('#sil-kg').value = registro.kg_por_saco != null ? String(registro.kg_por_saco).replace('.', ',') : '';
  $('#sil-qtd').value = registro.quantidade_toneladas != null ? Number(registro.quantidade_toneladas).toFixed(2).replace('.', ',') : '';
  $('#sil-data').value = String(registro.data).slice(0, 10);
  $('#sil-local').value = registro.local_id ? String(registro.local_id) : '';
  $('#sil-custo').value = Number(registro.custo || 0).toFixed(2).replace('.', ',');
  $('#sil-obs').value = registro.observacoes || '';
  $('#form-silagem button[type="submit"]').textContent = 'Salvar alterações';
  $('#btn-cancelar-edicao-silagem').hidden = false;
  $('#modal-silagem').showModal();
  silAtualizarConversao();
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
          <button class="btn btn-perigo" data-acao="arquivarEquipamento" data-id="${e.id}">Arquivar</button>` : `<span class="tag cancelado">Arquivado</span>
          <button class="btn btn-perigo" data-acao="excluirEquipamentoArquivado" data-id="${e.id}">Excluir</button>`}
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
        ${m.equipamento_ativo ? `<button class="btn" data-acao="editarManutencao" data-id="${m.id}">Editar</button>
        <button class="btn btn-perigo" data-acao="excluirManutencao" data-id="${m.id}">Cancelar</button>` : ''}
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
    const idEdicao = $('#manutencao-editar-id').value;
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
    if (idEdicao) {
      await api('/equipamentos/manutencoes/' + idEdicao, { method: 'PUT', body: dados });
      $('#manutencao-editar-id').value = '';
      toast('Manutenção atualizada.');
    } else {
      await api('/equipamentos/manutencoes', { method: 'POST', body: dados });
      toast(concluida ? 'Manutenção registrada no histórico.' : 'Manutenção agendada.');
    }
    $('#form-manutencao').reset();
    atualizarCamposStatusManutencao();
    await carregarEquipamentos();
  } catch (err) { toast(err.message, true); }
});

window.editarManutencao = id => {
  const manutencao = manutencoesCache.find(m => Number(m.id) === Number(id));
  if (!manutencao) return toast('Manutenção não encontrada.', true);
  if (manutencao.status !== 'agendada') return toast('Somente manutenções agendadas podem ser editadas.', true);
  $('#man-equipamento').value = String(manutencao.equipamento_id);
  $('#man-titulo').value = manutencao.titulo;
  $('#man-tipo').value = manutencao.tipo;
  $('#man-status').value = 'agendada';
  $('#man-data-prevista').value = manutencao.data_prevista ? String(manutencao.data_prevista).slice(0, 10) : '';
  $('#man-horimetro-previsto').value = manutencao.horimetro_previsto == null ? '' : String(manutencao.horimetro_previsto).replace('.', ',');
  $('#man-observacoes').value = manutencao.observacoes || '';
  $('#manutencao-editar-id').value = String(id);
  atualizarCamposStatusManutencao();
  $('#form-manutencao').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('#man-titulo').focus();
  toast('Editando manutenção agendada. Salve para confirmar.');
};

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

window.excluirEquipamentoArquivado = async id => {
  const equipamento = equipamentosCache.find(e => Number(e.id) === Number(id));
  if (!equipamento) return toast('Equipamento não encontrado.', true);
  if (!await confirmarAcao(`Excluir definitivamente ${equipamento.nome}? O histórico de manutenções vinculadas será preservado, mas o equipamento sai da lista.`, { titulo: 'Excluir equipamento arquivado', botao: 'Excluir' })) return;
  try {
    await api('/equipamentos/' + id, { method: 'DELETE' });
    toast('Equipamento arquivado excluído.');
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
    ${pendentes.length ? pendentes.map(item).join('') : '<div class="estado-vazio"><strong>Nada pendente</strong><span>Adicione o primeiro item do checklist.</span><button type="button" class="btn btn-primario" id="btn-checklist-primeiro-item">Adicionar primeiro item</button></div>'}
    <h3 style="margin-top:16px">🗂️ Arquivados — apagam sozinhos após 1 dia (${feitos.length})</h3>
    ${feitos.length ? feitos.map(item).join('') : '<p>Nenhum item arquivado.</p>'}`;
}
$('#lista-checklist')?.addEventListener('click', event => {
  if (event.target.closest('#btn-checklist-primeiro-item')) $('#check-titulo').focus();
});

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
  if (!await confirmarAcao('Este item do checklist será removido.', { titulo: 'Excluir item', botao: 'Excluir' })) return;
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
  const { ano, mes } = periodoAtual();
  const qs = new URLSearchParams({ ano });
  if (mes) { qs.set('mes', mes); qs.set('vencimento', '1'); }
  const d = await api('/contas-pagar?' + qs);
  window._contasCache = d.contas;
  const totalFalta = d.contas.reduce((s, c) => s + c.falta, 0);
  const totalPago = d.contas.reduce((s, c) => s + c.pago, 0);
  const emAtraso = d.contas.flatMap(c => c.parcelas).filter(p => !p.paga && p.vencimento && p.vencimento < new Date().toISOString().slice(0,10)).length;
  $('#contas-resumo').innerHTML = `
    <div class="card card-resumo vermelho"><div class="rotulo">💸 Falta pagar</div><div class="valor">${BRL(totalFalta)}</div></div>
    <div class="card card-resumo"><div class="rotulo">✅ Já pago</div><div class="valor valor-rec">${BRL(totalPago)}</div></div>
    <div class="card card-resumo dourado"><div class="rotulo">⏰ Parcelas em atraso</div><div class="valor">${emAtraso}</div></div>`;
  $('#lista-contas-pagar').innerHTML = (d.filtro_vencimento ? '<p class="card contas-filtro-nota">Mostrando apenas contas com parcelas com vencimento neste mês. As parcelas de outros meses da mesma conta continuam no painel quando você muda o mês.</p>' : '') +
    (d.contas.length ? d.contas.map(c => `
    <div class="card">
      <div class="linha-item">
        <div class="info"><strong>${esc(c.titulo)}</strong>${c.local ? `<small> · 📍 ${esc(c.local)}</small>` : ''}${c.em_atraso ? ` <span class="tag atrasada">⏰ ${c.em_atraso} em atraso</span>` : ''}
          <small>Total recalculado: ${BRL(c.valor_total)} — falta ${BRL(c.falta)} de ${BRL(c.valor_total)}${c.proximo_vencimento ? ` · próximo venc. ${fmtData(c.proximo_vencimento)}` : ''}</small>
          <small>${c.parcelas.filter(p=>p.paga).length} de ${c.total_parcelas} pagas</small></div>
      <div class="progresso-parcelas" title="${c.parcelas.filter(p => p.paga).length} de ${c.total_parcelas} pagas"><div class="progresso-fill" style="width:${Math.round(c.pago / c.valor_total * 100)}%"></div></div>
        <button class="btn" data-acao="abrirHistoricoConta" data-id="${c.id}">Histórico</button>
        <button class="btn btn-perigo" data-acao="excluirContaPagar" data-id="${c.id}">Excluir</button>
      </div>
      <div class="parcelas-grid">
        ${c.parcelas.map(p => `
          <div class="parcela-linha ${p.paga ? 'paga' : ''}">
            <span>#${p.numero}</span><span>${fmtData(p.vencimento)}</span><span>${BRL(p.valor)}</span>
            ${p.paga
              ? `<span class="tag-paga">${p.abatimento_origem ? '✅ paga por abatimento' : '✅ paga'} ${fmtData(p.paga_em)}</span><button class="btn" data-acao="estornarParcela" data-id="${p.id}">Estornar</button>`
              : `<span class="parcela-saldo">${p.saldo < p.valor ? `Saldo em aberto: ${BRL(p.saldo)} · pago ${BRL(p.pago_acumulado)}` : ''}</span>
                 <select class="parcela-forma"><option value="dinheiro">Dinheiro</option><option value="pix">PIX</option><option value="boleto">Boleto</option><option value="transferência">Transferência</option><option value="crediário">Crediário</option></select>
                 <button class="btn" data-acao="editarParcela" data-id="${p.id}">Editar</button>
                 ${p.pago_acumulado > 0 ? `<button class="btn" data-acao="estornarParcela" data-id="${p.id}">Estornar</button>` : ''}
                 <button class="btn btn-primario" data-acao="pagarParcela" data-id="${p.id}">Pagar</button>`}
          </div>`).join('')}
      </div>
    </div>`).join('') : '<p class="card">Nenhuma conta com vencimento neste mês. Contas criadas aparecem aqui com suas parcelas. Use “Nova conta” para cadastrar.</p>');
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
      caixa: $('#cp-caixa')?.value || null,
      observacoes: $('#cp-obs').value || null
    } });
    $('#modal-conta').close();
    toast('Conta adicionada! As parcelas entram no painel de contas a pagar.');
    carregarContas();
  } catch (err) { toast(err.message, true); }
});

window.abrirHistoricoConta = async id => {
  try {
    const conta = (window._contasCache || []).find(c => String(c.id) === String(id));
    const d = await api('/contas-pagar/' + id + '/historico');
    const itens = d.historico || [];
    const horaLocal = t => { const dt = new Date(t); return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
    $('#modal-historico-conta-titulo').textContent = conta ? `Histórico · ${conta.titulo}` : 'Histórico da conta';
    $('#lista-historico-conta').innerHTML = itens.length ? itens.map(h => {
      const antesArray = Array.isArray(h.antes) ? h.antes : [];
      const depoisArray = Array.isArray(h.depois) ? h.depois : [];
      const numeros = [...new Set([...antesArray.map(p => p.numero), ...depoisArray.map(p => p.numero)])].sort((a,b) => a-b);
      const alteracoes = numeros.map(numero => {
        const a = antesArray.find(p => p.numero === numero);
        const b = depoisArray.find(p => p.numero === numero);
        const antesValor = a ? BRL(a.valor) : '—';
        const depoisValor = b ? BRL(b.valor) : '—';
        const antesSaldo = a ? BRL(a.saldo) : '—';
        const depoisSaldo = b ? BRL(b.saldo) : '—';
        return `Parcela ${numero}: valor ${esc(antesValor)} → ${esc(depoisValor)} · saldo ${esc(antesSaldo)} → ${esc(depoisSaldo)}`;
      }).join('<br>');
      const tipo = { edicao:'Edição de parcela', pagamento:'Pagamento', abatimento:'Pagamento com abatimento', parcial:'Pagamento parcial', estorno:'Estorno' }[h.tipo] || h.tipo;
      return `<article class="historico-item"><strong>${esc(tipo)}</strong><small>${esc(h.usuario_nome || h.nome || h.username || 'Usuário')} · ${esc(horaLocal(h.criado_em))}</small>${h.detalhes ? `<p>${esc(h.detalhes)}</p>` : ''}<p>${alteracoes || 'Sem alteração de parcelas.'}</p>${h.motivo ? `<p>Motivo: ${esc(h.motivo)}</p>` : ''}</article>`;
    }).join('') : '<p>Nenhuma alteração registrada nesta conta.</p>';
    $('#modal-historico-conta').showModal();
  } catch (err) { toast(err.message, true); }
};
$('#btn-fechar-historico-conta').addEventListener('click', () => $('#modal-historico-conta').close());

window.editarParcela = async id => {
  const parcela = (window._contasCache || []).flatMap(c => c.parcelas).find(p => String(p.id) === String(id));
  if (!parcela) return toast('Parcela não encontrada.', true);
  if (parcela.paga) return toast('Estorne o pagamento antes de editar esta parcela.', true);
  $('#edit-parcela-id').value = String(id);
  $('#edit-parcela-valor').value = String(Number(parcela.valor).toFixed(2)).replace('.', ',');
  $('#edit-parcela-vencimento').value = parcela.vencimento ? String(parcela.vencimento).slice(0,10) : dataHojeLocal();
  $('#edit-parcela-observacao').value = parcela.observacao || '';
  $('#edit-parcela-motivo').value = '';
  $('#edit-parcela-distribuicao').value = 'true';
  $('#edit-parcela-preview').hidden = true;
  $('#form-editar-parcela').dataset.confirmado = 'false';
  $('#form-editar-parcela').querySelector('button[type="submit"]').textContent = 'Ver prévia';
  $('#modal-editar-parcela').showModal();
};

window.pagarParcela = async (id, el) => {
  const parcela = (window._contasCache || []).flatMap(c => c.parcelas).find(p => String(p.id) === String(id));
  if (!parcela) return toast('Parcela não encontrada.', true);
  $('#pay-parcela-id').value = String(id);
  $('#pay-parcela-valor').value = String(Number(parcela.saldo != null ? parcela.saldo : parcela.valor).toFixed(2)).replace('.', ',');
  $('#pay-parcela-data').value = dataHojeLocal();
  $('#pay-parcela-forma').value = el?.closest('.parcela-linha')?.querySelector('.parcela-forma')?.value || parcela.forma || 'dinheiro';
  $('#pay-parcela-motivo').value = '';
  $('#pay-parcela-caixa').value = '';
  $('#pay-parcela-preview').hidden = true;
  $('#btn-confirmar-pagar-parcela').textContent = 'Prever pagamento';
  $('#btn-confirmar-pagar-parcela').disabled = false;
  $('#form-pagar-parcela').dataset.confirmado = 'false';
  $('#modal-pagar-parcela').showModal();
};

$('#btn-cancelar-editar-parcela').addEventListener('click', () => $('#modal-editar-parcela').close());
['edit-parcela-valor','edit-parcela-vencimento','edit-parcela-distribuicao','edit-parcela-observacao','edit-parcela-motivo'].forEach(id => {
  $('#' + id).addEventListener('input', () => {
    const form = $('#form-editar-parcela');
    form.dataset.confirmado = 'false';
    form.querySelector('button[type="submit"]').textContent = 'Ver prévia';
    $('#edit-parcela-preview').hidden = true;
  });
});
$('#form-editar-parcela').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.currentTarget;
  const valor = valorBR($('#edit-parcela-valor').value);
  if (!Number.isFinite(valor) || valor <= 0) return toast('Informe um valor maior que zero.', true);
  if (form.dataset.confirmado !== 'true') {
    try {
      const preview = await api('/contas-pagar/parcela/' + $('#edit-parcela-id').value + '/previsao-edicao', {
        method:'POST',
        body:{
          valor,
          vencimento:$('#edit-parcela-vencimento').value,
          redistribuir:$('#edit-parcela-distribuicao').value==='true'
        }
      });
      const linhas = preview.antes.map((q,i) => {
        const depois = preview.depois[i];
        return `Parcela ${q.numero}: ${BRL(q.valor)} → ${BRL(depois.valor)}${depois.paga ? ' (paga)' : ''}`;
      }).join('<br>');
      $('#edit-parcela-preview').innerHTML =
        `<strong>Prévia da alteração</strong><br>${linhas}<br><strong>Novo total da conta: ${BRL(preview.total_novo)}</strong>`;
      $('#edit-parcela-preview').hidden = false;
      form.dataset.confirmado = 'true';
      form.querySelector('button[type="submit"]').textContent = 'Confirmar alteração';
    } catch (err) { toast(err.message, true); }
    return;
  }
  try {
    await api('/contas-pagar/parcela/' + $('#edit-parcela-id').value + '/editar', {
      method:'PATCH',
      body:{
        valor,
        vencimento:$('#edit-parcela-vencimento').value,
        observacao:$('#edit-parcela-observacao').value,
        redistribuir:$('#edit-parcela-distribuicao').value==='true',
        motivo:$('#edit-parcela-motivo').value
      }
    });
    $('#modal-editar-parcela').close();
    toast('Parcela atualizada.');
    carregarContas();
  } catch (err) { toast(err.message, true); }
});

$('#btn-cancelar-pagar-parcela').addEventListener('click', () => $('#modal-pagar-parcela').close());
['pay-parcela-valor','pay-parcela-data','pay-parcela-forma','pay-parcela-caixa','pay-parcela-motivo'].forEach(id => {
  $('#' + id).addEventListener('input', () => {
    const form = $('#form-pagar-parcela');
    form.dataset.confirmado = 'false';
    $('#btn-confirmar-pagar-parcela').textContent = 'Prever pagamento';
    $('#btn-confirmar-pagar-parcela').disabled = false;
    $('#pay-parcela-preview').hidden = true;
  });
});
$('#form-pagar-parcela').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.currentTarget;
  const id = $('#pay-parcela-id').value;
  const valor = valorBR($('#pay-parcela-valor').value);
  if (!Number.isFinite(valor) || valor <= 0) return toast('Informe um valor maior que zero.', true);
  if (!$('#pay-parcela-caixa').value) return toast('Escolha de qual caixa saiu o pagamento.', true);
  if (form.dataset.confirmado !== 'true') {
    try {
      const preview = await api('/contas-pagar/parcela/' + id + '/previsao-pagamento', {
        method:'POST', body:{ valor }
      });
      const linhas = preview.antes.map((q,i) => {
        const depois = preview.depois[i];
        return `Parcela ${q.numero}: ${BRL(q.valor)} → ${depois.paga ? 'paga' : BRL(depois.saldo)}`;
      }).join('<br>');
      $('#pay-parcela-preview').innerHTML =
        `<strong>Antes e depois</strong><br>${linhas}<br><strong>Restante da conta: ${BRL(preview.restante_conta)}</strong>` +
        (preview.confirmar_excesso ? `<br><strong class="negativo">Atenção: pagamento excede o restante em ${BRL(preview.excedente)}.</strong>` : '');
      $('#pay-parcela-preview').hidden = false;
      if (preview.confirmar_excesso) {
        $('#btn-confirmar-pagar-parcela').textContent = 'Pagamento acima do limite';
        $('#btn-confirmar-pagar-parcela').disabled = true;
        form.dataset.confirmado = 'false';
      } else {
        $('#btn-confirmar-pagar-parcela').textContent = 'Confirmar pagamento';
        $('#btn-confirmar-pagar-parcela').disabled = false;
        form.dataset.confirmado = 'true';
      }
    } catch (err) { toast(err.message, true); }
    return;
  }
  try {
    await api('/contas-pagar/parcela/' + id + '/pagar', {
      method:'PATCH',
      body:{
        valor,
        paga_em:$('#pay-parcela-data').value,
        forma:$('#pay-parcela-forma').value,
        caixa:$('#pay-parcela-caixa').value,
        motivo:$('#pay-parcela-motivo').value,
        confirmar_excesso:true
      }
    });
    $('#modal-pagar-parcela').close();
    toast('Pagamento registrado.');
    carregarContas();
  } catch (err) { toast(err.message, true); }
});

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
    <div class="card card-resumo"><div class="rotulo">📈 Margem de ${periodoRotulo}</div><div class="valor">${resumo.margem == null ? '—' : resumo.margem.toFixed(1).replace('.', ',') + '%'}</div></div>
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
  const chaves = serieCompleta.map(s => s.mes);
  const saldoSerie = serieCompleta.map(s => s.saldo);
  const intervaloEixo = window.innerWidth < 480 ? 6 : 3;
  const indiceMesSelecionado = mes ? 12 + Number(mes) - 1 : -1;
  graficos.desemp?.destroy();
  graficos.desemp = new Chart($('#graf-desemp'), {
    type: 'bar',
    data: {
      labels: [...chaves.map(k => {
        const mm = Number(k.slice(5)) - 1;
        const nome = MESES[mm].slice(0, 3);
        // destaca o mês filtrado e marca dezembro com o ano para não se perder na virada
        return `${nome}${mm === 0 || mm === 11 || (mes && Number(mes) === mm + 1) ? '/' + k.slice(2, 4) : ''}`;
      })],
      datasets: [{
        label: 'Saldo mensal', data: saldoSerie,
        backgroundColor: saldoSerie.map(v => v >= 0 ? '#2e7d32' : '#c0392b'), borderRadius: 6, maxBarThickness: 18
      }]
    },
    options: {
      ...opcoesGrafico(),
      layout: { padding: { left: 8, right: window.innerWidth < 480 ? 28 : 40, top: 18 } },
      scales: {
        ...opcoesGrafico().scales,
        x: {
          offset: true,
          grid: { display: false },
          ticks: {
            autoSkip: false,
            maxRotation: 0,
            minRotation: 0,
            padding: window.innerWidth < 480 ? 2 : 5,
            align: window.innerWidth < 480 ? 'inner' : 'center',
            font: { size: window.innerWidth < 480 ? 9 : 10 },
            callback(value, index) {
              const mostrar = index === 0 || index === 12 || index === 23 ||
                index === indiceMesSelecionado || index % intervaloEixo === 0;
              return mostrar ? this.getLabelForValue(value) : '';
            }
          }
        }
      },
      plugins: {
        ...opcoesGrafico().plugins,
        legend: { ...opcoesGrafico().plugins.legend, position: 'bottom' }
      }
    },
    plugins: [resultadosRotuloRecente]
  });
  graficos.anual?.destroy();
  graficos.anual = new Chart($('#graf-anual'), {
    type: 'bar',
    data: {
      labels: [String(ano - 1), String(ano)], datasets: [
        { label: 'Receitas', data: [anoAnt?.receitas || 0, anoAt?.receitas || 0], backgroundColor: '#2e7d32', borderRadius: 6, maxBarThickness: 30 },
        { label: 'Despesas', data: [anoAnt?.despesas || 0, anoAt?.despesas || 0], backgroundColor: '#c0392b', borderRadius: 6, maxBarThickness: 30 }]
    },
    options: {
      ...opcoesGrafico(),
      layout: { padding: { left: 8, right: 14, top: 18 } }
    },
    plugins: [resultadosRotuloRecente]
  });
}

/* ---------- Utilidades ---------- */
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function corSegura(cor) { return /^#[0-9a-f]{6}$/i.test(cor || '') ? cor : '#888888'; }

/* ---------- Inicialização ---------- */
async function iniciarApp() {
  $('#tela-login').hidden = true; $('#app').hidden = false;
  atualizarPerfil();
  const rodape = document.querySelector('.rodape-dica');
  if (rodape) rodape.textContent = ['127.0.0.1', 'localhost'].includes(location.hostname)
    ? 'Ambiente local · dados somente neste computador · confirme seus backups'
    : 'Dados protegidos no banco configurado · confirme seus backups externos';
  const hoje = new Date();
  const dataHoje = hoje.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  $('#ola-usuario').textContent = 'Olá, ' + (usuario?.nome || usuario?.username || '') + ' · ' + dataHoje.charAt(0).toUpperCase() + dataHoje.slice(1);
  initPeriodo();
  const paginaHash = location.hash.slice(1);
  const pag = PAGINAS_VALIDAS.has(paginaHash) ? paginaHash : paginaAtiva();
  if (pag !== paginaAtiva()) {
    $$('.sidebar nav a').forEach(a => a.classList.toggle('ativo', a.dataset.pagina === pag));
    $$('.pagina').forEach(p => p.classList.toggle('ativo', p.id === `pagina-${pag}`));
    document.body.dataset.pagina = pag;
    sincronizarNavegacaoMobile(pag);
  }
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
    historicoTransacao: window.historicoTransacao,
    excluirOrc: window.excluirOrc, aportarMeta: window.aportarMeta, excluirMeta: window.excluirMeta,
    realizarProj: window.realizarProj, excluirProj: window.excluirProj,
    excluirProjeto: window.excluirProjeto, excluirEtapaProjeto: window.excluirEtapaProjeto,
    editarCategoria: window.editarCategoria, excluirCategoria: window.excluirCategoria };
  const actions2 = { excluirMovGado: window.excluirMovGado, abrirHistoricoConta: window.abrirHistoricoConta, editarParcela: window.editarParcela, pagarParcela: window.pagarParcela,
    estornarParcela: window.estornarParcela, excluirContaPagar: window.excluirContaPagar,
    trocarBrincoAnimal: window.trocarBrincoAnimal, venderAnimal: window.venderAnimal,
    historicoAnimal: window.historicoAnimal, excluirAnimal: window.excluirAnimal,
    duplicarTrans: window.duplicarTrans, excluirLocal: window.excluirLocal,
    excluirSilagem: window.excluirSilagem, editarSilagem: window.editarSilagem, excluirPlantio: window.excluirPlantio,
    editarLeiteVenda: window.editarLeiteVenda, excluirLeiteVenda: window.excluirLeiteVenda,
    editarLeitePreco: window.editarLeitePreco, excluirLeitePreco: window.excluirLeitePreco,
    editarTransacaoLeite: window.editarTransacaoLeite, excluirTransacaoLeite: window.excluirTransacaoLeite,
    editarCheck: window.editarCheck, excluirCheck: window.excluirCheck,
    editarEquipamento: window.editarEquipamento, atualizarHorimetro: window.atualizarHorimetro,
    editarManutencao: window.editarManutencao,
    arquivarEquipamento: window.arquivarEquipamento, excluirEquipamentoArquivado: window.excluirEquipamentoArquivado, excluirManutencao: window.excluirManutencao,
    concluirManutencao: window.abrirConclusaoManutencao };
  if (button.dataset.acao === 'alternarEtapaProjeto')
    return Promise.resolve(window.alternarEtapaProjeto(Number(button.dataset.id), button.dataset.concluida !== 'true')).catch(e => toast(e.message, true));
  if (button.dataset.acao === 'toggleCheck')
    return Promise.resolve(window.toggleCheck(Number(button.dataset.id), button, button.dataset.feito === '1')).catch(e => toast(e.message, true));
  const action = actions[button.dataset.acao] || actions2[button.dataset.acao];
  if (action) Promise.resolve(action(Number(button.dataset.id))).catch(e => toast(e.message, true));
});
