# Character Dynamics — fase 2A: rig físico + músculos virtuais

Código: `projects/neon-coast/js/entities/phys-rig.js` (núcleo puro, testável em Node) e `js/entities/ragdoll.js` (cola com o jogo).
Testes: `npm run test:phys-rig` (`tools/test-phys-rig.js`). Auditoria e plano geral: `character-dynamics-auditoria.md`.

## O que é

Um boneco físico de 14 corpos rígidos e 13 juntas por personagem, usado só quando o personagem precisa de física (atropelado, ejetado da moto, derrubado).
Fora disso o personagem continua 100% animado (modo `animated`, custo zero). Sem balanceamento ativo ainda (fase 2B): o modo `active` sem `support` cai.

- Corpos: pelve, abdômen, peito, cabeça, braço/antebraço (x2), coxa/canela/pé (x2). Massas pela tabela antropométrica Winter/Dempster (soma 100%), forma por corpo
  (caixa nos três do tronco, cápsula nos membros e na cabeça), tensor de inércia completo por forma, orientação por quaternion. A orientação do corpo é a do osso no mundo.
- Passo fixo de 1/120 s com acumulador (no máximo `maxSteps` por quadro), pose visual interpolada: 30, 60 e 144 fps dão o mesmo resultado.
- Solver de impulsos sequenciais (8 iterações): contatos, `support`, depois por junta músculo, limites e junta de ponto; depois da integração uma projeção de posição
  (âncoras e limites angulares). Músculos como restrições macias (estáveis em qualquer rigidez).
- Juntas: esfera com cone elíptico + twist (ombro, quadril, pescoço, tronco, tornozelo) e dobradiça (joelho, cotovelo). A pose de referência dos limites é canônica
  (membros esticados), não a do momento da criação.
- Músculos: PD por junta que segue a rotação relativa pai->filho da pose alvo, com torque máximo por região; perfis em `PhysRig.PROFILES`
  (`default`, `strong`, `weak`, `stunned`, `limp`). `support` = mola virtual da pelve na pose alvo (suspensão).
- Colisão: chão por `ground(x,z)` injetada (plano local por corpo, atrito de Coulomb, restituição baixa), cápsulas de carros (`setColliders`). Sem colisão entre corpos do
  mesmo rig e sem termo giroscópico.

## Contrato

```js
const rig = PhysRig.create(skeletonMap, opts);   // skeletonMap: { bones:{nome:{p,q}}, axes:{side,up,fwd}, soleR }  (PhysRig.skeletonFromActor(ator) monta do ator THREE)
                                                 // opts: { mass=75, profile, ground:(x,z)=>y, iterations=8, friction, restitution, gravity }
rig.setMode(mode, blend)      // 'animated' | 'partial' | 'active' | 'passive' | 'recovery'; blend: partial = peso(s) por região, recovery = duração em s
rig.setTargetPose(bones, dt)  // pose da animação no mundo ({nome:{p,q}}); dt = tempo entre duas chamadas (velocidade por osso = diferença das poses)
rig.step(dt)                  // avança (acumulador); devolve nº de passos de 1/120 s
rig.applyImpulse(corpo, impulso, ponto)   // N*s; acorda o rig
rig.com()                     // { p, v } do centro de massa     rig.momentum()  // { linear, angular (em torno do COM) }
rig.contacts()                // [{ body, point, normal, force, kind:'ground'|'collider' }]
rig.writePose(bones, peso)    // escreve a pose física (interpolada) em `bones`; peso 0 = anim, 1 = física
rig.state                     // { mode, asleep, done, contacts, penetration, visual, simTime }
PhysRig.PROFILES              // perfis de músculo
// extras: rig.inherit({v,w,about}), rig.translate(d), rig.bounce(n,e), rig.setColliders(lista), rig.setSupport(0..1), rig.setProfile(p), rig.jointAngles(j), rig.energy()
// cola THREE: PhysRig.skeletonFromActor(a), PhysRig.readPose(a, out), PhysRig.applyPose(a, pose, rig)  (só os ossos dos corpos mudam; o resto segue a animação local)
```

## Modos e autoridade (quem manda na pose de cada osso)

| modo | autoridade | uso |
|---|---|---|
| `animated` | a animação; os corpos só seguem a pose (cinemático) e medem v/w por diferença | normal |
| `partial` | por região (pelve, pernas, tronco, cabeça, braços): região com peso físico p>0 reage ao impacto e volta (músculo 1-0,65p); p=0 é cinemática. Padrão: tronco, cabeça e braços | reação a tiro/empurrão (fase 2C) |
| `active` | a física, com os PD seguindo a animação com força total (+ `support`) | fase 2B (equilíbrio) |
| `passive` | só a física (PD ~0, só amortecimento articular): ragdoll; adormece em repouso | atropelado, ejetado, derrubado |
| `recovery` | PD e `support` sobem em metade do tempo; a pose visual vai de física para animação com peso 1-smoothstep(t/dur); no fim vira `animated` e `state.done = true` | levantar |

A troca de modo nunca zera velocidades: ao sair de `animated` cada corpo segue com a velocidade medida nas poses anteriores; `inherit({v,w})` soma o movimento do corpo
ou do veículo (momento linear e angular) a todos.

## Integração no jogo (ragdoll.js)

- Atropelamento, explosão e atordoamento de pedestres (`knock` em npcs.js), piloto NPC ejetado (`npcRiderEject`, nasce na pose sentada do piloto) e jogador derrubado
  da moto (`trans 'thrown'`, `updatePlayerThrown`) viram ragdoll passivo com as velocidades herdadas (osso a osso + corpo/veículo + rotação de tombo).
- Mundo: chão `carGroundHeight`, paredes por `pushOut` na pelve (`translate` + `bounce`), carros como cápsulas verticais (`carCircles`) com a velocidade do carro;
  rig adormecido acorda se um carro em movimento passa perto.
- Levantar: pela orientação do tronco escolhe `getup` (de costas) ou `getup_front` (de bruços), `matchLying` (ped-ai.js) alinha o clipe deitado ao corpo físico e o
  modo `recovery` (0,5 s) mistura física -> animação, reaproveitando os clipes de antes. Morto parado: pose congelada nos ossos, rig solto.
- Orçamento: `Ragdoll.MAX` = 6 rigs acordados, `Ragdoll.MAX_TOTAL` = 24 vivos, `Ragdoll.LOD` = 45 m da câmera. Fora disso o chamador usa o `knock` antigo (clipes `KO_skid`),
  sem erro. Rig parado adormece (custo ~0).
- Custo medido (`npm run test:phys-rig`, Node): ~0,1 ms por passo de 1/120 s, ~0,2 ms por rig por quadro a 60 fps; 6 rigs acordados ~1,3 ms por quadro.

## Testes

`tools/test-phys-rig.js`: energia não explode (500 passos, 20 sementes); limites das juntas durante um tombo violento; ragdoll cai, repousa e adormece sem atravessar o
chão (plano e rampa); atrito; momento linear Animated->Passive (erro < 5%) e velocidade por osso; PD em pé com gravidade (< 5° por junta e por osso, pés excluídos pelo
contato); independência de FPS (30/60/144); modos partial/recovery; cápsula de carro; cola THREE; custo por rig.

## Limitações conhecidas

- Sem colisão entre os corpos do mesmo rig (ex.: braço atravessa o tronco) e sem termo giroscópico.
- Violação transitória de limite sob impulsos extremos: até ~20° (ombro/quadril em tombo violento); o teste exige < 26°.
- Momento angular em torno do COM deriva até ~28% em 0,4 s quando um membro bate no limite da junta (a projeção de posição não conserva momento); o linear fica em ~2%.
- Rampa: pé afunda até ~5 cm no impacto e ~2 cm em repouso (chão por plano local por corpo).
- A velocidade inicial de cada osso vem de apenas duas poses (1/60 s); o `active` sem `support` cai (equilíbrio é da fase 2B); não há colisor de cenário (paredes só na pelve).
- Jogador morto pela queda de moto não vira ragdoll (o código de morte existente assume).

# Fase 2B: equilíbrio dinâmico e reações (`js/entities/balance.js`)

Núcleo puro (Node) + cola com o rig + cola com o jogo. Teste: `npm run test:balance` (`tools/test-balance.js`).

- **Critério físico, não ângulo:** pêndulo invertido linear. XCoM `ξ = c + v/ω0`, `ω0 = √(g/h)`; base de apoio = envoltória convexa dos pés em contato (reduzida por `ankleK`). ξ dentro da base: o tornozelo segura; fora: apoio com a mão > passo(s) > passo desesperado > queda.
- **Máquina de estados com prioridade** (só sobe): `stand < absorb < step < support < fall < impact < ground < recover`. `absorb`: empurrão pequeno, tronco/braços cedem em Partial (rigidez reduzida) e voltam. `step`: o pé e o ponto saem do capture point (até 3 passos, alcance da perna, sem cruzar o outro pé), executados por IK de pose (`stancePose`). `support`: mão na parede/carro (a base é estendida pela força da mão). `fall`: Active, braços de proteção e cabeça encolhida; `impact`: Passive; daí `ragdoll.js` cuida do chão e do levantar (frente/costas pela orientação da PELVE).
- **Passo fixo 1/120 s** com acumulador: 30/60/144 fps dão o mesmo resultado. Custo ~0,2 ms por personagem em reação (controlador sozinho ~17 µs).
- **Calibração (corpo de 72 kg):** empurrão frontal ≤ 0,4 m/s absorvido sem passo; 0,6 a 2,0 m/s dá 1–2 passos; ≥ 2,5 m/s cai. Lateral: cai a partir de ~1,4 m/s sem parede.
- **Gatilhos no jogo** (cada um chama `Balance.*`, dano continua só onde já era): carro/moto ≤ ~4 m/s em pedestre (`npcCarHits`), jogador correndo contra pedestre (`moveNpc`), borda da explosão (`damage.js`), tiro não letal (`npcShot(n, dmg, hit)`: reação Partial localizada, sem impulso/dano duplicado), soco no jogador (`ped-ai.js`), aterrissagem forte (|vy| ≥ 10) e ladeira íngreme (`update.js`). Acima desses limites o ragdoll é o de antes. Personagem rápido recebe só reação do tronco + velocidade extra.
- **NPC:** fase `stumble` com `n.bal`; **jogador:** `player.trans.kind = 'balance'` (despachado em `updateVehicleTransition`); ao cair vira `'thrown'` (ragdoll existente). O input volta assim que `settled`.
- `phys-rig.js`: limites das juntas agora por projeção em várias passadas + conservação do momento angular do par; os testes exigem violação ≤ 0,2 rad e deriva do momento angular ≤ 15%.
