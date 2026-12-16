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
    ? `Vale desde ${fmtData(d.preco_atual_vigencia)}` + (d.proximo_preco ? ` · próximo: ${BRL(d.proximo_preco.preco_litro)} desde ${fmtData(String(d.proximo_preco.vigencia).slice(0, 10))}` : '')
    : 'Cadastre um preço para calcular litros';

  // Dashboard do período
  const r = d.resumo;
  $('#leite-resumo').innerHTML = `
    <div class="card card-resumo azul"><div class="rotulo">💵 Valor recebido no período</div><div class="valor">${BRL(r.valor)}</div><div class="detalhe">${r.lancamentos} lançamento(s)</div></div>
    <div class="card card-resumo dourado"><div class="rotulo">🥛 Litros calculados</div><div class="valor">${Number(r.litros).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} L</div><div class="detalhe">valor ÷ preço vigente na data${r.sem_preco ? ` · ${r.sem_preco} sem preço` : ''}</div></div>`;

  // Gráfico por dia
  const ctx = $('#leite-grafico');
  const labels = d.diario.map(x => fmtData(x.data));
  const valores = d.diario.map(x => Number(x.valor));
  const litrosDia = d.diario.map(x => Number(x.litros));
  if (leiteGrafico) leiteGrafico.destroy();
  if (typeof Chart !== 'undefined') {
    leiteGrafico = new Chart(ctx, {
      type: 'bar',
      data: {
        labels, datasets: [
          { label: 'Valor recebido (R$)', data: valores, backgroundColor: '#276747', borderRadius: 4, yAxisID: 'y' },
          { type: 'line', label: 'Litros', data: litrosDia, borderColor: '#c2a15c', backgroundColor: '#c2a15c', tension: 0.3, yAxisID: 'y1', pointRadius: 3 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'bottom' } },
        scales: {
          y: { beginAtZero: true, ticks: { callback: v => 'R$ ' + v } },
          y1: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, ticks: { callback: v => v + ' L' } },
          x: { ticks: { maxRotation: 0, autoSkip: true } }
        }
      }
    });
  }

  // Aviso de lançamentos sem preço na data (nada é inventado)
  const semPreco = d.sem_preco || [];
  const aviso = $('#leite-sem-preco');
  aviso.hidden = !semPreco.length;
  aviso.innerHTML = semPreco.length
    ? `<strong>${semPreco.length} lançamento(s) de Leite sem preço vigente na data — litros não calculados:</strong><ul>${semPreco.map(t => `<li>${fmtData(t.data)} · ${esc(t.descricao)} · ${BRL(t.valor)}</li>`).join('')}</ul><span>Cadastre o preço histórico na data do lançamento para incluir os litros.</span>`
    : '';

  // Histórico de lançamentos
  const tbody = $('#tabela-leite tbody');
  tbody.innerHTML = d.lancamentos.length ? d.lancamentos.map(t => `
    <tr><td>${fmtData(t.data)}</td><td class="valor-rec">${BRL(t.valor)}</td>
    <td>${t.preco_litro == null ? '—' : BRL(t.preco_litro)}</td>
    <td><strong>${t.litros == null ? '—' : Number(t.litros).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' L'}</strong>${t.preco_litro == null ? ' <span class="tag cancelado">sem preço</span>' : ''}</td>
    <td><div class="acoes-linha">
      <button class="btn" data-acao="editarTransacaoLeite" data-id="${t.transacao_id}">Editar</button>
      <button class="btn btn-perigo" data-acao="excluirTransacaoLeite" data-id="${t.transacao_id}">Excluir</button>
    </div></td></tr>`).join('')
    : '<tr><td colspan="5">Nenhum lançamento categoria Leite.</td></tr>';

  // Histórico de preços (recolhido)
  const lista = $('#leite-precos-lista');
  if (!lista.hidden) {
    lista.innerHTML = d.precos.length ? d.precos.map(p => `
      <div class="linha-item"><div class="info"><strong>${BRL(p.preco_litro)} por litro</strong><small>Vigência a partir de ${fmtData(p.vigencia)}${String(p.vigencia).slice(0, 10) <= d.periodo.ate ? ' · em vigor' : ' · programado'}</small></div>
      <div class="acoes-linha">
        <button class="btn" data-acao="editarLeitePreco" data-id="${p.id}">Corrigir</button>
        <button class="btn btn-perigo" data-acao="excluirLeitePreco" data-id="${p.id}">Excluir</button>
      </div></div>`).join('')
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

// Histórico Leite → editar/excluir o lançamento em Lançamentos
window.editarTransacaoLeite = id => { abrirModal(id); };
window.excluirTransacaoLeite = async id => { window.excluirTrans(id); };

