import { $, CLIENT_ID, CLOUD, LS_FLIPPED, lugaresSalvos } from './config.js';
import { album, hooks, state } from './state.js';
import { Cloud } from './storage.js';
import { confirmDialog, toast } from './ui.js';

/* ═══════════════ persistência ═══════════════ */
let saveT = null;
let salvando = false;
let salvarDeNovo = false;
let pullT = null;

export function setSync(estado, msg) {
  if (!CLOUD) return;
  const el = $('#sync');
  el.hidden = false;
  el.className = 'sync' + (estado === 'saving' ? ' saving' : estado === 'bad' ? ' bad' : '');
  // Em tela estreita só o LED aparece — o texto tem que sobreviver aqui.
  el.title = msg;
  el.setAttribute('aria-label', msg);
  $('#sync-txt').textContent = msg;
}

// A página aberta é preferência de cada aparelho, não conteúdo do álbum:
// fica só aqui, e virar página nunca gera escrita na nuvem.
// Guardado como "3" ou "3:1" — o sufixo é a metade em foco no celular.
// Valores antigos, sem sufixo, continuam sendo lidos.
export function saveLocalPos() {
  try { localStorage.setItem(LS_FLIPPED, state.half ? state.flipped + ':1' : String(state.flipped)); } catch (e) {}
}

export function save() {
  saveLocalPos();
  clearTimeout(saveT);
  saveT = setTimeout(flush, CLOUD ? 700 : 220);
}

export async function flush() {
  if (salvando) { salvarDeNovo = true; return; }
  salvando = true;
  setSync('saving', 'salvando…');
  let ok = true;
  try {
    await state.DB.saveMeta({
      title: album.title,
      subtitle: album.subtitle,
      pages: album.pages,
      lugares: album.lugares,
    });
  } catch (e) { ok = false; console.error(e); }
  salvando = false;
  if (ok) {
    setSync('ok', 'sincronizado');
    if (salvarDeNovo) { salvarDeNovo = false; flush(); }
  } else {
    setSync('bad', 'erro — tentando de novo');
    if (!CLOUD) toast('Não consegui salvar as alterações.');
    salvarDeNovo = false;
    setTimeout(flush, 5000);
  }
}

/* ═══════════════ login (modo nuvem) ═══════════════ */
const ERROS = [
  [/invalid login credentials/i, 'E-mail ou senha incorretos.'],
  [/email not confirmed/i,       'Confirme seu e-mail pelo link que enviamos e tente de novo.'],
  [/user already registered/i,   'Esse e-mail já tem conta — escolha "entrar".'],
  [/signups? not allowed|disabled/i, 'A criação de contas está desativada neste álbum.'],
  [/at least 6/i,                'A senha precisa ter ao menos 6 caracteres.'],
  [/rate limit|too many/i,       'Muitas tentativas seguidas. Espere um minuto.'],
];
const traduzErro = m => (ERROS.find(([re]) => re.test(m || '')) || [null, m])[1];

export function showGate() {
  const gate = $('#gate'), err = $('#gate-err');
  let modo = 'login';
  gate.hidden = false;
  $('#boot').classList.add('off');
  return new Promise(resolve => {
    $('#gate-toggle').onclick = () => {
      modo = modo === 'login' ? 'signup' : 'login';
      const ent = modo === 'login';
      $('#gate-title').textContent   = ent ? 'Entrar no álbum' : 'Criar conta';
      $('#gate-submit').textContent  = ent ? 'entrar' : 'criar conta';
      $('#gate-alt-txt').textContent = ent ? 'ainda não tem conta?' : 'já tem conta?';
      $('#gate-toggle').textContent  = ent ? 'criar uma' : 'entrar';
      $('#gate-pass').autocomplete   = ent ? 'current-password' : 'new-password';
      err.hidden = true;
    };
    $('#gate-form').onsubmit = async e => {
      e.preventDefault();
      const btn = $('#gate-submit'), rotulo = btn.textContent;
      btn.disabled = true; btn.textContent = 'aguarde…'; err.hidden = true;
      const email = $('#gate-email').value.trim(), password = $('#gate-pass').value;
      let res;
      try {
        res = modo === 'login'
          ? await Cloud.sb.auth.signInWithPassword({ email, password })
          : await Cloud.sb.auth.signUp({ email, password });
      } catch (ex) { res = { error: ex }; }
      btn.disabled = false; btn.textContent = rotulo;
      if (res.error) { err.textContent = traduzErro(res.error.message); err.hidden = false; return; }
      // Sem sessão após cadastro = confirmação por e-mail está ligada.
      if (!res.data || !res.data.session) {
        err.textContent = 'Conta criada. Confirme pelo link enviado ao seu e-mail e depois entre.';
        err.hidden = false;
        return;
      }
      gate.hidden = true;
      resolve();
    };
  });
}

/* ═══════════════ sincronização em tempo real ═══════════════ */
export function watchRemote() {
  Cloud.sb.channel('album-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'album' }, payload => {
      // Ignora o eco da própria gravação.
      if (payload.new && payload.new.updated_by === CLIENT_ID) return;
      if (document.querySelector('.scrim.on')) { state.pendingRemote = true; return; }
      agendarPull();
    })
    .subscribe();
}

/* Uma gravação mexe nas DUAS linhas, e o realtime avisa uma vez por linha.
   Sem juntar, o álbum recarregaria e avisaria duas vezes por gravação da outra
   pessoa. A janela é curta — o suficiente para os dois eventos do mesmo
   upsert caberem nela. */
export function agendarPull() {
  clearTimeout(pullT);
  pullT = setTimeout(pullRemote, 200);
}

export async function pullRemote() {
  state.pendingRemote = false;
  let saved = null;
  try { saved = await state.DB.loadMeta(); } catch (e) { console.error(e); return; }
  if (!saved || !Array.isArray(saved.pages) || !saved.pages.length) return;
  album.title = saved.title || album.title;
  album.subtitle = saved.subtitle !== undefined ? saved.subtitle : album.subtitle;
  album.pages = saved.pages;
  album.lugares = lugaresSalvos(saved);
  if (hooks.onPullApplied) await hooks.onPullApplied();
  toast('Álbum atualizado');
}

export function initSync() {
  hooks.onPendingRemote = pullRemote;
  $('#btn-logout').onclick = async () => {
    const ok = await confirmDialog('Sair da conta?', 'O álbum continua guardado na nuvem — é só entrar de novo.');
    if (!ok) return;
    await Cloud.sb.auth.signOut();
    location.reload();
  };
}
