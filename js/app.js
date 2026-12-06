import {
  $, CLOUD, LS_FLIPPED, VISTAS,
  clamp, euDesteNavegador, idDaSessao, lugaresSalvos, newPage,
} from './config.js';
import { album, hooks, state } from './state.js';
import {
  fit, goTo, initBook, jumpToFace, normalizeHalf, pauseVideos,
  rebuild, render, tick, turn, updateNav,
} from './book.js';
import { initMap, renderMapa } from './map.js';
import { initModals, openCover, openPhoto, openView, paintEditor, stepView } from './modals.js';
import { initNotes, migrarNotasAntigas, renderNotas } from './notes.js';
import { initPicker } from './picker.js';
import { Cloud, hydratePhotos } from './storage.js';
import { initSync, save, setSync, showGate, watchRemote } from './sync.js';
import { closeAll, initUI, toast } from './ui.js';

/* ═══════════════ troca de vistas ═══════════════
   Trocar de vista esconde o PALCO, que é medido por fit() — daí o cuidado dos
   dois lados: fit() desiste com medida zero e é chamado de novo quando o livro
   volta. Esconde por atributo `hidden`, não por classe, porque
   `[hidden]{display:none !important}` venceria qualquer `display` de autor. */
function setView(v) {
  if (v === state.VIEW || !VISTAS.includes(v)) return;
  state.VIEW = v;
  const livro = v === 'livro';
  // Trocar de aba é a quinta maneira de um vídeo sair de vista (as outras
  // quatro são as que mudam de página) — sem isto o som continua tocando.
  pauseVideos();
  $('#stage').hidden     = !livro;   // as setas são FILHAS do palco e vão junto
  $('#footer').hidden    = !livro;   // o rodapé é irmão: precisa do seu próprio
  $('#mapview').hidden   = v !== 'mapa';
  $('#notasview').hidden = v !== 'notas';
  $('#btn-add').hidden   = !livro;   // age sobre o livro
  document.querySelectorAll('.seg').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  if (livro) fit();                  // o palco voltou a ter tamanho
  else if (v === 'mapa') renderMapa();
  else renderNotas();
}

/* A face da página `i` é sempre `i + 1`, porque a capa ocupa a face 0.
   SOLO só é lido DEPOIS de setView(), que chama fit() — é lá que o modo
   pode mudar, e ler antes endereçaria pela régua errada. */
function irParaFoto(pi) {
  setView('livro');
  const k = clamp(pi + 1, 0, state.faces.length - 1);
  if (state.SOLO) jumpToFace(k);
  else goTo(clamp(k % 2 ? (k + 1) / 2 : k / 2, 0, state.sheets));
}

// Conecta os módulos sem criar ciclos de import.
hooks.onAfterRebuild = () => {
  if (state.VIEW === 'mapa') renderMapa();
  else if (state.VIEW === 'notas') renderNotas();
};
hooks.onPullApplied = async () => {
  migrarNotasAntigas();
  await hydratePhotos();
  rebuild();
  state.flipped = clamp(state.flipped, 0, state.sheets);
  state.angles = Array.from({ length: state.sheets }, (_, i) => i < state.flipped ? -180 : 0);
  normalizeHalf();
  updateNav();
};
hooks.onIrParaFoto = irParaFoto;
hooks.onOpenView = openView;
hooks.onOpenPhoto = openPhoto;
hooks.onOpenCover = openCover;
hooks.onPaintEditor = paintEditor;

// Inicializa listeners de cada módulo (initSync por último para que
// `pendingRemote` rode ao final de closeAll(), após limpar busca e editor).
initUI();
initBook();
initMap();
initPicker();
initNotes();
initModals();
initSync();

// Navegação de topo e eventos globais
$('#segs').addEventListener('click', e => {
  const b = e.target.closest('.seg');
  if (b) setView(b.dataset.view);
});
$('#btn-more').onclick = openCover;

window.addEventListener('keydown', e => {
  if ($('#scrim-view').classList.contains('on')) {
    if (e.key === 'Escape') closeAll();
    else if (e.key === 'ArrowRight') stepView(1);
    else if (e.key === 'ArrowLeft') stepView(-1);
    return;
  }
  if (document.querySelector('.scrim.on')) { if (e.key === 'Escape') closeAll(); return; }
  if (state.VIEW !== 'livro') return;  // as setas viram página, e não há página à vista
  if (e.key === 'ArrowRight') turn(1);
  else if (e.key === 'ArrowLeft') turn(-1);
});

window.addEventListener('resize', () => {
  fit();
  // Mesma razão do invalidateSize() ao abrir a aba: o Leaflet guarda o tamanho
  // que mediu e não descobre sozinho que o contêiner mudou.
  if (state.mapa && state.VIEW === 'mapa') state.mapa.invalidateSize({ animate: false });
});
// O giro da tela nem sempre dispara resize a tempo no iOS.
window.addEventListener('orientationchange', () => setTimeout(fit, 120));

/* ═══════════════ início ═══════════════ */
(async function init() {
  if (CLOUD) {
    state.DB = Cloud;
    try {
      await state.DB.init();
      if (!(await state.DB.session())) await showGate();
    } catch (e) {
      console.error(e);
      $('#boot').textContent = 'não consegui conectar à nuvem — verifique a conexão e recarregue';
      return;
    }
    $('#btn-logout').hidden = false;
    // Depois do gate a sessão existe; a de antes dele podia ser nula.
    const ses = await state.DB.session();
    state.EU = idDaSessao(ses);
    const email = ses && ses.user && ses.user.email;
    if (email) {
      $('#conta-eu').textContent = 'conectado como ' + email;
      $('#conta-eu').hidden = false;
    }
    setSync('ok', 'sincronizado');
  } else {
    await state.DB.init();
    state.EU = euDesteNavegador();
  }

  let saved = null;
  try { saved = await state.DB.loadMeta(); }
  catch (e) { console.error(e); setSync('bad', 'erro ao carregar'); }

  let migrou = false;
  if (saved && Array.isArray(saved.pages) && saved.pages.length) {
    album.title = saved.title || album.title;
    album.subtitle = saved.subtitle !== undefined ? saved.subtitle : album.subtitle;
    album.pages = saved.pages;
    album.lugares = lugaresSalvos(saved);
    migrou = migrarNotasAntigas();
  } else {
    album.pages = Array.from({ length: 4 }, newPage);
  }
  const pos = String(localStorage.getItem(LS_FLIPPED) || '0').split(':');
  state.flipped = parseInt(pos[0], 10) || 0;
  state.half = pos[1] ? 1 : 0;

  await hydratePhotos();
  if (migrou) save();

  rebuild();
  state.flipped = clamp(state.flipped, 0, state.sheets);
  state.angles = Array.from({ length: state.sheets }, (_, i) => i < state.flipped ? -180 : 0);
  fit();
  updateNav();
  render();
  requestAnimationFrame(tick);
  $('#boot').classList.add('off');
  setTimeout(() => { const b = $('#boot'); if (b) b.remove(); }, 400);

  if (CLOUD) watchRemote();
  else if (state.DB.mode === 'ls') {
    setTimeout(() => toast('Armazenamento reduzido neste navegador — as fotos são comprimidas mais.'), 900);
  }
})();
