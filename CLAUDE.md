# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> Convenção do repositório: comentários, mensagens de commit e textos de interface
> são em **português**. Os comentários existentes explicam o *porquê* de decisões
> não óbvias, não o *o quê* — mantenha esse padrão ao editar.

## O que é

Álbum de fotos e vídeos de casal: um livro folheável em 3D, para duas pessoas,
sincronizado entre aparelhos. **Todo o app é o `index.html`** (~1720 linhas: CSS,
HTML e JS num arquivo só). Não há build, bundler, dependências, `package.json` nem
testes automatizados. Editar o arquivo e recarregar é o ciclo de desenvolvimento
inteiro.

Arquivos: `index.html` (o app), `supabase-setup.sql` (roda no painel do Supabase,
não é servido), `vercel.json` (headers).

## Comandos

Não existe build, lint nem suíte de testes — não invente um.

```bash
# rodar local (qualquer servidor estático serve; evite file://, a auth do Supabase estranha)
python -m http.server 8000
vercel dev                      # alternativa: aplica também os headers do vercel.json

# publicar (repositório é LOCAL, sem remote — o deploy é pela CLI, não por git push)
vercel --prod
```

Para inspecionar o livro localmente **sem passar pela tela de login**, apague o valor
de `SUPABASE_URL` numa cópia do arquivo: isso liga o modo local (IndexedDB), com dados
separados dos de produção. Não commite essa alteração.

## Arquitetura

### Dois back-ends, uma interface

`Store` (local) e `Cloud` (Supabase) implementam a mesma interface —
`init/loadMeta/saveMeta/preload/putPhoto/getPhotoURL/delPhoto/wipe` — e a variável
`DB` aponta para o escolhido. A constante `CLOUD` decide, e é derivada de
`SUPABASE_URL`/`SUPABASE_ANON_KEY` estarem preenchidos. **Ao adicionar uma operação
de armazenamento, implemente nos dois** ou o modo local quebra silenciosamente.

`Store` ainda cai de IndexedDB para localStorage se o IDB estiver bloqueado
(`DB.mode === 'ls'`), e nesse modo `processImage` comprime bem mais.

### Modelo de dados

Metadados do álbum inteiro numa **única linha** (`album`, `id = 'main'`), com as
páginas em `jsonb` no mesmo formato que o app usa em memória. Mídia num bucket
**privado** (`fotos`, que guarda vídeo também), servida por URL assinada de 24 h.

### A identidade da mídia é o id

`slot.photo` guarda **um id só**, e é ele que serve de chave no IndexedDB, de
caminho dentro do bucket e de resposta para "isso é foto ou vídeo?". Ids de vídeo
trazem a extensão embutida (`v3f8x2.mp4`); ids sem ponto são foto — que é
exatamente o formato dos ids antigos, então álbuns já salvos abrem sem migração.

Quem traduz é `mediaPath()` (id → caminho no bucket) e `isVideo()` (id → tipo).
**Nunca volte a concatenar `'.jpg'` na mão**, e ao inventar um id novo use
`uid()` ou `uidVideo(ext)` — um id de vídeo sem ponto vira uma foto quebrada.

`photo`, `putPhoto`, `getPhotoURL` e `delPhoto` são anteriores ao vídeo e hoje
valem para qualquer mídia; o nome ficou porque `photo` está gravado no jsonb.

Quem protege os dados é o **RLS**, não o segredo da chave `anon` — ela é pública de
propósito. As políticas estão em `supabase-setup.sql`.

Realtime pelo canal `album-live`; o eco da própria gravação é ignorado comparando
`payload.new.updated_by` com `CLIENT_ID`. Mudança remota que chega com um modal
aberto fica em `pendingRemote` e só é aplicada ao fechar, para não trocar o conteúdo
debaixo de um formulário.

### O livro

O livro vive num sistema de coordenadas **fixo de 940×620px** e é reduzido por
`transform: scale(var(--scale))`. `faces` é a sequência de páginas na ordem de
leitura; cada `sheet` (folha física) tem duas faces, e `angles[i]` guarda o giro de
cada folha (0 a −180). `flipped` é quantas folhas já viraram.

No **modo de página única** (`SOLO`) mostra-se uma face por vez: `half` diz qual
metade está em foco e `cam` é o mesmo valor de forma contínua, para a câmera
acompanhar a virada. A face em foco é `2 * flipped - half`.

A posição atual (`flipped`/`half`) é preferência **de cada aparelho**: fica só no
localStorage e nunca vai para a nuvem — virar página não gera escrita remota.

## Invariantes (quebrar qualquer uma reintroduz um bug já corrigido)

1. **O número de páginas visíveis é decidido por geometria, não por media query.**
   `fit()` compara a escala possível com uma e com duas páginas e só mostra a lombada
   quando ela sai de graça (`SOLO_GAIN`). Um corte por largura errava nos dois
   extremos: tablet em pé e celular deitado. O `@media (max-width:700px)` cuida
   apenas do que é mesmo largura (setas no rodapé, safe-area, campos de 16px), e
   `NARROW_MQ` existe só para o `fit()` saber onde as setas estão — os dois precisam
   continuar idênticos.

2. **Texto dentro de `.book` precisa de contra-escala.** Como tudo ali é reduzido
   pelo transform, `font-size` vira o tamanho de projeto × `--scale`. O padrão é
   `clamp(tamanho-de-projeto, calc(alvo / var(--scale)), teto)`. O teto não é
   decoração: a legenda rouba altura da foto. Ao adicionar qualquer elemento com
   texto numa página, aplique isto.

3. **`fit()` tem que rodar sempre que a altura do rodapé puder mudar.** Ele é chamado
   no fim de `rebuild()` justamente por isso — `resize` e `orientationchange` sozinhos
   não cobrem uma página que chega pela sincronização.

4. **A régua de bolinhas fica em uma linha só** (`flex-wrap:nowrap` + rolagem
   horizontal). Se ela voltar a quebrar linha, o rodapé cresce, o palco encolhe e a
   escala fica defasada.

5. **`html.solo .viewport { overflow:hidden }`** — em SOLO o livro desliza *atrás*
   de uma janela; sem o clip a página vizinha aparece quando sobra espaço lateral.

6. **Vídeo que sai de vista tem que pausar.** `pauseVideos()` é chamado em
   `startFlip()`, `setHalf()`, `jumpToFace()` e no fim do arraste — os quatro
   caminhos que mudam de página. Faltando um, o som continua tocando de uma
   página que nem está na tela (em SOLO ela nem existe no viewport).

7. **Depois do play, os controles nativos mandam no gesto.** O `pointerdown`
   do `#viewport` sai cedo em `video[controls]`, senão arrastar a barra de tempo
   vira a página ao soltar. O corte é em `[controls]` de propósito: enquanto o
   vídeo é só miniatura, o dedo em cima dele ainda precisa virar a página, ou o
   swipe morre num quarto da folha.

## Armadilhas conhecidas

- **`window.album` é `undefined`.** `album`, `rebuild`, `fit`, `faces` etc. são
  declarações de topo num script clássico: existem como identificadores no realm da
  página, mas não como propriedades de `window`. De fora (iframe, `page.evaluate`
  aninhado) use `eval` no realm certo.
- **`X-Frame-Options: DENY`** no `vercel.json`: não dá para testar o site publicado
  dentro de um iframe. Use o modo dispositivo do DevTools, ou sirva local.
- **`[hidden]{display:none !important}`** é necessário porque `display:flex`/`block`
  de autor derrota o `hidden` da folha do navegador.
- **`suppressClickUntil`** neutraliza o clique que o navegador dispara ao soltar um
  arraste. `drag` não pode desligar `pointer-events` no `render()`, ou o alvo do
  clique muda no meio do gesto e `.closest('.slot')` devolve `null`.
- **`.slot:hover` está morto**: `faceHTML()` põe `transform:rotate()` inline no slot,
  e inline vence a regra de classe. Não é um bug ativo, mas não confie nessa regra.
- **A miniatura do vídeo é o `#t=0.1` no fim da URL**, não uma imagem de capa
  guardada. Sem ele o slot fica um retângulo preto até alguém dar play. O `muted`
  no `<video>` é o que deixa o iOS decodificar esse quadro sem exigir um toque —
  ele só cai dentro do gesto, em `playVideo()`.
- **Vídeo não é comprimido.** Recodificar no navegador trava a aba por minutos,
  então o arquivo sobe como veio e o que existe é um teto (`MAX_VIDEO_MB`, hoje
  200) com recusa em português. No modo localStorage (`DB.mode === 'ls'`) o vídeo
  é recusado de saída.
- **`MAX_VIDEO_MB` é uma promessa que o app não cumpre sozinho.** Quem manda de
  verdade é o limite global do projeto (Storage → Settings), que no plano free é
  **50 MB e não sobe** — o `file_size_limit` do bucket não passa por cima dele.
  Com o teto do app acima do que o projeto aceita, o arquivo passa pela validação
  e morre no envio; `traduzErroDeEnvio()` existe para esse caso não virar um
  "não consegui carregar esse arquivo" sem explicação. Ao mexer no número,
  mexa nos três lugares: a constante, o painel e o `supabase-setup.sql`.
- **Envio grande não tem progresso.** O botão fica em "salvando…" do começo ao
  fim; num vídeo de 200 MB em rede de celular isso são minutos de tela parada,
  sem porcentagem e sem como cancelar.
- **`.mov` do iPhone** é aceito e toca no Safari, mas o Chrome no Android pode não
  abrir o mesmo arquivo — é limitação de codec, não do app.

## Como verificar responsividade

O DevTools (Ctrl+Shift+M) cobre a maior parte, mas **não reproduz notch nem barra de
endereço** — `safe-area` e `100dvh` só se confirmam em aparelho real, pela URL do
Vercel.

Os tamanhos que mais revelaram problemas: `701×800` (era um penhasco contra
`700×800`), `768×1024` (tablet em pé), `844×390` (celular deitado), `280×653` (o mais
apertado). A métrica que importa é o tamanho **renderizado** do texto
(`font-size × --scale`), não o `font-size` declarado.

Há um Chromium do Playwright em
`~/AppData/Local/ms-playwright/chromium-1223/chrome-win64/chrome.exe` — dá para medir
vários viewports de uma vez com `playwright-core`, servindo uma cópia com
`SUPABASE_URL` vazio. A biblioteca não está instalada; instale num diretório
temporário com `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright-core` e aponte
`executablePath` para esse binário. Sirva por HTTP: em `file://` o IndexedDB pode
ser bloqueado e o app cai no modo `ls`, que recusa vídeo.

Para testar mídia sem arquivos de apoio, fabrique-a **dentro da página** e entregue
ao `<input type=file>` por `DataTransfer`. Duas ratoeiras: `page.evaluate()` com uma
string só *avalia* a expressão (uma arrow function volta como `undefined`) — passe
`` `(${fn})(arg)` `` para chamá-la de fato; e o `canvas.captureStream(fps)` não emite
quadro nenhum em headless, gerando um webm de 110 bytes — use `captureStream(0)` com
`track.requestFrame()`. O ffmpeg que vem junto do Playwright é um build reduzido: só
decodifica MJPEG e só codifica VP8/WebM.

## Pendências de responsividade

Levantadas e ainda não corrigidas:

- `env(safe-area-inset-left/right)` não existe em lugar nenhum; com
  `viewport-fit=cover`, barra e seta esquerda ficam sob o notch no celular deitado.
- O `pointerdown` do arraste está no `#viewport`, que tem o tamanho do livro — sobra
  um terço da tela sem swipe em celular. Mover para o `#stage` resolve.
- Alvos de toque pequenos: `.delpage` ~18px, `.edit-cover` ~24px, `.dot` 9px, e os
  dois primeiros encolhem junto com a escala.
- Fotos sempre processadas a 1600px e **todas** pré-carregadas no boot
  (`hydratePhotos`), sem `loading="lazy"` nem `srcset`, para slots de ~160px no
  celular. O Supabase Storage aceita transformação de imagem por tamanho.
- Vídeo agrava isso: `hydratePhotos` assina a URL de todos eles no boot e cada
  `<video preload="metadata">` já busca o cabeçalho do arquivo. Numa página com
  quatro vídeos são quatro requisições antes de qualquer play.
- Não há imagem de capa guardada para vídeo — a miniatura depende de o navegador
  decodificar o primeiro quadro via `#t=0.1`. Gerar um JPEG de capa no envio
  (canvas a partir do `<video>`) tiraria essa dependência.
- Sem `prefers-reduced-motion` (virada de 620ms, `pulse`, `blink`), sem
  `color-scheme`/`theme-color`, e `oklch()` sem fallback.
