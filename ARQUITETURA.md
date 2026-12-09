# ARQUITETURA — NEON ENGINE + NEON COAST

Documento para o dono do projeto: explica como tudo foi feito, por que, onde estão os pontos fracos e quais melhorias vale discutir.
Escrito em 07/12/2026, sobre o commit `a2d86f8` mais o que está solto na pasta de trabalho (o mapa `vale-do-sul.json` aparece como modificado).
Nada aqui foi implementado: é só leitura e análise.

**Como confiar nas afirmações** (marcas usadas no texto):
- **[código]** li o arquivo e conferi.
- **[doc]** está escrito num documento do repositório, não refiz a medição.
- **[rodei]** executei agora (só testes em Node, que não alteram nada: `test:environment`, `test:draw`, `test:terrain-lod`, `test:atmosphere`, `test:roads`, `test:physics`).
- **[inferência]** conclusão minha a partir de pistas; pode estar errada.
- Não rodei nenhum teste que abre janela Electron, não medi desempenho, não abri o jogo nem o editor, não construí nenhum `.exe`.

## Sumário
1. [Visão geral (1 página)](#1-visão-geral)
2. [Linguagens e tecnologias: o que, por quê, custo](#2-linguagens-e-tecnologias)
3. [O motor por dentro](#3-o-motor-por-dentro)
4. [O editor (NEON ENGINE)](#4-o-editor-neon-engine)
5. [Fluxo de trabalho: rodar, testar, empacotar, regras](#5-fluxo-de-trabalho)
6. [Dados e assets](#6-dados-e-assets)
7. [Desempenho](#7-desempenho)
8. [Pontos fortes, fragilidades e dívida técnica](#8-pontos-fortes-fragilidades-e-dívida-técnica)
9. [Sugestões de melhoria para discutir](#9-sugestões-de-melhoria)
10. [Glossário e "onde mexer para..."](#10-glossário-e-onde-mexer)

---

## 1. Visão geral

### Em uma frase
O **NEON COAST** é um jogo 3D de mundo aberto (estilo GTA San Andreas, com polícia brasileira, carros e mods do GTA SA) que roda dentro de uma janela de programa (Electron). O **NEON ENGINE** é o programa-editor que serve para montar o mapa e os dados desse jogo, e as ferramentas que convertem modelos de mods para o formato do jogo.

### Analogia
- **Projeto (`projects/neon-coast`)** = o restaurante já funcionando: cozinha, pratos, cardápio.
- **Engine (`engine/`)** = a bancada do chef: nela você monta o cardápio (mapa), cadastra pratos (carros, personagens) e prepara ingredientes brutos (mods) para entrarem na cozinha.
- **O editor reaproveita a cozinha**: em vez de ter um segundo "simulador" do jogo, o editor carrega o próprio código do jogo e põe ferramentas por cima. O que você vê no editor é o que o jogo desenha.

### Estado atual que você precisa saber (descoberta mais importante)
Existem **dois mundos** no mesmo código:

| | Mundo atual: "Ilha do Vale do Sul" | Mundo legado: São Paulo + Rio (grade procedural) |
|---|---|---|
| Arquivo do mapa | `maps/vale-do-sul.json` + `maps/vale-do-sul-height.json` | `maps/world.json` (abrir com `?map=maps/world.json`) |
| Quem escolhe | `neon.project.json` → `"map"` [código] | só por parâmetro na URL |
| Terreno | relevo de verdade (grade 1024x1024, passo de 8 m, ≈ 8,2 km) [código: cabeçalho do JSON] | cidade em grade de ruas sobre terreno gerado por código |
| Trânsito, semáforos, polícia, pedestres, jacarés, entregas | **desligados** (`LEGACY_CITY = false`; ver `js/main.js` linhas 38, 45, 85) [código] | ligados |
| O que o mapa contém hoje | 17 zonas nomeadas (Mandirituba, Curitiba, SP, Rio...), 3 objetos (vias), 3 geradores de carro e a edição de relevo [código] | ~2.200 entidades da cidade [doc: `engine/README.md`] + 3.865 objetos GLB [doc: `pistas-modulares-diagnostico.md`] |

Consequências: (a) o "jogo vivo" (polícia, NPCs, entregas) hoje só roda no mapa legado; (b) os READMEs descrevem o mundo legado e estão desatualizados para o Vale do Sul [código]; (c) o plano para o Vale do Sul (BR-116 ligando Mandirituba, Curitiba, São Paulo e Rio) está em `design/plano-ilha-do-vale-do-sul.html` [doc].

### Mapa de pastas (comentado)
```
neon-coast/                          raiz do repositório (público no GitHub: Gusmares/Jogo)
├─ AGENTS.md                         regras para os agentes (quem mexe em quê, contratos da interface)
├─ README.md                         apresentação curta (desatualizada quanto ao mapa)
├─ PLANO-AUTONOMIA-ENGINE.md         plano: editar o jogo sem depender de IA (gameplay, polícia, scripts, lógica)
├─ package.json                      TODOS os comandos "npm run ..." (45 testes, build, editor, serve...)
├─ electron-builder.game.yml / .engine.yml   configuração dos instaladores Setup.exe
├─ engine/                           NEON ENGINE
│  ├─ app/        main.js (janela do editor), engine-api.js (rotas /__engine/*: salvar, importar, build),
│  │              character-api.js, vehicle-api.js, character-library-api.js
│  ├─ editor/     55 arquivos: editor.html + boot.js, engine.js (núcleo), ui.js (painéis), terrain-tool.js,
│  │              veg-brush.js, io3d.js (importar/exportar 3D), vehicle-*.js, char-*.js, anim-*.js, ...
│  ├─ tools/      99 arquivos: leitores DFF/TXD (rw.js, dff.js, txd.js), conversores, importadores de packs,
│  │              servidor (serve.js), empacotadores (build-game.js, build-editor.js), testes da engine
│  └─ docs/       28 estudos (animação, física GTA IV, IA GTA IV, desempenho, plano da engine...)
├─ projects/neon-coast/              O JOGO (um "projeto" da engine)
│  ├─ neon.project.json              manifesto: nome, mapa padrão, o que entra no .exe
│  ├─ index.html                     HUD/menu (HTML) + LISTA ORDENADA de 104 <script>
│  ├─ js/core/      6 arquivos       util, engine (renderizador), post (pós-processamento), input, camera, scene-runtime
│  ├─ js/world/     30 arquivos      terreno, vias, céu, nuvens, chuva, oceano, costa, solo, vegetação, cidade legada
│  ├─ js/entities/  32 arquivos      carros, física, dano, pedestres, polícia, personagem, rigs, IK
│  ├─ js/gameplay/  26 arquivos      armas, economia, rádio, sons, interações, combate, escalada
│  ├─ js/ui/        8 arquivos       menu, celular, roda de seleção (área do ChatGPT)
│  ├─ js/main.js                     o laço do jogo (89 linhas, muito densas)
│  ├─ css/                           estilos
│  ├─ maps/                          mapas (.json); .backup/ = cópias automáticas (fora do git)
│  ├─ data/                          ajustes EDITÁVEIS pelo editor (gameplay, polícia, veículos, personagens, lógica)
│  ├─ assets/                        6,7 GB: modelos, mods, rádio, texturas (FORA do git)
│  ├─ electron/                      janela do jogo, servidor local interno, gravação da carreira (save)
│  ├─ tools/        82 arquivos      conversores de mods, testes (55 test-*.js), medições de desempenho
│  ├─ docs/                          auditoria do "Dynamic World" e estudos das pistas modulares
│  └─ vendor/                        three.min.js (r128) e GLTFLoader.js
├─ design/                           planos e protótipos do mapa novo (blueprints, ruas de Mandirituba, relevo)
├─ dist/                             executáveis gerados (fora do git); hoje só existe "NEON ENGINE-win32-x64"
├─ research/                         material de jogos de terceiros (fora do git)
└─ .codex-*, area_discovery_png/     restos de sessões do ChatGPT na raiz (soltos; ver seção 8)
```

### Tamanho (medido por contagem de arquivos e bytes) [código]
| Parte | Arquivos .js | Linhas | Tamanho |
|---|---|---|---|
| Jogo (`projects/neon-coast/js`) | 103 | ≈ 31.600 | 2,4 MB |
| Editor (`engine/editor`) | 55 | ≈ 10.500 | 1,0 MB |
| Ferramentas da engine (`engine/tools`) | 99 | ≈ 11.600 | 0,9 MB |
| Ferramentas/testes do jogo (`projects/neon-coast/tools`) | 82 | ≈ 12.700 | 1,2 MB |

O código é muito **denso** (linhas de 300 a 500 caracteres são comuns), então "linhas" subestima o volume. O repositório tem 44 commits, de 21/11 a 07/12/2026, e 747 arquivos versionados.

---

## 2. Linguagens e tecnologias

Visão rápida do que **existe** e do que o plano da engine descreve mas **não existe** (conferido: nenhum `.ts`, `.rs`, WebGPU, WebSocket nem Web Worker no código próprio) [código].

| Tecnologia | O que faz aqui | Por que foi escolhida | Limitações / custos |
|---|---|---|---|
| **JavaScript "clássico"** (scripts soltos, sem `import`/`export`, sem bundler) | Todo o jogo e todo o editor. Cada arquivo é carregado por `<script>` na ordem do `index.html` e compartilha o mesmo "balde" global de nomes | Zero etapa de build: salvou, recarregou. Fácil de editar por IA e por você. O editor consegue ler a lista de scripts e rodar os mesmos arquivos. Funciona offline [código] | Ordem importa e é frágil; qualquer nome global pode colidir; sem verificação de tipos; difícil dividir em pacotes; arquivos enormes (ver seção 8) |
| **HTML + CSS** | Menu, HUD, celular, rádio, roda de armas; também o editor inteiro | O Chromium do Electron já desenha interface; é o jeito mais rápido de fazer painéis ricos | Interface ligada a IDs de elementos que o código procura (contrato em `AGENTS.md`) |
| **Three.js r128** (abril de 2021, MIT) | Biblioteca que organiza cena 3D, câmeras, malhas, materiais e desenha via WebGL | Já funcionava no começo; roda no navegador/Electron sem instalar nada; `vendor/three.min.js` fica no projeto (offline) | Versão antiga: o projeto remenda shaders por dentro (`onBeforeCompile`, 37 linhas no jogo) e escreveu o próprio pós-processamento (`post.js`) e a conversão de cores. Isso amarra à versão: atualizar o Three é trabalhoso. Sem recursos modernos prontos (ex.: WebGPU) |
| **WebGL 2 + GLSL (shaders)** | Terreno PBR, céu, nuvens 3D, oceano, chuva, solo deformável, neblina, pós-processamento | É o que o Chromium oferece; shaders próprios dão controle fino do visual e custo | Código de shader dentro de texto JS, difícil de depurar; depende da GPU/driver; o jogo tem rotas de fuga (`?noatm=1` etc.) quando falta suporte |
| **Electron 45** (Node + Chromium 156) | Empacota jogo e editor como `.exe`; abre janela; servidor HTTP local interno; grava a carreira em arquivo do perfil; o editor grava mapas e importa modelos | Um só código serve navegador e desktop; acesso a arquivos (o navegador não deixaria o editor salvar); instalador pelo electron-builder | Programa grande (o build do editor tem 358 MB); consumo de memória do Chromium; JavaScript continua num único fio de execução |
| **Node.js** (nas ferramentas e testes) | Conversores de mods, servidor de desenvolvimento, empacotadores, 32 testes que rodam sem janela | Mesma linguagem do jogo; os "núcleos puros" (física, clima, vias) rodam em Node carregados por `vm`, sem navegador | Parte dos testes ainda precisa de Electron e GPU real |
| **JSON** | Mapas, ajustes de gameplay, definições de veículos/personagens, catálogos, saves | Legível, versionável no git (o editor grava "um objeto por linha"), validável | Mapa de ~1 MB num arquivo só; diffs grandes; sem esquema formal (validação é feita em código, por tela) |
| **GLB (glTF binário)** | Objetos colocáveis (`assets/objects/<id>/model.glb`): vegetação, props, árvores | Padrão aberto, abre em Blender/Unreal/Unity; o editor converte FBX/OBJ/DAE etc. para ele | O jogo só lê GLB para objetos (via `GLTFLoader.js`) |
| **Formato próprio `.bin` + `model.json`** | Veículos e skins de personagem (`assets/models/<id>/`): malhas em vários níveis de detalhe, rodas, porta | Saiu do conversor de DFF do GTA SA, antes do GLB entrar; carrega rápido e já traz LOD [inferência sobre a ordem histórica] | Dois formatos de modelo convivem (GLB e `.bin`); há importador GLB para veículo (`engine/tools/vehicle-import.js`) |
| **DFF / TXD / IFP** (formatos do GTA San Andreas) | Entrada de carros, roupas, objetos e animações dos mods | Compatibilidade com o enorme acervo de mods de GTA SA, que é de onde vêm os carros brasileiros | Conteúdo de terceiros (ver risco de direitos autorais na seção 8); leitores próprios (`rw.js`, `dff.js`, `txd.js`) precisam ser mantidos |
| **WDR/WDD/WFT/WTD** (GTA IV) | Entrada opcional de vegetação/objetos do GTA IV via OpenIV | Mais material de vegetação [doc: `engine/docs/assets-gta4.md`] | Mesmo risco de direitos |
| **MP3 / OGG / WAV** | Rádio (12 a 15 estações, MP3 servido com HTTP Range) e efeitos sonoros (Soundize) | Áudio nativo do Chromium (`Audio`, `AudioContext`); sem biblioteca extra | Músicas são de terceiros; chuva e trovão são sintetizados por código |
| **PNG/JPG** | Texturas PBR (cor, normal, rugosidade, altura), máscaras (gotas), mapa de elevação | Padrão | Texturas PBR grandes pesam em memória de vídeo |
| **meshoptimizer, pngjs** (npm) | Reduzir triângulos de skins; gravar PNG | Evitar ferramenta externa | Só nas ferramentas |
| **@electron/packager, electron-builder** | Gerar a pasta do `.exe` e o instalador Setup.exe (NSIS) | Padrão do ecossistema Electron | `publish: null` nos dois `.yml`: **não há atualização automática** [código] |
| **PowerShell/Node scripts em `design/`** | Importar relevo e extrair ruas de uma captura de mapa | Ferramentas pontuais | Não verifiquei a fonte nem a licença dos dados de elevação e de ruas |

### Trade-offs honestos
- **Scripts clássicos vs módulos.** Ganhou-se simplicidade e zero build; pagou-se com nomes globais e ordem de carregamento. Os núcleos mais novos (`Env`, `Atmos`, `Clouds`, `Rain`, `Ocean`, `Shore`, `Soil`, `Roads`, `WorldSave`) já usam o padrão "uma função que devolve um objeto" (IIFE), que é um passo intermediário bom e testável em Node [código].
- **Three r128.** Trocar de versão exigiria rever todos os shaders remendados e a cadeia de cor linear de `post.js`. Hoje não há necessidade comprovada que justifique o custo.
- **Um único fio de execução.** Nenhum `Worker` no código do jogo [código]. Física, IA, animação e montagem da cena competem no mesmo fio; o teste de densidade mostra que a CPU, não a GPU, limita carros e NPCs (seção 7).
- **Sem TypeScript e sem linter.** Não há `tsconfig`, ESLint ou Prettier [código]. Erros de nome só aparecem quando a linha roda. A verificação é `node --check` mais os testes.
- **Plano da engine vs realidade.** `engine/docs/plano-engine.md` descreve Rust, TypeScript, WebGPU, entidades-componentes, servidor online e simulação separada da imagem. **Nada disso foi construído**; é visão de futuro [código + doc].

---

## 3. O motor por dentro

### 3.1 Camadas
```
             ┌────────────────────────── index.html ──────────────────────────┐
             │  HUD/menu (HTML)   +   lista ordenada de <script>               │
             └─────────────────────────────────────────────────────────────────┘
 ordem de carga (cada camada usa o que a anterior definiu):
 vendor/three.min.js
   └─ core/      scene-runtime → util (constantes, mapa, DRAW) → engine (renderizador, luzes) → post
        └─ world/      soil → roads → solo-pbr → terrain → ocean → shore → water → ... → environment
        │              → atmosphere → clouds → rain → sky → ... → world-save
        └─ entities/ + gameplay/ + ui/   modelos, veículos, física, personagem, IA, armas, economia, rádio, menu
              └─ police, emergency, test-track, interior-scene, placements (monta o mapa), interações, ...
                    └─ main.js   (o laço do jogo; no editor este arquivo NÃO roda)
```
Fonte: `projects/neon-coast/index.html` [código].

| Camada | Para que serve | Arquivos de destaque |
|---|---|---|
| `core` | Constantes do mundo, leitura do mapa, renderizador, câmera, teclado/mouse, pós-processamento, "cenário" (cidade, pista de testes, interior) | `util.js`, `engine.js`, `post.js`, `camera.js`, `input.js`, `scene-runtime.js` |
| `world` | Tudo que é "lugar": relevo, vias, céu, nuvens, chuva, oceano, costa, solo, vegetação, objetos do mapa | `terrain.js`, `roads.js`, `placements.js`, `sky.js`, `solo-pbr.js` |
| `entities` | Coisas com vida: carros e sua física, dano, pedestres, polícia, personagem, esqueleto, IK, ragdoll | `car-physics-core.js`, `damage.js`, `npcs.js`, `police.js`, `phys-rig.js` |
| `gameplay` | Regras: armas, economia, entregas, rádio, sons, interações, combate, escalada | `weapons.js`, `economy.js`, `radio.js`, `sfx.js`, `interactions.js` |
| `ui` | Menu inicial, celular, roda de seleção, painéis de veículo | `menu.js`, `phone.js`, `selection-wheel.js` |

### 3.2 O laço principal (ordem do quadro, `js/main.js` função `frame`)
Um "quadro" (frame) é cada imagem desenhada, 60 vezes por segundo no ideal. A cada quadro o jogo faz, nesta ordem [código]:
```
requestAnimationFrame(frame)
 1. mede o tempo; dt = no máx. 0,05 s (e 0,15x se a roda de seleção/painel está aberta); adaptResolution()
 2. [se não pausado]
    a. Env.advance(dt)           relógio ÚNICO do mundo (hora, vento, clima)
    b. updateSky(dt)             céu, sol, lua, luz
    c. jogador a pé (updateFoot) ou transição de veículo; porta do carro
    d. updateCars(dt)            física e IA de todos os carros
    e. marcas na areia (solo deformável)
    f. [só mapa legado] pedestres, jacarés, polícia, lógica de gameplay
    g. assento, interações com veículo, cabine, armas
    h. nome da zona, objetivo de entrega
    i. câmera
    j. climaMapa.enquadrar()     neblina/luz "por cima" do céu (NÃO inverter a ordem de b e j)
    k. culling da vegetação + LOD do terreno
    l. [só mapa legado] semáforos e tráfego
    m. sol segue a câmera; luz do farol; sol/lua/estrelas; água; minimapa; HUD (a cada 0,08 s)
    n. áudio do mundo
 3. rádio, efeitos sonoros, publicação do estado para o editor (só com ?test)
 4. postRender(): sombras → cena → bloom → passe final (tom, cor, FXAA)
```
O **editor repete uma versão resumida desse laço** em `engine/editor/engine.js` (função `edFrame`, linhas ≈ 715-753). A auditoria do Dynamic World avisa: mexer na ordem quebra o clima; ao mudar o laço do jogo é preciso mudar o do editor também [doc + código].

### 3.3 Como o mundo é carregado
```
 abrir o jogo ──► scripts rodam em ordem, de forma SÍNCRONA (o navegador espera cada um)
   util.js:   lê maps/<mapa>.json (XMLHttpRequest síncrono) ──► MAPDATA
              se tem "heightfield": lê maps/<mapa>-height.json ──► decodifica base64 ──► WORLD_HEIGHTFIELD
   terrain.js: monta a grade de alturas HG (+ delta esculpido no editor) ──► recorta/aplana terreno sob as vias
               ──► gera a malha em 8x8 ladrilhos (LOD) ──► solo/areia/água
   placements.js: percorre MAPDATA.objects ──► monta cada objeto (primitivas, via-spline, modelos GLB, vegetação instanciada)
                  ──► registra colisões ──► geradores de carro e ponto de partida
   depois: assets sob demanda (carros, skins, rádio) por fetch
```
- O mapa é lido de forma síncrona "porque a cidade é montada enquanto os scripts carregam" (comentário em `util.js`) [código]. Funciona bem num mapa de 8 km; um mundo muito maior pediria carregamento em pedaços (o plano da engine lista isso como fase futura).
- `Hq(x,z)` devolve a altura do terreno por interpolação bilinear; `alturaTrianguloTerreno` usa **os mesmos triângulos da malha desenhada** e é o que a física usa (comentário em `car-physics.js`: "Hq é bilinear e diverge nas diagonais das colinas") [código].
- Objetos do mapa: `{ id, type: 'prefab'|'model', ref, pos, rot, scale, p, solid, walk }`. É o equivalente aos arquivos IDE/IPL do GTA SA [código: cabeçalho de `placements.js`].

### 3.4 Terreno e LOD
- **Heightfield** = mapa de alturas: uma tabela 1024x1024 de números, um a cada 8 m. O jogo e o editor trabalham sobre essa tabela [código].
- Esculpir no editor grava só a **diferença** (`terrain: { unit, rows }`) dentro do mapa; o arquivo de relevo base não muda [código: `terrain-tool.js`].
- **LOD** (nível de detalhe): o terreno é cortado em 8x8 ladrilhos de ≈ 1 km. Cada ladrilho pode usar a malha inteira ou uma versão mais grossa (passo 2x, 4x, 8x); a escolha é por erro projetado em pixels (limite 1,5 px), e vizinhos se costuram sem fendas. Só troca o buffer de índices; vértices, física e sombras não mudam. Medido: 45/15/3/1 ladrilhos por nível, redução de 10 a 27 % nos triângulos do terreno, ganho modesto de tempo porque o mapa é pequeno e plano [doc: G1B].
- Ladrilhos com via ficam sempre no nível mais fino (erro ≤ 2 cm) para a pista não "descolar" do chão [doc: lote 3].
- Distância de visão: presets `baixo | padrao | alto` (`DRAW` em `util.js`), com `?draw=` na URL. `padrao`: câmera até 7.000 m, árvores 3D até 360 m, árvores "cartaz" (impostores) até ≈ 5.200 m [código + doc].

### 3.5 Sistema de vias (estradas)
O objeto `via-spline` do editor ("Vias modulares") guarda **só pontos x,z** (e opcionalmente uma altura "pino" ou um encaixe em outra via). A altura de cada ponto é recalculada a cada carga [doc: diagnóstico das pistas]. Em termos simples: você desenha o traçado como um fio; o jogo calcula sozinho como ele sobe e desce.

| Peça | O que é | Onde |
|---|---|---|
| **Spline** | Curva suave que passa pelos pontos (Catmull-Rom); amostrada a cada ≈ 0,4 m | `roads.js`, `mapRoadSpline` em `placements.js` |
| **Perfil vertical ("greide")** | Altura ao longo da via; pino de cota com raio finito; rampa máxima por classe: BR 5 %, avenida 8 %, rua 12 %, terra 10 % | `roadGrade` em `terrain.js` |
| **Corte e aterro** | A via aplana o terreno sob ela e cria taludes (corte 1V:1,5H, aterro 1V:2H) | `Roads.shapeTerrain`, `aplicarTerrenoVias` |
| **Pontes** | Só para rua e BR (nunca estrada de terra); aparecem acima de ≈ 6 m de vão; **pilares** em pórtico (altura < 9 m) ou martelo; colisão dos pilares só para quem passa por baixo | `Roads.bridgeRuns`, `roadPlanejarPontes`, `mapRoadPonte` |
| **Junções** | Detecta T, X, Y e rotatória; corta as vias e cobre o polígono com um "remendo" de malha; nivela o cruzamento numa altura só | `Roads.build`, `roadsRemendos`, `roadNivelarEncontros` |
| **Lane Graph** | Grafo de faixas com A* (rota), prioridades e semáforos como dado | `roads.js` — **ainda não é usado por trânsito, semáforos nem pedestres** [doc: pendência G9] |
| **Reação ao relevo** | Esculpir terreno no editor refaz só as vias afetadas (10 vezes por segundo no arrasto) | `roadsSujar`, `roadsProcessarSujo`, `terrain-tool.js` |
| **Validação** | "Validar vias" lista curva apertada, braço estreito, rampa alta, auto-interseção, ponta solta | `Roads.validate`, `engine/editor/road-validate.js` |

### 3.6 Clima e ambiente (Dynamic World)
```
 Env (relógio único + vento + amostra de clima por posição)
   ├─ sky.js "climaMapa": 7 perfis (sol, tarde, garoa, chuva, tempestade, amanhecer, noite) + modo auto/manual
   ├─ Atmos   céu físico (espalhamento Rayleigh/Mie em tabelas LUT), domo, lua com fase, estrelas
   ├─ Clouds  nuvens 3D por ray marching, em 35 % da resolução com reconstrução no tempo
   ├─ Rain    balanço de água por célula de 2 m (poças, secagem, bueiros, escoamento nas ruas)
   ├─ Ocean   8 ondas de Gerstner; a MESMA altura vale na tela e na física
   ├─ Shore   espraiamento da onda na praia (equações de águas rasas num bloco de 128 m)
   ├─ Soil    solo deformável (pneus e pés deixam sulco; células de 12,5 cm)
   └─ WorldSave  guarda hora, clima, poças e sulcos no save da carreira
```
- Cada módulo "núcleo" (Atmos, Clouds, Rain, Ocean, Shore, Soil, Roads, Env, WorldSave) é **código puro** (sem Three.js, sem tela) e é testado em Node por `vm` [código + rodei: `test:environment`, `test:atmosphere` passaram].
- Quatro "relógios" do começo foram unificados em `Env.t`: pausa e câmera lenta agora valem para tudo [doc: auditoria, bug 2 corrigido].
- Cada módulo tem uma **chave de rollback** na URL (seção 3.12). Isso foi feito de propósito para comparar "antes e depois" e voltar atrás sem desfazer código.

### 3.7 Física dos carros
- **Núcleo** (`car-physics-core.js`, 100 KB): solver próprio em unidades SI, passo fixo de 1/120 s, **sem dependência do renderizador**, roda em Node. Motor com curva de torque, câmbio, pneus com pico e queda de aderência e círculo de atrito, 4 pontos de suspensão, transferência de carga, assistências (estabilidade, tração, baixa velocidade), capotamento por corpo rígido, moto como modelo de bicicleta com inclinação e queda do piloto [código: cabeçalho].
- **Perfil por carro**: derivado do `handling.cfg` original do GTA SA que vem no pack (massa, tração, freio...); carros sem handling usam um tipo-base (compacto, sedã, SUV, van, caminhão, ônibus). Há um modo "GTA IV" (lê `assets/physics/gta4-handling.json`, tecla F7 alterna) e o modo "NEON" (padrão em `car-physics.js`) [código + doc].
- **Adaptador** (`car-physics.js`): liga o solver ao mundo: altura do chão por roda (`sampleCarGround`), solo/areia, molhado, forças da água, colisão, dano, pontes (passa por baixo ou por cima) [código].
- **Dano**: `damage-model.js` (lógica pura por zonas) + `damage.js` (deforma os vértices da carroceria, vidros, faróis, rodas soltas) [código].
- **LOD de simulação** (`SIM_LOD`): carros da IA longe (≈ 140-170 m) simulam a cada 2 quadros e dormem quando parados; `?simlod=0` desliga [código].
- Há teto de 4 sub-passos de física por quadro para evitar a "espiral da morte" (quadro lento → mais passos → quadro mais lento) [doc: commit `cc06a3f`].

### 3.8 Colisão
- **Mundo**: grade espacial de caixas (AABB) em células de 48 m (`collision.js`); `pushOut` empurra quem entra na caixa. Caixas de ponte só valem para quem está abaixo do tabuleiro [código].
- **Carros**: usam círculos no plano (não há colisores 3D de carroceria) [doc: `vehicle-suite-roadmap.md`].
- **Personagem a pé**: motor de cápsula (`char-collide.js`), degraus de até 0,45 m, travessia de obstáculos (`char-traversal.js`) e cobertura (`char-cover.js`) [código].

### 3.9 Personagens (resumo)
O personagem usa esqueleto de 32 ossos do GTA SA, animações `.ifp` reais e camadas por cima: IK de pés e mãos, olhar, equilíbrio, rig físico, ragdoll, interações com objetos e veículos ("Character Dynamics" fases 1-3 e pacotes P1-P9). É um dos sistemas mais caros em CPU, e por isso tem governador de qualidade (`CharPerf`) [código + doc].

### 3.10 Áudio e rádio
- **Rádio** (`radio.js`): programação offline contínua; cada veículo tem sua estação; a "grade" avança mesmo sem ninguém ouvir; NPCs próximos são audíveis a pé; usa `Audio` do navegador sobre arquivos servidos com HTTP Range [código + doc].
- **Efeitos** (`sfx.js`): `AudioContext` com amostras de `assets/audio/manifest.json` (motores em camadas por giro, pneus, batidas, portas) mais chuva e trovão sintetizados [código + doc].

### 3.11 Salvamento
- **Carreira** (dinheiro, roupas, veículos, entregas): `career-v2.json` no perfil do Electron (`electron/career-storage.js`, limite de 4 MB, valida campos, guarda cópia `.corrompido-<data>` se o arquivo estiver ruim e nunca sobrescreve um save de versão mais nova); no navegador usa `localStorage` (`neon-career-v2`). Os dois não compartilham dados [código].
- **Mundo** (hora, clima, poças, sulcos): campo `world` dentro do mesmo arquivo, até ≈ 70 KB, gravado no máximo a cada 20 s e sempre ao fechar [doc: "Persistência no save"].
- O **mapa** em si **não** é salvo pelo jogo: só o editor grava `maps/*.json`.

### 3.12 Chaves de rollback na URL (`?no...=1`)
Servem para ligar/desligar um módulo e comparar. Lista encontrada no código (todas retiram só aquele módulo) [código]:

| Chave | O que desliga ou muda |
|---|---|
| `?map=maps/world.json` | abre o mundo legado SP/RJ |
| `?test=x,y,z,graus` | começa no ponto indicado (usado pelo botão Testar do editor); `&track=`, `&scene=`, `&car=` escolhem pista de testes/interior/carro |
| `?draw=baixo\|padrao\|alto` | distância de visão |
| `?nobatch=1` | desliga a junção de malhas e o corte por distância |
| `?nolod=1` | LOD do terreno |
| `?noatm=1`, `?noclouds3d=1`, `?cloudscale=0.25..1` | atmosfera nova, nuvens 3D, resolução das nuvens |
| `?norain2=1`, `?noroadrain=1`, `?nowetgrip=1`, `?nocarwet=1` | chuva nova, escoamento nas ruas, aderência molhada, gotas nos carros |
| `?noocean2=1`, `?noshore=1` | oceano e costa novos |
| `?nosoil2=1`, `?nosoilgrama=1`, `?nosoillod=1` | solo deformável (e partes dele) |
| `?noroads2=1`, `?nocutfill=1` | ruas inteligentes, corte/aterro novo |
| `?noroadfit=1` (+ `noroadtri`, `noroadterra`, `noroadasfalto`, `noroadcurv`, `noroadlsq`) | encaixe da pista no terreno, inteiro ou por parte |
| `?nopontes2=1`, `?nopinraio=1`, `?nojuncao2=1`, `?nopistareage=1` | pontes com pilares, pinos novos, junções novas, reação ao esculpir |
| `?nohdr=1`, `?noae=1`, `?linear=0\|1` | HDR, auto-exposição, pipeline de cor linear |
| `?texscale=1` | escalas antigas das texturas PBR |
| `?nohorizonte=1`, `?nocampodistante=1` | horizonte/relevo distante |
| `?simlod=0` | LOD de simulação dos carros |
| `?packveg=`, `?soilsnow` | existem no código; não investiguei o efeito |

### 3.13 Por que "motor próprio" e não Unity, Unreal ou Godot?
**Nenhum documento do repositório compara com Unity/Unreal/Godot** (busquei). O que existe é o objetivo escrito em `engine/docs/plano-engine.md` e a história dos commits. O raciocínio abaixo é, portanto, **[inferência]**:

1. **Origem.** O primeiro commit (21/11) já é "estado atual do jogo": um jogo Three.js em Electron. A pasta `engine/` aparece dois dias depois, extraída do jogo para editar o mapa. Ou seja, a "engine" nasceu como **editor + ferramentas de um jogo que já existia**, não como motor genérico. O próprio `engine/README.md` diz que separar um runtime genérico "é o próximo passo".
2. **Mods do GTA SA como matéria-prima.** Carros, roupas, animações `.ifp`, handling e sons vêm de mods de GTA SA. Os leitores DFF/TXD/IFP e a física derivada do `handling.cfg` seriam necessários em qualquer motor; fazê-los em Node/JS deixou o pipeline simples e reprodutível.
3. **Autonomia e IA.** O `PLANO-AUTONOMIA-ENGINE.md` mostra que você quer editar o jogo sem depender de código. Um editor próprio sobre dados do projeto (JSON) deu isso rápido; e agentes de IA conseguem ler e mudar um código JS sem build [código].
4. **Offline e `.exe` leve de montar.** Electron entrega `.exe` com um comando.

| | Ganha com motor próprio | Perde (em comparação a motores prontos) |
|---|---|---|
| Controle | Cada sistema (clima, vias, física de carro, personagem) é feito sob medida e modificável | Tem que construir e manter tudo: o que motores prontos trazem de graça (editor de cena, física geral, animação, áudio, build para vários sistemas, rede, profiler, comunidade) |
| Custo | Zero licença, zero build, tudo legível | Tempo: boa parte do trabalho do projeto é infraestrutura, não jogo |
| Desempenho | Pode otimizar exatamente o necessário | JavaScript em um fio só; sem ECS, sem multithread, sem renderizador nativo; densidade de NPCs/carros limitada (seção 7) |
| Plataformas | Windows via Electron | Console/Mac/Linux/celular e jogo online exigiriam trabalho grande |
| Equipe | Qualquer agente de IA entende o código | Pouca gente/ferramenta conhece este formato; sem pacotes de terceiros prontos |

Esta tabela mistura o que vi no repositório com conhecimento geral sobre motores; a comparação com Unity/Unreal/Godot **não** foi testada neste projeto.

---

## 4. O editor (NEON ENGINE)

### 4.1 Como ele reaproveita o jogo
[código: `engine/editor/boot.js`]
```
 abrir editor ──► GET /__engine/project (qual projeto)
              ──► lê o index.html DO JOGO
              ──► copia a marcação do <body> para um bloco escondido (alguns scripts procuram o HUD)
              ──► move o <canvas id="c"> para dentro do visor do editor
              ──► roda TODOS os <script> do jogo, na mesma ordem, MENOS js/main.js
              ──► carrega vendor + scripts do editor (engine.js, terrain-tool.js, ...)
              ──► edStart()
```
Por isso AGENTS.md exige que os scripts de interface não quebrem quando o laço do jogo não roda e que o canvas continue `id="c"`. Quando o editor está aberto, `window.NEON_EDITOR === true`.

Vantagem: nunca há diferença entre "mundo do editor" e "mundo do jogo". Custo: o editor carrega o jogo inteiro (abertura mais lenta) e qualquer script do jogo que dependa de `main.js` ou de pausa quebra o editor.

### 4.2 Peças do programa
| Peça | Onde | Função |
|---|---|---|
| Janela (Electron) | `engine/app/main.js` | abre o editor, guarda projetos recentes, pergunta antes de fechar com alteração não salva, abre a janela "Testar" |
| API local | `engine/app/engine-api.js` + `*-api.js` | rotas `/__engine/*`: salvar mapa, listar modelos, importar, gerar `.exe`, ler/gravar dados de gameplay. Só aceita a mesma origem e `Content-Type: application/json` [código] |
| Interface | `engine/editor/ui.js`, `editor.html`, `editor.css` | painéis (biblioteca, cena, propriedades) |
| Núcleo | `engine/editor/engine.js` | estado do mapa, câmera livre, seleção, gizmo, colocar, desfazer, salvar |
| Servidor | `engine/tools/static-server.js` | serve a pasta do projeto na raiz e o editor em `/__ed/` |

### 4.3 Ferramentas disponíveis (menus do editor) [código: `editor.html`]
| Menu | Ferramentas |
|---|---|
| **Biblioteca** | Objetos prontos (prefabs), Modelos 3D, **Veículos** (Vehicle Studio: importar, dirigibilidade, peças, rodas, diagnóstico, oficina), **Personagens** (biblioteca com manter/desativar/apagar reversível), **Importar** 3D (FBX, GLB, OBJ, DAE, STL, PLY, 3DS, DFF) |
| **Personagem** | Character Studio (diagnóstico de equilíbrio, contatos, IK, replay), **Editor de animação** (linha do tempo, curvas, poses, retarget, NLA), **Sockets** (arma na mão) |
| **Desenvolvimento** | Lógica (evento-condição-ação), Scripts (edita `js/` com cópia e checagem de sintaxe), Runtime (inspeciona jogador/polícia/NPCs na janela Testar), Gameplay (velocidades, entregas, polícia), Unidades policiais |
| **Clima** | perfil de clima, hora, estado do mar, onda na costa, tornado de teste |
| **Construir** | **Vias modulares**, **Validar vias**, **Terreno** (B: subir, descer, suavizar, nivelar, irregular), **Vegetação** (V: pincel), Planta (quadras da cidade legada) |
| Barra | Salvar (Ctrl+S), **Testar (F5)** abre o jogo na posição da câmera, Exportar GLB/OBJ de seleção ou região, **Exportar jogo** (gera o `.exe`) |

### 4.4 Como salva, protege e valida
- **Mapa**: a rota `save` valida que o texto é JSON, faz **cópia de segurança** em `maps/.backup/<nome>-<data>.json` (mantém as 30 últimas, fora do git) e grava por arquivo temporário seguido de renomeação (não fica arquivo pela metade) [código: `engine-api.js`]. O formato é "um objeto por linha" para o git comparar melhor [código: `edStringify`].
- **Desfazer/refazer do mapa**: guarda **fotografias do mapa inteiro** (JSON completo), "simples e à prova de erro" (comentário no código). Simples, mas custa memória e tempo em mapas grandes [código]. O pincel de terreno tem desfazer próprio por diferença.
- **Alterações não salvas**: ponto indicador no topo; ao fechar a janela o app pergunta [código].
- **Dados editáveis** (gameplay, polícia, lógica, scripts, sockets, esqueletos, animações): cada tela valida o esquema, guarda a versão anterior em `data/.backup/<tipo>/` (20 últimas) e grava com segurança [código]. O Editor de Scripts confere a sintaxe antes de gravar.
- **Validações**: Validar vias (núcleo `Roads.validate`), validação de veículos (`vehicle-validate.js`), de sockets e de animações; as regras de lógica passam por `gameLogicValid` (limites de tamanho e tipos) [código].
- **Modo Testar**: salva e abre o jogo numa janela com `?test=x,y,z,graus`; a tela Runtime lê um retrato temporário do jogo (expira em 10 s) [código].

---

## 5. Fluxo de trabalho

### 5.1 Rodar (na raiz do repositório)
| Comando | O que faz |
|---|---|
| `npm install` | instala Electron e empacotadores (só na primeira vez) |
| `npm start` | abre o **jogo** em janela (Electron); sem a pasta `assets/` o jogo abre sem carros, pessoas e rádio |
| `npm run serve` | servidor em `http://localhost:8080` (jogo) e `/__ed/editor.html` (editor no navegador) |
| `npm run editor` | abre o **NEON ENGINE** (Electron) |
| `npm run build` / `npm run build:editor` | gera `dist/NEON COAST-win32-x64` / `dist/NEON ENGINE-win32-x64` |
| `npm run installer` / `installer:engine` | gera o Setup.exe (NSIS) em `dist/instalador` a partir do build |

### 5.2 Testar
O repositório tem **45 comandos de teste/medição** no `package.json` (32 rodam só com Node; 13 abrem janela Electron com GPU) [código]. Fora do `package.json` há mais 53 `engine/tools/test-*.js` (Vehicle Suite, animação) e 55 `projects/neon-coast/tools/test-*.js`, rodados à mão.

| Comando | Tipo | O que cobre |
|---|---|---|
| `test:editor` | Electron | abre o editor no projeto, espera o mundo montar, roda auto-testes do Character Studio, da Biblioteca de personagens e do Validar vias |
| `test:interface` | Electron | menu, skins, configurações, rádio real, roda de armas |
| `test:game`, `test:assets` | Electron / Node | modelos, ocupantes, animações, áudio, armas; arquivos gerados e streaming (precisam de `assets/`) |
| `test:environment`, `test:draw`, `test:terrain-lod`, `test:atmosphere`, `test:clouds`, `test:rain`, `test:ocean`, `test:shore`, `test:soil`, `test:texscale` | Node | cada módulo do Dynamic World (clima, distância de visão, LOD, céu, nuvens, chuva, oceano, costa, solo, texturas) |
| `test:roads` | Node | núcleo das vias: curvas, cruzamentos, grafo, A*, save, e o mapa real |
| `test:roads-fit`, `test:roads-sculpt`, `test:terrain-undo` | Electron | encaixe da pista no terreno, reação ao esculpir, desfazer do pincel |
| `test:world-save`, `test:world-save-game` | Node / Electron | save do mundo (round-trip, versões, corrompido, rollback) |
| `test:physics` | Node | bancada de física: imprime a tabela de carros; a versão que **reprova** é `node projects/neon-coast/tools/test-car-physics.js --check` [código] |
| `test:bike`, `test:damage`, `test:physics-world` | Node / Electron | moto, dano de veículo, física no mundo |
| `test:locomotion`, `test:char-*`, `test:ik`, `test:phys-rig`, `test:balance`, `test:interactions`, `test:vehicle-interactions`, `test:foot-slide` | Node / Electron | locomoção, colisão, combate, escalada, IK, rig físico, equilíbrio, interações, deslize dos pés |
| `test:char-studio`, `test:character-api`, `test:character-library` | Node | Character Studio, API e Biblioteca de personagens (engine) |
| `perf:char`, `test:char-perf*` | Electron / Node | desempenho de personagens |

**Resultado ao rodar hoje** [rodei]: `test:environment`, `test:draw` (42 verificações), `test:terrain-lod` (5.699), `test:atmosphere`, `test:physics` passaram. **`test:roads` falhou 3 de 359 verificações** com o `vale-do-sul.json` atual (rota por um T e comparação das junções com o "golden"); a própria auditoria já registra isso como causa "edição do dono" [doc + rodei]. `test-economy.js` (compras, carreira) é descrito como quebrado desde antes ("espera segunda skin padrão"), em `engine/docs/character-dynamics-fase3.md` e nas anotações da sessão anterior; **não reexecutei**.

Padrão útil: os núcleos puros são carregados em Node com `vm` (o teste lê o `.js` do jogo como texto e o executa sem navegador). Por isso a maioria dos testes é rápida e não precisa de GPU.

### 5.3 Empacotar
- **Jogo**: `engine/tools/build-game.js` lê `neon.project.json` → `build.include` (hoje: `index.html`, `css`, `js`, `vendor`, `electron`, `maps`, `data`, `assets/models`, `objects`, `physics`, `anims`, `rigs`, `radio`, `audio`, `world`, `catalog.json`). Mods originais (`assets/mods`), ferramentas e cópias de segurança **ficam de fora**. Usa `@electron/packager` com `asar` [código].
- **Engine**: `build-editor.js` empacota `engine/app` e grava em `engine.json` o caminho da pasta `engine/` do seu PC. O `.exe` do editor **lê a interface e as ferramentas dessa pasta**, então melhorar o editor não exige gerar o `.exe` de novo, mas **mover a pasta do repositório quebra o `.exe`** (precisa gerar de novo) [código].
- **Instalador**: electron-builder (NSIS), sem atualização automática, sem ícone próprio do jogo [código: comentários no `.yml`].

### 5.4 Regras do repositório (`AGENTS.md`)
- Dois agentes trabalham ao mesmo tempo, cada um na sua área; para mexer na área do outro, pedir ao dono.
- **ChatGPT**: interface (menu, HUD, rádio visual, roda, celular, lojas) em `css/*`, `index.html` (só o HTML do body), `js/ui/*`.
- **Claude**: física, trânsito, polícia, pedestres, armas, câmera, controles, mapa, conversão de modelos e **toda a engine**.
- **Contratos de interface**: lista de IDs de elementos (ex.: `overlay`, `hpBar`, `radioStation`, `selectionWheel`...) e funções globais (`startGame`, `toast`, `zoneName`, `drawMinimap`, `policeHud`, `updateRadio`, `radioReady`) que não podem ser renomeadas.
- **Scripts clássicos**: sem framework, `import`/`export`, TypeScript ou empacotador; Three.js r128 fixo; bibliotecas externas só em `vendor/`; **não reordenar os `<script>`**.
- Commits pequenos e claros; não reescrever arquivos inteiros da área do outro.
- Convenções: comentários e textos em português; núcleos "puros" (sem Three/DOM) para poderem ser testados em Node; mudanças novas entram com chave de rollback e teste.
- Arquivos que só o dono muda: `maps/*.json` (via editor), `neon.project.json`, `package.json` do projeto.

---

## 6. Dados e assets

### 6.1 Onde está cada coisa (`projects/neon-coast/assets`, 6,7 GB, fora do git)
| Pasta | Tamanho | O que é | Entra no `.exe`? |
|---|---|---|---|
| `mods/` | 3,3 GB | mods originais crus (GTA SA etc.), separados em `0-NOVOS/1-USADOS/2-PARCIAIS/3-NAO-USADOS` | não |
| `models/` | 1,4 GB (217 pastas) | veículos e skins JÁ CONVERTIDOS (`model.json` + `.bin` + texturas) | sim |
| `radio/` | 0,6 GB | músicas MP3 por estação + `stations.json` (este versionado) | sim |
| `objects/` | 0,3 GB (227) | objetos GLB (vegetação, props) + `object.json` | sim |
| pacotes de vegetação/ruas | ≈ 1 GB | packs de terceiros (árvores, grama, rua) antes de virarem objetos | não (só o resultado) |
| `world/` | 49 MB | texturas do mundo (PBR do solo, asfalto, estrada, gotas) | sim |
| `audio/`, `anims/`, `rigs/`, `physics/` | ≈ 50 MB | sons, animações `.ifp`, rigs com dedos, handling do GTA IV | sim |

Só `assets/catalog.json` e `assets/radio/stations.json` estão no git [código: `.gitignore`]. O repositório é público e o GitHub rejeita arquivos acima de 100 MB; além disso muito do conteúdo é de terceiros.

### 6.2 Pipeline de conversão
```
 mod original (GTA SA)                         ferramentas
 ─────────────────────────────────────────────────────────────────────────────
 .dff + .txd  (carro/skin) ─► engine/tools/dff.js + txd.js (leitores)
                              ─► convert-dff.js / convert-skin.js
                              ─► assets/models/<id>/  (model.json, body.bin, body_lod.bin, wheel*.bin, textures/)
                              ─► decimate-vehicles.js (nível médio ≈ 38 mil triângulos)
                              ─► atlas-skins.js (1 textura/1 material + 2 LOD para a multidão)
                              ─► catalog.js ─► assets/catalog.json  (o que o jogo carrega)
 handling.cfg do pack        ─► vehicle-handling.js ─► "physics.sa" dentro do model.json
 .ifp (animações)            ─► lidas direto pelo jogo; anim-bake.js gera data/anims/<id>.json editável
 packs 3D (FBX/GLB)          ─► engine/tools/pack-import.js ─► objects/<id>/model.glb ─► pack-collide.js (colisor)
 qualquer 3D (FBX, OBJ...)   ─► editor: Importar ─► GLB em assets/objects/<id>/
 GTA IV (.wdr/.wtd)          ─► gta4-import.js ─► GLB
 sons Soundize (.bank)       ─► fsb5.js + audio-import.js ─► assets/audio/ + manifest.json
 planejar:  mods-catalog.js ─► auto-catalog.json ─► import-mods.js (converte só o que falta)
```
Comando de conjunto: `npm run assets:import`; inventário dos mods: `npm run mods` (organiza os baldes e gera `assets/mods/INVENTARIO.md`) [código].

### 6.3 Texturas PBR e animações
- **PBR** (materiais físicos: cor, normal, rugosidade, altura): pavimento, solo e rocha em `assets/world/texturas-pbr`; o solo e a pista de terra usam paralaxe e anti-repetição ("macro") em shader. As escalas foram aumentadas em 2026-12-06; `?texscale=1` volta às antigas [doc].
- **Animações**: clipes `.ifp` do GTA SA aplicados ao esqueleto de 32 ossos; o editor "bake" para JSON editável (`data/anims/<id>.json`), com camadas, retarget (Mixamo/Unreal/Biped) e dedos estendidos por `skeleton-extend.js` [código + doc].
- **Vegetação rasteira**: dados em `data/vegetacao-rasteira`, criação em lotes instanciados.

### 6.4 Dados editáveis (em `data/`, versionados)
`gameplay-settings.json` (velocidades, entregas, polícia), `police-profiles.json` (10 unidades), `gameplay-logic.json` (regras evento-condição-ação; hoje `rules: []`), `vehicles/*.json` (14 definições por diferença, mais um índice), `characters/index.json`, `sockets.json`, `interactions.json`, `vehicle-*.json` (mapeamentos, reparos, tração, dano) [código].

### 6.5 Mapas (formato)
`maps/vale-do-sul.json` tem as chaves: `format: "neon-map"`, `version`, `name`, `heightfield` (arquivo de relevo), `zones` (nome + retângulo), `spawn`, `objects` (um por linha), `vehicles` (geradores), `world` (alterações da cidade legada) e `terrain` (diferença de relevo esculpido). O relevo base fica em `vale-do-sul-height.json`: cabeçalho (`width`, `height`, `step`, `x`, `z`, `min`, `max`, `sea`) e `samples` em base64 de inteiros de 16 bits [código].

---

## 7. Desempenho

Máquina de referência dos testes [doc]: Intel i5-10400F (6 núcleos), GTX 1660 SUPER 4 GB, 16 GB de RAM, Windows 11; janela de 1264x655 (ou 1920x1080 no teste de densidade). Os próprios documentos avisam que há ruído de ±1 a 3 ms entre execuções e que algumas medições ficaram inúteis quando o PC estava ocupado.

### 7.1 O que o motor faz para rodar bem
| Técnica | Em palavras simples | Onde |
|---|---|---|
| **LOD** do terreno | longe, a malha tem menos triângulos | `terrain.js` (`LOD-CORE`) |
| **LOD de veículos** | 3 níveis: completo (perto), médio (≈ 38 mil triângulos), leve (≈ 10 mil, rodas "assadas") | `vehicle-models.js`, `decimate-vehicles.js` |
| **LOD de pessoas** | atlas de textura e 2 níveis (6,5 mil e 1,7 mil triângulos, antes ≈ 60 mil) | `atlas-skins.js`; `CharPerf` governa os custos | 
| **Batching** (juntar malhas) | prédios, calçadas e placas viram poucas malhas grandes por bloco de 150 m: menos chamadas de desenho | `GeoBatch` em `util.js`; [doc: `desempenho-batching.md`: −40 % de chamadas] |
| **Culling** | não desenhar o que está fora da tela e blocos estáticos além da neblina | `FAR_CULL`, `updateFarCull`, `updateVegetationCulling` |
| **Instancing** | milhares de árvores/plantas desenhadas em uma chamada, por blocos de ≈ 280 m | `vegetation.js`, `foliage-lib.js` |
| **Impostores (cartazes)** | árvore distante vira um quadrado com silhueta | `IMP` em `foliage-lib.js`, `DRAW.impostor` |
| **Draw distance** | presets de alcance com dissolução por ruído, sem "pop-in" brusco | `DRAW` em `util.js` |
| **Resolução dinâmica** | a cena é desenhada numa textura que encolhe/cresce para segurar ≈ 60 fps; sem MSAA (usa FXAA) | `post.js` (`adaptResolution`) |
| **Sombras só perto** | ±58 m em volta da câmera, atualizadas a cada 2 quadros [doc] | `core/engine.js` |
| **Orçamentos por quadro** | criar blocos de vegetação ≤ 1,5 ms; chuva 1.024 células; solo 1.100 células | `DRAW.streamMs`, `rain.js`, `soil.js` |
| **Simulação por distância** | carros longe dormem ou simulam a cada 2 quadros | `SIM_LOD` |
| **Pipeline HDR linear** | cor linear em 16 bits, auto-exposição na GPU | `post.js` |

### 7.2 Números dos documentos
| Medição | Resultado | Fonte |
|---|---|---|
| Fase 0 (24/11, mapa legado): centro de SP parado | 56,8 fps, 1.097 chamadas de desenho, 1,8 M triângulos, 130 pedestres e 69 carros | `engine/docs/desempenho-fase0.md` |
| Fase 0: praia do Rio | 53 a 59 fps, 214 chamadas | idem |
| Vale do Sul (G1B a G7, 1264x655) | mediana de quadro 4,6 a 8 ms (≈ 125 a 215 fps de teto), 24 a 40 chamadas, 0,4 a 0,7 M triângulos | `dynamic-world-auditoria.md` |
| Custo de cada módulo novo (mediana) | nuvens ≈ +2,3 ms; chuva ≈ +0,3; solo ≈ +0,6 a 1,0; ruas ≈ +1,2; draw distance padrão ≈ +0,8 | idem |
| Reconstrução das vias (carga) | ≈ 760 a 830 ms no vale; incremental ao esculpir 14 a 155 ms (até ≈ 270 ms em cruzamento/ponte) | lotes 2 e 3 |
| **Densidade** (`stress-density`, mapa legado, 1920x1080, GTX 1660 SUPER) | 0 carros e 0 NPCs: 85 fps; **20 carros + 50 NPCs: 64 fps; 50 + 50: 43; 100 + 50: 19; 300 + 50: 11; 20 + 300: 22 fps**; a GPU fica em 9 a 27 ms, a CPU chega a 85 a 126 ms | `tools/stress-density.result.json` [rodei: lido e tabulado] |

### 7.3 Gargalos conhecidos
1. **CPU em um fio só** limita densidade: a partir de ≈ 50 carros de IA o quadro passa de 17 ms só de CPU. O mundo vivo (trânsito, polícia, NPCs) **ainda não roda no Vale do Sul**; quando for ligado, o orçamento atual não suporta uma cidade densa.
2. Na rodada com o governador de personagens ligado, os fps foram **menores** que na rodada com ele desligado (ex.: 20 carros + 50 NPCs: 64 contra 79 fps) [rodei: tabulei os dois JSON]. Pode ser ruído de medição ou custo do próprio governador; não investiguei.
3. **Criação de capim**: a camada distante custa ≈ 5,4 ms por ladrilho; a 100+ km/h os anéis externos chegam atrasados [doc].
4. **Solo e costa**: a remontagem do bloco de 160 mil vértices causa picos de ≈ 10 ms a cada 4 m percorridos [doc: G7].
5. **Nuvens**: o orçamento de 1 a 2 ms não foi atingido (+2,3 ms) [doc: G3]. O G3 e o G7 ficaram com medidas "ruidosas".
6. **Sem LOD intermediário nas árvores 3D** (2 a 8 mil triângulos; troca direta para cartaz) [doc].
7. **Memória**: só há medida de memória do JavaScript no teste de densidade (de ≈ 530 MB sem carros a ≈ 690 MB, pico de ≈ 870 MB com 300 carros e 300 NPCs) [rodei: tabulei o JSON]. Memória de vídeo não foi medida em nenhum documento que li (não verificado).
8. **Mapa inteiro carregado de uma vez**, sem streaming de blocos.

---

## 8. Pontos fortes, fragilidades e dívida técnica

### 8.1 Pontos fortes
1. **Núcleos puros testáveis em Node**: clima, vias, solo, chuva, oceano, física de carro. É o que mais protege contra regressão.
2. **Cada módulo grande tem rollback por URL** e foi medido "antes e depois" com limitações descritas com honestidade nos documentos.
3. **Editor = jogo**: o que você vê no editor é o que roda.
4. **Dados editáveis com validação e backup**; gravação segura (arquivo temporário e renomeação).
5. **Pipeline reprodutível** de mods (catálogo → conversão → LOD → catálogo), em vez de arquivos convertidos "à mão".
6. **Disciplina de documentação** em `engine/docs` e `projects/neon-coast/docs`, com limites e pendências anotados.
7. Roda **offline** e empacota em `.exe`.

### 8.2 Fragilidades e dívida (priorizadas)
| # | Risco | Evidência | Impacto |
|---|---|---|---|
| **1** | **6,7 GB de assets só no seu PC**, sem cópia versionada. Se o disco falhar, o jogo some (a conversão exige também os mods originais, que também só estão aí) | `.gitignore`; `assets/` = 6,7 GB | **muito alto**, prevenção barata |
| **2** | **Direitos autorais**: o jogo usa modelos, animações, sons e músicas de terceiros (GTA SA e outros) e o repositório é público; o `.exe` leva conteúdo convertido | `README` (créditos), `assets/radio`, `.gitignore` | alto se for distribuir. Não é parecer jurídico; só aponto que o risco existe |
| **3** | **O "jogo vivo" não roda no mapa atual**: polícia, trânsito, NPCs, semáforos, entregas e jacarés só existem no mapa legado; o Lane Graph (G9) ainda não alimenta nada | `main.js` 38/45/85; auditoria | alto para o rumo do produto |
| **4** | **Densidade limitada pela CPU** (um fio): 100 carros + 50 NPCs = 19 fps | `stress-density.result.json` | alto, mexe na meta "mundo denso" |
| **5** | **Ordem do quadro e dos scripts duplicada e frágil**: `main.js` e o `edFrame` do editor precisam andar juntos; globais soltas; a auditoria diz "não mexer na ordem" | `main.js`, `engine/editor/engine.js` ≈ 715-753 | médio/alto: mudança esquecida de um lado quebra o outro |
| **6** | **Testes vermelhos e dependentes do seu mapa**: `test:roads` falha 3/359; `test-economy` quebrado; testes de pista dependem do `vale-do-sul.json` que você edita; 13 testes só rodam com janela e GPU | [rodei]; docs | médio: ninguém sabe se "verde" significa saudável |
| **7** | **Sem CI, sem linter, sem verificação de tipos, sem comando "roda todos os testes"** | não existe `.github`, ESLint, `tsconfig` | médio: erros de nome só no runtime |
| **8** | **Arquivos gigantes e código denso**: `solo-pbr.js` 117 KB, `placements.js` 106 KB, `car-physics-core.js` 100 KB, `phys-rig.js` 93 KB, `roads.js` 94 KB, `terrain.js` 92 KB, `sky.js` 74 KB; no editor `anim-editor.js` 123 KB; linhas de 500 caracteres | contagem de bytes | médio: revisar, comparar e editar fica difícil |
| **9** | **Dois agentes e o dono mexendo na mesma pasta**: commits misturam frentes ("trabalho em andamento de outras frentes"), a pasta de trabalho está suja (mapa modificado, `.codex-*` e `.backup/` soltos na raiz) | `git log`, `git status` | médio: difícil de reverter ou descobrir quem quebrou |
| **10** | **Documentação desatualizada**: READMEs descrevem SP/RJ e `world.json`; o plano da engine descreve Rust/TS/WebGPU/online que não existem; pastas `maps/backup` (antiga) e `maps/.backup` (atual) | leitura | médio: decisões erradas por informação velha |
| **11** | **Mapa em um JSON de ≈ 1 MB**, lido de forma síncrona, desfazer por fotografia inteira, sem streaming | `util.js`, `edSnap` | médio, cresce com o mapa |
| **12** | **Three r128 e shaders remendados**: atualizar é caro; qualquer biblioteca nova precisa entrar em `vendor/` | `three.min.js` (2021) | baixo/médio |
| **13** | **Duas famílias de formato de modelo** (`.bin` próprio e GLB) e dois leitores | `assets/models` vs `assets/objects` | baixo |
| **14** | **Instalador sem atualização automática** e sem ícone; a pasta `dist/` hoje só tem o editor, não o jogo | `.yml`, `dist/` | baixo |
| **15** | **O `.exe` do editor aponta para o caminho absoluto da pasta `engine/`** | `engine.json` (ignorado no git) | baixo, mas surpreende ao mover a pasta |
| **16** | **Memória de vídeo (VRAM) nunca medida**; só a memória do JavaScript aparece no teste de densidade | `stress-density.js` | desconhecido |

### 8.3 Arquivos soltos que a análise notou
Na raiz: `.codex-textura-vias*` (script, logs, capturas), `area_discovery_png/`. Dentro do projeto: `projects/neon-coast/.backup/retired-models/` (5,6 MB, aparece como não versionada no git: provavelmente deveria entrar no `.gitignore` como as outras pastas de backup). Não mexi em nada. São restos de sessões e provavelmente podem ir para uma pasta de rascunhos ou serem apagados por quem os criou.

---

## 9. Sugestões de melhoria

Nada abaixo foi feito. A escala de custo é relativa (baixo = horas, médio = dias, alto = semanas ou mais).

### 9.1 Curto prazo (baixo custo, alto retorno)
| Sugestão | Benefício | Custo | Risco |
|---|---|---|---|
| **Backup dos assets** (disco externo ou nuvem) e uma nota "como reconstruir `assets/`" | evita perder 6,7 GB e semanas de conversão | baixo | nenhum |
| **Um comando `npm run test:node`** que roda os 32 testes sem janela e mostra um resumo | passa a existir um "semáforo" de saúde | baixo | baixo |
| **Resolver os 3 testes vermelhos** (golden do `test:roads` com o mapa atual; `test-economy`) ou marcá-los como "esperado" | verde volta a significar algo | baixo/médio | baixo |
| **Atualizar os READMEs** (ou apontar para este documento) com o estado real: Vale do Sul como mapa padrão, legado em `?map=` | evita informação velha para você e para os agentes | baixo | nenhum |
| **Higiene do git**: um commit por frente, branch por agente/tarefa, tirar os `.codex-*` da raiz | histórico legível e reversível | baixo | baixo |
| **Reduzir o ruído de medição** (rodar benchmarks com o PC parado, 3 execuções, guardar JSON) | números confiáveis para decidir | baixo | nenhum |

### 9.2 Médio prazo
| Sugestão | Benefício | Custo | Risco |
|---|---|---|---|
| **CI simples** (GitHub Actions, Windows) só para os testes Node que não precisam de `assets/` | pega regressões antes do commit | médio | baixo |
| **ESLint mínimo** com a lista de globais declarada (`no-undef`) | pega nome errado e variável esquecida | médio | baixo |
| **JSDoc + `// @ts-check`** nos núcleos puros (checagem de tipos sem trocar de linguagem) | tipagem leve sem build | médio | baixo |
| **Dividir os arquivos maiores** por assunto, mantendo scripts clássicos e a ordem | leitura e revisão mais fáceis, diffs menores | médio | médio (ordem e globais) |
| **Padronizar IIFE/objeto por módulo** (como `Env`, `Roads`) no lugar de globais soltas | menos colisão, caminho para módulos no futuro | médio | médio |
| **Ligar o Lane Graph ao trânsito, semáforos e pedestres no Vale do Sul (G9)** | traz o mundo vivo para o mapa novo | alto | médio: CPU e IA |
| **Orçamento de CPU e simulação por distância** (perto = completo, longe = estatístico) | mais NPCs/carros com os mesmos quadros | alto | médio |
| **Web Workers para carga pesada** (os núcleos puros `Rain`, `Soil`, `Roads` são candidatos naturais) | tira trabalho do fio principal | médio/alto | médio (cópia de dados, depuração) |
| **Investigar o governador de personagens** (por que a rodada com ele ficou mais lenta) | pode destravar fps de graça | baixo/médio | baixo |
| **Salvar o desfazer por comando** (não por fotografia do mapa) | mapas maiores sem travar | médio | médio |

### 9.3 Longo prazo
| Sugestão | Benefício | Custo | Risco |
|---|---|---|---|
| **Separar um "runtime" genérico do projeto** (`engine/runtime`) | outro jogo pode usar a engine; fronteira clara | alto | médio |
| **Streaming do mundo em blocos** | mapas maiores que a RAM; carga inicial menor | alto | alto |
| **Núcleo nativo (Rust/WASM) para multidão, trânsito e colisão** — só depois de medir | densidade muito maior | alto | alto (nova linguagem) |
| **Simulação separada da imagem com passo fixo** (pré-requisito de online) | online e replay viáveis | alto | alto |
| **Atualizar o Three.js** (ou migrar para WebGPU) | recursos e desempenho modernos | alto | alto: refazer shaders e a cadeia de cor |
| **Reavaliar motor pronto (Godot, Unity, Unreal)** quando o alvo for online, mais plataformas ou equipe | ferramentas prontas, multiplataforma | alto | alto: perde o editor próprio e o pipeline atual |

**Quando faria sentido trocar de motor** (critérios gerais, não específicos do repositório): se você quer online sério com muitos jogadores, consoles ou celulares, ou uma equipe grande. **Quando não faz**: enquanto o foco for um mundo offline para um jogador no PC, com carros e mods de GTA SA e um editor sob medida para o seu fluxo.

### 9.4 Perguntas para escolher o rumo
1. **Qual é o alvo imediato**: um mundo vivo completo (Curitiba, São Paulo, Rio com trânsito e polícia) ou um mundo bonito e dirigível primeiro?
2. **Quantas pessoas e carros** você quer ver ao mesmo tempo? (50 carros já estoura 17 ms de CPU; 300 NPCs derruba para 22 fps.)
3. **O jogo vai ser distribuído** (público, amigos, loja)? Se sim, o que fazer com o conteúdo de GTA SA, músicas e packs de terceiros?
4. **Online** (amigos jogando juntos) continua na meta? Isso muda a ordem do trabalho: separar simulação da imagem vem antes de mais conteúdo.
5. **O mapa legado (SP/RJ) deve ser aposentado** ou convertido para o Vale do Sul? Isso decide se vale manter o código do `LEGACY_CITY`.
6. **Você prefere estabilidade ou velocidade de novidades agora?** (Mais testes e limpeza reduzem a velocidade por algumas semanas.)
7. **Quem é o "dono" de cada área daqui para frente** (dois agentes e você editando o mapa)? Vale combinar branch por tarefa?
8. **Quanto tempo você quer dedicar a infraestrutura** (CI, divisão de arquivos, tipos) contra conteúdo e gameplay?
9. **Há uma máquina mínima de referência** (placa integrada, notebook) que o jogo precisa rodar, ou o seu PC é o padrão?
10. **O editor tem que servir a outras pessoas** (não-programadores) além de você? Isso prioriza validações e mensagens claras.

---

## 10. Glossário e onde mexer

### 10.1 Glossário
| Termo | Significado simples |
|---|---|
| **Engine / motor** | O conjunto de programas e bibliotecas que desenha, simula e organiza o jogo |
| **Frame / quadro** | Cada imagem desenhada. 60 por segundo = 16,7 ms por quadro |
| **p95 / p99** | O pior quadro entre 100, ignorando os 5 (ou 1) piores: mede "engasgos" |
| **Draw call (chamada de desenho)** | Uma ordem da CPU para a placa de vídeo desenhar um grupo de triângulos. Muitas chamadas = CPU sobrecarregada |
| **Triângulo** | Peça básica das malhas 3D |
| **Mesh / malha** | Conjunto de triângulos que forma um objeto |
| **Batching** | Juntar muitas malhas pequenas numa grande para reduzir chamadas de desenho |
| **Instancing** | Desenhar milhares de cópias do mesmo objeto em uma só chamada |
| **LOD** (nível de detalhe) | Versões mais simples de um objeto, usadas quando está longe |
| **Culling** | Não desenhar o que a câmera não vê (fora da tela ou atrás da neblina) |
| **Impostor / cartaz (billboard)** | Imagem plana que substitui um objeto distante |
| **Shader** | Pequeno programa que roda na placa de vídeo e decide a cor de cada pixel/vértice |
| **GLSL** | A linguagem dos shaders no WebGL |
| **WebGL** | Tecnologia do navegador para desenhar 3D na placa de vídeo |
| **Three.js** | Biblioteca que facilita usar WebGL |
| **Electron** | Ferramenta que empacota uma página web como programa do Windows (Chromium + Node) |
| **Chromium** | O motor do navegador Chrome |
| **Node.js** | Jeito de rodar JavaScript fora do navegador (usado nas ferramentas e testes) |
| **`vm` (do Node)** | Recurso que executa um arquivo JS numa "bolha" sem navegador: base dos testes dos núcleos puros |
| **Script clássico** | JS carregado por `<script>`, sem módulos; todos os arquivos dividem os mesmos nomes globais |
| **Bundler** | Programa que junta e transforma muitos arquivos JS em um (Webpack, Vite); este projeto não usa |
| **IIFE** | Função que roda uma vez e devolve um objeto: jeito de criar um "módulo" sem módulos |
| **Heightfield** | Mapa de alturas: tabela de números com a altura do terreno em cada ponto |
| **Spline** | Curva suave definida por poucos pontos de controle |
| **Greide** | Perfil de altura de uma estrada ao longo do traçado |
| **Corte e aterro** | Escavar um morro ou levantar um barranco para a estrada ficar na altura certa |
| **Talude** | Inclinação lateral do corte ou do aterro |
| **Lane Graph** | Mapa de faixas das vias, em forma de grafo, usado para traçar rotas e regras de trânsito |
| **A\*** | Algoritmo clássico para achar o menor caminho em um grafo |
| **GLB / glTF** | Formato aberto de modelo 3D com malha, materiais e texturas |
| **FBX, OBJ, DAE...** | Outros formatos de modelo 3D que o editor importa |
| **DFF / TXD / IFP** | Modelo, texturas e animações do GTA San Andreas |
| **PBR** | Materiais "fisicamente corretos": cor, normal, rugosidade e altura reagem à luz de forma realista |
| **Normal map / albedo / rugosidade** | Mapas de textura: relevo falso, cor base e brilho da superfície |
| **LUT** | Tabela de números pré-calculados para consulta rápida (ex.: cor do céu) |
| **Ray marching** | Técnica que "caminha" por um raio de luz passo a passo (usada nas nuvens 3D) |
| **Gerstner** | Fórmula de onda do mar que dá cristas pontudas, usada no oceano |
| **HDR / tone mapping / ACES** | Imagem com mais faixa de brilho e a curva que a comprime para a tela |
| **FXAA** | Suavização de serrilhado feita no final da imagem |
| **Bloom** | Brilho que "vaza" das luzes fortes |
| **Z-fighting** | Cintilação quando duas superfícies estão na mesma altura |
| **Rig / esqueleto / skin** | Ossos de um personagem e a malha presa a eles |
| **IK** | Cinemática inversa: calcular a posição dos ossos para a mão ou o pé chegarem a um ponto |
| **Ragdoll** | Corpo mole simulado por física (queda, atropelamento) |
| **ECS** | Arquitetura de "entidades e componentes" que o plano da engine cita; não existe no código |
| **Passo de tempo fixo** | Simular a física em intervalos iguais (aqui 1/120 s) independentemente dos quadros |
| **Rollback (neste projeto)** | Chave na URL (`?no...=1`) que volta um módulo ao comportamento anterior |
| **Núcleo puro** | Código que não depende de tela nem de Three.js, por isso testável em Node |
| **Pino (de via)** | Altura fixada à mão num ponto da estrada |
| **LEGACY_CITY** | Constante que liga o mundo antigo (SP/RJ em grade, trânsito, polícia) |

### 10.2 "Onde mexer para..."
Caminhos relativos a `projects/neon-coast/` salvo indicação. Veja `AGENTS.md` sobre quem mexe em cada área.

| Quero mudar... | Onde |
|---|---|
| Velocidade de andar, correr, pular; entregas; intensidade da polícia | Editor → Desenvolvimento → **Gameplay** (grava `data/gameplay-settings.json`) |
| Velocidades de cada unidade policial | Editor → **Unidades policiais** (`data/police-profiles.json`) |
| Comportamento da polícia, lógica de perseguição | `js/entities/police.js` (só roda no mapa legado) |
| Regras do tipo "ao entrar nesta área, faça X" | Editor → **Lógica** (`data/gameplay-logic.json`); scripts em `js/custom/` (a pasta nasce quando você cria um) |
| Posição de objetos, ruas, relevo, vegetação | Editor (grava `maps/vale-do-sul.json`) |
| Qual mapa abre por padrão | `neon.project.json` → `"map"` (arquivo do dono) |
| Alcance de visão, neblina, impostores | `DRAW` em `js/core/util.js` (ou `?draw=`) |
| Brilho, exposição, bloom, anti-serrilhado | `js/core/post.js` |
| Hora do dia, perfis de clima, vento | `js/world/sky.js` (`climaMapa`) e `js/world/environment.js` |
| Cor do céu, lua, estrelas | `js/world/atmosphere.js`, `sky.js` |
| Nuvens, chuva, oceano, costa, solo deformável | `clouds.js`, `rain.js`, `ocean.js`, `shore.js`, `soil.js`, `solo-pbr.js` (em `js/world/`) |
| Texturas do chão, pista de terra | `js/world/solo-pbr.js` e `assets/world/texturas-pbr` |
| Regras das estradas (rampa, ponte, cruzamento) | `js/world/roads.js`, `js/world/terrain.js` (`roadGrade`...), `js/world/placements.js` (`mapRoadSpline`) |
| Relevo base | `maps/vale-do-sul-height.json` (gerado por `design/ilha-do-vale-do-sul`) |
| Ordem do quadro | `js/main.js` **e** `engine/editor/engine.js` (`edFrame`) |
| Adicionar um script novo ao jogo | `index.html` (lista de `<script>`; **sem reordenar**); o editor pega sozinho |
| Física e dirigibilidade de um carro | Editor → Veículos → Dirigibilidade (`data/vehicles/<id>.json`); regras gerais em `js/entities/car-physics-core.js` |
| Tipos-base de carro (peso, tração) | `js/entities/car-physics-core.js` (tabela no começo), `car-factory-specs.js` |
| Dano e amassados | `js/entities/damage-model.js`, `damage.js` |
| Carros colocados no mapa e trânsito | `js/entities/traffic-assets.js`, `vehicles.js`; `assets/catalog.json` |
| Importar um carro ou skin novo | Editor → Biblioteca → Veículos/Importar; ou `projects/neon-coast/tools/import-mods.js` |
| Pedestres e NPCs | `js/entities/npcs.js`, `ped-ai.js`, `pedestrians.js` |
| Personagem, animações, IK | `js/entities/player-model.js`, `anim.js`, `foot-ik.js`, `js/gameplay/char-*.js`; editor de animação |
| Armas e munição | `js/gameplay/weapons.js`, `data/sockets.json` (Editor → Sockets) |
| Rádio, estações, volume | `js/gameplay/radio.js`, `assets/radio/stations.json` (visual: `js/ui`) |
| Sons de motor, pneus, batida | `js/gameplay/sfx.js`, `assets/audio/manifest.json` |
| Compras, roupas, garagem, save | `js/gameplay/economy.js`, `js/ui/phone.js`, `electron/career-storage.js` |
| Menu inicial, HUD, celular | `css/*`, `index.html` (corpo), `js/ui/*` (área do ChatGPT; contratos de IDs em `AGENTS.md`) |
| Janela do jogo (tela, atalhos, servidor interno) | `electron/main.js` |
| O que entra no `.exe` | `neon.project.json` → `build.include`; `engine/tools/build-game.js` |
| Salvamento e rotas do editor | `engine/app/engine-api.js` |
| Telas do editor | `engine/editor/*.js` (`ui.js` para painéis; `boot.js` para ordem de carga) |
| Importar/exportar 3D no editor | `engine/editor/io3d.js` |
| Conversores de mods | `engine/tools/convert-dff.js`, `convert-skin.js`, `pack-import.js`, `vehicle-import.js` |
| Testes e medições | `projects/neon-coast/tools/test-*.js`, `engine/tools/test-*.js`, comandos no `package.json` |
| Estado do projeto Dynamic World e limites conhecidos | `projects/neon-coast/docs/dynamic-world-auditoria.md` |
| Plano de autonomia (editar sem IA) | `PLANO-AUTONOMIA-ENGINE.md` |

---
*Fim. Se algo aqui contradiz o que você vê na tela, confie na tela e me avise: pode ser que o documento esteja desatualizado ou que eu tenha errado a leitura.*
