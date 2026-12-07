# Desempenho: cenas pesadas no editor e no jogo (07/12/2026)

Mapa `vale-do-sul` (grade 1023×1023, 3 vias, 902 blocos de vegetação), no PC do dono. Uma execução por cenário: diferenças de 1–2 ms são ruído.

## Como repetir
```powershell
npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/perf-editor.js
```
```powershell
npx --no-install electron projects/neon-coast/tools/perf-terrain-lod.js --eval projects/neon-coast/tools/perf-heavy-game.js --test 0,0,2100,0
```
Para ver o tempo por função no editor, acrescente `--cpuprofile saida.cpuprofile` e abra o arquivo no DevTools.

## Gargalos medidos (antes das correções)
| Cena | Custo | Onde está |
|---|---|---|
| Editor: esculpir **sobre uma via** | 100–216 ms por quadro | reconformar as vias: malhas ≈ 58 ms, greide ≈ 40 ms (≈ 28 ms no solver de curvatura), assentar/encaixar/pontes ≈ 20 ms |
| Editor: 4000 plantas pequenas num raio de 700 m | 33 ms por quadro, 2.400 chamadas de desenho | uma chamada por planta, sem limite de distância |
| Editor: 4000 plantas e árvores num raio de 160 m | 25 ms por quadro, 3.500 chamadas | idem (todas dentro do alcance) |
| Jogo: 20 000 plantas num raio de 600 m | 16 ms de desenho (p95 22), 10,7 M triângulos | GPU: triângulos |
| Editor: esculpir longe das vias | 4–5 ms por quadro | quase tudo é o recálculo do LOD do terreno (≈ 3,9 ms) |
| Culling de vegetação (jogo) | 0,3 ms (p95 1,9) com 2.334 blocos | **não é gargalo** |

## O que mudou
| Mudança | Antes | Depois |
|---|---|---|
| Pausa entre reconformações das vias conta do **fim** da anterior e cresce com o custo (`roadsProcessarSujo`) | 100–216 ms em todo quadro | 3,6–4,3 ms por quadro; a atualização da via (140–280 ms) acontece de vez em quando no arrasto e ao soltar o mouse |
| Editor esconde plantas pintadas além da distância do jogo (`vbCull`, caixa no pincel de vegetação) | 33 ms, 2.400 chamadas | 13 ms, 228 chamadas; o corte custa ≈ 1 ms a cada 6 quadros |

A atualização da via em si **não ficou mais rápida**: ela só deixou de rodar em todo quadro. Cada uma ainda trava a tela por um instante.

## C++/WASM: solver de curvatura (`native/roadcurv`)
Resultado idêntico ao JS (diferença 0), mas só 7–15% mais rápido: ≈ 3 ms numa atualização de ≈ 200 ms. **O jogo continua no JS**; o módulo fica com o teste (`npm run test:native`).

## Próximos alvos, por ganho provável
1. Atualização da via: refazer só o trecho tocado (hoje são as vias inteiras, 3 km cada). É mudança de algoritmo, não de linguagem.
2. Editor: desenhar plantas repetidas em lote (instâncias), como o jogo.
3. Jogo: LOD das árvores prontas (`arvore`, `pinheiro`), que não têm versão simplificada. Não medi quanto dos triângulos vem delas.
