import { $, aceitaArquivo, clamp, fmtDate, isVideo, linhaData } from './config.js';
import { album, state, urlCache } from './state.js';
import { pauseVideos, refreshCover, refreshSlot } from './book.js';
import { fecharPick, lugarSalvo, pintarLugar } from './picker.js';
import { dropPhoto, setPhoto } from './storage.js';
import { save } from './sync.js';
import { closeAll, openScrim, pararVideo, registerCloseHook } from './ui.js';

/* ── visualização em tela cheia (lightbox) ── */
function slotsComMidia() {
  const out = [];
  album.pages.forEach((p, pi) => p.slots.forEach((s, si) => {
    if (s.photo && urlCache.get(s.photo)) out.push({ pi, si });
  }));
  return out;
}

export function openView(pi, si) {
  const s = album.pages[pi] && album.pages[pi].slots[si];
  const url = s && s.photo && urlCache.get(s.photo);
  if (!url) { openPhoto(pi, si); return; }
  pauseVideos();
  state.viewing = { pi, si };
  const video = isVideo(s.photo);
  const img = $('#vw-img'), vid = $('#vw-video');
  img.hidden = video;
  vid.hidden = !video;
  if (video) {
    vid.src = url;
  } else {
    pararVideo(vid);
    img.src = url;
  }
  const lista = slotsComMidia();
  const idx = lista.findIndex(x => x.pi === pi && x.si === si);
  const varias = lista.length > 1;
  $('#vw-prev').hidden = !varias;
  $('#vw-next').hidden = !varias;
  $('#vw-prev').disabled = idx <= 0;
  $('#vw-next').disabled = idx < 0 || idx >= lista.length - 1;
  $('#vw-pos').textContent = `página ${pi + 1}` + (varias && idx >= 0 ? ` · ${idx + 1} de ${lista.length}` : '');

  const cap = $('#vw-cap'), dt = $('#vw-dt'), txtDt = linhaData(s);
  cap.textContent = s.caption || '';
  cap.hidden = !s.caption;
  dt.textContent = txtDt;
  dt.hidden = !txtDt;
  $('#vw-meta').hidden = !s.caption && !txtDt;
  openScrim('#scrim-view');
}

export function stepView(dir) {
  if (!state.viewing) return;
  const lista = slotsComMidia();
  const idx = lista.findIndex(x => x.pi === state.viewing.pi && x.si === state.viewing.si);
  const prox = lista[idx + dir];
  if (prox) openView(prox.pi, prox.si);
}

/* ── editor de foto / vídeo ── */
// Trocar de arquivo duas vezes seguidas segurava a escolha anterior em
// memória até a aba fechar — com vídeo isso são dezenas de MB.
function escolherArquivo(f) {
  if (state.editing.previewURL) URL.revokeObjectURL(state.editing.previewURL);
  state.editing.pendingFile = f;
  state.editing.previewURL = URL.createObjectURL(f);
  paintEditor();
}

export function paintEditor() {
  const ed = state.editing;
  const pend = ed.pendingFile;
  const url = ed.previewURL || (ed.photo && urlCache.get(ed.photo));
  // O arquivo ainda não tem id — enquanto ele estiver pendente, quem diz o
  // tipo é o próprio `type`; depois de salvo, quem diz é o id.
  const video = !!url && (pend ? pend.type.startsWith('video/') : isVideo(ed.photo));
  const v = $('#dz-video');

  $('#dz-txt').hidden     = !!url;
  $('#dz-actions').hidden = !url;
  $('#dz-img').hidden     = !url || video;
  v.hidden                = !url || !video;

  if (url && video) v.src = url;
  else if (url) $('#dz-img').src = url;
  // Trocar um vídeo por foto (ou remover) deixaria o <video> tocando ao
  // fundo, apontando para uma URL que o cancelar vai revogar.
  if (!video) { v.pause(); v.removeAttribute('src'); v.load(); }

  $('#ph-title').textContent = `${video ? 'Vídeo' : 'Foto'} ${ed.si + 1} · página ${ed.pi + 1}`;
}

export function openPhoto(pi, si) {
  const s = album.pages[pi].slots[si];
  state.editing = {
    pi, si,
    photo: s.photo,
    pendingFile: null,
    previewURL: null,
    lat: s.place ? s.place.lat : null,
    lon: s.place ? s.place.lon : null,
  };
  $('#ed-cap').value = s.caption;
  $('#ed-date').value = s.date;
  $('#ed-cal').value = '';
  $('#ed-place').value = (s.place && s.place.name) || '';
  setEditorBusy(false);
  fecharPick();                        // uma abertura nunca herda o escolhedor da anterior
  pintarLugar();
  paintEditor();
  openScrim('#scrim-photo');
  setTimeout(() => $('#ed-cap').focus(), 120);
}

function setProgresso(frac, rotulo) {
  const pct = clamp(Math.round((frac || 0) * 100), 0, 100);
  $('#ph-prog-fill').style.width = pct + '%';
  $('#ph-prog-txt').textContent = rotulo || (pct >= 100 ? 'finalizando…' : `enviando ${pct}%…`);
}

export function setEditorBusy(ocupado) {
  const btn = $('#ph-save'), cancel = $('#ph-cancel');
  btn.disabled = ocupado;
  btn.textContent = ocupado ? 'enviando…' : 'salvar';
  cancel.textContent = ocupado ? 'cancelar envio' : 'cancelar';
  $('#ph-prog').hidden = !ocupado;
  ['#ed-cap', '#ed-date', '#ed-cal', '#ed-place', '#btn-pick', '#btn-unpick', '#btn-replace', '#btn-removephoto']
    .forEach(sel => { const el = $(sel); if (el) el.disabled = ocupado; });
  $('#dz').style.pointerEvents = ocupado ? 'none' : '';
  if (!ocupado) setProgresso(0, 'preparando…');
}

/* ── editor de capa / o álbum ── */
export function openCover() {
  $('#cv-title').value = album.title;
  $('#cv-sub').value = album.subtitle;
  openScrim('#scrim-cover');
  setTimeout(() => $('#cv-title').focus(), 120);
}

export function initModals() {
  registerCloseHook(() => setEditorBusy(false));

  // lightbox
  $('#vw-close').onclick = closeAll;
  $('#vw-prev').onclick = () => stepView(-1);
  $('#vw-next').onclick = () => stepView(1);
  // Troca direto para o editor sem disparar `pendingRemote` no meio do caminho.
  $('#vw-edit').onclick = () => {
    if (!state.viewing) return;
    const { pi, si } = state.viewing;
    pararVideo($('#vw-video'));
    $('#scrim-view').classList.remove('on');
    state.viewing = null;
    openPhoto(pi, si);
  };

  let vwSwipe = null, vwSkipClick = 0;
  $('#vw-body').addEventListener('click', e => {
    if (performance.now() < vwSkipClick) return;
    if (e.target === $('#vw-body')) closeAll();
  });
  $('#vw-body').addEventListener('pointerdown', e => {
    if (e.target.closest('video[controls], .vw-nav')) return;
    vwSwipe = { x0: e.clientX, y0: e.clientY, pid: e.pointerId };
  });
  $('#vw-body').addEventListener('pointerup', e => {
    if (!vwSwipe || e.pointerId !== vwSwipe.pid) return;
    const dx = e.clientX - vwSwipe.x0, dy = e.clientY - vwSwipe.y0;
    vwSwipe = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
      vwSkipClick = performance.now() + 350;
      stepView(dx < 0 ? 1 : -1);
    }
  });
  $('#vw-body').addEventListener('pointercancel', () => { vwSwipe = null; });

  // drop-zone do editor
  // Um vídeo com controles ocupa a zona inteira: sem esta saída, mexer no
  // play ou na barra de tempo reabria o seletor de arquivos.
  $('#dz').onclick = e => { if (e.target.closest('video')) return; $('#file').click(); };
  $('#btn-replace').onclick = e => { e.stopPropagation(); $('#file').click(); };
  $('#btn-removephoto').onclick = e => {
    e.stopPropagation();
    // A URL de pré-visualização também precisa cair: enquanto ela ficava em
    // pé, paintEditor() continuava achando que havia mídia e a remoção não
    // aparecia na tela (com vídeo, ele seguia tocando).
    if (state.editing.previewURL) { URL.revokeObjectURL(state.editing.previewURL); state.editing.previewURL = null; }
    state.editing.photo = null;
    state.editing.pendingFile = null;
    paintEditor();
  };
  $('#file').onchange = e => {
    const f = e.target.files[0];
    if (!f) return;
    escolherArquivo(f);
    e.target.value = '';
  };
  $('#dz').addEventListener('dragover', e => { e.preventDefault(); $('#dz').classList.add('over'); });
  $('#dz').addEventListener('dragleave', () => $('#dz').classList.remove('over'));
  $('#dz').addEventListener('drop', e => {
    e.preventDefault();
    $('#dz').classList.remove('over');
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!aceitaArquivo(f)) return;
    escolherArquivo(f);
  });
  $('#ed-cal').onchange = e => { if (e.target.value) $('#ed-date').value = fmtDate(e.target.value); };

  // Durante o envio, "cancelar envio" só interrompe o upload e mantém o modal
  // aberto para não perder a legenda digitada. Fora do envio, fecha o modal.
  $('#ph-cancel').onclick = () => {
    if (state.uploadAbort) { state.uploadAbort.abort(); return; }
    closeAll();
  };
  $('#ph-save').onclick = async () => {
    if (state.uploadAbort) return;
    const { pi, si } = state.editing;
    const s = album.pages[pi].slots[si];
    const temNovo = !!state.editing.pendingFile;
    if (temNovo) {
      const ac = new AbortController();
      state.uploadAbort = ac;
      setEditorBusy(true);
      setProgresso(0, 'preparando…');
      const res = await setPhoto(pi, si, state.editing.pendingFile, {
        signal: ac.signal,
        onProgress: f => setProgresso(f),
      });
      if (state.uploadAbort === ac) state.uploadAbort = null;
      setEditorBusy(false);
      // Falhou ou foi cancelado: mantém a mídia anterior e deixa o modal aberto
      // (a menos que closeAll já tenha fechado por Escape/clique fora).
      if (res !== 'ok') return;
      state.editing.pendingFile = null;
      state.editing.photo = s.photo;
    } else if (!state.editing.photo && s.photo) {
      const btn = $('#ph-save');
      btn.disabled = true; btn.textContent = 'salvando…';
      await dropPhoto(s.photo);
      s.photo = null;
      btn.disabled = false; btn.textContent = 'salvar';
    }
    s.caption = $('#ed-cap').value.trim();
    s.date = $('#ed-date').value.trim();
    s.place = lugarSalvo(state.editing, $('#ed-place').value.trim());
    refreshSlot(pi, si);
    save();
    closeAll();
  };

  // capa
  $('#cv-cancel').onclick = closeAll;
  $('#cv-save').onclick = () => {
    album.title = $('#cv-title').value.trim() || 'Nosso Álbum';
    album.subtitle = $('#cv-sub').value.trim();
    refreshCover();
    save();
    closeAll();
  };
}
