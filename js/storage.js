import {
  BUCKET, CLIENT_ID, DB_NAME, DB_VER, LS_PREFIX, MAX_VIDEO_MB, ROW_ID, ROW_LUGARES,
  SUPABASE_ANON_KEY, SUPABASE_URL, S_META, S_PHOTOS, VIDEO_EXTS, VIDEO_MIME,
  clamp, erroCancelado, erroDeUso, mediaPath, traduzErroDeEnvio, uid, uidVideo,
} from './config.js';
import { album, state, urlCache } from './state.js';
import { toast } from './ui.js';

function blobToDataURL(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}

/* ═══════════════ armazenamento local ═══════════════
   Dois back-ends com a MESMA interface (init/loadMeta/saveMeta/preload/
   putPhoto/getPhotoURL/delPhoto/wipe); `state.DB` aponta para o escolhido.

   Local: IndexedDB comporta centenas de fotos. Alguns navegadores o
   bloqueiam em file:// — daí cai para localStorage com fotos menores. */
export const Store = {
  mode: 'idb', db: null,

  async init() {
    try {
      this.db = await new Promise((res, rej) => {
        if (!window.indexedDB) return rej(new Error('sem indexedDB'));
        const rq = indexedDB.open(DB_NAME, DB_VER);
        rq.onupgradeneeded = () => {
          const db = rq.result;
          if (!db.objectStoreNames.contains(S_META)) db.createObjectStore(S_META);
          if (!db.objectStoreNames.contains(S_PHOTOS)) db.createObjectStore(S_PHOTOS);
        };
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => rej(rq.error || new Error('idb bloqueado'));
        rq.onblocked = () => rej(new Error('idb bloqueado'));
        setTimeout(() => rej(new Error('idb timeout')), 3000);
      });
      this.mode = 'idb';
    } catch (e) {
      this.mode = 'ls';
      console.warn('IndexedDB indisponível, usando localStorage:', e.message);
    }
  },

  _tx(store, mode) { return this.db.transaction(store, mode).objectStore(store); },
  _req(rq) { return new Promise((res, rej) => { rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); }); },

  async saveMeta(obj) {
    if (this.mode === 'idb') return this._req(this._tx(S_META, 'readwrite').put(obj, 'album'));
    localStorage.setItem(LS_PREFIX + 'meta', JSON.stringify(obj));
  },
  async loadMeta() {
    if (this.mode === 'idb') return await this._req(this._tx(S_META, 'readonly').get('album')) || null;
    try { return JSON.parse(localStorage.getItem(LS_PREFIX + 'meta')); } catch (e) { return null; }
  },
  async putPhoto(id, blob, opts = {}) {
    const { onProgress, signal } = opts;
    if (signal && signal.aborted) throw erroCancelado();
    if (this.mode === 'idb') {
      await this._req(this._tx(S_PHOTOS, 'readwrite').put(blob, id));
    } else {
      const dataUrl = await blobToDataURL(blob);
      if (signal && signal.aborted) throw erroCancelado();
      localStorage.setItem(LS_PREFIX + 'ph:' + id, dataUrl);
    }
    if (onProgress) onProgress(1);
  },
  async getPhotoURL(id) {
    if (this.mode === 'idb') {
      const blob = await this._req(this._tx(S_PHOTOS, 'readonly').get(id));
      return blob ? URL.createObjectURL(blob) : null;
    }
    return localStorage.getItem(LS_PREFIX + 'ph:' + id);
  },
  async preload(ids, into) {
    for (const id of ids) { const u = await this.getPhotoURL(id); if (u) into.set(id, u); }
  },
  async delPhoto(id) {
    if (this.mode === 'idb') return this._req(this._tx(S_PHOTOS, 'readwrite').delete(id));
    localStorage.removeItem(LS_PREFIX + 'ph:' + id);
  },
  async wipe() {
    if (this.mode === 'idb') {
      await this._req(this._tx(S_PHOTOS, 'readwrite').clear());
      await this._req(this._tx(S_META, 'readwrite').clear());
    } else {
      Object.keys(localStorage).filter(k => k.startsWith(LS_PREFIX)).forEach(k => localStorage.removeItem(k));
    }
  },
};

/* ═══════════════ armazenamento na nuvem ═══════════════
   Metadados na tabela `album` (`main` e `lugares`); mídia num bucket PRIVADO,
   servida por URL assinada (o bucket privado é o que impede alguém de abrir
   as fotos só por adivinhar o endereço). */
export const Cloud = {
  mode: 'cloud', sb: null, urls: new Map(),

  async init() {
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
      s.onload = res;
      s.onerror = () => rej(new Error('não consegui carregar a biblioteca do Supabase'));
      document.head.appendChild(s);
    });
    this.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  },

  async session() { return (await this.sb.auth.getSession()).data.session; },

  async loadMeta() {
    const { data, error } = await this.sb.from('album').select('*').in('id', [ROW_ID, ROW_LUGARES]);
    if (error) throw error;
    const linhas = data || [];
    const principal = linhas.find(r => r.id === ROW_ID);
    // Sem a linha principal não há álbum — a dos lugares sozinha não conta.
    if (!principal) return null;
    const avulsos = linhas.find(r => r.id === ROW_LUGARES);
    return {
      title: principal.title, subtitle: principal.subtitle, pages: principal.pages || [],
      lugares: avulsos && Array.isArray(avulsos.pages) ? avulsos.pages : [],
    };
  },

  async saveMeta(obj) {
    const agora = new Date().toISOString();
    // Um upsert com as duas linhas é UM comando: ou as duas gravam, ou
    // nenhuma. É o que preserva a garantia que a linha única dava.
    // As chaves têm que ser as mesmas nos dois objetos — o PostgREST monta uma
    // instrução só e exige colunas uniformes. O `title`/`subtitle` da linha de
    // lugares não é usado por ninguém; vai vazio.
    const { error } = await this.sb.from('album').upsert([
      { id: ROW_ID, title: obj.title, subtitle: obj.subtitle, pages: obj.pages,
        updated_at: agora, updated_by: CLIENT_ID },
      { id: ROW_LUGARES, title: '', subtitle: '', pages: obj.lugares || [],
        updated_at: agora, updated_by: CLIENT_ID },
    ]);
    if (error) throw error;
  },

  // Uma chamada só para todas as fotos — assinar uma a uma seria uma ida
  // ao servidor por foto.
  async preload(ids, into) {
    if (!ids.length) return;
    const { data, error } = await this.sb.storage.from(BUCKET)
      .createSignedUrls(ids.map(mediaPath), 60 * 60 * 24);
    if (error) throw error;
    // `data` fora do formato é falha DA CHAMADA, não notícia sobre os arquivos.
    // Deixar passar diria a quem chama que aquelas mídias não existem mais —
    // veja a invariante em hydratePhotos(). O confronto de tamanho protege
    // duas coisas: uma resposta curta viraria "arquivo ausente" falso, e o
    // pareamento abaixo é POR POSIÇÃO — desalinhado, ele daria a URL de uma
    // mídia para outra.
    if (!Array.isArray(data) || data.length !== ids.length) {
      throw new Error('resposta inesperada ao assinar as URLs');
    }
    // Entrada sem `signedUrl` numa resposta que VEIO é arquivo que não está
    // mais no bucket; o Supabase devolve o erro por item, não na chamada.
    data.forEach((d, i) => {
      if (d && d.signedUrl) { this.urls.set(ids[i], d.signedUrl); into.set(ids[i], d.signedUrl); }
    });
  },

  // Usa XMLHttpRequest em vez de `sb.storage.upload()` porque `fetch` não
  // expõe progresso de upload — em vídeos grandes o usuário ficaria minutos
  // vendo só "salvando…" sem porcentagem nem como cancelar.
  async putPhoto(id, blob, opts = {}) {
    const { onProgress, signal } = opts;
    if (signal && signal.aborted) throw erroCancelado();
    const ses = await this.session();
    if (signal && signal.aborted) throw erroCancelado();
    const token = (ses && ses.access_token) || SUPABASE_ANON_KEY;
    const base = SUPABASE_URL.replace(/\/+$/, '');
    const path = mediaPath(id).split('/').map(encodeURIComponent).join('/');
    const url = `${base}/storage/v1/object/${encodeURIComponent(BUCKET)}/${path}`;
    await new Promise((res, rej) => {
      const xhr = new XMLHttpRequest();
      const limpar = () => { if (signal) signal.removeEventListener('abort', onAbort); };
      const onAbort = () => xhr.abort();
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      xhr.open('POST', url, true);
      xhr.setRequestHeader('apikey', SUPABASE_ANON_KEY);
      xhr.setRequestHeader('Authorization', 'Bearer ' + token);
      xhr.setRequestHeader('x-upsert', 'true');
      xhr.setRequestHeader('cache-control', 'max-age=3600');
      xhr.setRequestHeader('Content-Type', blob.type || 'image/jpeg');
      if (onProgress) {
        xhr.upload.onprogress = e => {
          if (e.lengthComputable && e.total > 0) onProgress(clamp(e.loaded / e.total, 0, 1));
        };
      }
      xhr.onload = () => {
        limpar();
        if (xhr.status >= 200 && xhr.status < 300) {
          if (onProgress) onProgress(1);
          res();
          return;
        }
        let body = null;
        try { body = JSON.parse(xhr.responseText); } catch (e) {}
        const msg = (body && (body.message || body.error)) || ('HTTP ' + xhr.status);
        rej(Object.assign(new Error(msg), {
          status: xhr.status,
          statusCode: (body && body.statusCode) || xhr.status,
        }));
      };
      xhr.onerror = () => { limpar(); rej(new Error('network error')); };
      xhr.ontimeout = () => { limpar(); rej(new Error('timeout')); };
      xhr.onabort = () => { limpar(); rej(erroCancelado()); };
      xhr.send(blob);
    });
    this.urls.delete(id);
  },

  async getPhotoURL(id) {
    if (this.urls.has(id)) return this.urls.get(id);
    const { data, error } = await this.sb.storage.from(BUCKET).createSignedUrl(mediaPath(id), 60 * 60 * 24);
    if (error || !data) return null;
    this.urls.set(id, data.signedUrl);
    return data.signedUrl;
  },

  async delPhoto(id) {
    this.urls.delete(id);
    await this.sb.storage.from(BUCKET).remove([mediaPath(id)]);
  },

  // As fotos já são removidas uma a uma por quem chama; aqui só resta
  // zerar a linha, que o save() seguinte reescreve com os padrões.
  async wipe() { await this.sb.from('album').delete().in('id', [ROW_ID, ROW_LUGARES]); },
};

state.DB = Store;

/* Prepara o arquivo e já devolve o id com que ele vai viver: quem decide
   se é foto ou vídeo é este ponto, e o id carrega essa decisão adiante. */
export async function processMedia(file) {
  if (file.type.startsWith('video/')) return processVideo(file);
  return { blob: await processImage(file), id: uid() };
}

/* Vídeo sobe como veio. Comprimir exigiria recodificar no navegador, o que
   custa minutos de aba travada por um ganho que o álbum não precisa — o que
   dá para fazer de útil é recusar cedo, e em português, o que o
   armazenamento não aguentaria. */
async function processVideo(file) {
  if (state.DB.mode === 'ls') throw erroDeUso('Este navegador está com armazenamento reduzido e não guarda vídeos.');
  const mb = file.size / 1048576;
  if (mb > MAX_VIDEO_MB) {
    // ceil, não round: um arquivo que passa por pouco arredondava PARA BAIXO
    // e a frase virava "tem 200 MB e o limite é 200 MB".
    throw erroDeUso(`Esse vídeo tem ${Math.ceil(mb)} MB e o limite é ${MAX_VIDEO_MB} MB — envie um trecho mais curto.`);
  }
  // A extensão vem do tipo declarado; o nome do arquivo é o plano B, e o
  // mp4 é o último recurso. Ela precisa sair desta lista, senão o id perde
  // o ponto e a mídia volta a ser tratada como foto lá na frente.
  let ext = VIDEO_MIME[file.type];
  if (!ext) {
    const doNome = (file.name.split('.').pop() || '').toLowerCase();
    ext = VIDEO_EXTS.includes(doNome) ? doNome : 'mp4';
  }
  return { blob: file, id: uidVideo(ext) };
}

/* Reduz a foto antes de guardar: um álbum não precisa de 12 MP por slot,
   e no modo localStorage o orçamento é apertado. */
async function processImage(file) {
  // Só o localStorage tem orçamento apertado; IndexedDB e nuvem aguentam mais.
  const apertado = state.DB.mode === 'ls';
  const maxDim  = apertado ? 900 : 1600;
  const quality = apertado ? 0.72 : 0.86;
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) { bmp = await createImageBitmap(file); }
  const k = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return await new Promise(r => cv.toBlob(r, 'image/jpeg', quality));
}

export async function setPhoto(pi, si, file, opts = {}) {
  const s = album.pages[pi].slots[si];
  const { onProgress, signal } = opts;
  try {
    const { blob, id } = await processMedia(file);
    if (signal && signal.aborted) throw erroCancelado();
    await state.DB.putPhoto(id, blob, { onProgress, signal });
    if (signal && signal.aborted) {
      state.DB.delPhoto(id).catch(() => {});
      throw erroCancelado();
    }
    const anterior = s.photo;
    const novaUrl = await state.DB.getPhotoURL(id);
    s.photo = id;
    if (novaUrl) urlCache.set(id, novaUrl);
    if (anterior) await dropPhoto(anterior);
    return 'ok';
  } catch (err) {
    if (err && err.name === 'AbortError') {
      toast('Envio cancelado');
      return 'abort';
    }
    console.error(err);
    toast(err && err.name === 'QuotaExceededError'
      ? 'Espaço de armazenamento cheio — remova algumas fotos.'
      : (err && err.userMsg) || traduzErroDeEnvio(err));
    return 'err';
  }
}

export async function dropPhoto(id) {
  const u = urlCache.get(id);
  if (u && u.startsWith('blob:')) URL.revokeObjectURL(u);
  urlCache.delete(id);
  await state.DB.delPhoto(id);
}

/* Resolve as URLs das mídias ainda não carregadas, para o livro nascer
   completo. Devolve `false` quando a RESOLUÇÃO falhou — que é diferente de
   descobrir que um arquivo sumiu. */
export async function hydratePhotos() {
  const ids = [];
  album.pages.forEach(p => p.slots.forEach(s => { if (s.photo && !urlCache.has(s.photo)) ids.push(s.photo); }));
  if (!ids.length) return true;

  try {
    await state.DB.preload(ids, urlCache);
  } catch (e) {
    console.error(e);
    /* NÃO limpe nada aqui. O preload da nuvem é UMA chamada para todas as
       mídias: se ela cai, não se sabe nada sobre arquivo nenhum. Zerar
       `s.photo` faria a próxima gravação — uma legenda, uma página nova —
       apagar do jsonb as referências do álbum inteiro, com os arquivos ainda
       no bucket e nada apontando para eles.

       Não limpar não deixa slot quebrado: sem URL, `slotInner()` já cai
       sozinho no espaço vazio, e o carregamento seguinte tenta de novo. */
    setTimeout(() => toast('Não consegui carregar as fotos agora — elas continuam salvas. Tente recarregar.'), 800);
    return false;
  }

  // A resposta veio: o que não resolveu é arquivo que não existe mais. SÓ
  // neste caso o id morto sai do álbum, para não pesar em toda abertura.
  album.pages.forEach(p => p.slots.forEach(s => { if (s.photo && !urlCache.has(s.photo)) s.photo = null; }));
  return true;
}
