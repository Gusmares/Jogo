# Character Dynamics System — auditoria da arquitetura atual de personagem

Somente leitura (nenhum código foi alterado). Caminhos em `projects/neon-coast/js/` (abrev. `js/`). Linhas valem para o commit `9562855` + working tree (`vehicle-suite`).

## 1. Mapa dos sistemas

| Sistema | Arquivo:linha | Papel |
|---|---|---|
| Leitor ANP3 / clipes SA | `entities/anim.js:9-35` | `parseIfp`, `loadIfp`, `findClip` (:36) |
| Velocidade natural do clipe | `anim.js:46-54` `clipSpeed(name)` | distância da raiz (osso 0) / duração; teto 15 m/s |
| Raiz do clipe | `anim.js:58` `clipRootAt` | só usado em entrar/sair de carro |
| AnimPlayer (mixer) | `anim.js:91-145` | 1 clipe + crossfade com o anterior (`prev`), `sync` de fase (:104), overlay por ossos (:131-141) |
| Root motion | `anim.js:128` | **ignorado** (osso 0 não aplica translação; todos os outros aplicam) |
| Fábrica de ator | `entities/skins.js:46-76` `makeActor` | 32 ossos, SkinnedMesh, `footOffset`, `sole`, `ap`, `rigHook` |
| Assentar no chão | `skins.js:38-45` `plantActor` | mede osso mais baixo, move **o grupo inteiro** (clamp -1.6..1.3) — não é IK |
| Procedural (reserva) | `skins.js:78-115` | `poseActor`, `animateProcedural`; `animateActor` (:122) / `playClip` (:131) |
| Skins do jogador + laço | `entities/player-model.js:99-165` `updatePlayerActor` | escolhe clipe por velocidade/estado, overlays, mira, IK de arma, headLook, plantActor |
| Mira/arma | `player-model.js:60-97` (`applyAimPitch`, `alignWeaponArm`, `leftHandIK` 2-ossos analítico) | |
| Perfis por arma | `gameplay/weapons.js:25-60` `WEAPON_ANIM`/`wAnim`; `sockets.js` (lhand/muzzle) | `A.fire/pose/reload/oneHand/twoHand/lhand` |
| IK por clipe (editor→jogo) | `entities/anim-edit.js:97` `IK_CHAINS`, `:203` `animIkApply`, `:234` `animIkFinal`, hook em `AnimPlayer.update` (:236+) | IK 2-ossos (braços e pernas), alvo `bone/actor/world/weapon`, peso por curva |
| Dedos | `entities/rig-extend.js:31,123` `rigHook/rigApply` (144 `*.rig.json` em `assets/rigs`) | só jogador (`RIG_FINGERS`) |
| Controlador do jogador | `gameplay/update.js:6-63` `updateFoot(dt)` | input→velocidade→colisão→gravidade→pose, tudo na mesma função |
| Chão | `update.js:5` `footGround=carGroundHeight` → `entities/car-physics.js:6-24` (terreno por triângulo + lajes + `mapGroundAt`); `world/terrain.js:163` `Hq` (bilinear) | **não há raycast de mundo**: só altura 2.5D |
| Colisão | `world/collision.js:11` `pushOut(p,r,boxes)` círculo vs caixas, `nearby`, `carCircles`, `forNear` (peds) | |
| Câmera/entrada | `core/input.js` (keys, `cam.a/p` direto do mouse), `core/camera.js:33-70` | |
| Laço | `main.js:28-60`: `dt=min(0.05,elapsed)`; carros em passo fixo (`update.js` `updateCars`, `CarPhysics.STEP`); a pé **sem passo fixo** | |
| Entrar/sair de veículos | `gameplay/vehicle-anim.js:160-252` `updateVehicleTransition`; `entities/occupants.js` (sentado: `seatActor`, `animateSeatedActor`, :54); `entities/vehicle-interact.js:81` `applySeatIk` (mãos/pés nos pontos do Vehicle Studio); `gameplay/vehicle-access.js` (capô/porta-malas, painel `E`) | pélvis guiada por caminho, root do clipe ignorado |
| Moto caída | `entities/bike-crash.js:55-131` (`playerThrown`, `updatePlayerThrown`, `npcRiderEject`) | arremesso balístico + clipes KO |
| NPCs | `entities/npcs.js` (`npcMove` :68, `moveNpc` :221, `knock` :161, `updateNpc` :271 fases hit/down/getup/dead), `ped-ai.js` (`headLook` :383, `pedPose`, lean), `pedestrians.js` | **sem ragdoll**: clipes KO + balística da raiz |
| Editor | `engine/editor/anim-*.js` (clipes, curvas, NLA, rig, retarget, viewport), `skeleton-editor.js`, Vehicle Suite; `engine/app/engine-api.js` rotas `/__engine/anim*` (:284+), `vehicle-api.js` | clipes editáveis em `projects/<p>/data/anims/*.json` |
| Conversão | `engine/tools/anim-bake.js` (IFP→JSON), `anim-validate.js` (`BONE_NAMES`, limites), `convert-skin.js`, `skeleton-extend.js` | |
| Testes | `package.json`: `test:editor`, `test:assets`, `test:game`, `test:interface`, `test:bike`, `test:physics`, `test:physics-world`; scripts `tools/test-anims.js` (125 testes Node), `test-anims-game.js` (via `run-game-script.js`), `test-ifp-pose.js`, `test-rig-fingers.js`, `test-vehicle-interact.js`, `test-sockets.js`; `engine/tools/test-anim-*.js` | não existe teste de locomoção/foot sliding |

## 2. O que funciona e deve ser preservado
- **Contrato `updatePlayerActor(dt,spd,onGround,gy)`** e a ordem final: clipe → `ap.update` → `applyAimPitch` → `alignWeaponArm/leftHandIK` → `animIkFinal` → lean/headLook → `plantActor` (`player-model.js:150-163`). `vehicle-anim.js:136` também o chama.
- Seleção de clipe por estado (morto, atordoado, ar, gesto, melee, arma em descanso, mira, derrapada `Run_stopR`, freada `Run_stop`) e os perfis por arma — qualquer controlador novo só substitui as **entradas** (spd, direção, rate), não a máquina de clipes.
- Inércia GTA IV em `updateFoot` (aceleração por faixa, raio de curva, derrapagem de meia-volta, bater na parede perde `mv` :46) e degrau `STEP_UP` (:40).
- `AnimPlayer.play(..., {sync:true})` (anim.js:104): sincroniza fase andar↔correr; NPCs já o usam (`npcs.js:68-79`).
- `clipSpeed` + razão velocidade/natural nos NPCs (`npcs.js:71`, `ped-ai.js:36`).
- `animIkApply` (IK 2 ossos com `hint`, peso e `err` em metros) — base reaproveitável para pés/mãos; `applySeatIk` e `leftHandIK` não podem regredir (`test-anims-game.js`, `test-vehicle-interact.js`).
- Entrada/saída de carro guiada por pélvis, `headLook` com desfazer de quadro anterior (`userData.lookSt`), `applyAimPitch` idem.
- Dedos: `rigApply` (jogador apenas) e seus testes.

## 3. Problemas e causas concretas

**Foot sliding**
1. `player-model.js:121-123,145-147`: a razão do clipe usa constantes (`spd/1.8`, `/4.8`, `/7.5`) em vez de `clipSpeed(clip)` (os NPCs usam). Constantes não batem com a raiz gravada nos .ifp; resultado: pé desliza em todo `spd` ≠ referência.
2. Mesmos pontos: `clamp(…,0.6,1.5/1.6)`. Fora da faixa o clipe deixa de acompanhar o solo (ex.: `spd` 0.5-1.0 → rate 0.6 mas velocidade real 0.28-0.55 do natural; run a 2.8 m/s → rate 0.6 com chão passando a 2.8 contra 2.88 natural; sprint >7.5×1.5).
3. Limiares duros 0.5 / 2.8 / 6.5 (`:121-124`) trocam de clipe com `fade 0.18` (`skins.js:135`, `playClip`) **sem `sync`** → o novo ciclo começa na fase 0 (`anim.js:105`), pé trocando de lado no meio da passada. Só o tiro com `restart` usa fade 0.05 (:151).
4. `anim.js:128`: raiz ignorada, logo nada ancora o pé ao chão; `plantActor` (`skins.js:38`) só levanta/abaixa o corpo, não corrige pés individuais; sem foot IK.
5. Crossfade (`anim.js:114-126`) interpola ossos de dois clipes em fases diferentes (`prevTime` avança com `this.speed` do clipe novo, :112) — mistura pernas em contrafase.
6. `spd` vem de `player.vx/vz` pós-colisão (`update.js:57`), mas `player.mv` já foi reduzido por parede (:46); `ap.speed` muda instantaneamente por quadro (`a.ap.speed = rate`), sem suavização.
7. `GunMove_*` (`player-model.js:139`) usa `spd/2.2` fixo; strafe com arma é onde mais desliza (clipe 4-direções, sem blend 2D).

**Transições bruscas / aceleração e rotação instantâneas**
8. Mirando ou no ar, velocidade segue `k=min(1,dt*12)` (`update.js:25`) e o corpo gira `dt*18` para `cam.a` (:56, `player-model.js:130`): rotação do corpo praticamente instantânea, sem passos de giro (turn-in-place) nem torção de quadril/coluna; `cam.a` vem direto do mouse (`input.js` mousemove).
9. Parar: `player.mv` com `acc` 9.5 (`:32`) → `spd<0.5` troca para `IDLE_stance` no limiar (`:124`) sem clipe de parada (só `Run_stop` acima de 4.2 m/s, `:34`).
10. `stunned` zera `vx/vz/mv` de uma vez (`update.js:24`); `knock`/`bike-crash` trocam clipe com fade 0.05 e sem transição de pose física.
11. `headLook` (`ped-ai.js:383`) é só yaw, sem amortecimento próprio no jogador (`player-model.js:162` passa valor bruto de `cam.a`): cabeça salta em giros rápidos; sem olhos/pitch/alvo de interesse.
12. `vehicle-anim.js:133,243` usa `Hq` em vez de `carGroundHeight` (o resto usa `footGround`): desencontro de altura em calçada/laje ao entrar/sair → pé flutua ou afunda ~0.06-0.3 m.

**Root motion / sincronização de passada**
13. Não existe fase de passada própria do jogador: `player.phase` (`update.js:59`) só anima o boneco de blocos invisível; a fase real é `ap.time` (tempo de relógio × rate). Sem relação distância-percorrida↔fase.
14. NPCs: `npcMove` (`npcs.js:68`) é o melhor modelo atual (rate = v/clipSpeed + sync), mas sem foot IK, e `moveNpc` (:221) acelera com `k=min(1,dt*9)` exponencial, desacoplado do clipe.

**Timestep**
15. `main.js:30` `dt=min(0.05,elapsed)`; `updateFoot` integra com `dt` variável: `k=min(1,dt*N)` (update.js:25,56,63 e lean :48-49) é suavização exponencial aproximada (dependente de FPS: a 20 fps `dt*12=0.6`); `vy` Euler explícito (:52-53) e tunelamento possível a 0.05 s × corrida 9 m/s = 0.45 m = `STEP_UP`. Carros já usam acumulador fixo (`updateCars`); a pé, não. Com `selectionWheel.open` dt×0.15 também desacelera a pose.
16. `AnimPlayer.update` e overlay avançam com `dt` variável; ao ser clampado (50 ms) a passada "congela" no FPS baixo, mas o corpo continua se movendo → desliza.

**Outros**
17. `plantActor` roda **todo quadro** sobre 32 ossos com `updateMatrixWorld(true)` duas vezes (`skins.js:39-43`), `animIkApply` mais outro; custo a considerar ao adicionar foot IK em muitos atores (limitar ao jogador + NPCs LOD1 próximos).
18. Cobertura (take cover) **não existe** no código; combate é mira livre + clipes (`weapons.js`), melee por clipe.
19. NPCs sem ragdoll: `knock` (`npcs.js:161`) é balística da raiz + clipes `KO_skid_*`; sem colisão do corpo com cenário durante o voo além de `pushOut` de círculo.

## 4. Contratos e pontos de extensão
- **Pontos de plugue (ordem de pós-processamento no ator, `player-model.js:150-163`)**: `ap.update` → [NOVO: pose visual/locomoção] → `applyAimPitch` → arma/mão → `animIkFinal` → [NOVO: foot IK + pelve + hand IK contextual] → lean/headLook → `plantActor` (a pelve nova deve substituir a correção de grupo de `plantActor` para o jogador).
- **Controlador separado**: extrair de `updateFoot` quatro camadas, sem trocar o laço: (1) intenção (teclas/câmera → `{moveDir, wantSpeed, sprint, aim}`), (2) velocidade desejada (limiares/curvas de `cfg`), (3) física (aceleração, colisão `pushOut`, chão `footGround`, gravidade em passo fixo), (4) pose visual (fase da passada, rate = v/`clipSpeed`, blend, sync). `updateFoot` fica como fachada que chama o novo módulo; `window.__game.step` (main.js) e `updatePlayerActor(dt,spd,onGround,gy)` mantêm assinatura.
- **Terreno para IK**: `carGroundHeight(x,z)` (barato, por triângulo, inclui lajes e `mapGroundAt`) + normal por diferença finita (`sampleCarGround` já calcula `gx,gz`, car-physics.js:25). Suficiente para pés. Não há raycast de colisor/escada; marcar como limitação (degrau só via `STEP_UP`).
- **IK**: reutilizar `animIkApply` (anim-edit.js:203) com alvo `space:'world'` para pés (cadeias `lfoot/rfoot` existem em `IK_CHAINS`; confirmar nomes em `engine/tools/anim-validate.js` `BONE_NAMES`) ou extrair solver 2-ossos comum de `leftHandIK` (player-model.js:80-93); manter `applySeatIk` intacto.
- **Fase/ciclo**: ler `AnimPlayer.time/cur.duration` e marcar contatos por clipe (tabela `data/anims/` ou dentro do JSON editável: `events` já existe em `anim-validate.js`/engine-api `animSummary` :45 — usar para eventos de apoio `footL/footR`).
- **NPCs**: mesmo módulo de pose visual chamado de `npcMove/pedPose` (`ped-ai.js:392`); foot IK só LOD 1 e perto.
- **Editor**: expor parâmetros em `NEON_GAME_CONFIG.player` (já lido em `update.js:18`; editor em `engine/editor/gameplay-settings.js`); viewport de animação (`anim-viewport.js`) para depurar contatos. Nenhuma mudança em `engine/` é necessária na Fase 1 (somente se contatos forem editáveis).

## 5. Plano da Fase 1 — locomoção adaptativa + foot IK/pelve/look-at + hand IK básico

Arquivos novos (scripts clássicos, `<script>` em `index.html` após `anim-edit.js`/`player-model.js`; **index.html é compartilhado — só adicionar a tag, sem reordenar**; ChatGPT não toca nisso):
- `js/entities/locomotion.js` — camadas 1-4, fase de passada, suavização em passo fixo (acumulador 1/60, interpolação visual), `clipSpeed` por clipe, blend walk/run/sprint com sync de fase, giro de corpo por taxa angular + torção de coluna.
- `js/entities/foot-ik.js` — contatos por fase, planta/trava do pé (stance lock), pelve (altura/inclinação), altura do solo por `carGroundHeight`, solver 2-ossos reutilizado.
- `js/entities/look-ik.js` — `headLookDyn` (yaw+pitch, amortecido, limites), substitui o uso de `headLook` só no jogador.
- `js/entities/hand-ik.js` — mão em alvo (corrimão/parede/porta/arma) com peso suave; reusa `animIkApply`.
- `projects/neon-coast/tools/test-locomotion.js` (+ script npm `test:locomotion` em `package.json` — área do dono; pedir antes de editar).
Arquivos editados: `gameplay/update.js` (extração para o controlador), `entities/player-model.js` (consumir saídas; remover constantes 1.8/4.8/7.5), `entities/skins.js` (`playClip` com `sync`), `entities/anim.js` (opcional: `prevTime` coerente, exposição de fase).

Ordem: (A) testes-base e instrumentação (medir antes) → (B) controlador + passo fixo + rate por `clipSpeed` + sync → (C) foot IK/pelve/look-at → (D) hand IK → (E) regressão e medição final.

Divisão em 3 agentes sem tocar os mesmos arquivos:
- **Agente 1 (controle/locomoção)**: `update.js`, `locomotion.js`, `anim.js`, `skins.js` (`playClip`), `vehicle-anim.js` (trocar `Hq` por `footGround`, só o necessário). Entrega API `Locomotion.update(dt,intent)` → `{vx,vz,speed,phase,rate,clip,turnRate,lean}`.
- **Agente 2 (IK de corpo)**: `foot-ik.js`, `look-ik.js` (+ eventos de contato em `data/anims` apenas por leitura). Consome `Locomotion` por interface acordada; integração em `player-model.js` **só no final**, feita pelo Agente 1 para evitar conflito (ou Agente 2 recebe `player-model.js` e Agente 1 não o toca).
- **Agente 3 (mão + testes)**: `hand-ik.js`, `tools/test-locomotion.js`, ajuste de `test-anims-game.js`/`test-vehicle-interact.js` se assinatura mudar, README/doc em `engine/docs/`.

## 6. Métricas de teste e critérios de aceitação
Harness via `run-game-script.js`/`window.__game.step` (`main.js`): simular entrada e amostrar ossos `lfoot/rfoot` em mundo.
- **Foot sliding (m)**: durante contato (pé abaixo de limiar de altura e velocidade vertical ~0), deslocamento horizontal do pé por passo. Aceite: média ≤ 0.02 m, máx ≤ 0.05 m em walk/run/sprint em reto; ≤ 0.08 m em curva 90°. Baseline atual a registrar na etapa A.
- **Latência de resposta**: tempo da tecla ao 90% da velocidade desejada e do início da virada; aceite: ≤ valores atuais ±10% (jogo deve continuar ágil), sem passo instantâneo de heading > 15°/quadro a 60 fps.
- **Troca de clipe**: salto de fase de passada na troca walk↔run ≤ 0.05 do ciclo; sem inversão de perna (ângulo coxa dir/esq continua monotônico).
- **FPS**: rodar 30, 60, 144 fps (passo `dt` fixo e jitter): trajetória do jogador diferindo ≤ 2% em 5 s e sliding dentro dos mesmos limites; `dt` 0.05 sem tunelamento.
- **Terreno**: rampa, degrau 0.45 m, calçada/laje: erro vertical do pé de apoio ≤ 0.02 m; pelve não oscila > 0.1 m.
- **Custo**: ≤ 0.5 ms/quadro de CPU no jogador; NPCs com IK ≤ 2 ms total.
- **Regressão**: `npm run test:interface`, `test:bike`, `test:physics`, `npm run test:editor`, `test-anims.js`, `test-anims-game.js`, `test-vehicle-interact.js`, `test-rig-fingers.js` verdes; mira/arma e entrar/sair de veículo visualmente iguais.

## 7. Riscos
- **Área do ChatGPT**: `index.html` (lista/ordem de `<script>` é intocável por ele, mas aqui precisamos adicionar tags — combinar com o dono), `css/`, `js/ui/*`, `radio.js`. Esta fase não toca UI nem IDs de contrato; o editor da engine carrega `index.html` e roda todos os scripts menos `main.js` — novos scripts não podem quebrar com `NEON_EDITOR===true` (sem laço).
- Working tree sujo (`update.js`, `vehicle-anim.js`, `car-physics*.js`, `bike-crash.js`, `test-bike.js` modificados/untracked): coordenar/commitar antes de editar `update.js` e `vehicle-anim.js`.
- Dois sistemas de pés (`plantActor` e novo foot IK) brigando; hand IK vs `alignWeaponArm`/`animIkFinal`/`applySeatIk` (ordem de aplicação).
- Skins com ossos/escala diferentes (`footOffset`, `sole`, `scale`), LOD com 1.7k triângulos e skins sem rig de dedos; `a.group.scale` ≠ 1 nos veículos/moto (0.95).
- Clipes editáveis (`_eid`) com raiz mal gravada → `clipSpeed` clampado a 15 m/s (anim.js:46); testar antes de confiar na razão v/natural; `WALK_player` pode ter raiz 0 → fallback para tabela.
- Assets fora do git (`assets/anims`, skins): CI/testes dependem do PC do dono.
- Fases futuras (rig físico PD, equilíbrio): exigem passo fixo e ossos com massas — a base de `locomotion.js` em passo fixo (1/60) já prepara; ragdoll de NPC hoje é só clipe+balística, sem nenhuma base física.
