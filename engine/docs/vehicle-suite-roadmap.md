# Vehicle Suite — roteiro de implementação

Fonte: `vehicle_suite.html` (v1.0, 02/12/2026). Complementa `plano-editor-veiculos.md` (o "dano por componente" de lá fica na fase 8).
Caminhos do jogo (`js/`, `data/`, `tools/`, `assets/`) são relativos a `projects/neon-coast/`.

## O que já existe (reutilizar, não recriar)

| Área | Hoje | Falta |
|---|---|---|
| Inspetor (`engine/editor/vehicle-inspector.js`) | Visor 3D, vistas, LOD, lista de peças, gizmo W/E/R, desfazer só nos reparos, pivô da porta, mapeamento de pontos, eixos de tração/esterço, pinturas, "Testar veículo" | Biblioteca, CRUD, importação, handling, diagnóstico na UI, rascunho/publicação |
| Dados | `data/vehicle-{repairs,drivetrains,import-variants,appearance-families}.json`, `data/vehicle-mappings/`; catálogo `assets/catalog.json` (gerado por `tools/catalog.js`, fora do git) | Definição única versionada, variante por diferença, IDs estáveis de peça (hoje são faixas de vértices, sem hash de geometria) |
| API (`engine/app/engine-api.js`) | Rotas `vehicle-mapping`, `vehicle-parts`, `save-vehicle-*` com validação, backup e escrita atômica | Camada de comandos, dry-run, revisão, histórico |
| Ferramentas (`engine/tools/`) | `convert-dff.js`, `convert-vehicle-variant.js`, `vehicle-parts.js`, `diagnose-vehicles.js` (rodas e pivô) | Importar pela UI; GLB para veículo (o GLTFLoader hoje serve objetos) |
| Física (`js/entities/car-physics-core.js`) | Solver próprio, SI, passo fixo 1/120, roda em Node; perfil por carro (handling SA), modos GTA IV/NEON (F7), tração F/R/AWD, motos à parte | Overrides por veículo, interpolação visual; sem curva de torque, diferencial, cambagem/caster, barra estabilizadora, pneu por roda |
| Runtime | `vehicle-models.js` (carga, reparos, LOD), `damage.js`, `occupants.js`, `gameplay/vehicle-anim.js`, `gameplay/sfx.js` (perfis de som), `economy.js` (carro pessoal), `?test=...&car=` | Assentos/portas/câmeras editáveis, persistir configuração |
| Colisão | Círculos no plano (`hl`, `cr` em `applyVehDims`) | Colliders 3D não existem no jogo |
| Testes | `tools/test-car-physics.js` (só imprime tabela, não reprova), `engine/tools/test-vehicle-inspector-renderer.js` | Asserções, cenários reproduzíveis |

## Regras para toda fase

- Scripts clássicos, Three r128, sem framework. Script novo do editor entra em `engine/editor/boot.js`; do jogo, em `index.html` sem reordenar, e não pode quebrar com `NEON_EDITOR`.
- Não editar `maps/world.json`. Não mexer em `anim-*`, esqueleto, retarget. Interface do jogo (HUD/menus) é do ChatGPT.
- Veículo sem definição deve se comportar exatamente como hoje.
- Nada de botão sem efeito real. Toda escrita passa pelos comandos (UI e IA usam o mesmo caminho).
- Fases em sequência, um agente por vez, um commit por fase.
- **Regressão padrão (R):** `npm run test:editor`, `npm run test:physics`, `npm run test:physics-world`, teste do inspetor (`npm run test:editor -- --script engine/tools/test-vehicle-inspector-renderer.js`), `node engine/tools/test-anim-*.js` (um a um).

## Fases (esforço = agente Sonnet)

### Fase 0 — Auditoria e linha de base · médio
A auditoria é a tabela acima. Falta: trabalho atual commitado (decisão 1); resultado de referência da física.
- Arquivos: `tools/test-car-physics.js` (modo `--baseline` / `--check` com tolerâncias), `tools/physics-baseline.json`.
- Pronto/testes: `--check` passa sem mudanças e falha se um parâmetro for alterado; R registrada (falhas preexistentes anotadas).

### Fase 1A — Vehicle Core, schema e comandos (P0, sem UI) · alto
- Schema v1: `id, base, displayName, manufacturer, description, vehicleType, status(draft|ready), enabled, favorite, model{asset,hash}, wheels, anchors, colliders, handling, parts, slots, gameplay`. Unidades SI, eixos documentados; `parts/slots/base` já previstos. Dados em `data/vehicles/<id>.json`; só diferenças.
- Comandos: `vehicle.list/inspect/create/clone/update/remove/validate`, `history.undo/redo`; dry-run, diff, revisão esperada, backup. Remover exige checagem de referências (mapa, tráfego, variantes, carreira) e vai para lixeira.
- Arquivos: novos `engine/tools/vehicle-core.js`, `engine/app/vehicle-api.js`, `engine/tools/vehicle-cli.js`, `test-vehicle-core.js`; registrar rotas em `engine-api.js`.
- Pronto: criar/clonar/editar/desfazer pela CLI e pela API; legados (repairs, drivetrains, mappings) aparecem no `inspect` sem serem apagados; valores não finitos, ID duplicado e ciclo de `base` são recusados. Testes: novo + R.

### Fase 1B — Runtime lê definições e variantes (P0) · alto
- `loadVehicleType(id)` resolve definição → `base` → manifesto; precedência base → variante → peças → overrides. Instâncias não compartilham estado mutável. `enabled`/tráfego respeitados.
- Arquivos: `js/entities/vehicle-models.js`, `traffic-assets.js`, `world/placements.js`, `engine-api.js` (lista de modelos); índice `data/vehicles/index.json` mantido pelo core.
- Pronto: variante criada por comando aparece no editor, dá spawn no teste, e volta igual após reiniciar; o original não muda. Testes: resolução em Node, `npm run build` inclui os dados, R.

### Fase 1C — Registry na interface (P0) · médio
- Biblioteca com miniatura 3D (cache), busca, filtros, favoritos, templates, criar/duplicar/editar/ativar/remover, spawn imediato.
- Arquivos: novo `engine/editor/vehicle-registry.js`; `ui.js`, `boot.js`, `editor.css`; teste renderer próprio.
- Pronto: ciclo criar → duplicar → renomear → testar → remover sem editar código; remoção referenciada é bloqueada com a lista. Testes: renderer + R.

### Fase 2A — Casca do Vehicle Studio (P0) · alto
- Dividir o inspetor (hoje um arquivo de ~44 KB) em módulos: barra (salvar, desfazer, testar, Basic/Advanced), biblioteca/hierarquia (árvore padronizada da spec), visor, inspector com unidades/limites/reset, rodapé de console. Seleção sincronizada; histórico único via comandos.
- Arquivos: `vehicle-studio.js`, `vehicle-viewport.js`, `vehicle-panels.js`; reduzir `vehicle-inspector.js`; `boot.js`, `editor.css`, teste renderer.
- Pronto: nenhuma função atual se perde (reparo, mapeamento, eixos, pinturas, baú, teste). Testes: renderer adaptado + R.

### Fase 2B — Importação e Smart Vehicle Setup (P0) · alto
- Importar GLB/glTF e DFF pela UI para o formato atual (`body/door/wheel*.bin` + `model.json`); sugerir rodas, porta, eixos, escala e orientação por nome/posição, com confiança e prévia; ajuste manual. Guardar origem, hash e mapa de peças; reimportar preservando o compatível e listando o ambíguo.
- Arquivos: `engine/tools/vehicle-import.js` (novo), `convert-dff.js` (sem mudar a saída atual), `vehicle-parts.js`, `vehicle-api.js`, `engine/editor/vehicle-import-ui.js`.
- Pronto: um GLB com rodas separadas vira rascunho, dirige no teste e sobrevive a reimportação com peça renomeada. Testes: fixture GLB pequena gerada no teste + R.

### Fase 2C — Model Workshop (P0) · alto
- Isolar/ocultar/wireframe/transparência/ortográficas, medir, snap, simetria; renomear, agrupar e reclassificar peças; pivôs (porta, rodas, volante); âncoras (assentos, câmeras, luzes, escape); colisão = círculos `hl/cr` desenhados e editáveis; identificar/substituir material (inclusive vidro). Edição não destrutiva.
- Arquivos: `engine/editor/vehicle-workshop.js`, módulos de 2A, `vehicle-core.js`, `vehicle-models.js`, `car-physics.js`.
- Pronto: corrigir roda, pivô e colisão de um modelo com defeito (ex.: Paradiso G7, Sedã PMERJ), salvar, reabrir e ver o efeito no jogo. Testes: core + renderer + R.

### Fase 3A — Handling por definição (P0) · alto
- `car-physics-core.js` publica a lista de parâmetros com efeito real (unidade, limites, origem, classe hot/rebuild/respawn): massa, inércia, CG, força/potência, máxima, marchas (som/pausas), tração, freio e distribuição, freio de mão, esterço, aderência, mola/amortecimento/curso, arrasto, estabilidade, TC. Overrides aplicados **depois** de `configFor`/modo IV. Raio de roda coerente com o visual.
- Arquivos: `car-physics-core.js`, `car-physics.js`, `vehicle-models.js`, `vehicle-core.js`, `tools/test-car-physics.js`.
- Pronto: sem override, `--check` idêntico; cada parâmetro listado muda uma métrica medida. Testes: um por parâmetro + R.

### Fase 3B — Editor de Physics & Handling (P0) · médio
- Abas por sistema, valor efetivo/origem/reset, perfis (Arcade, Simcade, Drift, Off-road, Heavy; "Simulation" só se mudar algo real), CG/eixos/rodas/suspensão no visor.
- Arquivos: `engine/editor/vehicle-handling-panel.js`, studio, `boot.js`, `editor.css`.
- Pronto: ajustar, salvar, testar e comparar com o original. Testes: renderer + R.

### Fase 3C — Edição ao vivo (P0) · alto
- Pausar e aplicar na janela de teste em fronteira de passo, sem publicar; preservar ou reiniciar estado conforme a classe.
- Arquivos: `engine/app/main.js`, `vehicle-api.js`, novo `js/gameplay/vehicle-live.js` (só ativo em `?test`), `index.html`.
- Pronto: mudar massa/freio com o carro andando; fechar sem salvar não altera a definição. Testes: automatizado do canal + R.

### Fase 4A — Diagnóstico (P0) · médio
- Validador estrutural, físico, dados, assets e referências; severidade; lote; focar componente; correções automáticas com diff, confirmação e desfazer; erro crítico bloqueia "ready".
- Arquivos: `engine/tools/vehicle-validate.js` (absorve `diagnose-vehicles.js`), `vehicle-api.js` (`validate/fix`), `engine/editor/vehicle-diagnostics.js`.
- Pronto: reproduz as falhas do plano antigo; roda no catálogo inteiro sem travar. Testes: casos quebrados sintéticos + R.

### Fase 4B — Bancada de testes sem janela (P0) · médio
- Cenários fixos (aceleração, frenagem, skidpad, rampas/lombadas, terra/areia/lama) com estado inicial, versão e resultado em JSON; `vehicle.test/compare`.
- Arquivos: `engine/tools/vehicle-bench.js`, cenários em `data/vehicle-tests.json`, `vehicle-api.js`.
- Pronto: duas execuções iguais dão o mesmo resultado; comparar dois setups. Testes: determinismo + R.

### Fase 4C — Pista no jogo e telemetria (P0, fecha a 1ª entrega) · alto
- Pista de testes gerada por código só no modo teste (sem tocar no mapa), incluindo circuito urbano na cidade existente; telemetria no rodapé (velocidade, RPM, marcha, slip, compressão, forças, inputs, ms de física), gravar/exportar/comparar.
- Arquivos: `js/world/test-track.js`, `js/gameplay/vehicle-telemetry.js`, `placements.js`, `index.html`, `engine/editor/vehicle-testlab.js`, `vehicle-api.js` (`spawn/telemetry`).
- Pronto: fatia completa importar → editar → validar → salvar → spawn → dirigir → testar → reabrir, e os 11 itens do checklist da spec conferidos um a um. Testes: roteiro automatizado da fatia + R.

### Fase 5A — Slots, peças, rodas e aparência · alto
- Registro de peças (ID, asset, slot, compatibilidade, dependências, massa, modificadores), `part.install/remove`; primeiro jogo de rodas; pintura/acabamento/vidros/emissivos com materiais compartilhados. Referência: `br_vincent`.
- Arquivos: `engine/tools/vehicle-parts-registry.js`, `data/vehicle-parts/`, `vehicle-models.js`, `vehicle-core.js`, `engine/editor/vehicle-parts-panel.js`.
- Pronto: roda maior muda visual, raio físico e massa; incompatível é recusada; interferência vira aviso. Testes: compatibilidade, ciclos + R.

### Fase 5B — Peças de carroceria e variantes · alto
- Para-choques, aerofólio, capô; `variant.create`; herança com diff visível; liveries. Mesmos arquivos de 5A.
- Pronto: base alterada propaga; override da variante permanece. Testes + R.

### Fase 5C — Registry P1 · médio
- Importação em lote, comparação lado a lado, histórico, assets não usados (só lista; apagar é manual).

### Fase 6A — Interações com o personagem · alto
- Assentos, entradas, dobradiças, volante, câmeras e IK vindos da definição; estados com cancelamento seguro e eventos `OnVehicleEntered/Exited/DoorOpened/EngineStarted`.
- Arquivos: `occupants.js`, `gameplay/vehicle-anim.js`, `core/camera.js`, workshop. Integrar com a animação existente sem alterar o editor de animações.
- Pronto: entrar/sair/roubar iguais ou melhores em sedã, ônibus e moto. Testes: `tools/test-anims-game.js` + R.

### Fase 6B — Áudio por veículo · médio
- Escolher/ajustar o perfil de `sfx.js` na definição (motor, escape, pneus, portas, buzina), com prévia.
- Arquivos: `gameplay/sfx.js`, `vehicle-core.js`, painel de áudio. Pronto: troca audível; sem pasta de áudio continua funcionando.

### Fase 7A — Trânsito e spawn · médio
- Perfis (região, peso, horário), interface única de comandos para NPC/jogador/teste. Arquivos: `traffic-assets.js`, `gameplay/update.js`, `data/vehicle-traffic.json`.

### Fase 7B — Persistência · médio
- Salvar posição, aparência, peças e dano do carro do jogador na carreira, com migração. Arquivos: `economy.js`, `electron/career-storage.js`; teste de economia.

### Fase 7C — Simulation LOD e desempenho · alto
- Medir primeiro (`tools/perf-profile.js`); sleep, atualização reduzida com histerese, pooling. Pronto: ganho medido sem regressão de comportamento.

### Fase 8 — Avançado (só planejar quando 1–7 estiverem em uso)
Dano por componente, sujeira/desgaste, servidor MCP sobre os comandos, curva de torque e diferencial, motos no Studio, elétricos.

## Checklist da 1ª entrega → fase
Importar 2B · CRUD 1A/1C · selecionar componentes 2A · pivôs/escala/colisão 2C · tração/massa/motor/suspensão/rodas 3A/3B · pista 4C · edição ao vivo 3C · salvar/restaurar 1B · validar 4A · API para IA 1A · não quebrar: R.

## Inviável ou adiado
- Dividir malha fundida em peças perfeitas; editar topologia/normais/vértices; separar por ilhas ou seleção (fazer no Blender e reimportar).
- Colliders 3D e filtros: o jogo colide com círculos no plano. Trocar isso é projeto à parte.
- Cambagem, caster, convergência, barra estabilizadora, LSD/bloqueado, curvas de slip por pneu, ABS configurável, 4WD distinto de AWD: o solver não tem. Não expor.
- Superfícies "grama" e "molhado": o jogo hoje distingue asfalto, terra, areia e lama.
- Soft-body, embarcações, aeronaves, oficina de tuning dentro do jogo, vários agentes especializados em paralelo.
- Jolt/PhysX: não recomendado; o solver atual é testável e já calibrado.

## Decisões só do dono
1. Commitar o trabalho pendente (editor de veículos, animação, `world.json`) antes da fase 0? Há muita alteração não commitada nos mesmos arquivos.
2. Manter o solver próprio (recomendado) em vez de Jolt/PhysX?
3. Ajustes de handling valem iguais nos modos GTA IV e NEON (recomendado: sim, valor absoluto) ou um conjunto por modo?
4. Curva de torque/diferencial reais mudam a sensação de todos os carros: quer mais adiante ou nunca?
5. Formatos de importação da 1ª entrega: só GLB/glTF e DFF (recomendado)?
6. Veículo "ready" entra sozinho no trânsito ou só quando marcado (recomendado: marcado)?
7. Remover veículo: só lixeira (recomendado) ou apagar assets?
8. Modelos importados ficam em `assets/` (fora do git): qual o backup?
9. Ordem: seguir a spec (recomendada aqui; a fatia vertical só fecha na 4C) ou antecipar handling (fase 3) sobre os carros já existentes, antes da importação?
