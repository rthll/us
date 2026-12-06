import { $, LEAFLET, MUNDO, PINO_JUNTO, esc, isVideo, temPonto } from './config.js';
import { album, hooks, state, urlCache } from './state.js';
import { toast } from './ui.js';

/* ── carregar o Leaflet ──
   É a terceira coisa remota do app (as outras duas são as fontes e o
   `supabase-js`), e a única que o boot NÃO paga: só vem quando a aba abre, e
   só se houver algum lugar para mostrar.

   Falhando, a aba não fica inútil — ela cai para a lista. É exatamente por
   isso que o nome do lugar é o dado principal e a coordenada, enriquecimento. */
let leafletP = null;

// Os dois mapas (a aba e o escolhedor) usam a MESMA camada, montada aqui para
// a atribuição e o maxZoom não divergirem entre eles.
export const camadaOSM = () => window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 18,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
});

export function garantirLeaflet() {
  if (leafletP) return leafletP;
  if (window.L) return Promise.resolve();
  const um = (tag, attrs) => new Promise((res, rej) => {
    const el = Object.assign(document.createElement(tag), attrs);
    el.onload = res;
    el.onerror = () => rej(new Error('CDN do mapa fora do ar'));
    // A folha do Leaflet entra no COMEÇO do <head>, antes das folhas de
    // `styles/`. Anexada no fim, ela vinha DEPOIS e vencia todo override de
    // especificidade igual — o +/- continuava branco e quadrado, e ninguém
    // percebe, porque a regra não some da folha, só perde a disputa.
    if (tag === 'link') document.head.insertBefore(el, document.head.firstChild);
    else document.head.appendChild(el);
  });
  // O CSS entra no Promise.all junto com o script: montar o mapa antes de a
  // folha chegar dá um mapa com as medidas erradas.
  leafletP = Promise.all([
    um('link', { rel: 'stylesheet', href: LEAFLET + '.css' }),
    um('script', { src: LEAFLET + '.js' }),
  // Zerar a promessa devolve o direito de tentar de novo: sem isto, uma falha
  // de rede no primeiro toque condenaria a aba até recarregar a página.
  ]).catch(err => { leafletP = null; throw err; });
  return leafletP;
}

/* ── o que existe para mostrar ──
   Lugar sem coordenada não some: vai para a lista embaixo do mapa, com o
   convite para marcar o ponto. */
export function coletarLugares() {
  const comPonto = [], semPonto = [];
  let semLugar = 0;
  album.pages.forEach((p, pi) => p.slots.forEach((s, si) => {
    if (s.place && s.place.name) (temPonto(s) ? comPonto : semPonto).push({ pi, si, s });
    else if (s.photo) semLugar++;      // slot vazio não conta como pendência
  }));
  const ordem = (a, b) =>
    a.s.place.name.localeCompare(b.s.place.name, 'pt-BR') || a.pi - b.pi || a.si - b.si;
  return { comPonto: comPonto.sort(ordem), semPonto: semPonto.sort(ordem), semLugar };
}

export const todosOsPontos = () => {
  const pts = [];
  album.pages.forEach(p => p.slots.forEach(s => { if (temPonto(s)) pts.push([s.place.lat, s.place.lon]); }));
  return pts;
};

/* ── juntar o que se sobrepõe ──
   Agrupa por distância em PIXELS, não por coordenada: no zoom de mundo, Paris
   e Roma são o mesmo lugar; no zoom de rua, duas fotos do mesmo quarteirão não
   são. Um limiar em graus não sabe disso — o mesmo número junta demais numa
   ponta e de menos na outra.

   `project(latlng, zoom)` dá a posição absoluta naquele zoom, então o resultado
   não depende de onde o mapa está panorâmicado no momento. */
export function agruparPontos(itens, zoom) {
  const grupos = [];
  itens.forEach(it => {
    const pt = state.mapa.project([it.s.place.lat, it.s.place.lon], zoom);
    const perto = grupos.find(g => pt.distanceTo(g.pt) < PINO_JUNTO);
    if (perto) perto.itens.push(it);
    else grupos.push({ pt, itens: [it] });
  });
  return grupos;
}

let camadaPinos = null;
let mapaAssinatura = '';
let pontosNoMapa = [];

// Mesmo truque do slot: o `#t=0.1` com `muted` é a miniatura do vídeo.
export function miniLugar(s) {
  const url = s.photo && urlCache.get(s.photo);
  if (url && isVideo(s.photo)) return `<video src="${url}#t=0.1" preload="metadata" playsinline muted></video>`;
  if (url) return `<img src="${url}" alt="">`;
  return '·';
}

export function renderMapa() {
  const d = coletarLugares();
  const nada = !d.comPonto.length && !d.semPonto.length;
  pintarLista(d, !nada);
  if (nada) return;                    // álbum sem lugar nenhum não puxa o CDN
  garantirLeaflet()
    .then(() => desenharMapa(d))
    .catch(() => { pintarLista(d, false); toast('Não consegui carregar o mapa — a lista continua aí.'); });
}

export function desenharMapa(d) {
  const L = window.L;
  if (!state.mapa) {
    state.mapa = L.map($('#mapa-canvas'), { minZoom: 2, worldCopyJump: true }).setView(MUNDO, 2);
    camadaOSM().addTo(state.mapa);
    // O Leaflet impede o clique dentro do popup de subir até o mapa, então o
    // botão não pode ser pego por delegação — o gancho vai no popup aberto.
    // querySelectorAll, não querySelector: o popup de um grupo tem um por foto.
    state.mapa.on('popupopen', e => {
      e.popup.getElement().querySelectorAll('[data-ir]').forEach(b => {
        b.onclick = () => { if (hooks.onIrParaFoto) hooks.onIrParaFoto(+b.dataset.ir); };
      });
    });
    // Mudou o zoom, muda o que se sobrepõe.
    state.mapa.on('zoomend', desenharPinos);
  }
  // O contêiner estava `hidden` e o Leaflet mediu zero: é o espelho exato do
  // que fit() sofre com o palco escondido.
  state.mapa.invalidateSize({ animate: false });
  pontosNoMapa = d.comPonto;

  // Reenquadra só quando o CONJUNTO de pontos muda. Reenquadrar a cada
  // sincronização jogaria fora o zoom que a pessoa acabou de dar.
  const assin = d.comPonto.map(x => x.s.place.lat + ',' + x.s.place.lon).join('|');
  if (assin && assin !== mapaAssinatura) {
    const pts = d.comPonto.map(x => [x.s.place.lat, x.s.place.lon]);
    if (pts.length === 1) state.mapa.setView(pts[0], 9);
    else state.mapa.fitBounds(pts, { padding: [34, 34], maxZoom: 12 });
  }
  mapaAssinatura = assin;
  desenharPinos();
}

/* Separado de desenharMapa() porque o agrupamento depende do ZOOM: a mesma
   lista de pontos vira um punhado de pinos no mundo e vários na cidade. */
export function desenharPinos() {
  if (!state.mapa) return;
  const L = window.L;
  if (camadaPinos) camadaPinos.remove();
  const zoom = state.mapa.getZoom();
  camadaPinos = L.layerGroup(agruparPontos(pontosNoMapa, zoom).map(g => {
    const { pi, s } = g.itens[0], n = g.itens.length;
    // O grupo é ancorado no PRIMEIRO ponto, não no centroide: é sempre um
    // lugar de verdade, e evita a média errada de quem cruza a antimeridiana.
    return L.marker([s.place.lat, s.place.lon], {
      title: n === 1 ? s.place.name : n + ' fotos por aqui',
      icon: L.divIcon({
        className: 'pino', iconSize: [46, 54], iconAnchor: [23, 54], popupAnchor: [0, -50],
        html: `<span class="pino-quadro">${miniLugar(s)}</span>` +
              (n > 1 ? `<span class="pino-conta">${n}</span>` : ''),
      }),
    }).bindPopup(n === 1 ? popupHTML(pi, s) : popupGrupoHTML(g.itens));
  })).addTo(state.mapa);
}

function popupGrupoHTML(itens) {
  return `<div class="pop pop-grupo">
    <div class="pop-nome">${itens.length} fotos por aqui</div>
    <div class="pop-lista">${itens.map(({ pi, s }) => `
      <button class="pop-item" data-ir="${pi}">
        <span class="pop-item-mini">${miniLugar(s)}</span>
        <span class="pop-item-txt">
          <span class="pop-item-nome">
            <span class="pop-item-nome-txt">${esc(s.place.name)}</span>
          </span>
          <span class="pop-item-cap">${esc(s.caption || s.date || `página ${pi + 1}`)}</span>
        </span>
      </button>`).join('')}</div>
  </div>`;
}

function popupHTML(pi, s) {
  const media = !!(s.photo && urlCache.get(s.photo));
  return `<div class="pop">
    ${media ? `<div class="pop-mini">${miniLugar(s)}</div>` : ''}
    <div class="pop-nome">${esc(s.place.name)}</div>
    ${s.caption ? `<div class="pop-cap">${esc(s.caption)}</div>` : ''}
    ${s.date ? `<div class="pop-dt">${esc(s.date)}</div>` : ''}
    <button class="btn" data-ir="${pi}">ver no álbum</button>
  </div>`;
}

/* A lista embaixo do mapa. Com `comMapa` falso — CDN fora do ar — ela absorve
   também o que tem ponto, e a aba continua servindo para alguma coisa. */
export function pintarLista(d, comMapa) {
  const box = $('#mapa-lista');
  $('#mapa-canvas').hidden = !comMapa;
  if (!d.comPonto.length && !d.semPonto.length) {
    box.innerHTML = `<div class="vazio">nenhuma foto tem lugar ainda.<br>
      abra uma foto no álbum e escreva onde ela foi.</div>`;
    return;
  }
  const lista = comMapa ? d.semPonto : d.comPonto.concat(d.semPonto);
  const n = lista.length, partes = [];
  if (comMapa) {
    partes.push(`<p class="lead">${d.comPonto.length
      ? (d.comPonto.length === 1 ? 'um ponto no mapa' : d.comPonto.length + ' pontos no mapa')
      : 'nenhum ponto marcado ainda'}</p>`);
  }
  if (n) {
    partes.push(`<p class="lead">${n === 1 ? 'um lugar' : n + ' lugares'}${
      comMapa ? ' sem ponto — abra a foto e marque no mapa' : ''}</p>`);
    partes.push(lista.map(({ pi, si, s }) => `
      <button class="lugar-item" data-page="${pi}" data-slot="${si}">
        <span class="lugar-mini">${miniLugar(s)}</span>
        <span class="lugar-txt">
          <span class="lugar-nome"><span class="lugar-nome-txt">${esc(s.place.name)}</span></span>
          ${s.caption ? `<span class="lugar-cap">${esc(s.caption)}</span>` : ''}
          <span class="lugar-dt">${esc(s.date || `página ${pi + 1}`)}</span>
        </span>
      </button>`).join(''));
  }
  if (d.semLugar) {
    partes.push(`<div class="resto">${d.semLugar === 1
      ? 'uma foto ainda sem lugar' : d.semLugar + ' fotos ainda sem lugar'}</div>`);
  }
  box.innerHTML = partes.join('');
}

export function initMap() {
  $('#mapa-lista').addEventListener('click', e => {
    const it = e.target.closest('.lugar-item');
    if (it && hooks.onIrParaFoto) hooks.onIrParaFoto(+it.dataset.page);
  });
}
