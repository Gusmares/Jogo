# Character Dynamics - Fase 3A: interações contextuais

Código: `projects/neon-coast/js/gameplay/interactions.js` (núcleo puro + cola do jogo).
Dados: `projects/neon-coast/data/interactions.json`. Teste: `npm run test:interactions`.

O núcleo não usa THREE nem DOM; exporta `root.Interactions` e `module.exports`. A cola do jogo fica em `Interactions.game`.

## Modelo

- **SmartObject**: `pos`, `yaw`, `frames` (peças articuladas com `pivot` e `key`; a folha da porta gira na dobradiça), `state`, `slots`, `dyn`, `manip`.
  Métodos: `toWorld(frame, local)`, `toLocal`, `yawOf`, `approachOf(slot)`, `setTransform`.
  Contatos ficam em coordenadas LOCAIS do quadro e seguem o objeto se ele se mover.
- **Slot** (`normalizeSlot`): `approach {pos,yaw,tol}`, `warp {maxDist,maxAngle,speed,turn,minDur}`, `contacts [{chain,frame,local,hint,on,off,optional,weight}]`, `look`, `posture`, `timing`, `anim`, `behavior`, `hold`, `owns`, `lock`, `require`, `needHands`, `useRadius`, `seat`, `exits`, `path`, `lean`, `door`, `prompt`. `off` aceita `fase@u` (ex.: `action@0.4`).
- **Session**: fases `approach, align, contact, action, hold, release, done`. Subpassos <= 1/120 s (resultado independente do FPS).
  `intent()` guia a caminhada via Locomotion; `contactTargets()` entrega alvos de mão ao IK; `request('release')`; `cancel(reason, {hard})`.
- **Warp**: `plan/eval/sweepFree`. Limita distância, ângulo e velocidade (nunca teleporta) e exige caminho livre.
- **validate**: motivos `cond/state/busy/far/level/hands/blocked/unreachable`. O alcance usa `shoulderOf` com postura e `CFG.REACH_OK = 0.97`.
- **behaviors**: `door` (dinâmica de mola/atrito/closer, caminho do corpo por marcas `[x,z,u]`), `sit` (pelve do em-pé ao assento, saída por `exits`), `lean`, `carry` (caixa sobe ao peito, segue o ator; `locoScale()` limita velocidade a >= 0,5 e proíbe sprint acima de 8 kg).
- **Cancelamento**: `CFG.HARD = push, shot, fall, hurt, dead, car, stun, trans` dão estado seguro imediato (solta contatos, libera `occupant`/`lock`). Os demais aceleram a saída (`fast=2`).
- **Prioridade objeto x carro** (`choose`): custo = dist + 1,5*(1-cos), peso 0,5 para carro. Objeto só vale com cos >= 0,2 ou dist <= 0,8; carro até 4,8 m; empate vai para o carro.

## Contrato para a Fase 3B (veículos)

- Um slot de veículo usa as mesmas fases, contatos e `ANIMS`. Registre novos clipes-base com `Interactions.defineAnim(name, spec)`; novos comportamentos em `Interactions.behaviors[nome] = {...}`.
- `ANIMS` base: `push_door, sit, pickup, lean` (reutilizam IDLE_stance, WALK_player, SEAT_down/idle/up, pickup_box, Plyrlean_loop).
- Hooks do jogo: `Interactions.game.frame(dt,I)` (início de `updateFoot`; devolve `{own,walking,speed,scale}`), `post(dt)` (antes de `updatePlayerActor`), `use()` (tecla F, chamada em `interact()`), `promptFor(car)`, `cancel(reason,hard)`, `end`.
- `player.ia` é lido por `player-model.js` (clipe, fit, gait, noFoot, lean, pelvis, look); `emoteOn` e `armed` são desligados enquanto `ia` existe.
- `Balance.playerHit/playerBlast` cancelam a sessão ANTES com `push`; `playerLand/playerTerrain` cancelam DEPOIS com `fall`; `die()` cancela com `dead`.

## Formato do JSON

`templates` (SmartObjects por tipo), `bind` (liga template a objetos de `MAPDATA.objects` por `type`/`ref`, com `yawOffsetDeg`, `movable`) e `demo` (pátio de exemplo). Posição local: frente do objeto = +z. Ângulos em graus (`yawDeg`, `maxAngleDeg`, `angleDeg`, `maxDeg`).
Ligados hoje: 38 `sf_banco_de_praca` (yaw -90), caçambas `sf_cacamba` (yaw +90), prefabs `banco/cadeira/caixote`. `maps/world.json` não é alterado.
O demo (parede, porta com batente, cadeira, caixa) é montado por código num terreno plano e livre perto do início (`demo.enabled:false` desliga).

## Decisões

- Corpo medido do esqueleto real (ombro 1,48 m, braço 0,538 m, pelve 1,05 m); `measureBody` lê os ossos vivos com o ator parado, senão usa `CFG.BODY`. Alturas de maçaneta/mão foram ajustadas a esse alcance.
- A porta é um objeto dinâmico (não animação fixa): a mão empurra a folha, que segue com inércia.
- Sem raycast de colisor: bloqueio via AABB e `nearby`/carros.

## Limitações

- Porta sem slot de fechar (só auto-close, que não fecha com o jogador na porta); colisor AABB.
- No jogo, o contato da mão tem erro de alguns cm quando a postura não alcança (sem curvar a coluna); o erro < 1 cm é validado no núcleo com IK.
- Pegar caixa depende do clipe `pickup_box`; agachamento só via `posture`.
- NPCs sentados bloqueiam só pela posição; banco do mundo tem um único assento central.
- Armado: pegar recusa ("Guarde a arma"); porta, cadeira e parede funcionam.

## Critérios de aceite

1. `npm run test:interactions` passa (transformadas, validação, warp, porta, objeto móvel, sentar/carregar/encostar, cancelamento, prioridade, FPS 30/60/144, dados).
2. No jogo: F abre a porta, senta em banco/cadeira, pega e carrega a caixa; empurrão/queda/morte cancelam e o Balance assume.
3. Sem erros de console e sem regressão em physics/bike/locomotion/ik/phys-rig/balance/interface.

---

# Fase 3B: integração veicular (entrar, sair, roubar, ocupantes, capotamento)

Código: `projects/neon-coast/js/gameplay/vehicle-interactions.js` (núcleo puro + cola em `VehicleInteractions.game`, carregado logo depois de `interactions.js`).
Testes: `npm run test:vehicle-interactions` (Node, sem assets) e, no jogo real, `npx electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-vehicle-interactions-game.js`.

Não há um segundo sistema: o fluxo antigo de `vehicle-anim.js` (`player.trans` 'in' / 'out') agora só inicia, cancela e finaliza uma **sessão da 3A**; `playerVehicleState`, `watchPlayerVehicle`, eventos
(`OnDoorOpened/Entered/Exited`), `cancelEnterCar` (F de novo / tecla de andar) e `locked`/`jacked` continuam iguais. Mudanças pequenas em `interactions.js`: `obj.rootFn` (raiz->mundo com a inclinação da carroceria),
`slot.startPhase` (começar já na ação, para sair) e `behavior.pose(s,p)` (o comportamento escolhe clipe/tempo).

## O carro como SmartObject (`buildCar(spec)`)

- `frames.door`: a peça REAL da porta (`door_lf`, `userData.door`), articulada na dobradiça (`pivot`) com o sinal e a abertura do modelo (`state.angle = sign*a*open`); a cola copia `door.a` da dobradiça todo quadro.
- Maçaneta: ponto LOCAL da folha (borda de trás, cintura, `door-handle` ainda não existe como âncora). Contato `rhand` opcional na fase `contact`; a mão acompanha o arco da porta (hand IK com `contactTargets`).
- Slots: `driver` (entrar; aproxima pela maçaneta, a 0,5 m, postura inclinada), `driver_exit` (sair; ponto da âncora `entry-driver`/lado esquerdo), `passenger` (existe no núcleo, o jogo ainda não o oferece ao jogador). Moto: monta e desce pelo lado esquerdo, sem porta e sem contato.
- Comportamentos `vehicle_in` (contact = abrir [+ puxar o motorista]; action = pelve do em-pé até o banco com o carro vivo, corpo gira para a frente, porta fecha em u>0,7) e `vehicle_out`. Os clipes do GTA SA são os de antes
  (`car_open_lhs`, `CAR_pullout_LHS`, `CAR_getin_LHS`, `CAR_getout_LHS`, `BIKE*`), com o tempo preso à fase (`fit`).
- O corpo acompanha o carro em coordenadas locais (rígido), então carro rolando devagar (< 1,2 m/s) não atrapalha; mão <2 cm de erro no núcleo (IK de 2 ossos) com o carro a 0,8 m/s girando.
- Porta solta/destruída ou modelo sem peça: sem frame, sem contato, sem animação de abrir: entra direto (`door.gone` ou `man.door` ausente). Peça que se solta no meio da entrada: a mão larga (off=`approach`) e a entrada segue.
- Roubo: motorista da IA = `jack`; depois de abrir a porta toca `CAR_pullout_LHS` e o evento `carjack` chama `aiCarjacked(c)`; dali em diante a sessão ignora interrupções (sem volta). Porta trancada aleatória (`CAR_doorlocked_LHS`) e o roubo de volta (`startJackedOut`, 'jacked') ficam como estavam.
- Ocupado/trancado/em movimento: `claimedBy.carSeq` -> toast "Ocupado"; `c.locked` -> "Trancado" (`require locked max 0`); carro a mais de 3 m/s não começa ("Carro em movimento").

## Interrupções e estado seguro (`makeInterrupt`)

- `vmove`: carro passa de 1,2 m/s durante a entrada (sair com o carro andando vale; acelerar +2 m/s durante a saída cancela). `vhit`: pancada (salto de velocidade >= 1,5 m/s numa amostra ou aceleração média >= 22 m/s² em 50 ms). Ambos são HARD.
- Resultado em `session.outcome`: entrando, antes da metade da ação = `outside` (fica de pé, carro e motorista restaurados por `revertEnter`, porta fecha, tropeço do Balance se foi pancada) e depois = `inside` (já sentado: `finishEnter`).
  Saindo: antes da metade volta ao banco (`player.car = c`, sem evento de saída), depois fica fora (tropeço se foi pancada).

## Ocupantes: inércia, mãos e pés

- `SeatInertia`: tronco e cabeça são molas de 2ª ordem em torno da pelve (ganho 0,02 rad por m/s², w=9, cabeça mais lenta), passo interno de 1/240 s (igual a 30/60/144 fps). Limites da cabine em `limitsFor`:
  para a frente até o volante (0,30 m), para trás no encosto (8°), para os lados até a porta/parede. Sob 1 g o tronco inclina ~11°; sob 3-10 g trava no limite; teste confirma a cabeça sempre dentro da caixa da cabine.
- A cola lê a aceleração do carro (`c._vi`, de `physics.vx/vz`, filtrada) e roda a inércia em `animateSeatedActor` (jogador e motoristas NPC) e nos passageiros; aplica a rotação nos ossos `spine/spine1/neck/head` (desfeita a cada quadro).
- Mãos no volante: `applySeatIk` já seguia o volante com o esterço; agora modelo com volante marcado e sem âncoras de mão ganha mãos derivadas (9 e 3 horas do aro). Pés: o pé direito afunda no acelerador e vai ao freio (`c._vi.thr/brk`).
- Passageiro NPC: pelve no banco marcado, inércia, pés espelhados dos pedais do motorista e mãos nas coxas (`applyPassengerIk`), só com âncoras de pé marcadas.

## Capotamento e ejeção

- `occupantMode(p)` usa `physics.state/upDot/flipRest`: rolando = preso (F: "Preso! Espere o carro parar"); parado de lado/invertido e < 0,3 m/s por 1 s (`CRAWL_DELAY`), ou F nesse estado, o ocupante sai pelo lado que ficou para cima como ragdoll
  (o mesmo `playerThrown` da moto, com `spawn`, sem velocidade) e levanta.
- Batida sem cinto (`physicsCrash` embrulhado) com dv >= `EJECT_DV` (20 m/s) lança o jogador para fora (ragdoll com a velocidade do carro, dano pelo dv; >= 24 m/s mata em 70%). Cinto: `c.cabin.seatbelt` ou `player.belt` (não existe ainda).

## Limitações

- O ragdoll de saída do capotado nasce em pé ao lado da porta (sem girar a pose de sentado de cabeça para baixo); não há clipe de rastejar.
- A mão no jogo erra até ~20 cm no instante em que o contato firma (o personagem não curva a coluna; mediana 1 cm). O erro < 2 cm é do núcleo.
- Passageiros e motoristas NPC não são ejetados nem saem rastejando (só inércia). O jogador não entra como passageiro. Tombar com porta do lado de baixo não escolhe outra porta no `thrown`.
- Entrar em carro andando (> 3 m/s) agora é recusado; antes o jogador "perseguia" a porta.
- A maçaneta é estimada pela geometria da porta (`len`); modelos com porta muito diferente podem precisar de uma âncora `door-handle`.
- `test-economy.js` falha por conta própria (`Cannot read properties of undefined (reading 'id')`), com ou sem a 3B.

## Critérios de aceite 3B

1. `npm run test:vehicle-interactions` passa (slots/porta/maçaneta, mão < 2 cm com carro andando devagar, cancelamento por movimento e pancada, porta solta, roubo, cabine a 1 g, capotamento, FPS 30/60/144).
2. No jogo: F entra/sai de carro, ônibus e moto pelos slots; porta real abre pela mão; carro que anda/bate cancela com estado seguro; carro capotado com ocupante o prende e depois o solta; roubo mantém o comportamento.
3. Sem regressão: `test:interactions`, `test:physics`, `test:bike`, `test:locomotion`, `test:ik`, `test:phys-rig`, `test:balance`, `test:interface`, `test:editor`, `test-vehicle-interact`, `test-vehicle-traffic`.
