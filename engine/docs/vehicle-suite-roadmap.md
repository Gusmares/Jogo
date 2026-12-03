# Vehicle Suite — roteiro de implementação

Fonte: `vehicle_suite.html` (v1.0, 02/12/2026). Complementa `plano-editor-veiculos.md` (o "dano por componente" de lá fica na fase 8).
Caminhos do jogo (`js/`, `data/`, `tools/`, `assets/`) são relativos a `projects/neon-coast/`.

## O que já existe (reutilizar, não recriar)

| Área | Hoje | Falta |
|---|---|---|
| Studio (`engine/editor/vehicle-{studio,viewport,panels,inspector}.js`) | Árvore, visor 3D, vistas, LOD, gizmo W/E/R, rodas, porta e peças, pontos, eixos de tração/esterço, pinturas, console, desfazer único, "Testar veículo"; biblioteca em `vehicle-registry.js` | Importação, handling, diagnóstico na UI |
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
- **Regressão padrão (R):** `npm run test:editor`, `npm run test:physics`, `node projects/neon-coast/tools/test-car-physics.js --check` e `--params`, `node engine/tools/test-vehicle-core.js`, `node engine/tools/test-vehicle-runtime.js`, `node engine/tools/test-vehicle-live.js`, `node engine/tools/test-vehicle-import.js`, `node engine/tools/test-vehicle-validate.js`, `node engine/tools/test-vehicle-bench.js`, `node engine/tools/test-vehicle-track.js`, `node engine/tools/test-vehicle-parts.js`, `node engine/tools/test-vehicle-registry.js` (biblioteca, gravação pelo Studio e importação, em cópia temporária do projeto), `npx --no-install electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-car-world.js` (e do mesmo modo `test-vehicle-interact.js`, `test-vehicle-traffic.js` e `test-vehicle-lod.js`), `npx --no-install electron projects/neon-coast/tools/test-economy.js`, e com `npm run test:editor -- --script <arquivo>`: `engine/tools/test-vehicle-inspector-renderer.js` e cada `engine/tools/test-anim-*.js`.

## Fases (esforço = agente Sonnet)

### Fase 0 — Auditoria e linha de base · médio · CONCLUÍDA (03/12/2026)
A auditoria é a tabela acima. Falta: trabalho atual commitado (decisão 1); resultado de referência da física.
- Arquivos: `tools/test-car-physics.js` (modo `--baseline` / `--check` com tolerâncias), `tools/physics-baseline.json`.
- Pronto/testes: `--check` passa sem mudanças e falha se um parâmetro for alterado; R registrada (falhas preexistentes anotadas).
- Linha de base: 20 veículos de referência x modos gta4 e neon (config efetiva + métricas + hash do `model.json` e da tabela IV). Depende de `assets/` local. Só regravar com `--baseline` quando a mudança de comportamento for intencional.
- R em 03/12/2026: editor, inspetor, 9 testes de animação, `test:physics` e `--check` passam.
- Falhas preexistentes: `test:physics-world` não testa nada (`--physics-selftest` não existe em `electron/main.js`; só abre o jogo); `test-car-world.js` via `run-game-script.js` falha com "Cannot destructure property 'man' of 'type' as it is undefined".

### Fase 1A — Vehicle Core, schema e comandos (P0, sem UI) · alto · CONCLUÍDA (03/12/2026)
- Schema v1: `id, base, displayName, manufacturer, description, vehicleType, status(draft|ready), enabled, favorite, model{asset,hash}, wheels, anchors, colliders, handling, parts, slots, gameplay`. Unidades SI, eixos documentados; `parts/slots/base` já previstos. Dados em `data/vehicles/<id>.json`; só diferenças.
- Comandos: `vehicle.list/inspect/create/clone/update/remove/validate`, `history.undo/redo`; dry-run, diff, revisão esperada, backup. Remover exige checagem de referências (mapa, tráfego, variantes, carreira) e vai para lixeira.
- Arquivos: novos `engine/tools/vehicle-core.js`, `engine/app/vehicle-api.js`, `engine/tools/vehicle-cli.js`, `test-vehicle-core.js`; registrar rotas em `engine-api.js`.
- Pronto: criar/clonar/editar/desfazer pela CLI e pela API; legados (repairs, drivetrains, mappings) aparecem no `inspect` sem serem apagados; valores não finitos, ID duplicado e ciclo de `base` são recusados. Testes: novo + R.

Como ficou (contratos para as próximas fases):
- Schema documentado no topo de `vehicle-core.js`. Eixos: +Z frente, +Y cima, +X esquerda (motorista); metros, kg, graus. `colliders` = `{halfLength, radius}`; tração/esterço em `handling.drive/steer`.
- Arquivo guarda só diferenças. `id`, `base`, `status`, `enabled`, `favorite` e a marcação de trânsito não são herdados. Veículo antigo ganha definição ("overlay") só quando recebe `vehicle.update`.
- Comandos: `core.run(nome, args)`; API `GET vehicles`, `GET vehicle?id=`, `GET vehicle-history`, `POST vehicle-command {command,args}`; CLI `node engine/tools/vehicle-cli.js`. Escrita aceita `dryRun` e `expectedRevision`; `remove` exige `confirm`.
- Backup, lixeira e histórico (desfazer/refazer persistente) em `data/.backup/vehicles/`.
- Remoção bloqueada por mapa, trânsito, variantes, carreira do app desktop, código e dados. Overlay de modelo existente só é bloqueado por quem o usa como base.
- Fica para depois: o jogo ainda não lê as definições e não há `data/vehicles/index.json` (feito na 1B); nomes e limites de `handling` não são conferidos (3A); rotas antigas `save-vehicle-*` entraram no histórico na 2A; carreira salva no navegador (localStorage) não é verificável.

### Fase 1B — Runtime lê definições e variantes (P0) · alto · CONCLUÍDA (03/12/2026)
- `loadVehicleType(id)` resolve definição → `base` → manifesto; precedência base → variante → peças → overrides. Instâncias não compartilham estado mutável. `enabled`/tráfego respeitados.
- Arquivos: `js/entities/vehicle-models.js`, `traffic-assets.js`, `world/placements.js`, `engine-api.js` (lista de modelos); índice `data/vehicles/index.json` mantido pelo core.
- Pronto: variante criada por comando aparece no editor, dá spawn no teste, e volta igual após reiniciar; o original não muda. Testes: resolução em Node, `npm run build` inclui os dados, R.

Como ficou (contratos para as próximas fases):
- O core resolve a herança e reescreve `data/vehicles/index.json` a cada comando (e ao abrir o editor e no build); `vehicle.index` / `vehicle.reindex`. Arquivo editado à mão só vale depois disso.
- `js/entities/vehicle-defs.js` (puro, roda em Node) aplica o índice: model.json -> alinhamento -> reparos antigos do modelo -> definição. `man.assetId` / `c.assetId` = modelo por trás da variante (física, som, texturas e ajustes antigos seguem por ele).
- Com efeito no jogo: `displayName`, `model.asset`, `wheels` (largura em metros), `colliders`, `handling.drive/steer`, `enabled`, `gameplay.trafficEnabled/trafficWeight`.
- Sem efeito ainda (o `handling` entrou na 3A; `anchors` e `seatCount` na 6A): `parts/slots` (5A), `vehicleType` (o tipo continua o do modelo).
- Trânsito: veículo novo só circula marcado e com `status: ready`; `enabled: false` tira de trânsito, loja, geradores do mapa, polícia e emergência (`?test&car=` ainda cria).
- Editor: variantes aparecem na biblioteca; o inspetor lista só modelos. O conflito entre override de roda da definição e o que o inspetor salva foi resolvido na 2A. Variante criada por fora com o editor aberto aparece após recarregar.
- Conferido em cópia do projeto: variante criada pela CLI aparece no editor, nasce no `?test`, repete após reabrir, original intacto; o executável leva `data/vehicles`.

### Fase 1C — Registry na interface (P0) · médio · CONCLUÍDA (03/12/2026)
- Biblioteca com miniatura 3D (cache), busca, filtros, favoritos, templates, criar/duplicar/editar/ativar/remover, spawn imediato.
- Arquivos: novo `engine/editor/vehicle-registry.js`; `ui.js`, `boot.js`, `editor.css`; teste renderer próprio.
- Pronto: ciclo criar → duplicar → renomear → testar → remover sem editar código; remoção referenciada é bloqueada com a lista. Testes: renderer + R.

Como ficou (contratos para as próximas fases):
- O botão "Veículos" abre a biblioteca (`engine/editor/vehicle-registry.js`, `openVehicleRegistry(id)`); o inspetor abre por "Inspecionar modelo" (e continua nas propriedades do carro no mapa).
- Toda escrita usa `POST vehicle-command` com `expectedRevision`. Novo comando `vehicle.rename` (CLI `rename`): só veículos criados por definição, bloqueado por referências, um passo no desfazer.
- Modelos de partida: igual à base ou tração dianteira/traseira/integral (só campos com efeito real).
- Miniaturas geradas sob demanda e guardadas em memória (não em disco). "Testar" usa `edPlay`, que salva o mapa se houver alteração, como antes.
- Fica para depois: importar (2B), edição em lote e comparação (5C); desfazer da biblioteca é o histórico do core, separado do Ctrl+Z do mapa.

### Fase 2A — Casca do Vehicle Studio (P0) · alto · CONCLUÍDA (03/12/2026)
- Dividir o inspetor (hoje um arquivo de ~44 KB) em módulos: barra (salvar, desfazer, testar, Basic/Advanced), biblioteca/hierarquia (árvore padronizada da spec), visor, inspector com unidades/limites/reset, rodapé de console. Seleção sincronizada; histórico único via comandos.
- Arquivos: `vehicle-studio.js`, `vehicle-viewport.js`, `vehicle-panels.js`; reduzir `vehicle-inspector.js`; `boot.js`, `editor.css`, teste renderer.
- Pronto: nenhuma função atual se perde (reparo, mapeamento, eixos, pinturas, baú, teste). Testes: renderer adaptado + R.

Como ficou (contratos para as próximas fases):
- `vehicle-studio.js` (barra, carga, gravação, console), `vehicle-viewport.js` (visor, gizmo, clique), `vehicle-panels.js` (árvore e inspetor), `vehicle-inspector.js` (rascunho; `openVehicleInspector` continua sendo a entrada).
- Novo comando `vehicle.model-data` { id, repair?, drivetrain?, mapping?, wheels?, expectedRevision?, dryRun? } (CLI `model-data`): um passo no histórico do core, com backup em `data/.backup/vehicles/data/`. `inspect` devolve `dataRevision`. As rotas `save-vehicle-*` usam o mesmo comando.
- Override na definição do próprio veículo: o Studio mostra o valor que o jogo usa; roda alterada ou eixos gravados saem da definição (no mesmo passo). Variantes com ajuste próprio não mudam: o console avisa e oferece "Usar o do modelo".
- Desfazer/refazer: primeiro o rascunho (rodas, peças, eixos e pontos juntos); sem alterações pendentes, o histórico gravado, só passos do veículo aberto.
- Básico esconde rotação, escala, peças do modelo e peças da importação; os dados são os mesmos.
- Fica para depois: o Studio edita modelos (variante abre o modelo dela); "importar" entra na 2B; publicar continua na biblioteca; colisão, wireframe, isolamento e busca na árvore são 2C.

### Fase 2B — Importação e Smart Vehicle Setup (P0) · alto · CONCLUÍDA (03/12/2026)
- Importar GLB/glTF e DFF pela UI para o formato atual (`body/door/wheel*.bin` + `model.json`); sugerir rodas, porta, eixos, escala e orientação por nome/posição, com confiança e prévia; ajuste manual. Guardar origem, hash e mapa de peças; reimportar preservando o compatível e listando o ambíguo.
- Arquivos: `engine/tools/vehicle-import.js` (novo), `convert-dff.js` (sem mudar a saída atual), `vehicle-parts.js`, `vehicle-api.js`, `engine/editor/vehicle-import-ui.js`.
- Pronto: um GLB com rodas separadas vira rascunho, dirige no teste e sobrevive a reimportação com peça renomeada. Testes: fixture GLB pequena gerada no teste + R.

Como ficou (contratos para as próximas fases):
- Uso: biblioteca "Importar modelo" (e "Reimportar" no veículo importado); CLI `import-analyze`, `import`, `reimport`; API `POST vehicle-command` com `vehicle.import-analyze/import/reimport/import-discard` (roda em processo à parte, `tools/vehicle-import.js`; leitor glTF em `vehicle-gltf.js`).
- O importado é `assets/models/<id>/` no formato de sempre + `data/vehicles/<id>.json` (rascunho). `assets/models/<id>/import.json` guarda origem, hash, orientação/escala, mapa de peças (nome, hash de geometria, papel) e faixas de vértices; fica fora do git e do executável. O arquivo de origem só é lido.
- GLB/glTF: papéis body, door, wheel-*, hide por peça (nó); sugestões por nome/posição com confiança. Rodas precisam ser peças separadas (4, ou 2 em moto). DFF: conversor atual; só dá para esconder peças.
- Reimportar casa as peças por nome e geometria; mantém papéis, rodas da definição, reparos (faixas remapeadas), eixos e pontos; lista renomeadas, ambíguas, sumidas e ajustes perdidos antes de gravar.
- Histórico: importar, reimportar e remover movem a pasta do modelo (lixeira em `data/.backup/vehicles/trash/models/`); desfazer/refazer na biblioteca.
- Limites: sem Draco/meshopt/texture_transform; texturas PNG/JPEG; pintável/vidro/farol pelo nome do material; GLB sem luzes de emergência; bancos estimados (6A); um só eixo do meio.
- R em 03/12/2026: tudo passa (menos as falhas preexistentes da fase 0). Novo: `node engine/tools/test-vehicle-import.js`; `test-vehicle-registry.js` agora cobre também a importação na interface e o importado dirigindo no jogo.

### Fase 2C — Model Workshop (P0) · alto · CONCLUÍDA (03/12/2026)
- Isolar/ocultar/wireframe/transparência/ortográficas, medir, snap, simetria; renomear, agrupar e reclassificar peças; pivôs (porta, rodas, volante); âncoras (assentos, câmeras, luzes, escape); colisão = círculos `hl/cr` desenhados e editáveis; identificar/substituir material (inclusive vidro). Edição não destrutiva.
- Arquivos: `engine/editor/vehicle-workshop.js`, módulos de 2A, `vehicle-core.js`, `vehicle-models.js`, `car-physics.js`.
- Pronto: corrigir roda, pivô e colisão de um modelo com defeito (ex.: Paradiso G7, Sedã PMERJ), salvar, reabrir e ver o efeito no jogo. Testes: core + renderer + R.

Como ficou (contratos para as próximas fases):
- Uso (no Studio): busca acima da árvore (sem acento, inclui grupos e peças no modo Básico); barra sobre o visor com Wireframe, Transparente, Ortográfica, Colisão, Medir, Isolar, Ocultar, Mostrar tudo e encaixe (1/5/10 cm). Tudo isso é só exibição. Módulo novo: `engine/editor/vehicle-workshop.js`.
- Árvore: "Colisão" (raio e meio comprimento dos círculos `cr/hl`, desenhados como o jogo usa), "Âncoras", "Materiais" (destaque, identificar pelo clique, acabamento opaco/pintura/vidro, aparência de outro material, cor). Peças: nome e grupo na árvore, pivô (campos ou clique), espelhar na peça oposta; porta ganhou "Pivô pelo clique".
- Dados: `vehicle-repairs.json` ganhou `labels` (só árvore) e `materials` (o jogo aplica); `colliders` e `anchors` vão na definição do modelo (criada se preciso; variantes com base nele herdam). Mesmo comando `vehicle.model-data`, um passo no histórico. A reimportação preserva os quatro (nomes/materiais sem correspondência são listados).
- Âncora com efeito no jogo: só o banco do motorista (`man.seatAnchor`). Passageiro, câmeras, faróis, lanternas e escape ficam gravados para a 6A, e a tela avisa.
- Volante: o jogo não gira o volante; dá para mudar o pivô da peça, a animação fica para a 6A. `car-physics.js` não precisou mudar. Prévia de material: nível detalhado.
- Conferido em cópia do projeto com o Sedã PMERJ 3 (largura errada de 4 m no modelo: raio de colisão 1,6 m -> 1,05 m), roda, dobradiça e banco, salvos, reabertos e dirigidos no jogo (`test-vehicle-workshop-renderer.js` e `-game.js`, dentro de `test-vehicle-registry.js`). Os dados reais do projeto não foram corrigidos.
- Layout conferido por captura (1600x900, 1280x720, 1100x640), inclusive a janela de importação (passou a rolar a coluna em janela baixa).

### Fase 3A — Handling por definição (P0) · alto · CONCLUÍDA (03/12/2026)
- `car-physics-core.js` publica a lista de parâmetros com efeito real (unidade, limites, origem, classe hot/rebuild/respawn): massa, inércia, CG, força/potência, máxima, marchas (som/pausas), tração, freio e distribuição, freio de mão, esterço, aderência, mola/amortecimento/curso, arrasto, estabilidade, TC. Overrides aplicados **depois** de `configFor`/modo IV. Raio de roda coerente com o visual.
- Arquivos: `car-physics-core.js`, `car-physics.js`, `vehicle-models.js`, `vehicle-core.js`, `tools/test-car-physics.js`.
- Pronto: sem override, `--check` idêntico; cada parâmetro listado muda uma métrica medida. Testes: um por parâmetro + R.

Como ficou (contratos para as próximas fases):
- `CarPhysics.PARAMS` (40 itens: `key, group, label, unit, min, max, type, apply, options, iv`) é a única lista; SI, ângulos em graus. `vehicle.handling-params` (API/CLI `handling-params`) a devolve; `CarPhysics.describe(carro)` dá `value` (efetivo), `base` (sem ajuste) e `origin` (definition, derived, gta4, profile).
- Definição -> índice -> `man.handlingOverrides` -> `c.handlingOverrides` -> fim de `configFor` (valor absoluto, igual em GTA IV e NEON, também após F7). `drive/steer` seguem pelo caminho antigo (`c.drivetrain`).
- Derivados só sem valor próprio: inércia de giro acompanha a massa; potência sobe se a máxima pedida exigir. Aderência definida não sofre o corte por tombamento.
- O core recusa nome sem efeito, tipo ou faixa errados (lista lida de `js/entities/car-physics-core.js` do projeto; projeto sem ela só confere o schema). Em jogo, arquivo editado à mão é limitado à faixa e o resto ignorado.
- `apply`: `hot` ou `rebuild` (molas, inércia, eixos: a 3C precisa recriar `p.iy/ix/iz/centerZ/spring`, o que `reconfig` não faz); nenhum parâmetro exige `respawn`. Raio de roda continua em `wheels` (visual e física juntos); `car-physics.js` não mudou.
- Fora: motos (core avisa; o ajuste não tem efeito), cambagem/caster/barra/diferencial/curva de torque. Sem tela ainda (3B).
- Teste: `node projects/neon-coast/tools/test-car-physics.js --params` (sem `assets/`; entra na R). Ajuste conferido no jogo em `test-vehicle-workshop-game.js`.

### Fase 3B — Editor de Physics & Handling (P0) · médio · CONCLUÍDA (03/12/2026)
- Abas por sistema, valor efetivo/origem/reset, perfis (Arcade, Simcade, Drift, Off-road, Heavy; "Simulation" só se mudar algo real), CG/eixos/rodas/suspensão no visor.
- Arquivos: `engine/editor/vehicle-handling-panel.js`, studio, `boot.js`, `editor.css`.
- Pronto: ajustar, salvar, testar e comparar com o original. Testes: renderer + R.

Como ficou (contratos para as próximas fases):
- Uso: Vehicle Studio -> árvore -> "Física e interação" -> "Dirigibilidade". Abas por sistema, valor efetivo, origem, original e ↺ por item; aba "Comparar" (original x atual); perfis Arcade, Simcade, Drift, Off-road e Pesado (partem do original, um passo no desfazer). Sem "Simulation": não haveria nada real a mais. Módulo: `engine/editor/vehicle-handling-panel.js`.
- "Ajustando" escolhe o modelo ou uma variante dele (variante aberta pela biblioteca já vem escolhida; "Testar" abre ela). Só a Dirigibilidade vai para a variante; o resto do Studio continua no modelo.
- Gravação: modelo por `vehicle.model-data` com `handling` (todos os ajustes, sem drive/steer; null = nenhum), junto dos outros dados num passo; drive/steer do modelo continuam em `drivetrain`. Variante por `vehicle.update` (se houver também mudança no modelo, são dois passos).
- Os valores vêm de `CarPhysics.create` + `describe` no editor, no modo de física atual do navegador do editor. No visor: centro de massa, eixos, rodas e curso da suspensão. Motos só mostram aviso.
- Comparar é por valores; métricas medidas e comparação de setups são a 4B. Aplicar sem fechar o teste é a 3C.
- Teste: `engine/tools/test-vehicle-handling-renderer.js` (dentro de `test-vehicle-registry.js`) e casos novos em `test-vehicle-core.js`.

### Fase 3C — Edição ao vivo (P0) · alto · CONCLUÍDA (03/12/2026)
- Pausar e aplicar na janela de teste em fronteira de passo, sem publicar; preservar ou reiniciar estado conforme a classe.
- Arquivos: `engine/app/main.js`, `vehicle-api.js`, novo `js/gameplay/vehicle-live.js` (só ativo em `?test`), `index.html`.
- Pronto: mudar massa/freio com o carro andando; fechar sem salvar não altera a definição. Testes: automatizado do canal + R.

Como ficou (contratos para as próximas fases):
- Uso: Vehicle Studio -> "Testar veículo" -> marcar "Ao vivo" na barra -> mudar a Dirigibilidade. Ir para o editor pausa o jogo (perda de foco); ao voltar e continuar, o carro segue com a mesma velocidade e os valores novos. Nada é salvo. Descartar o rascunho (fechar, trocar de veículo) devolve o teste ao que está salvo; reabrir o teste também.
- Canal em memória na API (`vehicle-api.js`): `vehicle.live-apply { id, handling, drivetrain }` e `vehicle.live-status` por `POST vehicle-command`; o jogo busca em `GET vehicle-live` (400 ms). Mesmas regras do salvar (`vehicle.handling-check` no core). Janela nova não recebe o que veio antes; o Studio reenvia quando ela aparece. Sem comando na CLI (precisa da engine aberta). `main.js` não precisou mudar.
- Jogo: `js/gameplay/vehicle-live.js`, só com `?test`; aplica a todos os carros daquele id (inclusive os que nascerem depois), entre dois passos.
- `CarPhysics.retune(c)` -> `hot` | `rebuild` | null: refaz configuração, molas, inércia e eixos como num carro novo, sem mover o modelo nem perder velocidade. `reconfig` (F7) continua como era.
- Ao vivo só a Dirigibilidade (do modelo ou da variante escolhida em "Ajustando"; variantes não acompanham o modelo ao vivo). Rodas, colisão, peças e âncoras: salvar e abrir novo teste. Motos não aceitam.
- Testes: `node engine/tools/test-vehicle-live.js` (canal; entra na R), `--params` cobre o `retune`; Studio e jogo em `test-vehicle-registry.js` (`test-vehicle-live-game.js`).

### Fase 4A — Diagnóstico (P0) · médio · CONCLUÍDA (03/12/2026)
- Validador estrutural, físico, dados, assets e referências; severidade; lote; focar componente; correções automáticas com diff, confirmação e desfazer; erro crítico bloqueia "ready".
- Arquivos: `engine/tools/vehicle-validate.js` (absorve `diagnose-vehicles.js`), `vehicle-api.js` (`validate/fix`), `engine/editor/vehicle-diagnostics.js`.
- Pronto: reproduz as falhas do plano antigo; roda no catálogo inteiro sem travar. Testes: casos quebrados sintéticos + R.

Como ficou (contratos para as próximas fases):
- Uso: Vehicle Studio -> árvore -> "Diagnóstico": lista por severidade (filtro), "Mostrar" leva ao componente, "Corrigir…" mostra o que muda e só grava com "Aplicar correção" (um passo, com Desfazer). "Verificar catálogo inteiro" faz um pedido por veículo, com progresso e "Parar". Módulo: `engine/editor/vehicle-diagnostics.js`.
- Regras em `engine/tools/vehicle-validate.js` (`diagnose-vehicles.js` virou atalho). Comandos: `vehicle.validate { id }` (diagnóstico completo), `{ all: true }`, `{ definition }` (só schema, como antes), sem args = veículos com definição; `vehicle.fix { id, fix, dryRun | confirm, expectedRevision }`. CLI `validate [id|--all]`, `fix <id> <correção>`.
- Cada problema: `severity, category (structure|physics|data|assets|references), code, message, target` (item da árvore) e `fix?`. Correções: raio de colisão, pivô da porta (só se estiver perto), ajustes obsoletos, hash do modelo, marcação de trânsito. Contato de roda não tem correção automática (mudar o raio escala o desenho junto).
- "Pronto": a passagem para `ready` é recusada com erro crítico; quem já é `ready` continua editável e o jogo não muda de comportamento.
- Catálogo atual: 194 veículos em ~2 s, nenhum erro; avisos no Sedã PMERJ 3 (colisão, pivô) e no br_dumper (revisar). Paradiso G7: desenho das rodas 8 cm fora do eixo no arquivo (informação; o jogo já centra). Nenhum dado real foi corrigido.
- Testes: `node engine/tools/test-vehicle-validate.js` (entra na R) e `test-vehicle-diagnostics-renderer.js` (dentro de `test-vehicle-registry.js`).

### Fase 4B — Bancada de testes sem janela (P0) · médio · CONCLUÍDA (03/12/2026)
- Cenários fixos (aceleração, frenagem, skidpad, rampas/lombadas, terra/areia/lama) com estado inicial, versão e resultado em JSON; `vehicle.test/compare`.
- Arquivos: `engine/tools/vehicle-bench.js`, cenários em `data/vehicle-tests.json`, `vehicle-api.js`.
- Pronto: duas execuções iguais dão o mesmo resultado; comparar dois setups. Testes: determinismo + R.

Como ficou (contratos para as próximas fases):
- Uso: Vehicle Studio -> árvore -> "Dirigibilidade" -> aba "Comparar" -> "Medir na bancada": escolhe "Original do carro", "Salvo no jogo" ou uma variante e mede o rascunho (mesmo sem salvar; rodas e colisão são as salvas). Fecha a comparação medida que ficou da 3B. Motos também medem.
- CLI `test <id>` e `compare <id> [outro]` (sem o segundo: original x salvo); API `POST vehicle-command` `vehicle.test { id, original?, handling?, drivetrain?, scenarios?, mode? }` e `vehicle.compare { a, b, scenarios?, mode? }`. `handling`/`drivetrain` enviados substituem os salvos. Só leitura; leva menos de 1 s.
- Cenários em `data/vehicle-tests.json` (aceleração, frenagem, curva, lombadas e rampa, subida de 20°, terra, areia, lama), modo gta4 por padrão. O resultado JSON registra versão da bancada e dos cenários, estado inicial, condições, passo, hashes do modelo, da física, da tabela IV e da configuração efetiva. Sem data e hora, para ser idêntico entre execuções.
- Motor: `engine/tools/vehicle-bench.js`. O carro é montado como no jogo (as funções de alinhamento e reparo são lidas de `vehicle-models.js`; renomeá-las quebra a bancada com erro claro). Conferido no jogo em 7 veículos: rodas e configuração iguais. Os valores de piso repetem `car-physics.js` (o teste confere).
- A curva é com volante todo e acelerador mantendo a velocidade, não um círculo de raio fixo; a "Velocidade mantida" mostra quanto o carro segurou. Pista no jogo e telemetria são a 4C (`spawn/telemetry`).
- R em 03/12/2026: tudo passa (menos as falhas preexistentes da fase 0). Novo: `node engine/tools/test-vehicle-bench.js`; a tela é coberta em `test-vehicle-handling-renderer.js`.

### Fase 4C — Pista no jogo e telemetria (P0, fecha a 1ª entrega) · alto · CONCLUÍDA (03/12/2026)
- Pista de testes gerada por código só no modo teste (sem tocar no mapa), incluindo circuito urbano na cidade existente; telemetria no rodapé (velocidade, RPM, marcha, slip, compressão, forças, inputs, ms de física), gravar/exportar/comparar.
- Arquivos: `js/world/test-track.js`, `js/gameplay/vehicle-telemetry.js`, `placements.js`, `index.html`, `engine/editor/vehicle-testlab.js`, `vehicle-api.js` (`spawn/telemetry`).
- Pronto: fatia completa importar → editar → validar → salvar → spawn → dirigir → testar → reabrir, e os 11 itens do checklist da spec conferidos um a um. Testes: roteiro automatizado da fatia + R.

Como ficou (contratos para as próximas fases):
- Uso: Vehicle Studio -> árvore -> "Pista de testes" -> "Dirigir" numa estação (aceleração, frenagem, curva, suspensão, fora de estrada, circuito urbano). No jogo: F6 próxima pista, F8 gravar/parar, F9 recomeçar, F10 exportar CSV. No mesmo item do Studio: gravações, comparação de duas (tabela e gráfico) e exportação CSV/JSON.
- Pista: `js/world/test-track.js`, só com `?test=...&track=<estação>`; plataforma fora do terreno (x ≈ 6000), altura e piso por função pura (a mesma do desenho). Envolve `Hq`, `carGroundHeight`, `sampleCarGround` e `zoneName` só nessa janela. O circuito urbano usa as ruas existentes, com arcos sem colisão e voltas cronometradas. `maps/world.json` não muda.
- Telemetria: `js/gameplay/vehicle-telemetry.js` (rodapé próprio, só na pista), 20 amostras/s em tempo de simulação, até 3 min. `car-physics-core.js` passou a guardar `p.driveF` e `w.fLon/fLat/fBrake/slipLat` (só leitura; `--check` idêntico). Desgaste e temperatura não existem no solver.
- Gravações em `data/.backup/vehicles/telemetry/` (fora do git e do executável; nada é apagado sozinho). API: `vehicle.spawn { id, station? }` (janela aberta recebe; sem janela o app desktop abre; no `npm run serve` devolve o endereço) e `vehicle.telemetry { id? | recording | compare: [a, b] }`; CLI `telemetry [a] [b]` (spawn só pela API). Estações repetidas em `tools/vehicle-telemetry-store.js` (o teste confere).
- Testes: `node engine/tools/test-vehicle-track.js` (sem janela nem assets; entra na R) e `test-vehicle-slice.js` (a fatia inteira no jogo e no Studio, dentro de `test-vehicle-registry.js`; `NEON_SHOTS=<pasta>` guarda capturas).

Checklist da 1ª entrega (spec), conferido em 03/12/2026:

| # | Item | Situação |
|---|---|---|
| 1 | Importar sem mexer em código | Passa (GLB/glTF e DFF) |
| 2 | Criar, duplicar, editar e remover pelo painel | Passa |
| 3 | Ver e selecionar componentes | Passa (malha fundida não é separada) |
| 4 | Corrigir pivôs, escala, alinhamento e colisão | **Parcial**: escala do veículo inteiro só nos importados (reimportação); nos modelos antigos, só peça por peça (ficou fora da 5A: mexe em malhas, rodas, porta, bancos, luzes, dano e nas coordenadas já gravadas; fazer como tarefa própria). Colisão são os círculos do jogo |
| 5 | Tração, massa, motor, suspensão e rodas | Passa para carros/ônibus (motor = força/potência/marchas; sem curva de torque; motos não aceitam ajuste) |
| 6 | Dirigir na pista de testes | Passa |
| 7 | Editar a física durante o teste | Passa (dirigibilidade; rodas e colisão pedem novo teste) |
| 8 | Salvar e restaurar após reiniciar | Passa |
| 9 | Validar erros estruturais e físicos | Passa |
| 10 | IA consulta e modifica pela API | Passa |
| 11 | Preservar o que já existia | Passa (as falhas anteriores à fase 0 continuam) |

### Fase 5A — Slots, peças, rodas e aparência · alto · CONCLUÍDA (03/12/2026)
- Registro de peças (ID, asset, slot, compatibilidade, dependências, massa, modificadores), `part.install/remove`; primeiro jogo de rodas; pintura/acabamento/vidros/emissivos com materiais compartilhados. Referência: `br_vincent`.
- Arquivos: `engine/tools/vehicle-parts-registry.js`, `data/vehicle-parts/`, `vehicle-models.js`, `vehicle-core.js`, `engine/editor/vehicle-parts-panel.js`.
- Pronto: roda maior muda visual, raio físico e massa; incompatível é recusada; interferência vira aviso. Testes: compatibilidade, ciclos + R.

Como ficou (contratos para as próximas fases):
- Uso: Vehicle Studio -> árvore -> "Peças e aparência". "Peças": escolher a roda por encaixe (incompatível aparece desativada, com o motivo), massa e raio em jogo e avisos de encaixe. "Aparência": pintura (cor; brilhante, metálico, fosco), vidros (cor, opacidade), faróis/lanternas (cor, intensidade) e cor do aro. Cada escolha grava na hora (um passo; "Desfazer" volta); "Ajustando" escolhe modelo ou variante. O visor mostra o carro como o jogo monta; nos outros itens a edição segue com a roda original. Módulo: `engine/editor/vehicle-parts-panel.js`.
- Registro: `data/vehicle-parts/<id>.json` (formato no topo de `engine/tools/vehicle-parts-registry.js`): encaixes `wheels, tires, suspension, brakes, engine`, massa, modificadores (só parâmetros numéricos de `CarPhysics.PARAMS`), roda (raio, largura, desenho de outro modelo), compatibilidade, `requires`/`conflicts`. Peça inválida ou em ciclo fica de fora, com o motivo. Publicadas: 3 conjuntos de rodas. Novas peças são criadas editando o arquivo (sem tela).
- Comandos: `part.list { vehicle? }`, `part.install { id, part }`, `part.remove { id, slot }` (dry-run e revisão como os demais); CLI `parts`, `install`, `uninstall`. Definição: `parts.<slot>` (null na variante tira a peça herdada) e `appearance`. Depois de editar um arquivo de peça à mão: `vehicle.reindex` (ou reabrir o editor).
- Precedência: modelo -> reparos -> peças -> o que a definição fixa (rodas, handling), com aviso quando um ajuste esconde a peça. A física aplica as peças antes do handling (`c.partModifiers`); inércia e molas acompanham a massa. Sem peças, `--check` idêntico.
- Roda maior: o cubo fica onde está no chassi e o carro sobe. Interferência é estimada pelos vértices da carroceria acima de cada roda (aviso, não bloqueia). Motos: só visual e raio.
- Desenho de roda de outro modelo depende de `assets/` (sem ele, fica a roda original com as medidas da peça) e o modelo doador fica protegido contra remoção. A cor do aro poupa o pneu pelo nome do material ou pela forma; roda em material único é tingida inteira.
- Fora: perolizado, cor secundária, interior, troca de textura e liveries (5B); o ajuste ao vivo não troca peças (abrir novo teste). `br_vincent` não tem material de vidro, então não mostra "Vidros".
- Testes: `node engine/tools/test-vehicle-parts.js` (entra na R) e `test-vehicle-parts-app.js` (Studio e jogo; dentro de `test-vehicle-registry.js`).

### Fase 5B — Peças de carroceria e variantes · alto · CONCLUÍDA (03/12/2026)
- Para-choques, aerofólio, capô; `variant.create`; herança com diff visível; liveries. Mesmos arquivos de 5A.
- Pronto: base alterada propaga; override da variante permanece. Testes + R.

Como ficou (contratos para as próximas fases):
- Uso (Vehicle Studio -> "Peças e aparência"): em "Peças", encaixes Para-choque dianteiro/traseiro, Capô e Aerofólio (10 peças). Em "Aparência": acabamento perolizado, cor secundária, interior, adesivo (faixas, faixa lateral, teto, parte de baixo ou imagem PNG/JPG nas laterais) e troca de texturas próprias do modelo. Em "Variantes": criar variante, ver o que é diferente da base (com "Herdar da base") e o que é herdado.
- Peça de carroceria: campo `body` ({ hide | finish black/carbon, add splitter/diffuser/scoop/wing/ducktail, color }); formato em `vehicle-parts-registry.js`. Tirar/repintar pede a peça separada no modelo (nós `bump_front`, `bump_rear`, `bonnet`, `boot` do DFF ou nomes equivalentes no GLB); sem isso aparece desativada com o motivo. As peças acrescentadas são desenhadas por código; só carros.
- Faixas de vértices: lidas do registro da importação ou do DFF de origem (`vehicle-parts.js`) e guardadas em `data/vehicle-body-parts.json` (versionar), usado quando o mod não está presente. Vão para o índice como `parts[].ranges`.
- Jogo: `js/entities/vehicle-look.js` (carroceria em cópias das malhas, inclusive LODs; perolizado e adesivo por shader, mantidos após batida).
- Comandos: `variant.create { base, id, displayName }`, `variant.diff { id }`, `vehicle.texture-add { name, data base64 }` (PNG/JPEG até 4 MB, nunca sobrescreve nem apaga), `vehicle.textures`; CLI `variant`, `diff`, `texture`; API `POST vehicle-texture`. Imagens em `data/vehicle-textures/`, fora do histórico (desfazer volta a escolha, o arquivo fica).
- Testes: `test-vehicle-parts.js` (compatibilidade, herança, diff, imagens) e `test-vehicle-parts-app.js` (Studio e jogo; o `test-vehicle-registry.js` passou a ligar o pacote de mods do `br_vincent`).
- R em 03/12/2026: tudo passa (menos `test-car-world.js`, falha anterior à fase 0). Corrigida na passagem uma corrida do Studio (desfazer/refazer com histórico antigo durante a recarga, em `writing`).
- Fora: para-choque/capô vindo de outro modelo, saias, portas e retrovisores como peça; adesivo é projetado nas laterais (não segue o recorte UV do carro); mudar peças/aparência pede novo teste.

### Fase 5C — Registry P1 · médio · CONCLUÍDA (03/12/2026)
- Importação em lote, comparação lado a lado, histórico, assets não usados (só lista; apagar é manual).

Como ficou (contratos para as próximas fases):
- Uso: biblioteca "Veículos", botões "Importar em lote", "Comparar", "Histórico" e "Sem uso". Módulo: `engine/editor/vehicle-registry-tools.js`.
- Lote: escolher vários arquivos (ou um caminho por linha), "Conferir arquivos", ajustar nome/ID e "Importar marcados" ("Parar" interrompe). Sugestões automáticas; cada veículo é um rascunho e um passo no histórico. Comando `vehicle.import-batch { files, taken?, dryRun? }` (CLI `import-batch`); a conferência não converte o modelo, então um erro de conversão só aparece ao importar.
- Comparar: dois veículos lado a lado (dados, miniatura, "Só o que é diferente") e "Medir na bancada" (`vehicle.compare`).
- Histórico: todos os passos com data e mudanças, filtro por veículo, "Desfazer até aqui" / "Refazer até aqui" (inclui os passos mais novos, com confirmação). `history.list { detail: true }`.
- Sem uso: `vehicle.unused-assets` (CLI `unused`): veículos sem referência, pastas soltas, texturas, peças não instaladas e lixeira, com tamanho. Só lista; nomes montados pelo código não são detectados.
- Fora: edição em lote (citada na 1C, não está no item desta fase).
- Testes: casos novos em `test-vehicle-import.js` e `test-vehicle-registry-tools-renderer.js` (dentro de `test-vehicle-registry.js`).

### Fase 6A — Interações com o personagem · alto · CONCLUÍDA (03/12/2026)
- Assentos, entradas, dobradiças, volante, câmeras e IK vindos da definição; estados com cancelamento seguro e eventos `OnVehicleEntered/Exited/DoorOpened/EngineStarted`.
- Arquivos: `occupants.js`, `gameplay/vehicle-anim.js`, `core/camera.js`, workshop. Integrar com a animação existente sem alterar o editor de animações.
- Pronto: entrar/sair/roubar iguais ou melhores em sedã, ônibus e moto. Testes: `tools/test-anims-game.js` + R.

Como ficou (contratos para as próximas fases):
- Uso (Vehicle Studio): "Âncoras" (todas têm efeito; "Criar na posição sugerida" ou "Marcar pelo clique") e "Física e interação" -> "Volante e portas" (marcar as peças do volante, centro, inclinação, giro, prévia, abertura da porta). Na peça: "Usar como volante". Salvar e abrir novo teste.
- Âncoras (na definição do modelo): `seat-driver`, `seat-passenger`, `entry-driver`, `hand-left/right`, `foot-left/right`, `camera-cockpit`, `camera-hood`, `headlight-*`, `taillight-*`, `exhaust`. Volante em `vehicle-repairs.json` (`steering { ranges, pivot, tilt, ratio }`) e porta em `door.angle`; a reimportação preserva os dois.
- Jogo: `js/entities/vehicle-interact.js` (volante, IK com o solver que o editor de animações já tem, passageiro, luzes, escapamento, estado e eventos). Sem âncora nem volante, o carro é desenhado como antes.
- Passageiro: metade dos carros do trânsito com o banco marcado (não em moto, viatura ou emergência, nem com `gameplay.seatCount` 1); desce e foge quando o motorista sai. Câmeras: tecla V no carro.
- Entrar: F de novo ou um novo toque em WASD desiste antes de a porta abrir e devolve o carro como estava; se o carro fugir, o personagem desiste em vez de ser teleportado.
- `VehicleEvents.on('OnVehicleEntered'|'OnVehicleExited'|'OnDoorOpened'|'OnEngineStarted', fn)` -> `{ car, id }`; `playerVehicleState()`: `a_pe|entrando|dirigindo|saindo`.
- Limites: entrada só do lado esquerdo (os clipes são LHS); volante pede peça separada na carroceria (DFF ou importado) e só gira no nível detalhado; muitos mods SA têm só um `f_steer180` simbólico; as luzes são brilhos (não iluminam o chão); sem marcha/pedais animados nem porta-malas/capô abrindo; o ajuste ao vivo não troca âncoras. Os dados reais do projeto não foram marcados.
- Testes: `npx --no-install electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-vehicle-interact.js` (sedã, ônibus, moto; ajustes só na memória; entra na R) e casos novos em `test-vehicle-workshop-renderer.js`.

### Fase 6B — Áudio por veículo · médio · CONCLUÍDA (03/12/2026)
- Escolher/ajustar o perfil de `sfx.js` na definição (motor, escape, pneus, portas, buzina), com prévia.
- Arquivos: `gameplay/sfx.js`, `vehicle-core.js`, painel de áudio. Pronto: troca audível; sem pasta de áudio continua funcionando.

Como ficou (contratos para as próximas fases):
- Uso (Vehicle Studio): "Física e interação" -> "Som". Escolher o perfil, ajustar, "Ouvir" cada parte (usa o rascunho), Salvar e abrir novo teste. "Ajustando" escolhe modelo ou variante. Painel: `engine/editor/vehicle-audio-panel.js`.
- Dados: `audio { profile, pitch, volume, rpmMax, filter, pops, tirePitch, tireVolume, doorPitch, doorVolume, hornPitch, hornVolume }` na definição; variante herda o da base; sem o campo, vale o perfil automático de antes. Grava por `vehicle.model-data` (modelo; `audio: null` apaga) ou `vehicle.update` (variante); vai no índice e o `sfx.js` lê por `VehicleDefs.get`.
- Prévia: `sfxPreview(parte, perfil)` / `sfxPreviewStop()`, o mesmo caminho de som do jogo. Perfil que não existe no manifesto = automático. Sem `assets/audio`: aviso no painel e som sintetizado no jogo (os ajustes não se aplicam a ele).
- Limites: não escolhe arquivo de gravação por veículo (valem os do manifesto; perfil novo é editando o manifesto); sem ajuste ao vivo no teste aberto; sirene fora; carros da IA não têm estouro, porta segue o veículo. Rádio intocado. Dados reais do projeto não ajustados.
- Testes: casos em `test-vehicle-core.js`, `test-vehicle-audio-renderer.js` (entra na R) e `npx --no-install electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-vehicle-audio.js`.
- R em 03/12/2026: tudo passa (menos `test-car-world.js`, falha anterior à fase 0).

### Fase 7A — Trânsito e spawn · médio · CONCLUÍDA (03/12/2026)
- Perfis (região, peso, horário), interface única de comandos para NPC/jogador/teste. Arquivos: `traffic-assets.js`, `gameplay/update.js`, `data/vehicle-traffic.json`.

Como ficou (contratos para as próximas fases):
- Uso (biblioteca de veículos, painel do veículo): "Onde e quando aparece no trânsito" -> vezes o peso em São Paulo / Rio / Via Dutra (vazio = normal, 0 = não aparece) e horário "Das/Até" (horas do jogo; 22 e 5 vira a meia-noite). Salvar dados e abrir novo teste.
- Dados: `data/vehicle-traffic.json` `{ version: 1, vehicles: { id: { regions?: { sp, rj, rodovia: 0..10 }, hours?: [das, até] } } }` (só existe depois da primeira gravação). Comando `vehicle.traffic` (sem `id` lista; `profile: null` tira; dry-run, revisão, histórico); CLI `traffic <id> --data ...`. Renomear leva o perfil; remover o veículo tira; duplicar não copia; variante não herda.
- Perfil não põe ninguém no trânsito: veículo novo continua precisando da marcação e de "Pronto". Sem arquivo, o trânsito é o de antes.
- Jogo: `VehicleDefs.setProfiles/trafficFactor/pickWeighted`; `traffic-assets.js` aplica no rodízio e no nascimento (andando e estacionado). Se nenhum modelo carregado pode aparecer ali, o carro não nasce.
- Comandos de direção (`car-physics.js`): `{ throttle, brake, steer, handbrake, park }` por `driveVehicle`, o mesmo caminho de jogador, IA (trânsito, polícia, emergência) e testes; `setCarControl(c, comandos | (c,dt)=>comandos | null)` assume ou devolve um carro. O spawn segue por `vehicle.spawn` (4C).
- Limites: o modelo entra no rodízio de 14 conforme o lugar do jogador, então ao mudar de cidade os exclusivos levam até alguns ciclos de 20 s para aparecer; carro já na rua não some ao acabar o horário; não há perfil de quantidade total de carros por região; viaturas, emergência, loja e mapa ignoram o perfil. `gameplay/update.js` só mudou no carro parado.
- Testes: casos em `test-vehicle-runtime.js` e `npx --no-install electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-vehicle-traffic.js` (entra na R).

### Fase 7B — Persistência · médio · CONCLUÍDA (03/12/2026)
- Salvar posição, aparência, peças e dano do carro do jogador na carreira, com migração. Arquivos: `economy.js`, `electron/career-storage.js`; teste de economia.

Como ficou (contratos para as próximas fases):
- Uso: automático. O carro chamado pela garagem volta ao mesmo lugar ao reabrir o jogo, com cor, carga, amassados e rodas soltas; salva a cada 4 s quando muda, ao sair do carro, ao salvar a carreira e ao fechar. Conserto: Backspace com o carro parado. O dano fica guardado por veículo, mesmo ao chamar outro.
- Carreira v2: `localStorage` `neon-career-v2` / `career-v2.json` = campos da v1 + `garage { active, pos {x,z,h}, cars { id: { color, cargo, parts, damage } } }`. A v1 é lida na migração e nunca regravada (fica como cópia; um jogo antigo continua usando a dela). v2 ilegível é copiada (`.corrompido`) e volta para a v1; versão mais nova ou erro de leitura bloqueia a gravação.
- Dano: níveis, rodas e até 40 batidas por carro, repetidas na carga (`captureVehicleDamage/restoreVehicleDamage` em `damage.js`).
- O carro pessoal deixou de sumir quando o jogador se afasta (`traffic-lights.js`). A proteção de remoção de veículos também lê `career-v2.json`.
- Limites: `parts` é só registro (não há troca de peças no jogo; o carro usa as peças atuais da definição); inclinação/capotagem não são salvas; se o lugar virou água ou construção, o carro fica na garagem; só o carro pessoal (carros roubados não); `?test` e o editor não restauram.
- Teste: `npx --no-install electron projects/neon-coast/tools/test-economy.js` (perfil temporário: migração, arquivos do desktop e restauração; entra na R).

### Fase 7C — Simulation LOD e desempenho · alto · CONCLUÍDA (03/12/2026)
- Medir primeiro (`tools/perf-profile.js`); sleep, atualização reduzida com histerese, pooling. Pronto: ganho medido sem regressão de comportamento.

Como ficou:
- Uso: automático; `?simlod=0` desliga (comparação). Código em `js/entities/car-physics.js` (`SIM_LOD`, `updateSimLod`, `moveCarFar`) e `js/gameplay/update.js`; o solver (`car-physics-core.js`) não mudou.
- Pares de colisão: descarte barato por distância (mesmo critério de antes) antes de qualquer cálculo.
- Repouso: carro freado, sem acelerador e assentado há 0,75 s não passa pelo solver; acorda com comando, batida/empurrão, roda solta, troca de física, ajuste ao vivo ou o jogador assumindo. Carro estacionado longe continua dormindo como antes (`c.sleep`).
- Distante: trânsito comum a mais de 170 m do jogador e da câmera (volta abaixo de 140 m) anda por cinemática, um passo a cada dois, com o mesmo motorista (acelerador, freio, volante); posição, rumo, velocidade, rodas e altura ficam prontos para a volta. Sempre no solver: motos, polícia, perseguição, emergência, carro pessoal, controlado por comando, em fuga, e por 3 s quem acabou de bater. 170 m está além de tudo que lê a física de um carro da IA (som 55, pneu 65, fumaça 90, luzes 150).
- Pooling: não feito, de propósito. Criar um carro custa 0,10 ms e remover 0,01 ms (média de 40), no máximo um a cada 0,35 s.
- Medição (GTX 1660 Super, janela 1264x655; `perf=s` é o cenário novo, só simulação com sorteio fixo, média de duas execuções):

| Cenário | Antes | Depois |
|---|---|---|
| `s` (88 carros): passos dos carros por quadro | 3,02 ms | 0,98 ms (só o descarte de pares: 1,62) |
| `s`: `updateCars` / quadro sem desenhar | 3,36 / 6,41 ms | 1,31 / 4,37 ms |
| `a` (62 carros, com desenho): `updateCars` / quadro | 2,14 / 13,9 ms | 0,84 / 11,9 ms |
| `e` (88 carros, com desenho): `updateCars` / quadro | 3,70 / 16,3 ms | 1,34 / 14,5 ms |

- O fps em tempo real não mudou (a: 60, limite da tela; e: ~48, limitado pela GPU).
- Comportamento (40 carros da IA, os que estão a mais de 170 m, 40 s, LOD desligado x ligado): velocidade média 7,2 x 7,4 m/s, parados 5,1% x 6,0%, fora da rua 0 x 0. São números aleatórios: variam uns pontos entre execuções.
- Limites: dois carros distantes não colidem entre si (frenagem pelo carro à frente continua); pedestres (~2,1 ms) e desenho (~9 ms) passam a ser o grosso do quadro e não foram tocados; sem conferência jogando à mão.
- Teste: `npx --no-install electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-vehicle-lod.js` (entra na R).

### Bateria completa em 03/12/2026 (fim da fase 7C)
- Passam: `test:editor` (com o inspetor, o de esqueleto e os 9 `test-anim-*`), `test:physics`, `--check`, `--params`, `test-vehicle-*` da engine (inclusive `test-vehicle-registry.js`), os 15 testes Node de animação, lógica e editor, `test-assets`, `test-sockets`, `test:interface`, `test-economy`, `test-career-storage`, `test-anims-game` e, no jogo, `test-vehicle-interact/traffic/lod/audio`.
- `test-career-storage.js` estava quebrado desde a 7B (esperava `career-v1.json`); corrigido para a v2. Passa a fazer parte da R.
- Falham por motivo anterior a esta suite (arquivos envolvidos sem mudança, ou falha igual com o LOD desligado):
  - `test-car-world.js`: usa modelos sem carregar e ainda espera motos fora do solver. Numa cópia temporária sem esses dois pontos, as 9 conferências restantes passam.
  - `test:game` (`--asset-selftest`): espera 40 pedestres (o jogo tem mais) e, passando disso, quebra em outra conferência antiga, igual com e sem LOD.
  - `projects/neon-coast/tools/test-anims.js`: o bloco do validador em `js/entities/anim-edit.js` está desatualizado em relação a `engine/tools/anim-validate.js`; para no primeiro item.
  - `test:physics-world`: não testa nada (`--physics-selftest` não existe); não executado.
- Não executados: `npm run build` (regravaria `dist/`); `test-ifp*.js` são ferramentas que pedem arquivo/argumentos.

### Fase 8 — Avançado (só planejar quando 1–7 estiverem em uso)
Dano por componente, sujeira/desgaste, servidor MCP sobre os comandos, curva de torque e diferencial, motos no Studio, elétricos.

## Pendências acumuladas (fases 0 a 7C)

Do dono:
- Commitar: todo o trabalho das fases está sem commit (inclusive arquivos novos).
- Backup de `assets/` (decisão 8), onde ficam os modelos importados.
- Jogar e conferir à mão a sensação de dirigir, entrar/sair, som e trânsito distante; até aqui a conferência é automatizada e por captura.
- Dados reais não foram corrigidos nem marcados: Sedã PMERJ 3 (colisão, pivô da porta), br_dumper (revisar), âncoras/volante (6A), som (6B), perfis de trânsito (7A).

Testes antigos a consertar: `test-car-world.js`, `test:game`, `test-anims.js` (anim-edit desatualizado) e `test:physics-world` (detalhes na bateria acima).

Funções que ficaram de fora:
- Escala do veículo inteiro nos modelos antigos (checklist item 4).
- Biblioteca: edição em lote; a proteção de remoção não vê a carreira salva no navegador.
- Importação: Draco, meshopt, `texture_transform`; luzes de emergência em GLB; em DFF só esconder peças; um só eixo do meio.
- Dirigibilidade: motos sem ajuste; ao vivo só dirigibilidade (peças, rodas, colisão, âncoras e som pedem novo teste).
- Peças: sem tela para criar peça; sem para-choque/capô de outro modelo, saias, portas ou retrovisores; adesivo não segue o UV; interferência é estimada.
- Interações: entrada só pelo lado esquerdo; volante exige peça separada e só gira no nível detalhado; sem marcha/pedais animados nem porta-malas/capô.
- Som: não escolhe arquivo de gravação por veículo.
- Trânsito: sem densidade por região; viaturas, emergência, loja e mapa ignoram o perfil; exclusivos demoram alguns rodízios a aparecer.
- Carreira: sem troca de peças no jogo; capotagem não é salva; carros roubados não persistem.
- Desempenho: pedestres/NPCs e custo de desenho não otimizados.
- Fase 8 inteira (não entra agora).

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
Respondidas: solver próprio (2); handling igual nos modos GTA IV e NEON (3); curva de torque/diferencial depois (4); só GLB/glTF e DFF (5); trânsito só se marcado (6); remover vai para lixeira (7); ordem da spec (9). Em aberto: backup de `assets/` (8).

1. Commitar o trabalho pendente (editor de veículos, animação, `world.json`) antes da fase 0? Há muita alteração não commitada nos mesmos arquivos.
2. Manter o solver próprio (recomendado) em vez de Jolt/PhysX?
3. Ajustes de handling valem iguais nos modos GTA IV e NEON (recomendado: sim, valor absoluto) ou um conjunto por modo?
4. Curva de torque/diferencial reais mudam a sensação de todos os carros: quer mais adiante ou nunca?
5. Formatos de importação da 1ª entrega: só GLB/glTF e DFF (recomendado)?
6. Veículo "ready" entra sozinho no trânsito ou só quando marcado (recomendado: marcado)?
7. Remover veículo: só lixeira (recomendado) ou apagar assets?
8. Modelos importados ficam em `assets/` (fora do git): qual o backup?
9. Ordem: seguir a spec (recomendada aqui; a fatia vertical só fecha na 4C) ou antecipar handling (fase 3) sobre os carros já existentes, antes da importação?
