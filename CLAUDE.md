# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> Convenção do repositório: comentários, mensagens de commit e textos de interface
> são em **português**. Os comentários existentes explicam o *porquê* de decisões
> não óbvias, não o *o quê* — mantenha esse padrão ao editar.

## O que é

Álbum de fotos e vídeos de casal: um livro folheável em 3D, para duas pessoas,
sincronizado entre aparelhos. Construído em **HTML + CSS separado + ES Modules
nativos**, sem build, bundler, dependências, `package.json` nem testes
automatizados. Editar e recarregar continua sendo o ciclo de desenvolvimento
inteiro.

Arquivos:
- `index.html` — estrutura HTML (~235 linhas), links CSS e `<script type="module" src="./js/app.js">`.
- `styles/` — 6 folhas carregadas em ordem fixa de cascata: `base.css`, `book.css`,
  `map.css`, `notes.css`, `modals.css` e `responsive.css` (todos os `@media`).
- `js/` — 11 módulos nativos em grafo acíclico (100% encapsulados, sem expor nada
  em `window`):
  - `config.js` (constantes, `SUPABASE_URL`/`SUPABASE_ANON_KEY`, helpers puros)
  - `state.js` (`album`, `urlCache`, `sheetEls`, objeto mutável `state` e `hooks`)
  - `ui.js` (`toast`, `pararVideo`, `openScrim`, `closeAll`, `registerCloseHook`, `confirmDialog`)
  - `storage.js` (`Store`, `Cloud` com XHR, `processMedia`, `setPhoto`, `dropPhoto`, `hydratePhotos`)
  - `sync.js` (`setSync`, `saveLocalPos`, `save`, `flush`, `showGate`, `watchRemote`, `pullRemote`)
  - `book.js` (motor 3D, `rebuild`, `render`, `tick`, arraste no `#stage`, `fit`, dots, vídeos inline, páginas)
  - `map.js` (Leaflet sob demanda, agrupamento por pixels, pinos, popups, lista)
  - `picker.js` (escolhedor de ponto no mapa + busca Nominatim)
  - `notes.js` (notas separadas em `album.lugares`, `migrarNotasAntigas`, `darNota`, modal lugar)
  - `modals.js` (lightbox `#scrim-view`, editor `#scrim-photo` com progresso/cancelamento, capa)
  - `app.js` (`setView`, `irParaFoto`, atalhos globais, conexão de `hooks` e `init()`)
- `manifest.json` + `icon-192.png` / `icon-512.png` / `apple-touch-icon.png` (PWA instalável).
- `supabase-setup.sql` (roda no painel do Supabase, não é servido).
- `vercel.json` (headers de segurança e `Cache-Control: must-revalidate` para HTML, manifest, `styles/` e `js/`).

## Comandos

Não existe build, lint nem suíte de testes — não invente um.

```bash
# rodar local (obrigatório servidor HTTP — ES Modules são bloqueados em file:// por CORS)
python -m http.server 8080      # a 8000 costuma JÁ estar ocupada por uma instância antiga
vercel dev                      # alternativa: aplica também os headers do vercel.json

# publicar em produção pela CLI
vercel --prod --yes
```

Para inspecionar o livro localmente **sem passar pela tela de login**, sirva
`/js/config.js` com `SUPABASE_URL = ''` **em memória** num servidor de teste:
isso liga o modo local (IndexedDB), com dados separados dos de produção, sem
risco de commitar o `SUPABASE_URL` vazio.

### Confira o deploy pelo domínio, não pela saída do CLI

A CLI está instalada e no PATH (um hook de início de sessão afirma o contrário —
ignore). O que ela imprime ao terminar é **enganoso**: mesmo num deploy que já foi
para produção, a saída ainda sugere `vercel deploy --prod` com o rótulo *"Promote to
production"*. Confirme de duas formas:

```bash
vercel inspect <url-do-deploy>        # tem que dizer  target: production
```

e depois buscando o **domínio público** e comparando com o arquivo local. Os aliases
não são intercambiáveis:

- `https://us-teal-three.vercel.app` — é este que as pessoas usam, responde 200
- `https://us-rthlls-projects.vercel.app` — responde **302**, tem proteção de
  deployment; não serve para verificar nada

Um `grep` por uma constante que acabou de mudar (`MAX_VIDEO_MB`, por exemplo) prova
que o domínio está mesmo servindo o commit novo.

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

Metadados do álbum inteiro numa linha (`album`, `id = 'main'`), com as páginas em
`jsonb` no mesmo formato que o app usa em memória. Mídia num bucket **privado**
(`fotos`, que guarda vídeo também), servida por URL assinada de 24 h.

**Uma segunda linha, `id = 'lugares'`**, guarda os lugares da aba de notas —
totalmente separados dos lugares das fotos e do mapa. As políticas de RLS valem
para a **tabela inteira** (`using (true)`), então isso não custou SQL nenhum — e
as duas linhas viajam juntas: `.in()` para ler e um `upsert` com as duas para
gravar, que é **um comando só**, mantendo a garantia de "ou grava tudo, ou nada"
que a linha única dava. Três consequências:

- **As chaves dos dois objetos do upsert precisam ser as mesmas.** O PostgREST monta
  uma instrução única e exige colunas uniformes; por isso a linha de lugares manda
  `title`/`subtitle` vazios, que ninguém lê.
- A coluna se chama `pages` e ali guarda **lugares**. É herança — é o único `jsonb`
  da tabela, e renomear obrigaria a migrar o que já está gravado.
- **Uma gravação vira dois eventos de realtime**, um por linha. Sem juntar, a outra
  pessoa recarregava e era avisada duas vezes por gravação; `agendarPull()` coalesce
  numa janela curta.

Álbum salvo antes disso chega sem a chave `lugares` — `lugaresSalvos()` trata como
lista vazia, o mesmo padrão de tolerância do `place` e dos ids de mídia.

Uma página é `{ slots: [ …4… ] }` (`SLOTS_PER_PAGE`) e um slot é
`{ photo, caption, date, place }`. O `jsonb` **não tem schema**: acrescentar um campo
ao slot não custa migração nenhuma no banco, mas as linhas já gravadas chegam sem
ele. Quem ler o campo novo tem que tolerar `undefined` como vazio, exatamente como um
id sem ponto é tratado como foto.

`place` é `null` ou `{ name, lat, lon }`, e `lat`/`lon` são `null` até alguém marcar
o ponto no mapa. **O nome é o dado principal; a coordenada é enriquecimento** — é o
que mantém o campo útil quando o mapa não carrega. `lugarSalvo()` é quem aplica as
duas regras: apagar o nome descarta o lugar inteiro, editar o nome preserva a
coordenada (senão corrigir um acento perderia o pino).

A `origem` que `lugarSalvo()` recebe é o **`editing`**, não o slot: é no `editing`
que o escolhedor de ponto deixa `lat`/`lon` enquanto o modal está aberto, e é de lá
que o "tirar" os apaga. Ler do slot desfaria as duas coisas no salvar.

Lugar e data são renderizados juntos na **mesma** linha `.dt` do slot, por
`linhaData()`. Ela já é uma linha só com reticências, então o lugar não rouba altura
da foto — uma quarta linha no slot roubaria. `faceHTML()` e `refreshSlot()` chamam as
duas o mesmo helper de propósito: eles montam esse texto em dois lugares e divergiam
na primeira mudança.

### Quem é você

Duas identidades convivem, e confundi-las é fácil:

- **`CLIENT_ID`** identifica a **aba**. É um número aleatório por carregamento,
  viaja em `updated_by` e existe só para o realtime ignorar o eco da própria
  gravação. Não diz quem é a pessoa — os dois aparelhos dela têm ids diferentes,
  e a mesma pessoa em duas abas também.
- **`EU`** identifica a **pessoa**: é `session.user.id`, o mesmo nos dois
  aparelhos de quem entrou com a mesma conta, e diferente entre vocês dois. É o
  que separa "a sua nota" da "dela".

Só o `EU` vai para o jsonb. O **e-mail nunca é gravado** — ele sai da sessão,
aparece no modal do álbum e morre ali.

`idDaSessao(ses)` é uma função **pura** de propósito: dá para verificar o ramo da
nuvem sem ter conta, passando uma sessão de mentira. Sessão nula, sem `user` ou sem
`id` cai num id por navegador (`euDesteNavegador()`), que é o que vale no modo
local — onde não há conta e também não há com quem dividir o álbum.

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

### Três vistas

`VIEW` é `'livro'`, `'mapa'` ou `'notas'` (a lista está em `VISTAS`), e `setView()`
é o único lugar que troca. Não há rota nem histórico: a vista é transiente e o app
sempre nasce no livro. Os dois painéis compartilham a classe `.painel` — ela não se
chama `.mapview` justamente porque hospeda mais de uma vista.

O que `setView()` precisa acertar, e por quê:

- Esconde por **atributo `hidden`**, não por classe — o
  `[hidden]{display:none !important}` derrotaria qualquer `display` de autor.
- As setas são **filhas do `#stage`** e somem junto com ele, mesmo sendo
  `position:fixed` no celular. O **rodapé é irmão** e precisa do seu próprio.
- `#btn-add` age sobre o livro e some nas outras vistas.
- Chama `fit()` ao voltar e `pauseVideos()` sempre — veja as invariantes 3 e 6.

**A barra de cima é o recurso escasso.** A 280px ela não comporta um botão por
destino somado a `+ Página`, `limpar` e `sair` — e com `body{overflow:hidden}` o
que não cabe some, não rola. Por isso `limpar` e `sair` mudaram para o modal do
álbum (o antigo "editar capa", agora aberto também pelo `···` da barra): as duas
são raras, e `limpar` ainda por cima apagava o álbum inteiro morando a 6px do botão
mais usado. Isso liberou a largura do controle segmentado, e é também a razão do
`.btn-label` do "+ Página" cair em `max-width:430px`.

Ao acrescentar qualquer coisa na barra, **meça a 280px em modo nuvem**, com o LED e
o "sair" à vista — é o pior caso. E meça a borda dos botões contra `innerWidth`, não
o `scrollWidth` da barra: a `.brand` tem `min-width:0` e encolhe primeiro,
mascarando o estouro.

### O mapa

Leaflet 1.9 do CDN, **carregado sob demanda** por `garantirLeaflet()`: só quando a
aba abre e só se algum slot tiver lugar. É a terceira coisa remota do app (as outras
são as fontes e o `supabase-js`) e a única que o boot não paga. Os ladrilhos vêm do
OpenStreetMap, com a atribuição que a licença exige, e passam por um
`filter: sepia()` no `.leaflet-tile-pane` para entrarem na paleta do álbum.

**Se o CDN não vier, a aba não morre**: `renderMapa()` cai para a lista, que passa a
absorver também o que tem coordenada. É para isso que o nome do lugar é o dado
principal e `lat`/`lon` são enriquecimento. A promessa é zerada no `catch` —
sem isso, uma falha de rede no primeiro toque condenaria a aba até recarregar.

Três coisas que não são óbvias:

- **`mapa.invalidateSize()` é o espelho de `fit()`.** O contêiner passou a vida
  `hidden`, então o Leaflet mediu zero, exatamente como o palco escondido. É chamado
  ao desenhar e no `resize`.
- **O contêiner do mapa vive FORA do elemento repintado.** `pintarLista()` reescreve
  `#mapa-lista` por `innerHTML`; se o mapa morasse ali, a primeira sincronização
  arrancaria o elemento debaixo do Leaflet, que guarda a referência.
- **O reenquadramento só acontece quando o conjunto de pontos muda**
  (`mapaAssinatura`). Reenquadrar a cada `renderMapa()` jogaria fora o zoom que a
  pessoa acabou de dar — e `rebuild()` chama `renderMapa()` a cada mudança remota.

O clique do popup **não sobe até o mapa** (o Leaflet corta a propagação), então o
botão "ver no álbum" é ligado no evento `popupopen` — com `querySelectorAll`, porque
o popup de um grupo tem um botão por foto.

### Agrupar o que se sobrepõe

`agruparPontos()` junta pontos por distância em **PIXELS**, não em graus, e é por isso
que `desenharPinos()` está separada de `desenharMapa()`: o agrupamento depende do
zoom, então ela também roda no `zoomend`.

Um limiar em graus não serviria: no zoom de mundo, Paris e Roma são o mesmo lugar; no
zoom de rua, duas fotos do mesmo quarteirão não são. O mesmo número em graus junta
demais numa ponta e de menos na outra. `map.project(latlng, zoom)` dá a posição
absoluta naquele zoom, então o resultado não muda conforme o mapa é panorâmicado.

O grupo é ancorado no **primeiro** ponto, não no centroide: é sempre um lugar de
verdade e evita a média errada de quem cruza a antimeridiana. Como o limiar
(`PINO_JUNTO`, 50px) é pouco maior que o pino (46px), a diferença é invisível.

**O popup do grupo tem que caber DENTRO do `.mapa-canvas`**, que corta o que sobra
(`overflow:hidden`). O `autoPan` do Leaflet resolve um popup deslocado, mas não um
popup mais alto que o próprio mapa — que era o caso no celular deitado, 263px de
popup num mapa de 240px. Por isso o teto de `.pop-lista` acompanha a altura da tela
(`min(212px, 26dvh)`), como o mapa acompanha (`clamp(240px, 56dvh, 520px)`).

### Marcar o ponto

Segunda instância do Leaflet (`mapaPick`), dentro do editor da foto. As duas montam
a camada pela mesma `camadaOSM()`, para atribuição e `maxZoom` não divergirem.

- **A mira fica parada no centro e o mapa desliza por baixo.** Num dedo isso é muito
  mais preciso do que acertar e arrastar um pino de 40px.
- **Não é um segundo `.scrim`.** `closeAll()` fecha todos os scrims de uma vez, então
  um modal sobre o outro morreria aos pares no primeiro Escape. O escolhedor toma o
  conteúdo do modal que já está aberto: `#dz` e `#ph-form` saem, `#pick` entra.
- **Ele esconde o formulário inteiro, não só a drop-zone.** Com os campos embaixo, no
  celular deitado o modal precisava rolar — e rolar com o dedo em cima do mapa
  arrasta o mapa, não o modal. Sem o formulário, o modal não rola em nenhum dos
  tamanhos apertados e "usar este ponto" fica sempre à vista.
- **Onde o escolhedor abre**, em ordem: o ponto desta foto (zoom 12), senão a região
  onde o álbum já acontece (`fitBounds` de todos os pontos), senão o mundo. A média
  das coordenadas **não** serviria: entre Paris e Florianópolis ela cai no meio do
  Atlântico.
- As coordenadas são gravadas com **6 casas** (~10 cm). Mais que isso é ruído de
  ponto flutuante que só engorda o jsonb e muda `mapaAssinatura` à toa.
- **Busca por nome (Nominatim / OSM):** só dispara quando o usuário clica em
  "buscar" ou aperta `Enter` (nunca envia automaticamente os locais já gravados
  no álbum). A lista de sugestões abre em **overlay** dentro do `.pick-box` para
  não aumentar a altura do modal nem forçar rolagem no celular deitado.

### Visualização em tela cheia (lightbox)

Tocar num slot **com mídia resolvida** abre `#scrim-view` (foto/vídeo ampliado,
legenda, `linhaData(s)`, navegação `‹`/`›`, teclado e swipe, e botão `editar` que
troca direto para `#scrim-photo` sem disparar `pendingRemote` no meio do caminho).
Slot vazio continua abrindo o editor direto. `closeAll()` pausa e limpa `#vw-video`
junto com `#dz-video`.

### Estilizar por cima do Leaflet

Duas coisas fazem um override silenciosamente não valer — e ele **não some da
folha**, só perde a disputa, então parece aplicado até alguém medir:

1. **Ordem.** A folha do CDN é injetada em tempo de execução. Anexada no fim do
   `<head>`, ela vem DEPOIS do `<style>` desta página e vence todo empate de
   especificidade. Por isso `garantirLeaflet()` insere o `<link>` no **começo** do
   `<head>`, com `insertBefore`, e não com `appendChild`.
2. **`.leaflet-touch`.** Num aparelho de toque o Leaflet redefine borda, sombra,
   tamanho e cantos da barra de zoom com um seletor mais específico. Toda regra
   nossa sobre `.leaflet-bar` precisa da gêmea em `.leaflet-touch .leaflet-bar`.
   O mesmo vale para a atribuição, que ele declara em
   `.leaflet-container .leaflet-control-attribution`.

Para conferir, meça o **valor computado**; ler a regra não diz quem ganhou. E
cuidado ao inspecionar por CSSOM: a folha do CDN é cross-origin sem `crossorigin`,
então `sheet.cssRules` **lança**, e um laço que engole a exceção pula a folha do
Leaflet inteira — dando a impressão de que só as nossas regras existem.

### As notas dos lugares (separadas das fotos e do mapa)

O mapa trabalha por **slot** (`coletarLugares()` lê só `album.pages`). A aba de
notas trabalha sobre **`album.lugares`** (linha `id = 'lugares'` na nuvem) —
**completamente separada** das fotos e do mapa: nem todo lugar visitado numa foto
vai receber nota, e o mapa não mostra selo de nota.

- Cada entrada em `album.lugares` é `{ nome }` com campo opcional
  `notas: { "<EU>": 1..5 }`. **Sem nota nenhuma, o campo `notas` sai do jsonb**
  (`delete reg.notas`), mas o lugar continua na lista até ser apagado no modal.
- `chaveLugar()` (sem acentos, aparada, espaços colapsados, minúsculas) dá
  identidade para evitar duplicatas ("Bar do Zé" e "bar do ze" conflitam na
  criação/edição).
- `editandoLugar` guarda a **chave**, não o objeto: se a sincronização trocar
  `album.lugares` com o modal aberto, o objeto antigo viraria órfão e a edição
  gravaria no vazio.
- **Migração automática de notas antigas (`migrarNotasAntigas()`):** em versões
  anteriores as notas ficavam em `slot.place.notas`. No boot (`init()`) e no
  `pullRemote()`, qualquer slot que ainda traga `place.notas` com notas válidas
  tem essas notas migradas para `album.lugares` e o campo removido do slot;
  lugares de fotos *sem* nota não entram na aba de notas. No `init()`, se algo
  migrou, dispara `save()` para persistir as duas linhas já limpas.
- **A média é das notas presentes**: se só um votou, a média é a nota dele. Lugar
  sem nota vai para o **fim** da lista — cuidado com o sentido da comparação,
  porque `true - false` é 1 e manda o item para depois.
- **A estrela é desenhada em SVG, não o caractere `★`** — mesmo motivo do
  triângulo de play: em boa parte dos Androids ele vira emoji colorido.
- A linha do lugar **não é um `<button>`**: ela tem as estrelas dentro, e botão
  dentro de botão não é HTML válido nem clica direito. Quem abre o modal de
  edição (renomear/apagar) é `.lugar-abrir`.

Ordenar (`ORDEM`: `nota`, `nome`) é preferência **de cada aparelho**: fica no
localStorage e nunca vai para a nuvem, igual à página aberta. Valores antigos
salvos no localStorage (como `fotos`) caem de volta para `nota`.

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
   O outro lado da moeda: ele mede `#stage.clientWidth/clientHeight` e **acredita no
   que mediu**. Com o palco escondido ou de tamanho zero, as duas contas dão 0,
   `--scale` desce para o piso (0.22) e o livro fica errado até o próximo `fit()`.
   Por isso `fit()` **desiste quando a medida é zero** e `setView('livro')` o chama
   de novo ao reexibir o palco. Os dois lados são necessários: sem a saída, um
   `rebuild()` disparado pela sincronização com o mapa aberto já derrubaria a escala.

4. **A régua de bolinhas fica em uma linha só** (`flex-wrap:nowrap` + rolagem
   horizontal). Se ela voltar a quebrar linha, o rodapé cresce, o palco encolhe e a
   escala fica defasada.

5. **`html.solo .viewport { overflow:hidden }`** — em SOLO o livro desliza *atrás*
   de uma janela; sem o clip a página vizinha aparece quando sobra espaço lateral.

6. **Vídeo que sai de vista tem que pausar.** `pauseVideos()` é chamado em
   `startFlip()`, `setHalf()`, `jumpToFace()`, no fim do arraste — os quatro
   caminhos que mudam de página — e em `setView()`, que é a quinta maneira de a
   página inteira sair de vista. Faltando um, o som continua tocando de uma
   página que nem está na tela (em SOLO ela nem existe no viewport).

7. **`hydratePhotos()` só apaga um id quando a resposta CHEGOU.** Ele zera o
   `s.photo` que não resolveu, para um arquivo sumido do bucket não ficar pesando em
   toda abertura. Mas o `preload` da nuvem é **uma chamada só para todas as mídias**:
   se ela cai por rede, não se sabe nada sobre arquivo nenhum. Zerar ali faria a
   próxima gravação — uma legenda, uma página nova — apagar do jsonb as referências
   do álbum inteiro, com os arquivos ainda no bucket e nada apontando para eles.
   Por isso a falha da chamada devolve `false` e **não limpa nada**; não limpar não
   deixa slot quebrado, porque sem URL o `slotInner()` já cai no espaço vazio
   sozinho e o carregamento seguinte tenta de novo.

   O outro lado mora em `Cloud.preload()`, que precisa **lançar** em vez de devolver
   uma lista torta: `data` ausente ou de tamanho diferente do pedido não é notícia
   sobre os arquivos. O confronto de tamanho também protege o pareamento, que é
   **por posição** — desalinhado, ele entregaria a URL de uma mídia para outra.

8. **Depois do play, os controles nativos mandam no gesto.** O `pointerdown`
   do `#stage` sai cedo em `.arrow, video[controls]`, e o clique do `#book`
   também sai cedo em `video[controls]`, senão mexer na barra de tempo vira a
   página ou abre o lightbox. O corte é em `[controls]` de propósito: enquanto o
   vídeo é só miniatura, o dedo em cima dele ainda precisa virar a página, ou o
   swipe morre num quarto da folha.

## Armadilhas conhecidas

- **Tudo roda em ES Modules (`type="module"`), 100% encapsulado.** Nenhuma
  variável ou função do app vai para `window` nem para o escopo léxico global;
  testes de navegador interagem pela UI real / `IndexedDB` ou importam módulos
  diretamente via `import('./js/...')`.
- **Cache HTTP sincronizado entre arquivos:** o `vercel.json` aplica
  `Cache-Control: public, max-age=0, must-revalidate` em `/index.html`,
  `/manifest.json`, `/styles/(.*)` e `/js/(.*)` para evitar que um aparelho
  misture HTML de um deploy com JS/CSS antigo em cache.
- **Ordem de cascata em `styles/responsive.css`:** `@media (max-width:430px)`
  vem antes de `@media (max-width:700px)` e `@media (pointer:coarse)` antes de
  `@media (pointer:coarse) and (max-height:500px)` — não reordene sem medir os
  6 viewports. `garantirLeaflet()` continua inserindo `leaflet.css` no início
  do `<head>` (antes dos `<link rel="stylesheet">`).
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
- **Progresso e cancelamento no envio (`putPhoto(id, blob, { onProgress, signal })`):**
  `Cloud.putPhoto` usa `XMLHttpRequest` contra `/storage/v1/object/<bucket>/<path>`
  com `x-upsert: true` (em vez de `sb.storage.upload()`, que usa `fetch` e não
  expõe progresso). Durante o envio no editor, "cancelar envio" aborta o XHR e
  mantém o modal aberto para preservar a legenda; `Escape`/clique fora aborta e
  fecha via `closeAll()`. `Store.putPhoto` implementa a mesma assinatura.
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

**Não espere por `.boot.off` visível.** O `#boot` ganha a classe e é *removido* 400ms
depois; num álbum leve com cache quente ele já sumiu quando o teste vai olhar, e a
espera trava até o timeout. Espere pela condição — `!#boot || #boot.classList
.contains('off')` — que aguenta os dois estados.

Para testar mídia sem arquivos de apoio, fabrique-a **dentro da página** e entregue
ao `<input type=file>` por `DataTransfer`. Duas ratoeiras: `page.evaluate()` com uma
string só *avalia* a expressão (uma arrow function volta como `undefined`) — passe
`` `(${fn})(arg)` `` para chamá-la de fato; e o `canvas.captureStream(fps)` não emite
quadro nenhum em headless, gerando um webm de 110 bytes — use `captureStream(0)` com
`track.requestFrame()`. O ffmpeg que vem junto do Playwright é um build reduzido: só
decodifica MJPEG e só codifica VP8/WebM.

## Pendências FORA do repositório

Coisas que o código já assume, mas que dependem de alguém mexer no painel do
Supabase — nenhum deploy resolve, e falham em silêncio ou com erro seco:

- **O `supabase-setup.sql` precisa ser rodado de novo** desde que o vídeo entrou.
  Ele passou a zerar `allowed_mime_types` (um bucket antigo com lista de tipos
  recusaria vídeo) e a subir `file_size_limit` para 200 MB.
- **`MAX_VIDEO_MB` está em 200, mas o limite global do projeto pode estar em 50.**
  Storage → Settings → *Upload file size limit*. No plano free ele trava em 50 MB e
  não sobe; só o Pro deixa configurar. Enquanto estiverem desencontrados, vídeo
  entre 50 e 200 MB sobe por minutos e falha no fim, caindo em
  `traduzErroDeEnvio()` com a frase "o servidor recusou o arquivo por tamanho".
  **Teste rápido para descobrir o plano:** envie um vídeo de ~80 MB; se der essa
  mensagem, é o free batendo nos 50 MB.
- **O free tem 1 GB de storage no total** e vídeo não é comprimido — a 200 MB por
  arquivo, cinco vídeos enchem a cota. Esse limite agregado não é checado em lugar
  nenhum no app.

## Pendências do mapa

- **A atribuição fica em 10px.** É o texto menor da interface; a licença do OSM
  exige a atribuição, não um tamanho.
- **A roda do mouse sobre o mapa dá zoom, não rola o painel.** Enquanto a lista de
  "sem ponto" for curta o painel não rola e ninguém percebe; com uma lista longa,
  incomoda.
- **Cada `<video>` na lista e nos pinos busca o cabeçalho do arquivo** pelo
  `preload="metadata"` do truque do `#t=0.1`. É a mesma dívida já anotada para o
  livro, agora num segundo lugar.

## Pendências de responsividade

Levantadas e ainda não corrigidas:

- **`.delpage` continua em ~11–19px, e não dá para ampliar no lugar.** É
  geometria, não descuido: a 44px renderizados o botão precisa de ~77px do espaço
  da página (44 / 0.57), e a margem acima da grade tem 34px. Ampliado, ele
  transborda sobre a foto — onde o `.slot` **ganha** o teste de acerto (vem depois
  no DOM e tem `transform` próprio, então pinta por cima). Medido: caixa de 44px,
  **34% tocável**, e o ✕ centrado caindo na foto — pior que os 22px originais, que
  cabem inteiros na margem e são 100% tocáveis. As saídas custam área de foto
  (crescer o `padding` do `.paper` no toque) ou mudam de lugar (levar o ✕ para a
  faixa do número da página); nenhuma é de graça.

  `.edit-cover` (44px, 87% tocável), `.dot` (26×44) e a barra de cima já foram
  resolvidos por
  `@media (pointer:coarse)` — que é a pergunta certa, e não a largura: o celular
  DEITADO tem 844px e não casaria com corte de tamanho nenhum, mas o dedo é o
  mesmo. A capa comporta o alvo porque está quase vazia; a página do álbum, não.

  **Alvo grande custa altura, e a altura sai do livro.** Nos celulares em pé o
  gargalo é a largura, então não custa nada; no DEITADO, a barra e a régua a 44px
  cobravam 11% do livro juntas. Daí o bloco
  `@media (pointer:coarse) and (max-height:500px)`, que baixa a barra para 36px e a
  régua para 32px — mesma lógica do bloco de tela baixa, "tudo que não é o livro se
  aperta". A perda residual é ~9%, e é o preço honesto de um alvo tocável.
- Fotos sempre processadas a 1600px e **todas** pré-carregadas no boot
  (`hydratePhotos`), sem `loading="lazy"` nem `srcset`, para slots de ~160px no
  celular. O Supabase Storage aceita transformação de imagem por tamanho.
- Vídeo agrava isso: `hydratePhotos` assina a URL de todos eles no boot e cada
  `<video preload="metadata">` já busca o cabeçalho do arquivo. Numa página com
  quatro vídeos são quatro requisições antes de qualquer play.
- Não há imagem de capa guardada para vídeo — a miniatura depende de o navegador
  decodificar o primeiro quadro via `#t=0.1`. Gerar um JPEG de capa no envio
  (canvas a partir do `<video>`) tiraria essa dependência.
- Sem `prefers-reduced-motion` (virada de 620ms, `pulse`, `blink`) e `oklch()`
  sem fallback. (`color-scheme`/`theme-color` já foram adicionados junto do PWA.)
