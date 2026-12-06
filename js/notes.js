import { $, LS_ORDEM, chaveLugar, esc } from './config.js';
import { album, state } from './state.js';
import { save } from './sync.js';
import { closeAll, confirmDialog, openScrim } from './ui.js';

/* ═══════════════ notas dos lugares ═══════════════
   Totalmente separado das fotos e do mapa: nem todo lugar visitado numa foto
   precisa de nota. Só aparece aqui o que o casal criar nesta aba — armazenado
   em `album.lugares` (linha `ROW_LUGARES` na nuvem), cada item com `{ nome }`
   e, quando avaliado, `notas: { "<EU>": 1..5 }`. */

const registroDe = chave => album.lugares.find(l => chaveLugar(l.nome) === chave);

export function notasValidas(notas) {
  const out = {};
  if (!notas || typeof notas !== 'object') return out;
  Object.keys(notas).forEach(k => {
    const v = notas[k];
    if (typeof v === 'number' && v >= 1 && v <= 5) out[k] = v;
  });
  return out;
}

export function mediaDe(notas) {
  const vs = Object.values(notasValidas(notas));
  return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null;
}

// 4 vira "4"; 4.5 vira "4,5". Vírgula, não ponto.
export const fmtMedia = m => (Math.round(m * 10) / 10).toFixed(m % 1 ? 1 : 0).replace('.', ',');

/* Antes desta separação, as notas moravam dentro de `slot.place.notas`.
   Ao abrir um álbum antigo, trazemos para `album.lugares` apenas os lugares de
   fotos que JÁ tinham nota — assim nenhuma avaliação já dada se perde, mas os
   lugares sem nota continuam fora da aba. Devolve `true` se algo migrou. */
export function migrarNotasAntigas() {
  const antigos = new Map();
  let limpouSlot = false;
  album.pages.forEach(p => p.slots.forEach(s => {
    if (!s.place || !s.place.notas) return;
    const validas = notasValidas(s.place.notas);
    const chave = chaveLugar(s.place.name);
    if (chave && Object.keys(validas).length) {
      let g = antigos.get(chave);
      if (!g) { g = { grafias: new Map(), notas: {} }; antigos.set(chave, g); }
      g.grafias.set(s.place.name, (g.grafias.get(s.place.name) || 0) + 1);
      Object.assign(g.notas, validas);
    }
    delete s.place.notas;
    limpouSlot = true;
  }));
  if (!limpouSlot) return false;

  antigos.forEach((g, chave) => {
    const reg = registroDe(chave);
    if (reg) {
      // Nota já existente em `album.lugares` tem prioridade sobre a antiga do slot.
      reg.notas = Object.assign({}, g.notas, notasValidas(reg.notas));
    } else {
      let nome = '', max = -1;
      g.grafias.forEach((n, txt) => { if (n > max) { max = n; nome = txt; } });
      album.lugares.push({ nome, notas: g.notas });
    }
  });
  return true;
}

/* Remove eventuais duplicatas de chave em `album.lugares` (se chegarem de fora)
   e devolve a lista pronta para exibir. */
export function listarLugares() {
  const porChave = new Map();
  album.lugares.forEach(l => {
    const chave = chaveLugar(l && l.nome);
    if (!chave) return;
    const notas = notasValidas(l.notas);
    const ja = porChave.get(chave);
    if (!ja) {
      porChave.set(chave, { chave, nome: l.nome.trim(), notas, media: mediaDe(notas) });
    } else {
      ja.notas = Object.assign({}, notas, ja.notas);
      ja.media = mediaDe(ja.notas);
    }
  });
  return [...porChave.values()];
}

export function darNota(chave, n) {
  if (!state.EU) return;
  const reg = registroDe(chave);
  if (!reg) return;
  const notas = notasValidas(reg.notas);
  let mudou = false;
  if (n === null) {
    if (state.EU in notas) { delete notas[state.EU]; mudou = true; }
  } else if (notas[state.EU] !== n) {
    notas[state.EU] = n; mudou = true;
  }
  if (!mudou) return;
  // Sem nota nenhuma, o campo sai — jsonb limpo, e o lugar continua na lista.
  if (Object.keys(notas).length) reg.notas = notas;
  else delete reg.notas;
  save();
  renderNotas();
}

const SVG_ESTRELA = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true">' +
  '<path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3-5.8 3 1.1-6.5L2.6 9.4l6.5-.9z"/></svg>';

// Estrela desenhada, não o caractere "★": em boa parte dos Androids ele vira
// emoji colorido — o mesmo motivo pelo qual o play é um triângulo de borda.
const estrelasHTML = (chave, minha) => `<div class="estrelas" data-chave="${esc(chave)}"` +
  ` role="group" aria-label="Sua nota">` +
  [1, 2, 3, 4, 5].map(n => `<button class="estrela${minha >= n ? ' on' : ''}" type="button"` +
    ` data-n="${n}" aria-label="${n} de 5"${minha === n ? ' aria-pressed="true"' : ''}>` +
    `${SVG_ESTRELA}</button>`).join('') + `</div>`;

/* Como ordenar é preferência de cada aparelho, igual à página aberta: fica no
   localStorage e nunca vai para a nuvem. */
const ORDENS = {
  nota: (a, b) => (a.media === null) - (b.media === null) || (b.media || 0) - (a.media || 0) ||
                  a.nome.localeCompare(b.nome, 'pt-BR'),
  nome: (a, b) => a.nome.localeCompare(b.nome, 'pt-BR'),
};
const ROTULO_ORDEM = { nota: 'nota', nome: 'nome' };
let ORDEM = 'nota';
try { if (ORDENS[localStorage.getItem(LS_ORDEM)]) ORDEM = localStorage.getItem(LS_ORDEM); } catch (e) {}

/* ── criar / editar um lugar na aba de notas ──
   `editandoLugar` guarda a CHAVE de quem está sendo editado, não o objeto: se
   a sincronização trocar `album.lugares` com o modal aberto, o objeto antigo
   viraria órfão e a edição gravaria no vazio. */
let editandoLugar = null;

export function abrirLugar(chave) {
  editandoLugar = chave || null;
  const reg = chave && registroDe(chave);
  $('#lg-title').textContent = reg ? 'Editar lugar' : 'Novo lugar';
  $('#lg-nome').value = reg ? reg.nome : '';
  $('#lg-del').hidden = !reg;
  $('#lg-erro').hidden = true;
  openScrim('#scrim-lugar');
  setTimeout(() => $('#lg-nome').focus(), 120);
}

function erroLugar(msg) {
  $('#lg-erro').textContent = msg;
  $('#lg-erro').hidden = false;
}

export function renderNotas() {
  const lugares = listarLugares();
  const box = $('#notas-lista');
  const botao = '<div class="add-lugar"><button class="btn" type="button" id="btn-add-lugar">' +
                '+ lugar</button></div>';
  if (!lugares.length) {
    box.innerHTML = `<div class="vazio">nenhum lugar nas notas ainda.<br>
      acrescente um lugar aqui para vocês dois avaliarem.</div>` + botao;
    return;
  }
  // Na ordem por nota, quem não tem nota vai para o FIM — daí a comparação ser
  // (a === null) - (b === null), e não o contrário: `true - false` é 1, e 1
  // manda `a` para depois.
  lugares.sort(ORDENS[ORDEM] || ORDENS.nota);

  const avaliados = lugares.filter(g => g.media !== null).length;
  const resumo = (lugares.length === 1 ? 'um lugar' : lugares.length + ' lugares') +
    (avaliados ? ` · ${avaliados === 1 ? 'um avaliado' : avaliados + ' avaliados'}` : '');
  box.innerHTML = `<p class="lead">${resumo}</p>` +
    botao +
    `<div class="ordem">${Object.keys(ORDENS).map(k =>
      `<button class="ord${k === ORDEM ? ' on' : ''}" type="button" data-ord="${k}">` +
      `${ROTULO_ORDEM[k]}</button>`).join('')}</div>` +
    lugares.map(g => {
      const minha = g.notas[state.EU];
      const outras = Object.keys(g.notas).filter(k => k !== state.EU).map(k => g.notas[k]);
      return `
      <div class="lugar-linha">
        <button class="lugar-abrir" type="button" data-chave="${esc(g.chave)}" title="Editar lugar">
          <span class="lugar-nome"><span class="lugar-nome-txt">${esc(g.nome)}</span></span>
          <span class="lugar-edit" aria-hidden="true">✎</span>
        </button>
        <span class="media${g.media === null ? ' vazia' : ''}" title="nota final">${
          g.media === null ? 'sem nota' : fmtMedia(g.media)}</span>
        <div class="notas-row">
          ${estrelasHTML(g.chave, minha || 0)}
          <span class="outra">${outras.length
            ? 'a outra nota: ' + outras.join(' e ')
            : (minha ? 'esperando a outra nota' : 'ninguém deu nota ainda')}</span>
        </div>
      </div>`;
    }).join('');
}

export function initNotes() {
  $('#lg-nome').addEventListener('input', () => { $('#lg-erro').hidden = true; });
  $('#lg-nome').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); $('#lg-save').click(); }
  });
  $('#lg-cancel').onclick = closeAll;
  $('#lg-save').onclick = () => {
    const nome = $('#lg-nome').value.trim();
    const chave = chaveLugar(nome);
    if (!chave) { erroLugar('Escreva um nome para o lugar.'); return; }
    const reg = editandoLugar && registroDe(editandoLugar);
    const conflito = album.lugares.find(l => chaveLugar(l.nome) === chave && l !== reg);
    if (conflito) { erroLugar('Já existe um lugar com esse nome na lista.'); return; }
    if (reg) reg.nome = nome;                    // renomear leva as notas junto
    else album.lugares.push({ nome });
    save();
    renderNotas();
    closeAll();
  };
  $('#lg-del').onclick = async () => {
    const chave = editandoLugar;
    const reg = chave && registroDe(chave);
    if (!reg) return;
    const nome = reg.nome;
    const ok = await confirmDialog('Apagar este lugar?',
      `"${nome}" sai da lista, com a nota que estiver nele. Isso não pode ser desfeito.`);
    if (!ok) return;
    album.lugares = album.lugares.filter(l => chaveLugar(l.nome) !== chave);
    editandoLugar = null;
    save();
    renderNotas();
  };

  $('#notas-lista').addEventListener('click', e => {
    if (e.target.closest('#btn-add-lugar')) { abrirLugar(null); return; }
    const ord = e.target.closest('.ord');
    if (ord) {
      ORDEM = ord.dataset.ord;
      try { localStorage.setItem(LS_ORDEM, ORDEM); } catch (err) {}
      renderNotas();
      return;
    }
    const est = e.target.closest('.estrela');
    if (est) {
      const chave = est.closest('.estrelas').dataset.chave;
      const n = +est.dataset.n;
      // Tocar de novo na mesma estrela tira a nota — é como se desfaz sem um
      // botão extra em cada linha.
      const reg = registroDe(chave);
      const minha = reg && notasValidas(reg.notas)[state.EU];
      darNota(chave, minha === n ? null : n);
      return;
    }
    const abrir = e.target.closest('.lugar-abrir');
    if (abrir && abrir.dataset.chave !== undefined) abrirLugar(abrir.dataset.chave);
  });
}
