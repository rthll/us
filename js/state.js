/* ═══════════════ estado compartilhado ═══════════════
   Em ES Modules, `export let` é somente leitura para quem importa; centralizar
   os campos mutáveis em `state` evita setters repetitivos e mantém o grafo de
   dependências acíclico junto com `hooks`. */

export const album = {
  title: 'Nosso Álbum',
  subtitle: 'uma coleção dos nossos momentos favoritos',
  pages: [],
  lugares: [],
};

export const urlCache = new Map();     // id da mídia -> object URL / data URL / signed URL
export const sheetEls = [];

export const state = {
  DB: null,                            // aponta para Store (local) ou Cloud (Supabase)
  /* `EU` é o id da conta no Supabase: o mesmo nos dois aparelhos de quem entrou
     com o mesmo e-mail, e diferente entre vocês dois. Só ele vai para o jsonb;
     o e-mail fica na sessão, para mostrar na tela, e nunca é gravado. */
  EU: null,
  VIEW: 'livro',

  // Estado do livro 3D
  faces: [],                           // sequência de faces do livro
  sheets: 0,                           // número de folhas físicas
  angles: [],                          // ângulo atual de cada folha (0 … -180)
  flipped: 0,                          // folhas já viradas (estado assentado)
  anim: null,                          // animação em curso
  drag: null,                          // arraste em curso
  queue: [],                           // folhas enfileiradas (navegação por bolinhas)
  suppressClickUntil: 0,

  /* ── modo de página única ──
     Quando a lombada inteira não cabe, cada página viraria um selo de ~85px.
     Então mostramos UMA face por vez, e a câmera se desloca entre as duas
     metades do livro. Quem decide é `fit()`, por geometria.

     `half` diz qual metade está em foco: 0 = a frente da folha `flipped`
     (metade direita), 1 = o verso da folha `flipped - 1` (metade esquerda).
     Juntos eles endereçam uma face: k = 2*flipped - half.

     `cam` é o mesmo valor, porém contínuo, para a câmera poder acompanhar a
     folha durante a virada em vez de saltar no fim. */
  SOLO: false,
  half: 0,
  cam: 0,
  pan: null,                           // deslize entre as metades (sem virar folha)
  // A metade só troca quando a folha assenta: trocar no início faria a bolinha
  // ativa apontar para a face errada durante toda a animação.
  pendingHalf: null,

  // Sincronização, modais e mapas
  pendingRemote: false,
  viewing: null,                       // { pi, si } no lightbox
  editing: null,                       // { pi, si, photo, pendingFile, previewURL, lat, lon }
  uploadAbort: null,                   // AbortController do envio atual no editor
  mapa: null,
  mapaPick: null,
};

// Callbacks preenchidos por `app.js` (e `modals.js`) para evitar imports circulares.
export const hooks = {
  onAfterRebuild: null,
  onPendingRemote: null,
  onPullApplied: null,
  onIrParaFoto: null,
  onOpenCover: null,
  onOpenView: null,
  onOpenPhoto: null,
  onPaintEditor: null,
};
