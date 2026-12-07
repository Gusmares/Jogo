# Pistas modulares: diagnóstico (altura, terreno editado, conexões, pontes, estrada de chão)

Data: 2026-12-06. Só leitura: nenhum arquivo do jogo/engine foi alterado. Complementa `docs/pistas-modulares-pesquisa.md` (regras de engenharia; aqui só se cita o que o plano usa).
Medições feitas dentro do jogo real (Electron oculto, `index.html?map=...`, geometria e terreno que o jogo realmente desenha), mapas `maps/world.json` e `maps/vale-do-sul.json`. Scripts de reprodução e saídas JSON: `C:\Users\Gusavao\AppData\Local\Temp\claude\s\530932228329\scratchpad\pistas\` (ver apêndice A).

## 0. Resumo

1. "Pistas modulares" é, no código, a ferramenta **"Vias modulares" do editor = objeto `via-spline`** (rua `rua`, rodovia `br`, estrada de chão `terra`), montado por `mapRoadSpline` (`placements.js:185`) sobre um perfil vertical calculado por `roadGrade` (`terrain.js:394`). Existe um segundo sistema, **9 peças GLB `mr_*`** (catálogo "Ruas modulares"), mas **nenhuma está colocada em nenhum mapa nem nos 30 backups**: só a textura de `mr_rua_reta_1x` é aproveitada (`placements.js:157`). A grade de ruas de SP/RJ é um terceiro sistema (procedural, não modular, altura fixa 0,06/0,3).
2. O mapa `world.json` tem só **2 splines** (`via309` br 1697 m, `via30a` terra 1687 m); o `vale-do-sul.json` tem **3** (`viah` rua 1333 m, `viai` terra 990 m, `viaj` terra 2349 m). Não há "peças" soltas a flutuar: o que flutua é a malha da spline.
3. Números (por comprimento, seções de ~6 m, centro da pista contra a malha de terreno desenhada):
   - world.json: 76,3% no projeto (+-5 cm), **13,7% em ponte sem pilares** (465 m, 5 vãos, 3,9 a 7,1 m de altura), 5,1% acima do projeto fora de ponte (aterro/transição, até 3,9 m), 4,8% abaixo do projeto (relevo de buracos da estrada de terra).
   - vale-do-sul.json: 73,9% no projeto, **13,4% em ponte sem pilares** (587 m, 6 vãos, até **11,5 m numa estrada de TERRA**), 7,0% acima fora de ponte, 5,8% abaixo.
   - **Estrada de chão: 99,8% das seções ficam 27 a 42 cm ACIMA do terreno** (mediana 34 cm) por projeto (plataforma do terreno em y-0,28, malha em y+0,065): não é bug aleatório, é a regra atual (item f do dono).
   - **Afundada (terreno acima da pista) estaticamente: 0 seções no centro**; só 38 (vale) e 53 (world) vértices de borda, quase todos no fim de pontes (`via309` s 982-992: borda até 2,2 m abaixo do terreno). O "chão da pista lá embaixo" aparece de verdade **depois de esculpir** (ver 4.2) e pelo desfazer do pincel (4.3).
4. Causa-raiz nº 1 (nova, não estava nos relatos): **cotas fixas (pinos) desacoplam a pista do terreno**. `roadAlturasEditadas` (`terrain.js:362`) sobrescreve TODAS as amostras entre o primeiro e o último pino com uma curva Hermite; os "encaixes" em outra via (`p[3]`) viram pinos. Resultado: `viah` 100% travada (55,6% do comprimento a mais de 4 m do terreno, máx. 14,9 m), `viai` 86,6%, `via309` 89,6%. É daí que vêm as pontes enormes, a pista que "flutua", e a pista que não segue o terreno mesmo depois de reconstruir.
5. A pista **não reage ao esculpir** porque o pincel só altera `HG` e a malha do terreno (`terrain-tool.js:49-74`); nada chama `aplicarTerrenoVias`/`roadsLigar`/`mapBuildObject`. `edReconcile` só reconstrói quando o **JSON das vias** muda (`engine.js:273-277`). Emulado: subir 2 m deixa **39-50% das seções num raio de 45 m enterradas** (até -1,7 m); descer 2 m faz a pista **flutuar até 2,2 m**. Reconstrução completa custa **0,45 a 1,0 s**.
6. Plano em 9 passos pequenos na seção 8; o primeiro é o teste numérico `tools/test-roads-fit.js` (seção 9).

---

## 1. O que são as "pistas modulares" no código

### 1.1 Sistema A: `via-spline` ("Vias modulares" do editor) [principal]
- Botão do editor: `editor.html:117` ("Vias modulares"), painel `editor.html:139`, lógica `engine/editor/engine.js` (`edViaAbrir` 62, `edViaClique`, `edViaAplicar` 186). Nome padrão "Via modular" (`engine.js:78`, `190`).
- Dado salvo (`maps/*.json` -> `objects[]`): `{id, type:'prefab', ref:'via-spline', p:{tipo:'rua'|'br'|'terra', largura, calcada, suavidade, pontos:[[x,z,(y),(encaixe)]], fechada}}`. **Só x,z são salvos**; `y` só existe se o ponto tem "cota" manual (pino) ou é conexão (`encaixe:{id,fracao}`). A altura de cada amostra é **recalculada a cada carga** a partir do terreno (`roadGrade`).
- "Módulo" aqui = trecho entre dois pontos de controle; a malha é uma faixa contínua com amostra a cada ~0,42 m (`terrain.js:304`, até 14.000 amostras) e UV a cada 23,1 m (`placements.js:281`, o comprimento do atlas da peça `mr_rua_reta_1x`). Cruzamentos/rotatórias/T são remendos poligonais por cima (`roadsRemendos`, `placements.js:721`) com as vias recortadas (`roadsPerfisVisuais`, `placements.js:490`).
- Motor: `js/world/roads.js` (núcleo puro `Roads`: Lane Graph, junções, `daylight`, `shapeTerrain`, `structureRuns`, `meshSection`).

### 1.2 Sistema B: peças GLB `mr_*` ("Ruas modulares")
Pack `modular-roads-pack` (FBX -> GLB, escala 0,47368). Pivô no **centro**, base em y=0, topo em y=0,1 (laje de 10 cm). Nenhuma instância em mapas (`world.json`: 3865 gltf, 0 `mr_`; 30 backups: 0).

| id | largura x profundidade (m) | triângulos |
|---|---|---|
| mr_rua_reta_1x / 2x / 4x | 69,3 / 138,6 / 277,2 x 17,96 | 22 / 14 / 14 |
| mr_rua_cruzamento_em_l / t / x | 17,96 x 17,96 | 41 / 62 / 110 |
| mr_rua_retorno_semicircular_1x / 2x / 4x | 62,1 / 106,2 / 194,4 x 30,9 / 53 / 97,2 | 218 / 350 / 630 |

- Colocação no editor: `edStartPlacing` (`engine.js:479`) / `edMovePlacing` (`486-497`): Y = **um único ponto** do raio sob o cursor, só gira em yaw (passo 15 graus); o jogo monta por `mapBuildObject` (`placements.js:826`, GLB rígido clonado). Não há snap ao terreno, encaixe entre peças nem ajuste de inclinação.
- Simulação (peças hipotéticas, 400 posições aleatórias a até 100 m das vias, terreno real): reta 1x tem desvio >50 cm em 97-98% dos casos (p95: 6-11 m de erro de altura entre ponta e terreno); cruzamento X em 68-73%. Uma laje rígida de 69 m não pode acompanhar terreno inclinado. Conclusão: o dono, se colocou peças `mr_`, vê "tudo flutuando"; se usa o botão "Vias modulares", vê o que a seção 4 mede. **Recomendação: tratar `mr_*` como legado** (esconder do catálogo ou convertê-las em decoração de cruzamento), e concentrar o trabalho no sistema A.
- Pendência de dado: o comprimento 69,3 m não encaixa no passo P=74 m da grade (faltam 4,7 m por peça; `engine/docs/packs.md`).

### 1.3 Sistema C: grade urbana procedural (SP/RJ)
`city.js`/`sp.js`/`rio.js`, `LEGACY_CITY` (`util.js:111`): ruas a altura fixa (`carGroundHeight`: laje 0,3 / rua 0,06, `car-physics.js:8-24`); só roda em mapas sem heightfield (world.json). Não é modular e não flutua. `roadBaseHeight` impõe piso 0,31 m para splines dentro da cidade (`terrain.js:254`).

---

## 2. Pipeline completo e fontes de verdade de altura

### 2.1 Do arquivo até a malha (arquivo:linha)

| # | Etapa | Onde | Observação |
|---|---|---|---|
| 1 | Carrega o mapa (XHR síncrono) | `util.js:90` `MAPDATA` | `?map=` ou `manifest.map` ou `maps/vale-do-sul.json` |
| 2 | Heightfield bruto (vale: 1024², 8 m) ou procedural (world: 667x286, 6 m) | `util.js:98`; `terrain.js:158-166` | `HG` Float32Array, fonte única que o jogo lê |
| 3 | + relevo esculpido salvo (`terrain`, Int16 x 0,05 m por linha) | `util.js:150` `mapTerrainDelta`; `terrain.js:239` | somado ANTES das vias |
| 4 | Perfil vertical de cada via | `terrain.js:394` `roadGrade` | terreno por `roadBaseHeight` (Hq bilinear, `:248`), média ponderada 14 m (24 m br), envelopes de rampa (10% rua / 8% br / 12% terra), depois **pinos Hermite** (`:433-441`, `:362-393`) |
| 5 | Ajuste de encontros de nível | `terrain.js:482` `roadAjustarEncontros` | só corrige desnível >0,65 m e só sem pino a <24 m |
| 6 | Marca ponte/túnel | `terrain.js:539` + `roads.js:908` `STRUCT` | `bridgeH=4`, `minBridge=20`, **sem filtro por tipo de via** |
| 7 | Corta/aterra o terreno sob a via | `terrain.js:553` `aplicarTerrenoVias`, `:610` `Roads.shapeTerrain` (`roads.js:1140`) | plataforma plana em y-`drop` (asfalto 0,12 `:538`; **terra 0,28** `:610`) até `largura/2+calçada+1,45*CS`, depois talude 1V:1,5H corte / 1V:2H aterro; **grava o resultado dentro de `HG`** e guarda o delta em `ROAD_TERRAIN` |
| 8 | Malha do terreno, 8x8 ladrilhos, LOD por ladrilho | `terrain.js:~880`, `:768-821` | mesmos vértices, só troca o buffer de índices (passo 1/2/4/8); `erroMaxM=3`, `limiarPx=1,5` (`:821`) |
| 9 | Rede (Lane Graph) e cruzamentos | `placements.js:393` `roadsLigar` -> `Roads.build` | recorta as vias nos cruzamentos |
| 10 | Malha da pista | `placements.js:185` `mapRoadSpline` (terra `:195-233`; asfalto `:234-304`; talude `:305-343`) | asfalto: seção em y+0,065 + caimento; terra: faixa "colada" em `solo+0,012` com mistura por peso |
| 11 | Remendos dos cruzamentos | `placements.js:721` `roadsRemendos`, altura `roadsInfoJ().y` (`:591`) | média IDW das alturas das portas |
| 12 | Física | `terrain.js:619` `roadSurfaceAt`, `car-physics.js:8` | plano da via y+0,065 (sem o caimento da malha) |

### 2.2 Fontes de verdade de altura e onde divergem

| Fonte | Uso | Divergência medida |
|---|---|---|
| `HG` (grade) | tudo | é alterada por: heightfield, delta salvo, **carve das vias** (`HG[i]+=d`, `terrain.js:611`) e pincel do editor (`terrain-tool.js:49`). **Não existe uma cópia "terreno natural" separada**; `ROAD_TERRAIN` só guarda o delta do carve |
| `Hq` bilinear | `roadBaseHeight` (perfil da via), saia e talude da pista (`placements.js:272`, `314`, `324`) | difere da malha (triangulação b-c) em **p95 5 a 15 cm, máx. 0,35 a 0,8 m** em 0-40 m do eixo (2 mapas) |
| `alturaTrianguloTerreno` (mesmos triângulos da malha) | física, `shapeTerrain`, terra | referência correta |
| Malha com LOD | o que se vê | em passo 2: erro p95 17 cm, máx. 1,4 m nos pontos da pista; passo 4: p95 1,0 m, máx. 2,3 m; passo 8: p95 2,5 m, máx. 7 m (cálculo analítico, 931 pontos vale / 679 world). O ladrilho da pista só passa de passo 1 para 2 acima de 0,6 a 2,7 km (`err[1]*514/1,5`), então hoje fica em 0 nas câmeras testadas (erro medido 0 a 10 cm), mas o risco existe para vista distante |
| y salvo no mapa | só pinos/encaixes | **domina o perfil** onde existe (causa-raiz 1) |
| y recalculado | resto | depende do terreno NO MOMENTO da carga (inclui o esculpido salvo) |
| Pivô do modelo | só `mr_*` | pivô no centro, base y=0, topo 0,1 m; `pos[1]` é o ponto sob o cursor |
| Escala/offset | `mr_*` escala 0,47368 já aplicada no GLB | sem offset |

Outras constantes que somam: pista a y+0,065 (`placements.js:203`, `251`), caimento transversal do template (centro até +7 cm), `ROAD_DROP_ASFALTO=0,12`, `drop` da terra 0,28, `relevoEstradaTerra` +-4 cm com buracos de até -15 cm (`terrain.js:652`).

---

## 3. Como foi medido

- Runner Electron oculto (`run-page.cjs`), jogo carregado de `?map=maps/<mapa>.json`, câmera perto de cada ponto (LOD do jogador) e com LOD desligado (idêntico: ver 3.1), script avaliado na página.
- Para cada via, para cada **seção a cada ~6 m** (na prática 141 a 383 seções por via), lê os **vértices reais da malha da pista** (`grupo.children[0].geometry`) e compara com a altura do terreno em (x,z): terreno desenhado (raycast no ladrilho quando o nível de LOD não é o cheio) e `alturaTrianguloTerreno` (HG cheio).
- Projeto (referência): asfalto = `ROAD_DROP_ASFALTO(0,12)+0,065+caimento(|d|)`; terra = 0,345 (0,28+0,065) no meio. Classe "ok" = dentro de +-5 cm (e +-2 cm na segunda tabela); "ponte" = `roadEstrutura==='bridge'`; "acima/abaixo" = fora da banda e fora de ponte.
- Cruzamentos: linha de corte da malha da via vs `info.y(x,z)` do remendo nos mesmos (x,z); ângulos braço x tangente; `roadsMedir`.
- Esculpir: replica literalmente a conta de `ttApply` (cosseno, `HG+=dh`, malha atualizada) e de `ttUndoEntry` na página do jogo (o editor não foi aberto: ver limitações no apêndice B).
- 3.1: com a câmera perto o LOD manteve os ladrilhos das vias no passo 1; "LOD desligado" deu resultados idênticos (centro e borda).

---

## 4. Resultados

### 4.1 (a) Flutuação e altura sobre o terreno

Por comprimento (m de pista; seção = centro da pista; câmera perto):

| mapa / via | tipo | comp. m | ok +-5 cm | ponte | acima (fora de ponte) | abaixo do projeto |
|---|---|---|---|---|---|---|
| vale `viah` | rua | 1333 | 981 | 247 | 76 | 6 |
| vale `viai` | terra | 990 | 485 | 246 | 53 | 48 |
| vale `viaj` | terra | 2349 | 1781 | 94 | 177 | 200 |
| **vale total** | | 4672* | **3247 (73,9%)** | **587 (13,4%)** | 306 (7,0%) | 254 (5,8%) |
| world `via309` | br | 1698 | 1070 | 465 | 157 | 6 |
| world `via30a` | terra | 1687 | 1516 | 0 | 17 | 157 |
| **world total** | | 3385 | **2586 (76,3%)** | **465 (13,7%)** | 174 (5,1%) | 163 (4,8%) |

(*amostragem por passo inteiro de amostras: soma dos m das classes = 4394 m no vale, 3388 m no world.) Com banda de +-2 cm: ok 2569 m (58,5%) no vale e 2183 m (64,4%) no world. "Abaixo do projeto" nas estradas de terra é principalmente o relevo de buracos desenhado de propósito (até -15 cm), não afundamento.

Distância vertical pista-terreno no eixo (m), seções fora de ponte (percentis, câmera perto):

| via | p05 | p50 | p95 | máx. |
|---|---|---|---|---|
| asfalto (viah, via309) | 0,25 | 0,25 | 0,70 / 2,18 | 3,89 / 3,91 |
| terra (via30a, tudo é fora de ponte) | 0,27 | **0,34** | 0,37 | 0,42 |
| terra (viai, viaj) | 0,27 | 0,34 | 0,81 a 2,66 | 4,3 a 5,7 |

- A banda 0,25 m (asfalto) e 0,34 m (terra) é o **projeto**: plataforma do terreno 12/28 cm abaixo da cota da via + 6,5 cm. Visualmente a via de terra é uma "fita" que sobe 34 cm no meio e desce numa rampa de ~0,65 m até 1,2 cm na borda (vértice externo: p50 = 0,012 m).
- A física anda no mesmo plano elevado (`roadSurfaceAt` - terreno: p50 0,34 m terra, 0,185 m asfalto), então o carro também "voa" 34 cm sobre o chão da estrada de terra.
- Os valores grandes (p95 a máx.) vêm de **transições de ponte** (taper de 16 m, `roadLivre`, `terrain.js:549`) e de **aterros sem terreno sob a via** onde um pino mantém a cota (causa-raiz 1).
- Exemplos (id, s em m, posição): `viah` ponte s 102-304 (x 53..231, z 2129..2143), vão 3,8 a 7,8 m; `viai` ponte **de terra** s 225-530, vão até **11,4 m**; `viaj` pontes s 551-645, 1451-1482, 1711-1737 (3,8 a 5,4 m); `via309` pontes s 389-578 (x -341..-379, z 444..533), 703-787, 958-982, 1189-1251, 1288-1383 (3,8 a 7,0 m).

### 4.2 (b) Pista afundada (terreno acima)
- Estático (jogo carregado, centro da pista): **0 seções** com terreno acima da pista (>2 cm). Vértices de borda abaixo do terreno: vale 38 (todos -3 a -17 cm, `viah` s 949-961, curva), world 53 (`via309` s 982-992, vértices laterais de **-1,5 a -2,2 m**: a pista sai da ponte para dentro de um morro, porque o corte só nasce 16 m depois da estrutura, `Roads.CUTFILL.structTaper`, `roads.js:1123`, e não há encontro de ponte).
- Dinâmico (editor): ver 4.3 e 5. Esculpir "subir 2 m" com a pista parada: **50% (vale, 9 de 18 seções) e 39% (world, 9 de 23) enterradas**, pior ponto -1,53 m / -1,69 m.
- Desfazer o pincel depois de alterar a via (4.3) deixa a pista 30 cm abaixo do terreno e **delta de relevo fantasma** de até 1,75 m.
- LOD: possível em vista distante (tabela 2.2), não reproduzido nas câmeras testadas.

### 4.3 Bug adicional no editor: desfazer do pincel
`ttUndoEntry` (`terrain-tool.js:77-82`) grava valores **absolutos** `before/after` capturados quando a via tinha outra forma, e soma a diferença em `TT.delta` (o que vai para o arquivo). Reproduzido (vale, `viaj`): pincel +2 m (45 vértices) -> arrastar um ponto de controle 15 m -> `aplicarTerrenoVias` -> **desfazer o pincel**: `TT.delta` fica com **35 vértices > 2 cm (máx. 1,75 m)** (esperado: 0), e a pista fica até 30 cm abaixo do terreno. Isso grava no mapa uma "plataforma fóssil" da forma antiga da via. Também vale para os pincéis Suavizar/Nivelar, que leem `HG` já cortado pelas vias e guardam o corte dentro do delta salvo.

### 4.4 (c) Pista não acompanha o terreno esculpido
Ver seção 5.

### 4.5 (d) Conexões entre módulos
Cruzamentos do vale (7: 2 T e 5 rotatórias; todos `polygonValid`, `triangulationOk`, com remendo; `roadsMedir`: 0 m² de sobreposição, 0 de z-fighting):

| medida | resultado |
|---|---|
| Degrau remendo - malha da via nas 26 portas (cm, \|dy\| máx.) | **15 de 26 portas > 5 cm** (todas de via de terra), 18 > 2 cm; mediana 11 cm; **máx. 27,9 cm**. Asfalto: 0,1 a 0,4 cm |
| Desnível entre os braços de um mesmo cruzamento (cota do corte + elevação de emenda) | T: 0,18 e 0,53 m; rotatórias: **0,62 a 1,84 m** |
| Ângulo braço (reta do polígono) x tangente real no corte | 0 a 5 graus em 12 braços; **10 a 25 graus em 9** (15,5; 17,6; 24,3; 24,5...) |
| Desvio lateral das bordas do remendo | 0 m (costura certa, ok) |
| Pontas de via (3 não fechadas): `viah` início a 1,9 m de `viai` e 1,75 m do cruzamento; `viai` início a **5,2 m de `viaj` sem junção**; `viai` fim a **80 m de qualquer via** (ponta solta) | `encaixe` dos pontos de `viah` aponta para a via **`viag`, que não existe mais** (órfão): `resolverPontosVia` (`terrain.js:475-481`) mantém o y antigo (35,35 e 25,82 m) como pino. |

Causa dos degraus: braços chegam em cotas diferentes porque cada via tem seu perfil independente (pinos, causa-raiz 1) e `roadAjustarEncontros` (`terrain.js:482`) desiste quando há pino a <24 m. O remendo faz média IDW (`placements.js:591-602`) e `alturaVia` pega o máximo das vias vizinhas, então fica acima do fim de cada braço.
O world.json não tem cruzamentos (0 junções): não testável lá.

### 4.6 (e) Pontes
- Código: `roadMarcarEstruturas` (`terrain.js:539`) e `Roads.autoStructures` (`roads.js:920`) chamam `structureRuns` com `bridgeH=4`, `minBridge=20` para **qualquer** tipo de via. Resultado: **estrada de terra com ponte** (`viai` 305 m, vão até 11,4 m; `viaj` 3 vãos, 25 a 94 m).
- Malha: vão sem pilar nem encontro: o fundo do tabuleiro é uma viga de 0,7 m (`placements.js:272`). Zero código de pilar no repositório (busca: "pilar|pillar|pier|abutment|encontro" só acha `encontrosDeNivel` = interseção de vias).
- Inventário de pontes atuais e pilares que seriam necessários (regra da pesquisa 2.5: vão-alvo 20-25 m para H<6 m, 30 m para 6-15 m; pórtico se H_pilar<9 m):

| mapa / via | tipo | vãos (comp. m) | altura do vão min / p50 / máx. (m) |
|---|---|---|---|
| vale `viah` rua | asfalto | 201,8 e 46,6 | 3,8 / 6,5 / 7,8 e 3,6 / 4,7 / 5,4 |
| vale `viai` | **terra** | 305,1 | 3,7 / 6,8 / 11,4 |
| vale `viaj` | **terra** | 94,5; 31,5; 25,6 | 3,8 / 4,8 / 5,4; 3,8 / 4,6 / 4,8; 3,9 / 4,4 / 4,6 |
| world `via309` br | asfalto | 189,2; 83,8; 23,7; 62,1; 94,9 | 3,9 / 4,9 / 5,8; 3,8 / 5,6 / 7,0; 3,9 / 4,7 / 5,0; 3,9 / 5,1 / 5,7; 3,8 / 5,3 / 6,4 |

  Pela regra atual (>=6 m com pilares, histerese 6/3 e vão mínimo 30 m, pesquisa 1.4) a maioria desses vãos de 4 a 6 m **deixaria de ser ponte** e viraria aterro com talude; só `viah` s 102-304, `viai` e partes de `via309` passariam de 6 m. As alturas altas existem principalmente por causa dos pinos (causa-raiz 1), não por vale real.

### 4.7 (f) Estrada de chão
- Hoje: plataforma do terreno em y-0,28 (`terrain.js:610`) + malha em y+0,065 (`placements.js:203`) = fita 34 cm acima do chão, transparente nas bordas (`mat.transparent=true; depthWrite=false`, `placements.js:172-174`, possível ordenação errada com vegetação), textura única de cascalho (`ground079s`) + barro/lama por umidade (`solo-pbr.js:586-626`), relevo procedural +-4 cm com buracos (`terrain.js:652`).
- **Não há trilhas de roda estáticas**: o atributo `estradaUso` (0 na borda, 1 no centro) só escurece o centro; os sulcos que existem são dinâmicos (Soil G7, `solo-pbr.js:657`, gerados pelos pneus) e só em shader.
- Imagem de referência do estado atual (`.codex-textura-vias-terra-detalhe-depois.png`): tapete laranja uniforme, sem trilha, sem mistura com o capim, sem vegetação central.

---

## 5. Por que a pista não reage ao terreno editado, e como fazer

### 5.1 O que acontece hoje
- Edição: `ttApply` (`terrain-tool.js:34`) faz `HG[i]=h+dh; TT.delta[i]+=dh` (linha 49) e `ttRefresh` (`:54`) atualiza posição/normal/cor, a esfera de recorte, a água e o LOD. Nada mais.
- Reconstrução das vias: só em `edReconcile` (`engine.js:272`), quando `JSON.stringify(vias)` muda (`:273-277`). Pincel e desfazer não passam por ali (`ttStrokeEnd` `:28`, `ttUndoEntry` `:77`, `ttResetAll`).
- Mesmo que passassem, `aplicarTerrenoVias` refaz tudo (todas as vias, todo o `HG`) e a pista só segue se não houver pinos: no vale, reconstruir com +2 m ao lado de `viai` **deixou a cota da pista idêntica (26,204 m antes e depois)** (trecho travado entre dois pinos) e o **corte apagou o relevo esculpido** dentro da plataforma (o terreno volta a y-0,28). Em `via309` s 1614 (depois do último pino) a cota foi de 0,43 para 1,93 m (+1,5 m para +2 m esculpidos): segue.
- No jogo, ao recarregar o mapa salvo, `roadGrade` volta a amostrar o terreno já esculpido, então a pista segue (exceto trechos entre pinos); o problema é o editor e a ausência de pista "viva".

### 5.2 Custo da reconstrução completa (medido)
| mapa | `aplicarTerrenoVias` | `roadsLigar` | malhas (`mapBuildObject`) | remendos | total |
|---|---|---|---|---|---|
| vale (3 vias, grade 1024², 8 m) | 132-206 ms | 102-180 ms | 138-198 ms | 348-451 ms | **~0,72 a 1,03 s** |
| world (2 vias, 667x286, 6 m) | 204-250 ms | 56-58 ms | 185-216 ms | 0 | **~0,45 a 0,52 s** |
Inviável por quadro ou por pincelada.

### 5.3 Desenho proposto (região suja)
1. **Separar terreno natural de terreno final.** Manter `HG_nat` (heightfield + delta do pincel, sem vias) e `ROAD_TERRAIN` (delta do carve). `HG = HG_nat + ROAD_TERRAIN`. O pincel escreve em `HG_nat` (e `TT.delta`) e **nunca** vê o carve: resolve 4.3 (desfazer determinístico) e o "Nivelar/Suavizar leem o corte". Desfazer deve gravar `delta` por vértice, não valores absolutos.
2. **Retângulo sujo.** `ttStrokeEnd`/`ttUndoEntry`/`ttResetAll` chamam `viasReconformar(rect)`. `rect` = bounding box dos vértices tocados (já calculado em `ttUndoEntry`). Vias afetadas = as com algum segmento em `ROAD_CELLS` (células de 32 m, `terrain.js:247`) dentro de `rect` expandido por `largura/2+calçada+1,45*CS+reach(40)+taper(16)` ~ 70-80 m.
3. **Re-amostrar só a janela afetada.** `roadGradeParcial(via, s0, s1)`: refaz a suavização/rampa só em [s0-50, s1+50] ancorando nas amostras de fora (hoje `roadGrade` é global por via, `terrain.js:419-432`). Pinos continuam respeitados, mas com raio de influência finito (passo 1 do plano).
4. **Terreno final só na região.** `Roads.shapeTerrain` ganha um parâmetro `rect` (já itera por caixa, `roads.js:1148-1155`); desfaz o `ROAD_TERRAIN` apenas dentro de `rect` e reaplica só com as vias sujas + as vizinhas que tocam `rect` (para a mistura 1/d^4 não criar degrau).
5. **Malha em módulos.** Hoje cada via é UMA malha de até 14 mil amostras (`placements.js:276-304`). Dividir em **módulos de ~32 m** (múltiplo do passo da grade e das células de 32 m) com hash de conteúdo; só os módulos que intersectam `rect` são reconstruídos. Também limita o custo do raycast/colisão.
6. **Cruzamentos.** A topologia (xz) não muda ao esculpir, só as alturas: recalcular `m.roadElevacaoEmenda` (`placements.js:385-390`) e os remendos **só das junções dentro de `rect`**; `roadsLigar` completo só quando a via muda (forma/pinos).
7. **Durante a pincelada:** nada pesado por quadro. Opção barata: levantar os vértices da malha da pista pelo delta do terreno naquele (x,z) (aproximação visual) e reconstruir de verdade 120-200 ms depois de parar de pintar (debounce) e no `mouseup`.
8. **Salvar:** só `TT.delta` (natural). As vias continuam sem y salvo (exceto pinos): ao abrir, a pista nasce do terreno novo.

Requisitos de desempenho: reconstrução parcial com pincel de 30 m e 1-2 vias: **<= 100 ms p95** no fim da pincelada, **<= 16 ms/quadro** durante a pincelada (só marcar sujo/levantar vértices); sem alocação de `HG` inteira; sem `roadsLigar` completo. Os custos medidos (5.2) por unidade: carve 130-250 ms para 3 vias inteiras (~1 ms por 10 m de via) e malha ~140 ms por 4600 m: uma janela de 150 m deve ficar em ~5-10 ms de carve + ~5 ms de malha.

---

## 6. Inventário de texturas e modelos de via

| Item | Onde | Uso hoje |
|---|---|---|
| Atlas do asfalto (marcação de faixa) | textura de `assets/objects/mr_rua_reta_1x/model.glb` | `mapRoadAtlas` (`placements.js:157`) para rua/br; UV u = s/23,1 |
| Asfalto procedural 1024 | `PAVE.asphalt` (`pavements.js`), `roadnew4_256.png` | cidade procedural e remendos (`roadsMaterialEmenda`, `placements.js:634`) |
| `assets/world/texturas-pbr/` | `ground079s` (cascalho + altura), `ground105` (barro), `ground050` (lama), `estrada-col/disp/gloss/nrm.jpg` (não referenciados no código lido), `pavingstones*`, `rocks*`, `solo-base.jpg` (atlas 2048) | `soloPBR.estrada` (`solo-pbr.js:586`) |
| `assets/world/solo-escaneado/` | terra/areia/grama/rocha (diffuse, normal, rough, disp) | solo do terreno |
| `assets/objects/sa_barreira_*`, `sf_*` | barreiras de concreto/metal, placas, lixeiras | props; **sem guard-rail de ponte aplicado** |
| Pilares, encontros, tabuleiro, viaduto, guarda-corpo | **não existem** | precisam ser procedurais (cilindro/caixa instanciados) |
| Trilhas de roda (máscara/normal de sulco), bordas misturadas com capim, faixa central com mato | **não existem** | gerar em shader (função de `v` lateral) ou textura 256x1024 tileável |
| Mods GTA (64 TXD de ruas) | `assets/mods/INVENTARIO.md` | só 2 texturas aproveitadas; sem pilares |

O que falta para a estrada de chão: (1) perfil transversal na malha (sulcos de 3-6 cm em +-0,8 m do eixo, cordão central, valeta) em vez da "fita" plana; (2) máscara de trilha (albedo -15 a -25%, rugosidade menor) por `v`; (3) borda misturada por altura/ruído (hoje só alfa linear); (4) cota = chão. O que falta para pontes: gerador de pilares/encontros/viga (pesquisa 2.4-2.5), colisão só nos apoios, `roadSurfaceAt` com superfície do tabuleiro.

---

## 7. Causas-raiz priorizadas

| # | Causa-raiz | Sintoma | Evidência | Risco do conserto |
|---|---|---|---|---|
| 1 | Pinos (cota manual e **encaixes**) controlam TODO o trecho entre eles (Hermite) e ignoram o terreno | pista flutua, pontes absurdas (inclusive de terra), pista não segue o terreno nem depois de reconstruir | `terrain.js:362-393`, `:433-441`; viah 100% travada/55,6% a >4 m do terreno; `via309` 89,6% | médio-alto: re-perfila vias existentes |
| 2 | Editor não reconstrói vias ao esculpir/desfazer; sem terreno natural separado; desfazer absoluto grava fantasma | pista enterrada/flutuando depois de esculpir; relevo errado salvo | 50%/39% enterradas; delta fantasma 1,75 m | alto (toca editor, terreno, malha) |
| 3 | Estrada de terra: carve de 0,28 m + pista a +0,065 m | fita de 34 cm sobre o chão (99,8% das seções) | `terrain.js:610`, `placements.js:203` | baixo-médio |
| 4 | Ponte por limiar de 4 m, sem filtro de tipo, sem pilar nem encontro; fim de ponte sem corte | pista no ar sem apoio; pista dentro de morro (-2,2 m) | `roads.js:908`, `terrain.js:539`, `placements.js:272` | médio |
| 5 | Junções: cada braço com cota própria; ajuste só se sem pino; remendo por média IDW | degraus até 28 cm (15/26 portas), desnível de braços até 1,8 m, braços a 10-25 graus | `terrain.js:482-532`, `placements.js:591-602` | médio |
| 6 | `Hq` bilinear usado no perfil, saia e talude, mas a malha é triangular | divergência p95 5-15 cm, máx. 0,8 m | medida em 4.1/2.2 | baixo |
| 7 | LOD pode coarsar o terreno sob a pista em vista distante | possível enterrar/flutuar 0,2 a 2,3 m | tabela 2.2 | baixo |
| 8 | Encaixes órfãos (`viag` inexistente) sem tratamento | pino fantasma de 35,35/25,82 m | `terrain.js:475-481`; viah | baixo |
| 9 | Peças `mr_*` rígidas, sem snap | flutuam/enterram em qualquer inclinação | 97% >50 cm (simulado) | n/a: aposentar |

---

## 8. Plano de correção em passos pequenos e testáveis

Cada passo tem teste do passo 0 como critério de aceite; só avançar quando o anterior passar. Áreas: tudo é código de jogo/engine (dono: Claude); `package.json` da raiz e `engine/` fora do alcance do ChatGPT (AGENTS.md).

| Passo | O que fazer | Arquivos | Risco | Como validar |
|---|---|---|---|---|
| 0 | `tools/test-roads-fit.js` (seção 9) + `maps/roads-fit-baseline.json` com os números de hoje | `tools/`, `package.json` (script `test:roads-fit`) | baixo | roda nos 2 mapas; falha hoje (esperado) e vira baseline |
| 1 | Pinos de encaixe com **raio finito** (janela de transição `max(20, |dy|*1,5/grade)`, como já existe nas pontas, `terrain.js:366-374`) em vez de Hermite global; cotas manuais continuam travando, mas com flag "travar trecho" explícita; encaixe órfão (`pai` ausente) descartado com aviso | `terrain.js` (`roadAlturasEditadas`, `roadGrade`, `resolverPontosVia`), `engine/editor/engine.js` (UI de cota) | **médio-alto** (muda altura das vias salvas) | `test-roads-fit`: obraP50 < 0,5 m nas vias sem pino manual; `npm run test:roads`; `capture-roads` antes/depois |
| 2 | Estrada de chão no chão: `drop` da terra 0,28 -> ~0,00-0,02; malha apoiada no terreno conformado; relevo/ruído mantido (+-1 cm), valeta e sulco em perfil transversal | `terrain.js:610`, `placements.js:195-233`, `solo-pbr.js` (shader), `relevoEstradaTerra` | baixo-médio | `test-roads-fit`: terra com `gap` entre 0 e 3 cm; captura da pista de terra |
| 3 | `Hq` -> `alturaTrianguloTerreno` em `roadBaseHeight`, saia e talude | `terrain.js:248`, `placements.js:272,314,324` | baixo | `test-roads-fit` (borda p95 < 2 cm) |
| 4 | Asfalto na banda +-2 cm do projeto (drop 0,12 e caimento já conhecidos; só fechar a borda e o fim de ponte) | `terrain.js:538`, `placements.js:234-304` | baixo | `test-roads-fit` asfalto: 100% das seções fora de ponte em +-2 cm |
| 5 | Pontes: só `rua`/`br`; limiar com histerese (liga >6 m, desliga <3 m), vão mínimo 30 m, unir vãos a <40 m; terra nunca (reduz greide/aterra). **Pilares/encontros procedurais** (vão-alvo e pórtico/martelo da pesquisa 2.5), viga com espessura real, colisão só nos apoios, corte do terreno na cabeceira (resolve a pista dentro do morro) | `roads.js:908-923`, `terrain.js:539-552`, `placements.js:271-272` + novo trecho de malha (`mapRoadBridge`) | médio | `test-roads-fit`: nenhuma ponte de terra; todo vão com H>5 m tem pilar a cada <=35 m, base do pilar a <5 cm do terreno; nenhum vértice da pista abaixo do terreno no fim de ponte |
| 6 | Junções: nó em **altura única** (média ponderada, braços convergem em 8-15 m), remendo sem `alturaVia` por máximo, tangente do braço = tangente real | `terrain.js:482-532`, `placements.js:393-438,591-602` | médio | `test-roads-fit`: degrau remendo-via <= 2 cm em 100% das portas; desnível de braços <= 5 cm no centro; ângulo <= 5 graus |
| 7 | Reação ao terreno: terreno natural separado, `viasReconformar(rect)`, malha em módulos de 32 m, remendos por junção, desfazer por delta (seção 5.3) | `terrain-tool.js`, `engine/editor/engine.js` (`edReconcile`), `terrain.js`, `placements.js`, `roads.js:1140` | **alto** | teste do editor (`npm run test:editor` + novo selftest): +-2 m numa via -> seções fora da banda = 0 em <= 100 ms; desfazer deixa `TT.delta` = 0 |
| 8 | LOD: ladrilhos que contêm vias com teto de erro baixo (como `erroCostaM`, `terrain.js:821`) | `terrain.js:768-821` | baixo | `test-roads-fit` com câmera a 2,5 km: erro do terreno visível nos pontos da pista <= 3 cm |
| 9 | Aposentar `mr_*` do catálogo (ou convertê-las em decoração); documentar | `assets/objects/mr_*/object.json` (campo de catálogo), editor | baixo | nenhuma regressão no catálogo |

Ordem recomendada pelo impacto percebido pelo dono: 0, 3, 2, 4, 1, 5, 6, 7, 8, 9 (os passos 2, 3 e 4 são baratos e já eliminam o "flutua 34 cm" em 87-92% do comprimento medido; o passo 1 elimina o resto).

---

## 9. Teste numérico proposto: `tools/test-roads-fit.js`

Electron (como `run-game-script.js`/`capture-roads.js`), uma janela por mapa (`--map maps/world.json`, `maps/vale-do-sul.json`), sem câmera nem render; `process.exit` com o código do resultado. Núcleo = os scripts do apêndice A (lê `ROAD_BEDS`, os vértices dos `mapObjects` de `via-spline`, `alturaTrianguloTerreno`, `roadSurfaceAt`, `ROADS_NET`).

Verificações (falha se qualquer uma exceder; as 3 primeiras são o pedido do dono):
1. **Flutua**: para cada seção de 6 m fora de ponte, `gap(eixo) - projeto > 0,02` m -> falha (projeto: asfalto 0,12+0,065+caimento; terra 0,00 a 0,02).
2. **Afunda**: `gap < projeto - 0,02` em qualquer vértice da pista (largura toda) -> falha.
3. **Junta**: nos cortes de cada cruzamento, `|dy(remendo - via)| > 0,02` ou desvio lateral das bordas > 0,02 m ou ângulo > 5 graus -> falha; ponta de via não fechada a < 8 m de outra via sem junção -> aviso.
4. **Ponte**: via `terra` com `roadEstrutura` -> falha; vão com altura > 5 m sem pilar a <= 35 m -> falha; base de pilar a > 5 cm do terreno -> falha.
5. **LOD**: repete 1-2 com câmera a 300 m, 1,2 km e 2,5 km (força `TERRAIN.lod.update(true)`), usando `terrVisual` (raycast no ladrilho quando o nível não é o cheio).
6. **Esculpir** (depois do passo 7): +-2 m com raio 30 m em 3 pontos de cada mapa, chama o gancho público e repete 1-2; tempo <= 100 ms.
7. Saída JSON com percentis por via, contagem por classe e exemplos (id, s, x, z), para comparar com `maps/roads-fit-baseline.json` (como `physics-baseline.json`).

Hoje o teste falharia nos 2 mapas (seção 4). Adicionar `"test:roads-fit"` ao `package.json` (área do Claude) e rodar junto de `test:roads`, `test:terrain-lod`, `test:editor`.

---

## Apêndice A: reprodução

Pasta dos scripts: `C:\Users\Gusavao\AppData\Local\Temp\claude\s\530932228329\scratchpad\pistas\` (se for limpa, a lógica está descrita na seção 3).
- `run-page.cjs`: `node_modules/.bin/electron run-page.cjs <script.js> --map maps/vale-do-sul.json --test 0,0,2100,0 --out saida.json` (janela oculta; usa `projects/neon-coast/electron/static-server`; perfil próprio em `%TEMP%\pistas-diag-profile`; não mexe em outros processos Electron).
- `measure.js` (4.1, classes de altura, `measure-<mapa>.json`), `measure2.js` com `__DELTA__` = +2/-2 (`m2-up.js`, `m2-dn.js`: LOD distante, estruturas, pontas, cruzamentos, juntas, esculpir e reconstruir, tempos), `vias-info.js` (pinos, obra, LOD por passo), `ang.js` (ângulos e desnível de braços), `m3.js` (desfazer do pincel), `mr.js` (peças `mr_` hipotéticas), `hq.js` (Hq x triângulo), `sink.js` (vértices abaixo do terreno).

## Apêndice B: limitações honestas desta medição
- O editor não foi aberto: a emulação do pincel replica a conta de `ttApply`/`ttUndoEntry` (`terrain-tool.js:34-82`) na página do jogo; o desfazer real pode ter diferenças pequenas, mas a causa (valores absolutos) está no código.
- Medida de "flutua/afunda" é geométrica (vértices x terreno); não inclui `receiveShadow`, polygonOffset, z-fighting em vista rasante nem transparência da pista de terra (pode haver efeito visual adicional).
- `world.json` só tem 2 splines e nenhum cruzamento; o `vale-do-sul.json` está em edição (backups de 2026-12-04 a 12-06 mostram vias criadas/apagadas, incluindo a `viag` referenciada por `viah`). Os números mudam se o dono editar as vias.
- LOD: erro nos pontos da pista calculado analiticamente (malha grossa da própria grade, sem a costura de borda); nas câmeras testadas o ladrilho da pista ficou no passo 1.
- A simulação das peças `mr_*` é hipotética (nenhuma está no mapa).
- O relato (b) "pista lá embaixo" não aparece estaticamente no centro da pista; foi reproduzido por esculpir (4.2), desfazer (4.3) e fim de ponte (world s 982-992).
