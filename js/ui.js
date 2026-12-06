import { $ } from './config.js';
import { state, hooks } from './state.js';

const closeHooks = [];
let confirmResolve = null;
let toastT = null;

export function registerCloseHook(fn) {
  closeHooks.push(fn);
}

export function pararVideo(v) {
  if (v && v.src) { v.pause(); v.removeAttribute('src'); v.load(); }
}

export function openScrim(id) {
  $(id).classList.add('on');
}

export function closeAll() {
  if (state.uploadAbort) { state.uploadAbort.abort(); state.uploadAbort = null; }
  document.querySelectorAll('.scrim').forEach(s => s.classList.remove('on'));
  // O modal só some da tela; o <video> dentro dele continuaria tocando, e
  // a URL de pré-visualização é revogada logo em seguida.
  pararVideo($('#dz-video'));
  pararVideo($('#vw-video'));
  if (state.editing && state.editing.previewURL) {
    URL.revokeObjectURL(state.editing.previewURL);
    state.editing.previewURL = null;
  }
  state.viewing = null;
  for (const fn of closeHooks) fn();
  // Fechar o diálogo por fora conta como "cancelar": sem isso a promessa
  // de confirmDialog ficaria pendente para sempre.
  if (confirmResolve) { confirmResolve(false); confirmResolve = null; }
  // Mudança que chegou da outra pessoa enquanto você editava: aplica agora,
  // para não trocar o conteúdo debaixo de um formulário aberto.
  if (state.pendingRemote && hooks.onPendingRemote) hooks.onPendingRemote();
}

export function confirmDialog(title, msg) {
  $('#cf-title').textContent = title;
  $('#cf-msg').textContent = msg;
  openScrim('#scrim-confirm');
  return new Promise(res => { confirmResolve = res; });
}

// A resposta é capturada antes de closeAll(), que resolve como `false`
// qualquer diálogo ainda pendente.
function settleConfirm(v) {
  const r = confirmResolve;
  confirmResolve = null;
  closeAll();
  if (r) r(v);
}

export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), 2600);
}

export function initUI() {
  document.querySelectorAll('.scrim').forEach(s =>
    s.addEventListener('mousedown', e => { if (e.target === s) closeAll(); }));
  $('#cf-no').onclick = () => settleConfirm(false);
  $('#cf-yes').onclick = () => settleConfirm(true);
}
