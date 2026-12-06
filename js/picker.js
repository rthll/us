import { $, MUNDO, NOMINATIM_URL, esc } from './config.js';
import { hooks, state } from './state.js';
import { camadaOSM, garantirLeaflet, todosOsPontos } from './map.js';
import { registerCloseHook, toast } from './ui.js';

/* ── busca por endereço no escolhedor (Nominatim / OpenStreetMap) ──
   Única funcionalidade que envia texto digitado para fora do par de aparelhos:
   só dispara quando o usuário clica em "buscar" ou aperta Enter — nunca envia
   sozinha o que já está gravado no álbum. */
let pickAbort = null;
let pickResultados = [];

export function limparBuscaPick() {
  if (pickAbort) { pickAbort.abort(); pickAbort = null; }
  pickResultados = [];
  const box = $('#pick-res');
  if (box) { box.hidden = true; box.innerHTML = ''; }
  const btn = $('#pick-go');
  if (btn) { btn.disabled = false; btn.textContent = 'buscar'; }
}

export async function buscarNoMapa() {
  const q = $('#pick-q').value.trim();
  const box = $('#pick-res'), btn = $('#pick-go');
  if (!q) { limparBuscaPick(); return; }
  if (pickAbort) pickAbort.abort();
  const ac = new AbortController();
  pickAbort = ac;
  const t = setTimeout(() => ac.abort(), 10000);
  btn.disabled = true; btn.textContent = '…';
  box.hidden = false;
  box.innerHTML = '<div class="pick-res-msg">procurando…</div>';
  try {
    const url = `${NOMINATIM_URL}?format=jsonv2&limit=5&accept-language=pt-BR&q=${encodeURIComponent(q)}`;
    const resp = await fetch(url, { signal: ac.signal, headers: { Accept: 'application/json' } });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    if (pickAbort !== ac) return;
    pickResultados = Array.isArray(data) ? data : [];
    if (!pickResultados.length) {
      box.innerHTML = '<div class="pick-res-msg">nada encontrado — arraste o mapa manualmente</div>';
      return;
    }
    box.innerHTML = pickResultados.map((it, i) => {
      const partes = String(it.display_name || '').split(',').map(s => s.trim()).filter(Boolean);
      const nome = it.name || partes[0] || q;
      const resto = partes.slice(partes[0] === nome ? 1 : 0).join(', ');
      return `<button class="pick-res-item" type="button" data-idx="${i}">
        <span class="pick-res-nome">${esc(nome)}</span>
        ${resto ? `<span class="pick-res-sub">${esc(resto)}</span>` : ''}
      </button>`;
    }).join('');
  } catch (err) {
    if (pickAbort !== ac) return;
    box.innerHTML = '<div class="pick-res-msg">não consegui buscar agora — arraste o mapa manualmente</div>';
  } finally {
    clearTimeout(t);
    if (pickAbort === ac) {
      pickAbort = null;
      btn.disabled = false; btn.textContent = 'buscar';
    }
  }
}

/* ── escolher o ponto ──
   Segundo mapa do app, dentro do editor. O contêiner nunca é reescrito, então
   a instância sobrevive de uma abertura para a outra — só precisa remedir,
   porque passou o tempo todo `hidden`. */
export function abrirPick() {
  // O escolhedor toma o modal INTEIRO, não só o lugar da drop-zone. Com o
  // formulário embaixo, no celular deitado o modal precisava rolar — e rolar
  // com o dedo em cima do mapa arrasta o mapa, não o modal.
  $('#dz').hidden = true;
  $('#ph-form').hidden = true;
  $('#pick').hidden = false;
  $('#ph-title').textContent = 'Onde foi?';
  limparBuscaPick();
  // Pré-preenche só o campo de texto (sem disparar busca automática).
  $('#pick-q').value = $('#ed-place').value.trim();
  if (!state.mapaPick) {
    state.mapaPick = window.L.map($('#pick-map'), { minZoom: 2, worldCopyJump: true });
    camadaOSM().addTo(state.mapaPick);
    state.mapaPick.on('mousedown dragstart', () => { if (!$('#pick-res').hidden) limparBuscaPick(); });
  }
  state.mapaPick.invalidateSize({ animate: false });
  // Onde começar, em ordem de utilidade: o ponto desta foto, senão a região
  // onde o álbum já acontece, senão o mundo. A média das coordenadas NÃO
  // serviria — entre Paris e Florianópolis ela cai no meio do Atlântico.
  const pts = todosOsPontos();
  if (typeof state.editing.lat === 'number') state.mapaPick.setView([state.editing.lat, state.editing.lon], 12);
  else if (pts.length === 1) state.mapaPick.setView(pts[0], 8);
  else if (pts.length) state.mapaPick.fitBounds(pts, { padding: [24, 24], maxZoom: 6 });
  else state.mapaPick.setView(MUNDO, 2);
}

export function fecharPick() {
  limparBuscaPick();
  $('#pick').hidden = true;
  $('#dz').hidden = false;
  $('#ph-form').hidden = false;
  if (state.editing && hooks.onPaintEditor) hooks.onPaintEditor(); // devolve o título ("Foto 1 · página 1")
}

export function pintarLugar() {
  const tem = typeof state.editing.lat === 'number';
  $('#place-status').textContent = tem ? 'ponto marcado' : 'sem ponto no mapa';
  $('#btn-pick').textContent = tem ? 'mover' : 'marcar no mapa';
  $('#btn-unpick').hidden = !tem;
}

/* O nome é o dado principal do lugar; `lat`/`lon` são enriquecimento. Apagar o
   nome joga o lugar inteiro fora, mas EDITAR o nome preserva a coordenada —
   senão corrigir um acento perderia o ponto. `origem` é o `state.editing`, não
   o slot: é lá que o escolhedor deixa o que a pessoa acabou de marcar. */
export function lugarSalvo(origem, nome) {
  if (!nome) return null;
  const num = v => typeof v === 'number' ? v : null;
  return { name: nome, lat: num(origem && origem.lat), lon: num(origem && origem.lon) };
}

export function initPicker() {
  registerCloseHook(limparBuscaPick);

  $('#btn-pick').onclick = async () => {
    const b = $('#btn-pick'), rotulo = b.textContent;
    b.disabled = true; b.textContent = 'abrindo…';
    try {
      await garantirLeaflet();
    } catch (e) {
      toast('Não consegui carregar o mapa — dá para escrever só o nome do lugar.');
      return;
    } finally {
      b.disabled = false; b.textContent = rotulo;
    }
    abrirPick();
  };

  $('#pick-go').onclick = buscarNoMapa;
  $('#pick-q').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); buscarNoMapa(); }
  });
  $('#pick-q').addEventListener('input', () => {
    if (!$('#pick-q').value.trim()) limparBuscaPick();
  });
  $('#pick-res').addEventListener('click', e => {
    const b = e.target.closest('.pick-res-item');
    if (!b) return;
    const it = pickResultados[+b.dataset.idx];
    if (!it) return;
    const lat = parseFloat(it.lat), lon = parseFloat(it.lon);
    if (Array.isArray(it.boundingbox) && it.boundingbox.length === 4) {
      const [s, n, w, l] = it.boundingbox.map(parseFloat);
      if ([s, n, w, l].every(Number.isFinite)) {
        state.mapaPick.fitBounds([[s, w], [n, l]], { padding: [18, 18], maxZoom: 15 });
      } else if (Number.isFinite(lat) && Number.isFinite(lon)) {
        state.mapaPick.setView([lat, lon], 14);
      }
    } else if (Number.isFinite(lat) && Number.isFinite(lon)) {
      state.mapaPick.setView([lat, lon], 14);
    }
    // Só preenche o nome do local se o usuário ainda não escreveu nenhum.
    if (!$('#ed-place').value.trim()) {
      const curto = String(it.name || (it.display_name || '').split(',')[0] || '').trim();
      if (curto) $('#ed-place').value = curto.slice(0, 60);
    }
    limparBuscaPick();
  });

  $('#pick-cancel').onclick = fecharPick;
  $('#pick-ok').onclick = () => {
    const c = state.mapaPick.getCenter();
    // 6 casas decimais são ~10 cm. Além disso é ruído de ponto flutuante que só
    // engorda o jsonb e faz a assinatura do mapa mudar à toa.
    state.editing.lat = +c.lat.toFixed(6);
    state.editing.lon = +c.lng.toFixed(6);
    fecharPick();
    pintarLugar();
  };
  $('#btn-unpick').onclick = () => { state.editing.lat = state.editing.lon = null; pintarLugar(); };
}
