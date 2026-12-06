/* ═══════════════ constantes ═══════════════ */
export const PAGE_W = 470;
export const PAGE_H = 620;
export const BOOK_W = PAGE_W * 2;
export const SLOTS_PER_PAGE = 4;
export const FLIP_MS = 620;
export const DB_NAME = 'album-casal';
export const DB_VER = 1;
export const S_META = 'meta';
export const S_PHOTOS = 'photos';
export const LS_PREFIX = 'album-casal:';
export const MESES = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];

export const DT_VAZIA = 'lugar · data';
export const VISTAS = ['livro', 'mapa', 'notas'];
export const SOLO_GAIN = 1.15;                  // ganho mínimo para largar a 2ª página
export const NARROW_MQ = '(max-width:700px)';   // idêntico ao @media: setas no rodapé
export const HINT_DESKTOP = 'arraste a página para virar · <kbd>←</kbd> <kbd>→</kbd> também viram · clique numa foto para abrir';
export const HINT_SOLO    = 'deslize para virar · toque numa foto para abrir';

export const LEAFLET = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet';
export const MUNDO = [12, -20];                 // enquadramento de partida, sem ponto nenhum
export const PINO_JUNTO = 50;                   // px; o pino tem 46 de largura
export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

/* ═══════════════ helpers puros ═══════════════ */
export const $ = s => document.querySelector(s);
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const uid = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const fmtDate = iso => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MESES[m - 1]} ${y}`;
};
export const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));

/* ── a linha de baixo do slot ──
   Lugar e data dividem o MESMO elemento de propósito. A `.dt` já é uma linha
   só, com reticências, então o lugar entra sem roubar um pixel de altura da
   foto — que é exatamente o que uma quarta linha no slot faria. O `place`
   pode chegar `undefined` das páginas salvas antes deste campo existir. */
export const linhaData = s => [s.place && s.place.name, s.date].filter(Boolean).join(' · ');

export const newPage = () => ({
  slots: Array.from({ length: SLOTS_PER_PAGE }, () => ({ photo: null, caption: '', date: '', place: null })),
});

// Álbum salvo antes desta linha existir chega sem `lugares`; vazio é o certo.
export const lugaresSalvos = saved => Array.isArray(saved && saved.lugares) ? saved.lugares : [];

/* ── o que existe para mostrar no mapa ── */
export const temCoord = o => !!(o && typeof o.lat === 'number' && typeof o.lon === 'number');
export const temPonto = s => temCoord(s && s.place);

/* A chave normalizada evita duplicatas por acento, espaço ou maiúsculas
   ("Bar do Zé" e "bar do ze" são o mesmo lugar). */
export const chaveLugar = nome => String(nome || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .trim().toLowerCase().replace(/\s+/g, ' ');

/* ═══════════════ mídia: foto ou vídeo ═══════════════
   O id É a identidade da mídia em todo lugar — chave do IndexedDB, caminho
   dentro do bucket e o valor guardado em `slot.photo`. Os ids de vídeo
   trazem a extensão embutida ("v3f8x2.mp4") de propósito: assim o TIPO
   viaja junto do id e nada precisa ser acrescentado ao jsonb das páginas.
   Id sem ponto é foto — que é exatamente o formato dos ids antigos, então
   os álbuns já salvos continuam abrindo sem migração nenhuma.

   (`photo`, `putPhoto` e companhia são anteriores ao vídeo; hoje valem
   para qualquer mídia. Renomear tudo isso quebraria o jsonb já gravado.) */
export const VIDEO_EXTS = ['mp4','webm','mov','m4v','ogv'];
export const VIDEO_MIME = {
  'video/mp4':'mp4', 'video/webm':'webm', 'video/quicktime':'mov',
  'video/x-m4v':'m4v', 'video/ogg':'ogv',
};
export const VIDEO_RE = new RegExp('\\.(' + VIDEO_EXTS.join('|') + ')$', 'i');
/* ATENÇÃO: este teto só vale de verdade se o projeto no Supabase aceitar
   arquivos desse tamanho. O plano free corta em 50 MB por arquivo e NÃO
   deixa levantar — só no Pro o limite global vira configurável. Com um
   valor aqui acima do que o projeto aceita, o arquivo passa por esta
   validação e morre no storage, com erro de rede em vez de uma frase em
   português. Ao mexer aqui, ajuste junto:
     - Storage → Settings → "Upload file size limit" no painel, e
     - `file_size_limit` do bucket em supabase-setup.sql. */
export const MAX_VIDEO_MB = 200;

export const uidVideo = ext => 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + '.' + ext;
export const isVideo = id => !!id && VIDEO_RE.test(id);
export const mediaPath = id => id.includes('.') ? id : id + '.jpg';
export const aceitaArquivo = f => !!f && (f.type.startsWith('image/') || f.type.startsWith('video/'));
// Erro cuja mensagem é para ser lida pelo usuário, não só pelo console.
export const erroDeUso = msg => Object.assign(new Error(msg), { userMsg: msg });
export const erroCancelado = () => Object.assign(new Error('envio cancelado'), { name: 'AbortError' });

/* O teto do app (MAX_VIDEO_MB) pode estar acima do que o projeto no
   Supabase aceita — e aí o arquivo só é recusado lá, no meio do envio. Sem
   esta tradução a pessoa recebe "não consegui carregar esse arquivo" para
   um vídeo que o problema é só de tamanho, e tenta de novo para sempre. */
export function traduzErroDeEnvio(err) {
  const txt = String((err && (err.message || err.error)) || '');
  const cod = String((err && (err.statusCode || err.status)) || '');
  if (cod === '413' || /exceeded the maximum allowed size|payload too large|entity too large/i.test(txt)) {
    return 'O servidor recusou o arquivo por tamanho — o limite do projeto é menor que o do álbum.';
  }
  if (/failed to fetch|network|timeout/i.test(txt)) {
    return 'A conexão caiu durante o envio. Tente de novo com uma rede melhor.';
  }
  return 'Não consegui carregar esse arquivo.';
}

/* ╔══════════════════════════════════════════════════════════════════╗
   ║  CONFIGURAÇÃO DA NUVEM (Supabase)                                ║
   ║                                                                  ║
   ║  Preencha os dois valores abaixo para o álbum sincronizar entre  ║
   ║  aparelhos. Deixando em branco, ele continua funcionando         ║
   ║  local e offline, guardando tudo só neste navegador.             ║
   ║                                                                  ║
   ║  Onde achar: painel do Supabase → Project Settings → API         ║
   ║  A chave `anon` é pública de propósito; quem protege os dados    ║
   ║  são as políticas RLS do arquivo supabase-setup.sql.             ║
   ╚══════════════════════════════════════════════════════════════════╝ */
export const SUPABASE_URL      = 'https://ssmbnnnebxkyvhtzejcz.supabase.co';   // ex.: 'https://abcdefgh.supabase.co'
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNzbWJubm5lYnhreXZodHplamN6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY1NTU5NDMsImV4cCI6MjEwMjEzMTk0M30.UrVJIGO_zkLHq4y09uLWj99m6tXHE8dghW6XOnQ9rtU';   // ex.: 'eyJhbGciOiJIUzI1NiIsInR5cCI6...'

export const CLOUD = !!(SUPABASE_URL && SUPABASE_ANON_KEY);
export const BUCKET = 'fotos';
export const ROW_ID = 'main';
/* Os lugares avaliados na aba de notas moram numa SEGUNDA LINHA da mesma
   tabela, totalmente separados dos lugares das fotos e do mapa. As políticas
   de RLS valem para a tabela inteira, então isso não custa SQL nenhum — e as
   duas linhas viajam juntas: `.in()` para ler e um `upsert` com as duas para
   gravar, que é um comando só.

   A coluna se chama `pages` e aqui guarda os lugares das notas. É herança: é
   o único `jsonb` que a tabela tem, e renomeá-la obrigaria a migrar o que já
   existe. */
export const ROW_LUGARES = 'lugares';
// Identifica esta aba para o realtime ignorar o eco das gravações próprias.
export const CLIENT_ID = Math.random().toString(36).slice(2);
export const LS_FLIPPED = LS_PREFIX + 'pagina';
export const LS_EU = LS_PREFIX + 'eu';
export const LS_ORDEM = LS_PREFIX + 'ordem';

/* Um id por NAVEGADOR, para o modo local — onde não há conta, e também não há
   com quem dividir o álbum. Serve ainda de rede de segurança se a sessão
   chegar sem usuário: é melhor uma nota atribuída ao navegador do que uma
   exceção no meio do boot. */
export function euDesteNavegador() {
  try {
    let v = localStorage.getItem(LS_EU);
    if (!v) { v = 'n' + Math.random().toString(36).slice(2, 10); localStorage.setItem(LS_EU, v); }
    return v;
  } catch (e) { return 'anon'; }
}

// Separada da sessão de propósito: assim dá para verificar sem ter conta.
export const idDaSessao = ses => (ses && ses.user && ses.user.id) || euDesteNavegador();
