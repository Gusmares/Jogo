# Evolução da engine — Fase 0 (base e segurança)

Concluída em 07/12/2026. Plano completo: relatório de compatibilidade da conversa (Meshoptimizer → Jolt → Recast, nessa ordem; o resto rejeitado ou adiado). Nenhuma biblioteca nova foi instalada nesta fase.

## O que existe agora
| Peça | Onde | Uso |
|---|---|---|
| **Prof** (perfilador) | `js/core/prof.js` | `?prof=1` ou `Prof.ligar()`; `Prof.begin/end/zona`, `Prof.quadro()`, `Prof.resumo()`, `Prof.exportarTrace()` (abre em chrome://tracing / ui.perfetto.dev). Desligado = só uma checagem por chamada. Ainda **não há zonas no laço do jogo**: entram quando cada fase for medir. |
| **NeonSys** (subsistemas) | `js/core/neonsys.js` | `NeonSys.registrar(nome, {legado, outro})`; `?<nome>=<impl>` escolhe; `await NeonSys.iniciar()` nunca lança e cai no legado se a nova falhar (init, WASM ou verificação). Ainda **não há sistemas registrados**; também não é chamado por `main.js` (a Fase 3 liga). |
| **NeonWasm** | idem | `carregar(urlOuBytes)`, `importar(url, prazo)` (import() dinâmico em script clássico), `isolado()`, `info()`. |
| **Isolamento de origem** | `electron/static-server.js`, `engine/tools/static-server.js` | COOP `same-origin` + COEP `credentialless` + MIME `.wasm`. `NEON_ISOLATION=0` desliga. Confirmado no editor: `isolado: true`. |
| **`npm run test:node`** | `engine/tools/test-node.js` | Roda os 32 `test:*` sem janela com resumo. Falhas esperadas em `engine/tools/test-node-known.json`. `test:char-all` fica de fora (abre Electron). |
| **`npm run bench`** | `engine/tools/bench.js`, `projects/neon-coast/tools/bench-core.js` | 3 execuções, mediana, ruído; grava `tools/bench/results/<rótulo>.json`. `bench:compare -- a.json b.json` marca REGRIDE acima de 15% (e acima de 1,5× o ruído). |
| **`npm run assets:manifest`** | `engine/tools/assets-manifest.js` | Inventário dos 6,6 GB de assets; `-- --verify <cópia>` confere um backup. |
| **THIRD-PARTY.md** | raiz | Licenças; coluna "Conferida" mostra o que ainda falta ler nos repositórios oficiais. |

## Linha de base (i5-10400F, Node 24, commit a2d86f8)
`tools/bench/results/fase0-baseline*.json`. Física: ~4,8 µs/passo (reta), ~5,8 (curva), ~5,6 (tombamento); mapa JSON ~3,2 ms; relevo base ~10 ms; zona do Prof ligada ~0,6 µs, desligada ~23 ns.
**Falta a linha de base de renderização/densidade** (precisa de GPU e PC parado): `npx --no-install electron projects/neon-coast/tools/stress-density.js --map=maps/world.json --out=projects/neon-coast/tools/bench/results/fase0-density.json`.

## Pendências da Fase 0 (precisam de você)
1. **Backup dos assets**: `robocopy "projects\neon-coast\assets" "<destino>\assets" /MIR /R:1 /W:1`, depois `npm run assets:manifest -- --verify <destino>\assets`.
2. **Golden do `test:roads`** (3/359): regenerar só com o OK do dono do mapa; hoje é "falha conhecida".
3. **Conferir licenças** nos repositórios oficiais antes da Fase 1 (THIRD-PARTY.md).
4. `test-economy.js` não foi reexecutado (abre Electron).

---

# Fase 1 — Meshoptimizer: LOD de objetos em lote

Concluída em 07/12/2026.

- **Ferramenta**: `npm run assets:lod` (`engine/tools/lod-objects.js`, `--dry` simula). Para cada objeto com >500 triângulos grava `model.lod1.glb` (só geometria, sem texturas) e o campo `lod` no `object.json`. Simplificador do meshoptimizer com UV e normal na métrica do erro; razão 0,15 (>8 mil tri), 0,25 (>2 mil), 0,4. Não altera o `model.glb`; pula esqueleto, animação, morph, Draco/meshopt.
- **Resultado nos 227 objetos**: 151 LODs, 1.479.644 -> 357.930 triângulos (24%), 29 MB em arquivos de LOD; erro relativo 0,004–0,02. Plantas de 40 mil triângulos viram ~6 mil.
- **Jogo**: `placements.js` (`buildVegGroup`) cria, por célula, a malha completa e a do LOD; `foliage-lib.js` (`updateVegetationCulling`) mostra a completa até `lodDist` (40% do alcance, 30–90 m) e a do LOD além. Os materiais (texturas) são os do modelo completo: sem memória de textura em dobro. Células de 40–90 m (em vez de 200) nos modelos com LOD. Sem `lod` no `object.json` (outro PC, sem assets) nada muda. **Rollback: `?nolodveg=1`.**
- **Medido no jogo** (`npm run test:lod-veg-game`, 360 plantas de 40 mil triângulos): 41,9 M -> 8,7 M triângulos renderizados (-79%). Arquivo: `tools/bench/results/fase1-lod-veg.json`. **Não medi fps nem qualidade visual** (sem olhar a imagem); a troca é por célula, então pode haver "pop" visível: ajuste `lodDist` se incomodar.
- **Impacto hoje no Vale do Sul**: o mapa atual tem 8 objetos e nenhuma planta de pack; o ganho aparece quando você pintar vegetação com o pincel (V) ou no mapa legado.
- **Não feito**: compressão de GLB com meshopt (`EXT_meshopt_compression`): o `GLTFLoader` r128 do jogo já tem `setMeshoptDecoder`, mas nenhum GLB está comprimido e o decoder não está em `vendor/`; fica para quando a carga/memória pedir. LOD de árvores grandes (impostor já existe) e dos 40k de prédios não foi tocado.

---

# Fases 3 e 4 — spikes de Jolt e Recast (07/12/2026)

Só **medição em Node, sem tocar no jogo**: `npm run spike:jolt`, `npm run spike:recast` (entram no `npm run bench`). `jolt-physics 1.1.2` e `recast-navigation 0.44.0` estão como devDependencies; **não estão em `vendor/` nem registradas no NeonSys**. Resultados em `tools/bench/results/fase3-4-spikes.json`. i5-10400F, Node 24.

## Jolt (veículo com chassi 3D e suspensão por raio)
| Métrica | Valor |
|---|---|
| Carregar o WASM | ≈ 100 ms (arquivo wasm-compat de 3,2 MB; o .wasm puro tem 2 MB) |
| 1 carro, passo de 1/60 s | ≈ 21 µs |
| 20 carros | 0,26 ms/passo (≈ 13 µs por carro) |
| 100 carros | 1,3 ms/passo (≈ 13 µs por carro) |
| Núcleo atual (referência, 120 Hz) | ≈ 4,8 µs por passo, ou ≈ 9,6 µs por 1/60 s |
| Contato 3D com rampa lateral de 35° a 90 km/h | carro inclina ~70° e fica apoiado de lado; **capotamento completo não foi demonstrado** |

**Leitura:** o Jolt custa **mais** que o núcleo atual por carro (≈ 1,4–2×), embora já inclua colisão 3D entre todos os carros e o mundo. O carro sintético não foi afinado (0–100 km/h em 18 s, topo 99 km/h): **não comparei sensação de direção**. Corpos dormem (Jolt precisa de `ActivateBody` ao receber comando). **O critério de decisão da Fase 3 ("melhora tombamento/colisão sem piorar fps nem feeling") não foi atingido; recomendo NÃO substituir o núcleo de carro.** Uso possível e barato: só colisão 3D de carroceria/props e ragdoll, mantendo o solver de pneus e motor atual. Decidir depois de afinar um cenário de capotamento de verdade.

## Recast (navmesh de pedestres no relevo real do mapa atual)
| Métrica | 512 m x 512 m | 1024 m x 1024 m |
|---|---|---|
| Gerar o navmesh (célula 1 m) | 64 ms | 351 ms |
| Consulta de caminho | 35 µs | 37 µs |
| Multidão (Detour Crowd), passo de 1/60 s | 200 agentes: 0,82 ms | 500 agentes: 1,53 ms |
| Agentes andando / consultas com sucesso | 99,5% / 100% | 99,8% / 100% |

Carga do WASM ≈ 35 ms (2 MB). Para comparar: o teste de densidade antigo caía a 22 fps com 300 NPCs (custo de IA + animação, não só movimento). **Leitura:** o movimento e a navegação de multidão são baratos; o gargalo dos NPCs é animação e IA. Limitações: o navmesh só vê o **relevo** (sem prédios, vias, pontes, props nem calçadas); falta ligar a obstáculos do mapa e decidir o que é caminhável. O mundo vivo está desligado no Vale do Sul (`LEGACY_CITY=false`), então não há onde plugar hoje. **Recomendação: seguir com a Fase 4 quando o mundo vivo voltar ao mapa novo.**

## Painéis no editor (Fase 7 parcial)

Menu **Desenvolvimento** do editor: **Desempenho** (perfilador, FPS, quadro p95/p99, zonas céu/vegetação/render, triângulos e chamadas por quadro, trace para chrome://tracing, benchmarks gravados), **Subsistemas e bibliotecas** (NeonSys/NeonWasm, estado de cada tecnologia avaliada) e **LOD de objetos** (gerar/refazer/remover `model.lod1.glb` em lote; nunca toca no `model.glb`). Código: `engine/editor/neon-panels.js`, rotas `engine/app/neon-api.js`. Teste dentro do editor real: `npm run test:neon-panels` (não gera nem remove LODs). Logo após abrir, o editor leva alguns segundos para estabilizar o FPS.

## NEON World Builder (Terreno, Vias, Vegetação)

**Já existia** (não foi refeito): esculpir (subir, descer, suavizar, nivelar, irregular) com desfazer; vias por curvas (`via-spline`) com cruzamentos T/X/Y/rotatória, calçada, meio-fio, acostamento, faixas, pontes e encaixe automático no relevo (refeito ao esculpir); pincel de vegetação com densidade e variação de tamanho; solo PBR por bioma; distâncias de renderização (`DRAW`).
**Novo:** pincel **Montanha** (Pico, Cordilheira, Colina, Planalto; altura, rugosidade, semente, direção; Shift cava) — núcleo puro `engine/editor/world-gen.js`, desfazível, com as vias refazendo o encaixe; **receitas de bioma** e seletor de **distância de renderização** no pincel de vegetação.
**Também feito depois:** pincel **Pintar material** (terra, rocha, grama, apagar; pesos por vértice no atributo `aPaint`, salvos em `terrainPaint` no mapa; o shader do terreno mistura por cima do automático; desfazível) e **sinalização vertical** (`js/world/sinais.js`: pare, preferencial, limites 30–80, pedestre, curva, proibido estacionar, mão única; dados em `def.p.placas`, seção "Sinalização" no painel da via).
**Limites conhecidos:** a pintura usa os 3 materiais PBR do terreno (grama, terra, rocha); areia/brita/musgo ainda não. As placas não têm colisão e só reposicionam na altura ao reconstruir a via. `test:roads-sculpt` já falhava em tempo (p95 ≈ 540 ms) antes destas mudanças. Testes: `npm run test:world-gen`, `npm run test:world-builder`.

## Fases não feitas e por quê
- **Fase 2 (renderização/distância sem biblioteca)**: precisa de GPU parada e olhar o resultado; a linha de base de densidade ainda não foi medida. Ficou fora para não mexer no laço de desenho às cegas.
- **Fase 5 (simulação por distância/arrays tipados)**: depende de o mundo vivo voltar ao Vale do Sul.
- **Fase 6 (Effekseer, FastNoise Lite, Ozz) e Fase 7 (painéis no editor)**: condicionais ao perfil; nada instalado.
