# NEON Advanced Lighting & Rendering — análise, medições e plano

Data: 2026-12-08. Base medida: commit `f1d014d` **mais as alterações locais ainda sem commit** na `main`.
Nenhuma biblioteca foi instalada e nenhum efeito gráfico foi alterado nesta etapa.

## 1. Resumo

- O jogo usa **Three.js r128 (WebGL2), scripts clássicos**. Todas as bibliotecas gráficas novas da lista pedem r168 a r187, módulos ES e, em parte, WebGPU.
- O `AGENTS.md` proíbe trocar a versão do Three e usar `import`/`export`. A migração precisa de uma exceção explícita do dono do projeto.
- Boa parte da lista **já existe** no jogo.
- Os dois defeitos de iluminação mais visíveis (sombra quase preta e noite sem luz de rua) **podem ser corrigidos no r128**, sem migração.
- A folga de desempenho é pequena: ~14–16 ms de GPU por quadro numa GTX 1660 SUPER a 1904×993 (orçamento de 60 fps = 16,7 ms).

## 2. O que já existe

| Item da lista | Situação | Onde |
|---|---|---|
| Atmosfera física, Rayleigh, Mie, perspectiva aérea | Existe | `js/world/atmosphere.js`, `sky.js` |
| Sol, Lua, ciclo de 24 h | Existe (precisão astronômica não conferida) | `atmosphere.js` (`sunDirection`, `moonDirection`) |
| Nuvens volumétricas | Existe | `clouds.js`, `sky.js` |
| Sombra de nuvens | Parcial: fator global, sem manchas no chão | `sky.js` |
| Neblina de altura, neblina baixa | Existe | `post.js`, `sky.js` |
| Clima integrado à luz, superfícies molhadas | Existe | `rain.js`, `sky.js` |
| HDR, ACES, auto-exposição, bloom, resolução adaptativa | Existe | `post.js` |
| PBR | Parcial: convive `MeshStandardMaterial` com `MeshLambertMaterial` | vários |
| Sombras do Sol | Uma única textura 1024², ±58 m em volta do jogador, sem cascatas | `core/engine.js` |
| Luzes artificiais | 1 farol (`SpotLight`), 2 sirenes, 1 luz de interior. **Postes e janelas só emitem cor, não iluminam** | `engine.js`, `police.js` |
| Reflexos | Só um mapa de céu nos vidros de escritório | `facades.js` |
| GI, SSGI, GTAO, SSR, TAA, luzes em cluster, IES, LUT | Não existe | — |
| Editores de iluminação, presets Low–Ultra, profiler de render | Não existe (há `?draw=` e o perfilador de CPU `prof.js`) | — |

## 3. Compatibilidade das bibliotecas (consulta ao npm em 2026-12-08)

| Pacote | Versão | Exige | Observação |
|---|---|---|---|
| `three` | 0.187.0 | módulos ES | `three.min.js` global deixou de ser publicado no r161 |
| `@pmndrs/sky` | 0.6.0 | three ≥0.186 | Duplicaria a atmosfera que já temos. Lista peers de React (não conferi se são opcionais) |
| `@pmndrs/gi` | **não publicado no npm** | three ~0.187, só WebGPU | O README se declara protótipo. Instalar seria direto do GitHub |
| `@pmndrs/reflections` | 0.1.0 | three ≥0.187, WebGPU | API instável; só reflete em materiais Standard/Physical |
| `three-mesh-bvh` | 0.10.0 | three ≥0.159 | Útil só depois da migração |
| `postprocessing` | 6.39.6 | three ≥0.168 <0.188 | Para WebGL; redundante com o pipeline WebGPU |
| `@takram/three-atmosphere` | 0.19.1 | three ≥0.170, React | Redundante com a atmosfera atual |
| `@takram/three-clouds` | 0.7.6 | three ≥0.170 | Sem entrada WebGPU no pacote; redundante com as nuvens atuais |
| `suncalc` | 2.1.4 | módulo ES / CJS | Só se a posição atual do Sol/Lua se mostrar insuficiente |
| `astronomy-engine` | 2.1.19 | CJS / ESM | Idem. Escolher no máximo um dos dois |

Recomendação: **não instalar** `@pmndrs/sky`, os pacotes Takram nem `postprocessing`.

## 4. O que a migração para WebGPU/r187 quebra

- `onBeforeCompile` aparece em 13 arquivos (terreno, vegetação, água, pavimento, veículos, pipeline linear); `ShaderMaterial` em 5 do jogo e 1 do editor. Pelo que sei, o `WebGPURenderer` não aceita nenhum dos dois (a documentação consultada não afirma nem nega): seriam reescritos em TSL. Isso é a maior parte do trabalho.
- `post.js` e `sky.js` substituem pedaços internos dos shaders do r128 (`ShaderChunk`, pontos de ancoragem).
- Cor e intensidade de luz mudaram de regra entre r128 e r187: tudo precisa ser recalibrado.
- O editor do NEON ENGINE carrega os mesmos scripts do jogo, e a interface (área do ChatGPT) também.
- Há ~30 arquivos modificados e vários novos sem commit na `main`. Uma branch de migração do jogo só deve nascer depois que isso for salvo.

Disponível nesta máquina: WebGPU no Electron 45 (`navigator.gpu` presente).

## 5. Linha de base

Cenário novo: `npm run bench:luz` (`tools/bench-luz.js`). Resultados em `tools/bench/luz/`.
Máquina: i5-10400F, 16 GB, GTX 1660 SUPER; área do jogo 1904×993; resolução dinâmica desligada.

Tempo de GPU por quadro (mediana, ms), sem vsync (`linha-de-base-r128.json`):

| Mapa / hora | Completo | Sem sombras | Sem nuvens 3D | Sem atmosfera | Sem bloom |
|---|---|---|---|---|---|
| Vale do Sul 12h | 16,0 | 15,6 | 13,7 | 15,2 | 14,2 |
| Vale do Sul 22h | 14,1 | 13,7 | 13,3 | 13,2 | 14,1 |
| Cidade (`world.json`) 12h | 14,4 | 14,0 | 13,7 | 13,7 | 14,9 |
| Cidade (`world.json`) 22h | 14,9 | 14,0 | 14,2 | 14,0 | 14,6 |

CPU por quadro: ~3–6 ms no Vale do Sul e ~13–15 ms na cidade.
Com vsync (`linha-de-base-r128-vsync.json`): p95 do intervalo entre quadros ~21 ms em quase todos os casos (28 ms no pior).

Como ler:
- Diferenças abaixo de ~1 ms estão no nível do ruído entre execuções. Para decidir sobre um efeito, repetir 3 vezes.
- A **primeira medição depois de cada carga** (12h, Vale do Sul) sai pior (31–50 fps). Provável carregamento ainda em andamento; não confirmei. Por isso o "Completo 12h" do Vale do Sul (16,0) está inflado: não use a diferença dele para "Sem nuvens 3D" como custo das nuvens.
- Sem vsync, o p95 do intervalo entre quadros chega a ~90–115 ms no Vale do Sul; com vsync isso some. Para fluidez, usar `--vsync`.

## 6. Defeitos vistos nas capturas

1. **Sombra quase preta na cidade ao meio-dia.** No modo linear (padrão) asfalto e personagem na sombra perdem quase todo o detalhe; com `?linear=0` continuam legíveis. Causa provável: a tradução das luzes em `postLightsLinear` deixa pouca luz ambiente. A confirmar.
2. **Noite sem iluminação de rua.** Chão e personagem ficam pretos; postes e vitrines brilham mas não iluminam nada.

### Correções aplicadas (2026-12-08)

Os dois defeitos foram corrigidos no r128, sem dependência nova.

**Sombra** (`js/core/post.js`): a luz do céu é reforçada no modo linear (`POST.ambDay` 2,5, `POST.ambNight` 6), o ganho é descontado do sol, e o contraste final deixou de zerar os tons escuros (`POST.pretos`). Para voltar ao que era: `ambDay=1, ambNight=1, pretos=0`. Ao meio-dia na cidade, os pixels quase pretos do chão caíram de ~46% para menos de 1%.

**Postes** (`js/world/street-lights.js`, `?nopostes=1` desliga): as 48 lâmpadas mais próximas são somadas no shader, e uma grade de 8 × 8 células faz cada pixel calcular só as da sua célula (média de 6,5 e máximo de 8 na cidade; capacidade 16). Vale para os postes da cidade, favela, rodovia, orla e o "Poste de luz" colocado no editor. A cidade ganhou um poste no meio de cada lado de quadra.

Custo na GPU, na cidade às 22h, ligando e desligando na mesma sessão (`bench:luz -- --variantes=completo,sem-postes`): dentro da variação da medição, até ~1 ms. A primeira versão, sem a grade, custava 3 a 4,5 ms. As medições deste dia não se comparam com a linha de base da seção 5: o PC estava em uso e a CPU oscilou de 16 a 30 ms.

Limites: os postes não fazem sombra nem brilho no asfalto e iluminam a superfície independentemente de para onde ela está virada. Não testado com chuva. No mapa Vale do Sul não há postes, então a noite lá continua escura.

Por que não `PointLight` nem textura: no r128 cada `PointLight` pesa em todos os pixels, de dia também; e o material do chão já usa as 16 texturas que a placa aceita.

## 7. Plano por etapas

Cada etapa: medir com `bench:luz` antes e depois, e ter uma flag para desligar.

**Trilha A — no r128, direto no jogo**
1. ~~Recalibrar a luz ambiente do modo linear (defeito 1).~~ Feito.
2. ~~Iluminação de rua (defeito 2).~~ Feito (ver acima); falta o orçamento por qualidade, junto com os presets.
3. Iluminação pelo ambiente (IBL) gerada a partir do céu atual.
4. Sombras do Sol em cascatas.
5. Presets Low–Ultra e painéis no editor para o que existir de fato.

**Trilha B — WebGPU, em branch separada**
1. Protótipo isolado em r187 (não o jogo): cena representativa com CSM, GTAO e muitas luzes, medida nesta GPU.
2. Com os números, decidir se o jogo migra.
3. Se migrar: materiais e passes para TSL, um subsistema por vez; depois GI, reflexos e volumetria.

A pesquisa pede WebGPU primeiro. A trilha B1 atende isso sem tocar no jogo; a migração completa só se justifica com a medição na mão.

### Resultado da trilha B1 (2026-12-08)

Protótipo na branch `prototipo-webgpu`, pasta `engine/spikes/webgpu-luz` (números e limites no README de lá).
Na mesma cena, o r187 em WebGPU gastou GPU parecida e **mais CPU** que o r128. O ganho claro foi em luzes: 512 em cluster por 2,1 ms de GPU, contra 13 ms para 128 no r128. Já 32 luzes custaram 3,35 ms no r128 (+2,4 ms sobre nenhuma).
**Recomendação:** não migrar o jogo agora; seguir pela trilha A e reabrir a migração quando houver necessidade de centenas de luzes ou de GI.

## 8. Limites

- RDR2 e GTA VI servem de direção de arte, não de meta: dependem também de modelos, texturas e hardware muito acima do que o jogo usa hoje.
- Com a GPU perto de 14–16 ms, GI, SSR e volumetria vão exigir resolução menor, presets ou cortes em outro lugar.
- Não medido: editor, chuva/tempestade, perseguição com muitas viaturas, interiores.
