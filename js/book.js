import {
  $, BOOK_W, DT_VAZIA, FLIP_MS, HINT_DESKTOP, HINT_SOLO, NARROW_MQ, PAGE_H, PAGE_W, SOLO_GAIN,
  aceitaArquivo, clamp, esc, isVideo, linhaData, newPage,
} from './config.js';
import { album, hooks, sheetEls, state, urlCache } from './state.js';
import { dropPhoto, setPhoto } from './storage.js';
import { save, saveLocalPos } from './sync.js';
import { confirmDialog, toast } from './ui.js';

const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const currentScale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--scale')) || 1;

// Índice da face em foco dentro de `state.faces`, na ordem de leitura.
const faceIndex = () => 2 * state.flipped - state.half;

/* ═══════════════ montagem do livro ═══════════════
   As faces se encadeiam assim (P = nº de páginas):

     capa | pág1     pág2 | pág3     …     [vazia] | contracapa

   A capa sempre ocupa uma face direita, então a pág. 1 cai na esquerda
   e as páginas se emparelham naturalmente. Se a contagem der ímpar,
   uma face vazia entra logo antes da contracapa. */
function buildFaces() {
  state.faces = [{ t: 'cover' }];
  album.pages.forEach((_, i) => state.faces.push({ t: 'page', i }));
  if ((state.faces.length + 1) % 2 === 1) state.faces.push({ t: 'blank' });
  state.faces.push({ t: 'backcover' });
  state.sheets = state.faces.length / 2;
}

function faceHTML(f) {
  if (f.t === 'cover') {
    return `<div class="rule"></div>
      <div class="diamond"></div>
      <h1>${esc(album.title)}</h1>
      <div class="sub">${esc(album.subtitle)}</div>
      <button class="edit-cover" data-cover title="Editar capa">✎</button>
      <div class="open-hint">toque para abrir →</div>`;
  }
  if (f.t === 'backcover') return `<div class="rule"></div><div class="fim">fim</div><div class="diamond"></div>`;
  if (f.t === 'blank') return `<span>· · ·</span>`;

  const page = album.pages[f.i];
  const slots = page.slots.map((s, j) => {
    const dt = linhaData(s);
    return `
    <div class="slot" data-page="${f.i}" data-slot="${j}" style="transform:rotate(${j % 2 ? 1.4 : -1.4}deg)">
      <div class="frame">${slotInner(s)}</div>
      <div class="cap${s.caption ? '' : ' empty'}">${esc(s.caption || 'escreva uma legenda fofa…')}</div>
      <div class="dt${dt ? '' : ' empty'}">${esc(dt || DT_VAZIA)}</div>
    </div>`;
  }).join('');
  return `<div class="paper">
      <button class="delpage" data-delpage="${f.i}" title="Remover esta página">✕</button>
      <div class="grid">${slots}</div>
    </div>
    <div class="pgnum">${f.i + 1} de ${album.pages.length}</div>`;
}

function slotInner(s) {
  const url = s.photo && urlCache.get(s.photo);
  if (url && isVideo(s.photo)) {
    // `#t=0.1` manda o navegador parar no primeiro quadro em vez de mostrar
    // um retângulo preto: é a miniatura de graça, sem gerar nem guardar uma
    // imagem de capa à parte. `muted` é o que permite ao iOS decodificar
    // esse quadro sem exigir um toque antes.
    return `<video src="${url}#t=0.1" preload="metadata" playsinline muted></video>
      <button class="playbtn" data-play aria-label="Reproduzir vídeo" title="Reproduzir"></button>`;
  }
  if (url) return `<img src="${url}" alt="">`;
  return `<div class="ph">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m3 17 5-4 4 3 3-2 6 5"/>
      </svg>
      <span>toque para adicionar<br>foto ou vídeo</span>
    </div>`;
}

export function rebuild() {
  buildFaces();
  const book = $('#book');
  sheetEls.forEach(el => el.remove());
  sheetEls.length = 0;
  if (state.angles.length !== state.sheets) {
    const old = state.angles;
    state.angles = Array.from(
      { length: state.sheets },
      (_, i) => old[i] !== undefined ? old[i] : (i < state.flipped ? -180 : 0),
    );
  }
  state.flipped = clamp(state.flipped, 0, state.sheets);

  for (let i = 0; i < state.sheets; i++) {
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    sheet.faces = []; sheet.shines = [];
    for (const [side, f] of [['front', state.faces[2 * i]], ['back', state.faces[2 * i + 1]]]) {
      const face = document.createElement('div');
      face.className = 'face ' + side + (f.t === 'cover' ? ' cover' : f.t === 'backcover' ? ' backcover' : f.t === 'blank' ? ' blank' : '');
      face.innerHTML = faceHTML(f) + '<div class="gutter"></div><div class="shine"></div>';
      sheet.appendChild(face);
      sheet.faces.push(face);
      sheet.shines.push(face.lastElementChild);
    }
    book.appendChild(sheet);
    sheetEls.push(sheet);
  }
  renderDots();
  // A régua de bolinhas acabou de mudar e ela mora no rodapé, que dita a
  // altura do palco. Sem isto, `--scale` continuava valendo a medida antiga:
  // acrescentar páginas encolhia o palco e o livro passava a estourá-lo (a
  // 320px, 409px de livro numa área de 370px, invadindo o rodapé). `fit()`
  // só era chamado em resize/orientationchange — e uma página que chega pela
  // sincronização não dispara nenhum dos dois.
  fit();
  // Uma foto que chega da outra pessoa com um painel aberto tem que aparecer
  // nele: `rebuild()` é o caminho por onde `pullRemote()` passa.
  if (hooks.onAfterRebuild) hooks.onAfterRebuild();
}

/* Atualiza um slot sem recriar o livro inteiro (evita piscar a imagem). */
export function refreshSlot(pi, si) {
  const el = document.querySelector(`.slot[data-page="${pi}"][data-slot="${si}"]`);
  if (!el) return;
  const s = album.pages[pi].slots[si];
  el.querySelector('.frame').innerHTML = slotInner(s);
  const cap = el.querySelector('.cap');
  cap.textContent = s.caption || 'escreva uma legenda fofa…';
  cap.classList.toggle('empty', !s.caption);
  const dt = el.querySelector('.dt'), txt = linhaData(s);
  dt.textContent = txt || DT_VAZIA;
  dt.classList.toggle('empty', !txt);
}

export function refreshCover() {
  document.querySelectorAll('.cover h1').forEach(e => e.textContent = album.title);
  document.querySelectorAll('.cover .sub').forEach(e => e.textContent = album.subtitle);
}

/* ═══════════════ animação ═══════════════ */
export function render() {
  let pos = 0;
  for (let i = 0; i < state.sheets; i++) pos += Math.abs(state.angles[i]) / 180;

  // `drag` NÃO entra aqui. Ele é armado em todo pointerdown, e desligar os
  // cliques nesse momento trocava o alvo do clique: o mouseup passava a
  // acertar a folha em vez da moldura, o navegador resolvia o click no
  // ancestral comum e `.closest('.slot')` devolvia null — nenhum clique
  // abria nada. Um arraste de verdade já é neutralizado por suppressClickUntil.
  const busy = !!state.anim || !!state.pan || state.queue.length > 0;
  for (let i = 0; i < state.sheets; i++) {
    const a = state.angles[i], p = Math.abs(a) / 180, el = sheetEls[i];
    el.style.transform = `rotateY(${a}deg)`;
    const moving = p > 0.001 && p < 0.999;
    el.style.zIndex = moving ? state.sheets + 10 : (a <= -90 ? i : state.sheets - i);
    el.shines[0].style.opacity = clamp(p * 2, 0, 1);
    el.shines[1].style.opacity = clamp((1 - p) * 2, 0, 1);
    // Só as duas faces à vista recebem cliques — nada por baixo intercepta.
    el.faces[0].style.pointerEvents = (!busy && i === state.flipped) ? 'auto' : 'none';
    el.faces[1].style.pointerEvents = (!busy && i === state.flipped - 1) ? 'auto' : 'none';
  }

  // No celular a viewport tem a largura de UMA página, e o livro desliza
  // por trás dela: cam 0 encosta a metade direita, cam 1 a esquerda.
  // No desktop, o livro fechado se centraliza na metade visível e o aberto
  // no todo.
  let shift = 0;
  if (state.SOLO) shift = -PAGE_W * (1 - state.cam);
  else if (pos < 1) shift = -PAGE_W / 2 * (1 - pos);
  else if (pos > state.sheets - 1) shift = PAGE_W / 2 * (pos - (state.sheets - 1));
  $('#book').style.transform = `scale(var(--scale)) translateX(${shift}px)`;
  $('#base-l').style.opacity = clamp(pos * 2, 0, 1);
  $('#base-r').style.opacity = clamp((state.sheets - pos) * 2, 0, 1);
}

export function tick() {
  const now = performance.now();
  if (state.anim) {
    const i = state.anim.i;
    const p = clamp((now - state.anim.t0) / state.anim.dur, 0, 1);
    state.angles[i] = state.anim.from + (state.anim.to - state.anim.from) * easeInOut(p);
    // A folha que gira leva a câmera junto: virar para frente termina com o
    // verso à esquerda (cam 1), voltar termina com a frente à direita (cam 0)
    // — exatamente o que |ângulo|/180 já descreve.
    if (state.SOLO) state.cam = Math.abs(state.angles[i]) / 180;
    if (p >= 1) {
      state.angles[i] = state.anim.to;
      state.flipped = state.anim.to <= -90 ? i + 1 : i;
      if (state.pendingHalf !== null) { state.half = state.pendingHalf; state.pendingHalf = null; }
      state.anim = null;
      if (state.queue.length) startFlip(state.queue.shift());
      else { updateNav(); saveLocalPos(); }
    }
  } else if (state.pan) {
    const p = clamp((now - state.pan.t0) / state.pan.dur, 0, 1);
    state.cam = state.pan.from + (state.pan.to - state.pan.from) * easeInOut(p);
    if (p >= 1) { state.pan = null; state.cam = state.half; updateNav(); saveLocalPos(); }
  }
  render();
  requestAnimationFrame(tick);
}

function startFlip(dir) {
  const i = dir > 0 ? state.flipped : state.flipped - 1;
  if (i < 0 || i >= state.sheets) { state.queue.length = 0; updateNav(); return; }
  pauseVideos();
  state.anim = {
    i,
    from: state.angles[i],
    to: dir > 0 ? -180 : 0,
    t0: performance.now(),
    dur: state.queue.length ? FLIP_MS * 0.45 : FLIP_MS,
  };
  updateNav();
}

export function turn(dir) {
  if (state.anim || state.pan || state.drag) return;
  if (state.SOLO) return turnSolo(dir);
  if (dir > 0 && state.flipped >= state.sheets) return;
  if (dir < 0 && state.flipped <= 0) return;
  startFlip(dir);
}

/* Um passo no celular é meia virada. Saindo da frente de uma folha (half 0),
   avançar vira a folha e para no verso dela; saindo do verso, avançar é só
   deslizar para a frente da folha seguinte, que já está de pé ao lado. */
function turnSolo(dir) {
  if (dir > 0) {
    // (folha, frente) só existe enquanto houver folha à direita: depois da
    // contracapa não há metade nenhuma. O botão já fica cinza aqui, mas o
    // teclado e o deslize chegam sem passar por ele.
    if (state.half === 1) { if (state.flipped < state.sheets) setHalf(0); return; }
    if (state.flipped >= state.sheets) return;
    state.pendingHalf = 1;
    startFlip(1);
  } else {
    if (state.half === 0) { if (state.flipped > 0) setHalf(1); return; }
    if (state.flipped <= 0) return;
    state.pendingHalf = 0;
    startFlip(-1);
  }
}

function setHalf(h) {
  pauseVideos();
  state.pan = { from: state.cam, to: h, t0: performance.now(), dur: 300 };
  state.half = h;
  updateNav();
}

/* Nem toda combinação de flipped/half endereça uma face: antes da capa e
   depois da contracapa não há nada. Reancorar aqui evita que uma troca de
   modo, um giro de tela ou uma página removida deixem a câmera no vazio. */
export function normalizeHalf() {
  if (!state.SOLO || state.flipped <= 0) state.half = 0;
  else if (state.flipped >= state.sheets) state.half = 1;
  if (!state.anim && !state.pan) state.cam = state.half;
}

// No celular a bolinha salta direto: encadear meia dúzia de viradas numa
// tela pequena embrulha o estômago sem informar nada.
export function jumpToFace(k) {
  if (state.anim || state.pan || state.drag) return;
  pauseVideos();
  state.flipped = k % 2 ? (k + 1) / 2 : k / 2;
  state.half = k % 2 ? 1 : 0;
  state.cam = state.half;
  state.angles = Array.from({ length: state.sheets }, (_, i) => i < state.flipped ? -180 : 0);
  updateNav();
  saveLocalPos();
}

export function goTo(target) {
  if (state.anim || state.pan || state.drag || target === state.flipped) return;
  const dir = target > state.flipped ? 1 : -1;
  state.queue = Array(Math.abs(target - state.flipped)).fill(dir);
  startFlip(state.queue.shift());
}

/* ═══════════════ navegação e régua de bolinhas ═══════════════ */
// Uma bolinha por lombada no desktop; uma por face no celular, já que lá
// cada face é uma parada da navegação.
export function renderDots() {
  const box = $('#dots');
  box.innerHTML = '';
  const n = state.SOLO ? state.faces.length : state.sheets + 1;
  for (let i = 0; i < n; i++) {
    const b = document.createElement('button');
    b.className = 'dot';
    if (state.SOLO) {
      const f = state.faces[i];
      b.title = f.t === 'cover' ? 'Capa' : f.t === 'backcover' ? 'Contracapa'
              : f.t === 'blank' ? '· · ·' : `Página ${f.i + 1}`;
      b.onclick = () => jumpToFace(i);
    } else {
      b.title = i === 0 ? 'Capa' : i === state.sheets ? 'Contracapa' : `Páginas ${i * 2 - 1}–${i * 2}`;
      b.onclick = () => goTo(i);
    }
    box.appendChild(b);
  }
  updateNav();
}

export function updateNav() {
  const busy = !!state.anim || !!state.pan;
  $('#btn-prev').disabled = busy || (state.SOLO ? state.flipped <= 0 && state.half === 0 : state.flipped <= 0);
  $('#btn-next').disabled = busy || (state.SOLO ? state.flipped >= state.sheets && state.half === 1 : state.flipped >= state.sheets);
  const on = state.SOLO ? faceIndex() : state.flipped;
  const box = $('#dots');
  document.querySelectorAll('.dot').forEach((d, i) => {
    d.classList.toggle('on', i === on);
    // Numa régua que rola, a bolinha ativa pode estar fora de vista.
    // scrollTo em vez de scrollIntoView: este não mexe nos ancestrais.
    if (i === on && box.scrollWidth > box.clientWidth) {
      box.scrollTo({ left: d.offsetLeft - (box.clientWidth - d.offsetWidth) / 2, behavior: 'smooth' });
    }
  });
}

/* ═══════════════ ajuste de escala ═══════════════
   Para o MESMO palco há duas escalas possíveis: `s2` com as duas páginas e
   `s1` com uma só. `s1` nunca é menor. Enquanto a ALTURA for o gargalo as
   duas empatam — a segunda página sai de graça, que é o caso do desktop.
   Quando a LARGURA aperta, `s2` desaba e cada página vira um selo; aí uma
   página só usa a tela inteira.

   Largura sozinha não decide isso, e era esse o erro do corte fixo em
   700px: o tablet em pé (estreito e alto) caía no modo de duas páginas e
   desperdiçava 467px de altura, enquanto 700 e 701px de largura davam
   experiências radicalmente diferentes. */
export function fit() {
  const st = $('#stage');
  // O palco escondido (outras abas) mede 0 nos dois eixos, e as contas abaixo
  // acreditam no que medem: `--scale` desabaria para o piso e o livro voltaria
  // errado da outra aba. Não é hipotético — `rebuild()` chama fit() no fim,
  // então uma página que chega pela SINCRONIZAÇÃO enquanto o mapa está aberto
  // passa por aqui. Quem reexibe o palco chama fit() de novo.
  if (!st.clientWidth || !st.clientHeight) return;
  // Onde estão as setas depende da media query, não do modo: nas laterais
  // elas comem 104px; no rodapé a folha usa a largura inteira. Em telas com
  // notch deitadas, o padding lateral do `#stage` cresce pela safe-area e
  // precisa sair da conta para o livro não invadir as setas.
  const narrow = window.matchMedia(NARROW_MQ).matches;
  const cs = getComputedStyle(st);
  const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const extraInset = Math.max(0, padX - (narrow ? 0 : 16));
  const availW = Math.max(0, st.clientWidth - extraInset - (narrow ? 10 : 104));
  const availH = st.clientHeight - 8;
  const s2 = Math.min(availW / BOOK_W, availH / PAGE_H);
  const s1 = Math.min(availW / PAGE_W, availH / PAGE_H);
  const solo = s1 > s2 * SOLO_GAIN;

  if (solo !== state.SOLO) {
    state.SOLO = solo;
    normalizeHalf();
    $('#hint').innerHTML = state.SOLO ? HINT_SOLO : HINT_DESKTOP;
    renderDots();                        // a régua de bolinhas muda de unidade
  } else {
    normalizeHalf();
  }
  document.documentElement.style.setProperty('--pages', state.SOLO ? 1 : 2);
  document.documentElement.classList.toggle('solo', state.SOLO);
  // O teto é só estético (livro gigante em monitor grande); a decisão acima
  // usa os valores crus, senão o corte mudaria de lugar por causa do teto.
  document.documentElement.style.setProperty('--scale',
    clamp(state.SOLO ? s1 : s2, 0.22, state.SOLO ? 1.7 : 1.25));
}

/* ═══════════════ vídeos inline ═══════════════ */
/* O `muted` só cai aqui, dentro do gesto do usuário: é a condição que o iOS
   impõe para tocar com som sem bloquear. O selo some e dá lugar aos
   controles nativos — daí em diante o vídeo é do navegador. */
function playVideo(btn) {
  const v = btn.parentElement.querySelector('video');
  if (!v) return;
  pauseVideos(v);
  btn.remove();
  v.muted = false;
  v.controls = true;
  v.currentTime = 0;
  v.play().catch(() => {});
}

// Um vídeo tocando numa página que saiu de vista continua com som — e no
// modo de página única a página vizinha nem está na tela.
export function pauseVideos(exceto) {
  document.querySelectorAll('.frame video').forEach(v => { if (v !== exceto) v.pause(); });
}

/* ═══════════════ páginas ═══════════════ */
async function removePage(i) {
  if (album.pages.length <= 1) { toast('O álbum precisa de pelo menos uma página.'); return; }
  const ok = await confirmDialog('Remover esta página?', `As fotos, vídeos, legendas e datas da página ${i + 1} serão apagados. Isso não pode ser desfeito.`);
  if (!ok) return;
  for (const s of album.pages[i].slots) if (s.photo) await dropPhoto(s.photo);
  album.pages.splice(i, 1);
  rebuild();                                  // recalcula `sheets` e limita `flipped`
  state.angles = Array.from({ length: state.sheets }, (_, k) => k < state.flipped ? -180 : 0);
  normalizeHalf();
  renderDots();
  save();
  toast('Página removida');
}

function endDrag() {
  if (!state.drag) return;
  const d = state.drag;
  state.drag = null;
  if (!d.moved) return;
  try { $('#stage').releasePointerCapture(d.pid); } catch (err) {}
  // Soltar o dedo depois de arrastar dispara um click — uma janela curta o
  // ignora, para o gesto não abrir o editor da foto por baixo. (Um listener
  // `once` não serviria: se o click não vier, ele engoliria o clique seguinte.)
  state.suppressClickUntil = performance.now() + 350;
  if (d.solo) {
    if (Math.abs(d.dx) > 40) turn(d.dx < 0 ? 1 : -1);
    return;
  }
  // Este caminho arma `anim` direto, sem passar por startFlip() — a pausa
  // dos vídeos precisa vir aqui também.
  pauseVideos();
  const complete = d.prog > 0.32;
  const to = d.forward ? (complete ? -180 : 0) : (complete ? 0 : -180);
  state.anim = {
    i: d.i,
    from: state.angles[d.i],
    to,
    t0: performance.now(),
    dur: FLIP_MS * (1 - d.prog * 0.55),
  };
}

export function initBook() {
  /* ── arraste no `#stage` inteiro ──
     Escuta no `#stage` inteiro (e não só no `#viewport`) para que a sobra de
     tela ao redor do livro também aceite swipe no celular. */
  $('#stage').addEventListener('pointerdown', e => {
    if (state.anim || state.pan || state.queue.length) return;
    if (e.button !== undefined && e.button !== 0) return;
    // Setas laterais são filhas do `#stage` e não devem iniciar arraste.
    // Enquanto o vídeo é só miniatura, o dedo em cima dele ainda vira a
    // página — bloquear seria tirar o swipe de um quarto da folha. Depois do
    // play os controles nativos passam a mandar no gesto: sem esta saída,
    // arrastar a barra de tempo terminava virando a página no soltar.
    if (e.target.closest('.arrow, video[controls]')) return;
    // No celular metade dos passos é um deslize entre as metades, não uma
    // virada — não há um ângulo único para o dedo comandar. Então o gesto
    // vira deslize com limiar, e a animação toca depois de soltar.
    if (state.SOLO) {
      state.drag = { solo: true, x0: e.clientX, y0: e.clientY, dx: 0, moved: false, pid: e.pointerId };
      return;
    }
    const rect = $('#book').getBoundingClientRect();
    const forward = e.clientX > rect.left + rect.width / 2;
    const i = forward ? state.flipped : state.flipped - 1;
    if (i < 0 || i >= state.sheets) return;
    state.drag = { i, forward, x0: e.clientX, y0: e.clientY, moved: false, prog: 0, pid: e.pointerId };
  });

  window.addEventListener('pointermove', e => {
    if (!state.drag || e.pointerId !== state.drag.pid) return;
    const dx = e.clientX - state.drag.x0;
    if (!state.drag.moved) {
      if (Math.abs(dx) < 7 || Math.abs(dx) < Math.abs(e.clientY - state.drag.y0)) return;
      state.drag.moved = true;
      $('#stage').setPointerCapture(state.drag.pid);
    }
    state.drag.dx = dx;
    if (state.drag.solo) return;
    const span = PAGE_W * currentScale();
    state.drag.prog = clamp((state.drag.forward ? -dx : dx) / span, 0, 1);
    state.angles[state.drag.i] = state.drag.forward ? -180 * state.drag.prog : -180 + 180 * state.drag.prog;
  });

  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  $('#btn-prev').onclick = () => turn(-1);
  $('#btn-next').onclick = () => turn(1);

  /* ── cliques no livro ── */
  $('#book').addEventListener('click', e => {
    if (performance.now() < state.suppressClickUntil) return;
    if (e.target.closest('[data-cover]')) { if (hooks.onOpenCover) hooks.onOpenCover(); return; }
    if (e.target.closest('.cover')) { turn(1); return; }
    const del = e.target.closest('[data-delpage]');
    if (del) { removePage(+del.dataset.delpage); return; }
    // Antes do teste do slot: o botão de play mora DENTRO do slot, e sem esta
    // saída antecipada tocar nele abriria o editor por cima do vídeo.
    const play = e.target.closest('[data-play]');
    if (play) { playVideo(play); return; }
    // Depois do play, os controles nativos do vídeo mandam também no clique.
    if (e.target.closest('video[controls]')) return;
    const slot = e.target.closest('.slot');
    if (slot) {
      const pi = +slot.dataset.page, si = +slot.dataset.slot;
      const s = album.pages[pi] && album.pages[pi].slots[si];
      if (s && s.photo && urlCache.get(s.photo)) {
        if (hooks.onOpenView) hooks.onOpenView(pi, si);
      } else if (hooks.onOpenPhoto) {
        hooks.onOpenPhoto(pi, si);
      }
    }
  });

  // arrastar um arquivo direto para cima de um slot
  $('#book').addEventListener('dragover', e => {
    const f = e.target.closest('.slot');
    if (!f) return;
    e.preventDefault();
    f.querySelector('.frame').classList.add('drop');
  });
  $('#book').addEventListener('dragleave', e => {
    const f = e.target.closest('.slot');
    if (f) f.querySelector('.frame').classList.remove('drop');
  });
  $('#book').addEventListener('drop', async e => {
    const slot = e.target.closest('.slot');
    if (!slot) return;
    e.preventDefault();
    const frame = slot.querySelector('.frame');
    frame.classList.remove('drop');
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!aceitaArquivo(file)) return;
    const pi = +slot.dataset.page, si = +slot.dataset.slot;
    const badge = document.createElement('div');
    badge.className = 'frame-up';
    badge.textContent = 'enviando…';
    frame.appendChild(badge);
    const res = await setPhoto(pi, si, file, {
      onProgress: f => { badge.textContent = f >= 1 ? 'finalizando…' : `enviando ${Math.round(f * 100)}%`; },
    });
    refreshSlot(pi, si);
    if (res === 'ok') save();
  });

  /* ── adicionar página e limpar álbum ── */
  $('#btn-add').onclick = () => {
    album.pages.push(newPage());
    rebuild();
    save();
    // A face da página nova é sempre `pages.length` (a capa ocupa a face 0).
    if (state.SOLO) jumpToFace(clamp(album.pages.length, 0, state.faces.length - 1));
    else goTo(Math.min(state.sheets, Math.ceil(album.pages.length / 2)));
    toast('Página adicionada');
  };

  $('#btn-clear').onclick = async () => {
    const ok = await confirmDialog('Limpar o álbum inteiro?', 'Todas as fotos, vídeos, legendas, datas, páginas e notas serão apagados definitivamente.');
    if (!ok) return;
    for (const p of album.pages) for (const s of p.slots) if (s.photo) await dropPhoto(s.photo);
    await state.DB.wipe();
    album.title = 'Nosso Álbum';
    album.subtitle = 'uma coleção dos nossos momentos favoritos';
    album.pages = Array.from({ length: 4 }, newPage);
    album.lugares = [];
    state.flipped = 0; state.angles = [];
    rebuild();
    normalizeHalf();
    updateNav();
    save();
    toast('Álbum limpo');
  };
}
