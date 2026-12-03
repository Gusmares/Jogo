# Plano de ação — autonomia de edição na NEON ENGINE

**Plano de trabalho em execução.** Este documento traduz o pedido do usuário em entregas graduais e verificáveis. Cada pacote concluído é registrado aqui; o texto longo de referência serve como visão futura, não como ordem para construir todos os módulos de uma vez.

## Pedido do usuário

O usuário se sentiu limitado a editar o mapa e colocar objetos. Quer conseguir, sem depender de IA ou editar código-fonte para cada ajuste:

- selecionar e configurar o personagem jogável;
- substituir e testar animações;
- acessar os policiais e alterar seu comportamento padrão;
- editar veículos e outros elementos do jogo;
- salvar, testar, desfazer e reabrir sem perder mudanças.

A prioridade atual é conseguir progredir o jogo sem depender de IA: editar sistemas e parâmetros de gameplay que tenham efeito real, e depois criar lógica e conteúdo pelo editor. A integração avançada de animações fica para uma etapa posterior; o editor de animação existente deve ser preservado, mas não é o foco agora. A interface deve ser contextual e simples no uso básico.

## Estado conhecido e cuidado inicial

A auditoria inicial encontrou:

- O editor já tem Outliner e Inspector voltados principalmente aos itens persistidos no mapa.
- O editor de animação existente é extenso. Já há trabalho em timeline, keyframes, curvas, poses, rig, NLA, retargeting, clipes e histórico. Deve ser preservado e integrado.
- O jogador e os policiais têm dados e comportamentos definidos em scripts do jogo. Policiais são criados dinamicamente; não são, por padrão, entidades persistidas no mapa.
- A API do editor já atende animações, esqueletos e sockets, mas ainda não oferece uma camada geral de perfis de personagem/polícia.
- Há muitas alterações locais pendentes em `engine/` e `projects/neon-coast/`, inclusive arquivos novos. **Antes de editar, Claude deve inspecionar o diff e identificar a que trabalho cada alteração pertence. Não descartar, reverter ou sobrescrever esse trabalho.**

### Progresso desta etapa

- **Pacote B — Gameplay concluído:** a tela **Gameplay** expõe movimento do jogador, entregas e intensidade/velocidade global da polícia; os dados são validados, salvos em `data/gameplay-settings.json` com backup e usados pelo runtime.
- O editor ganhou um **Editor de Scripts** para localizar, editar, buscar e salvar arquivos `.js` existentes dentro de `js/`; cada salvamento guarda a versão anterior em `data/.backup/scripts/` e verifica sintaxe antes de gravar.
- O Editor de Scripts também cria arquivos `.js` novos em `js/custom/`, valida a sintaxe e impede sobrescrever arquivos existentes. A ação **Executar script** da Lógica de Gameplay associa o arquivo à regra e o runtime carrega o código local sob demanda, com uma API curta para mensagem, dinheiro, variáveis, entrega e leitura do estado do jogador.
- **Pacote G — ECA v1 concluído como primeira fatia:** evento de entrada em área, condições de dinheiro/procura/veículo/variável e ações de mensagem, dinheiro, variável, nova entrega ou execução de script local associado. As regras são validadas, salvas em `data/gameplay-logic.json` com backup e executadas no runtime local. Interação com objetos e registro de execução continuam pendentes.
- **Pacote C/D — em andamento:** a tela Gameplay salva o personagem padrão do projeto, permite pré-visualizá-lo no editor e usa esse visual em uma carreira nova; uma roupa já registrada na carreira continua prevalecendo. Há perfis de velocidades para as unidades policiais e uma tela Runtime para inspecionar instâncias da janela Testar. Perfis de NPC e variantes ainda não foram feitos.
- **Pacote D — fatias concluídas:** a tela **Unidades policiais** edita velocidades de patrulha e perseguição de RP, ROCAM, FT, Civil, ROTA, TOR, BAEP, PMERJ, GTM e BOPE. Os perfis são validados e salvos em `data/police-profiles.json` com cópia anterior; o runtime aplica o perfil ao criar novas viaturas. A tela **Runtime** lista o jogador, viaturas e policiais a pé; mostra posição/velocidade/estado/template e abre a edição do template correspondente. O snapshot é temporário e não vira conteúdo do mapa. Viaturas já existentes mantêm seus valores.
- A integração avançada de animações foi explicitamente deixada para depois, conforme o usuário pediu.
- Próximas necessidades: concluir perfis do jogador/NPC e inspeção de instâncias policiais; depois perfis de veículos, eventos de interação e mais ações; melhorar a autoria de scripts com seleção de arquivo e assistência contextual.

Referências da implementação atual:

- Outliner e Inspector: `engine/editor/ui.js`
- Estado, seleção e histórico da cena: `engine/editor/engine.js`
- API local da engine: `engine/app/engine-api.js`
- Carregamento do projeto no editor: `engine/editor/boot.js`
- Animações do personagem: `projects/neon-coast/js/entities/player-model.js`
- Criação e comportamento policial: `projects/neon-coast/js/entities/police.js`
- Plano técnico existente: `engine/docs/plano-engine.md`

## Princípios de implementação

1. Expor dados que o runtime realmente usa. Não criar controles decorativos ou valores que não tenham efeito no jogo.
2. Entregar uma fatia funcional de ponta a ponta: leitura, edição, validação, salvamento, recarga no runtime e teste.
3. Migrar sistema por sistema. Não começar por uma reescrita total de ECS nem por um “Inspector universal” vazio.
4. Manter o editor de animação existente e ligá-lo aos perfis/personagens.
5. Fazer mudanças incrementais e compatíveis com o projeto: Electron, scripts clássicos, Three.js r128 e execução offline.
6. Separar dados de template dos estados temporários de uma entidade gerada durante o jogo.
7. Preservar o estado original no Play Mode; mudanças de teste só vão para o projeto por uma ação explícita.
8. Cada entrega deve incluir teste automatizado ou roteiro manual reproduzível, conforme o ambiente permitir.

## Fase 0 — auditoria e proteção do trabalho existente

**Objetivo:** saber o que já está pronto e escolher uma base segura.

- Revisar alterações locais pendentes, arquivos novos e testes existentes.
- Mapear, com referências a funções e dados:
  - como o jogador é criado e configurado;
  - como perfis/aparências/animações são escolhidos;
  - como policiais são gerados, promovidos entre estados e removidos;
  - como veículos de jogador e de tráfego são configurados;
  - como a API valida e salva dados;
  - como o editor carrega scripts do projeto e quais scripts não rodam no modo editor.
- Registrar propriedades que já são configuráveis, propriedades fixas no código e pontos de integração.
- Confirmar a ordem de scripts e os limites de compatibilidade definidos em `AGENTS.md`.

**Saída:** uma tabela curta “sistema / fonte atual / propriedades editáveis / ponto de integração / risco”, mais uma lista dos arquivos alterados por esta tarefa. Não reformatar nem reescrever arquivos inteiros nesta fase.

## Fase 1 — parâmetros reais de gameplay no editor

**Concluída (Pacote B).**

**Prioridade imediata.** Começar por uma tela “Gameplay” com configurações reais de personagem, entregas e polícia, sem bloquear o progresso esperando por perfis de animação ou uma arquitetura universal.

- Persistir um schema versionado e validado em `data/gameplay-settings.json`.
- Expor no editor valores de movimento do jogador, recompensa/prazo das entregas e intensidade/velocidade de resposta policial.
- Conectar cada campo diretamente ao runtime; salvar e usar os valores no próximo teste do jogo.
- Guardar cópia anterior antes de substituir o arquivo e apresentar limites e unidades no editor.
- Expandir essa tela em fatias, conforme sistemas reais forem conectados.

**Critério de aceite:** mudar velocidade, recompensa e intensidade policial no editor, salvar, iniciar um novo teste e observar os três efeitos sem editar código. Fechar e reabrir a engine deve manter os valores.

## Fase 2 — perfis de personagem e inspeção de entidades de runtime

**Em andamento.** Perfil padrão do jogador, variante de velocidade por unidade policial e dois perfis de caminhada civil estão disponíveis. O Runtime inspeciona viaturas, policiais a pé e NPCs civis. Edição temporária de instâncias permanece pendente.

**Objetivo:** editar personagem e NPCs individualmente, sem confundir templates com instâncias temporárias. A substituição/integração de animações pode ficar desligada até esta fase estar estável.

- Criar perfis de personagem/NPC com schema e validação, reaproveitando propriedades reais do runtime.
- Criar perfil/template policial e vincular cada policial gerado ao identificador do template.
- No Play Mode, permitir localizar policiais ativos e inspecionar estado atual e origem/template.
- Separar claramente:
  - editar o template padrão, que afeta novas instâncias;
  - inspecionar uma instância em execução;
  - alterar estado temporário, que não persiste por acidente.
- Permitir uma variante baseada em template com diferenças explícitas.
- Exibir no Inspector o estado comportamental disponível, sem prometer edição de propriedades que a IA não consome.
- Não transformar cada policial gerado em objeto persistente do mapa.

**Critério de aceite:** selecionar o personagem e alterar uma propriedade persistente; localizar um policial durante a execução, abrir seu template, alterar um parâmetro real, criar variante e verificar que o template original permanece intacto.

## Fase 3 — propriedades de veículos existentes

O escopo detalhado de diagnóstico, reparo de modelos, montagem, propriedades físicas e dano está no [Plano do Editor de Veículos](engine/docs/plano-editor-veiculos.md). A oficina de montagem é a primeira entrega de implementação.

- Auditar fontes reais de configuração de veículos de jogador e tráfego.
- Selecionar um conjunto pequeno de parâmetros suportados pelo runtime (por exemplo aceleração, velocidade, frenagem, massa/aderência apenas se aplicáveis).
- Criar perfis reutilizáveis de veículos e associá-los por identificador.
- Expor o Inspector e preview; permitir salvar como perfil novo sem alterar o original.
- Adiar modelagem de malha, construção/interiores e física avançada até que haja suporte correspondente real.

**Critério de aceite:** duplicar um perfil, mudar uma propriedade suportada, testar comportamento e confirmar que os outros veículos vinculados ao original não foram alterados.

## Fase 4 — fluxo consistente de edição e persistência

Esta fase pode começar junto das fases 1–3, mas só deve ampliar o histórico depois de escolher uma fonte única de dados.

- Usar validação de schema, identificadores persistentes, mensagens compreensíveis e salvamento seguro.
- Implementar undo/redo para edição de perfis com comandos reutilizáveis; não misturar silenciosamente o histórico do mapa com o histórico de animação.
- Marcar alterações não salvas e proteger fechamento/perda de dados.
- Adicionar migração versionada para perfis antigos.
- Tornar Play Mode isolado: valores alterados em teste não sobrescrevem os arquivos sem comando explícito.
- Criar regressões para perfil ausente, inválido, duplicado e referência de animação quebrada.

**Critério de aceite:** editar, desfazer/refazer, testar, descartar mudanças de teste, salvar mudanças selecionadas, reabrir e recuperar os valores.

## Fase 5 — lógica visual simples: evento, condição e ação

**V1 implementada.** Começar pelo modo simples descrito pelo usuário; não começar por um grafo avançado genérico.

- Definir um formato de dados versionado para regras simples.
- V1 implementada: entrar em área; condições de dinheiro, nível de procura, estar em veículo e igualdade de variável; ações de mensagem, alterar dinheiro, definir variável e iniciar nova entrega.
- Próximos eventos/ações: interação com objetos, missão concluída, tocar animação e alterar propriedades autorizadas quando o sistema de entidades estiver disponível.
- Criar menus guiados para montar uma regra e validar referências/tipos.
- Executar as regras localmente no runtime, sem rede ou serviço externo.
- Adicionar log de execução e mensagens de erro por regra.
- Criar exemplos editáveis e um roteiro que demonstre causa e efeito.
- Só depois avaliar nodes conectáveis, subgraphs, loops e Behavior Trees.

**Critério de aceite:** criar pelo editor uma regra “ao interagir com porta, se condição X, executar ação Y”; salvar, reiniciar e demonstrar que funciona sem alterar código-fonte.

## Fase 6 — expansão baseada em uso

Apenas depois das entregas anteriores e da validação com o usuário:

- Asset Browser ligado às referências já existentes;
- editor de scripts integrado à linguagem atual, se tecnicamente seguro;
- componentes adicionais e catálogo de propriedades;
- Prefabs/variantes para entidades que já tenham serialização estável;
- ferramentas de construção/interior, modelagem e mundo;
- lógica avançada em nós, estados/Behavior Trees, combate e UI;
- profiling, otimização e novos sistemas globais.

Esses itens são direção futura, não condição para declarar concluída a primeira versão de autonomia.

## Divisão de trabalho por pacote

Claude pode executar os pacotes em sequência, ou dividir em branches/subtarefas se isso não causar edição simultânea dos mesmos arquivos:

| Pacote | Entrega | Dependência |
|---|---|---|
| A. Auditoria protegida | fontes e pontos de integração mapeados; trabalho local preservado | nenhuma |
| B. Gameplay + Scripts | valores reais do jogador, entregas e polícia; abrir, criar, editar, buscar, validar e associar scripts em `js/custom/` por regras | A — concluído |
| C. Perfil do jogador/NPC | schema + seleção contextual + Inspector + runtime + teste; integração de animação fica para depois | A e B — visual inicial do jogador e caminhada civil por contexto disponíveis; outros atributos pendentes |
| D. Perfil policial | template + vínculo em runtime + inspeção/variante + teste | A e padrões de B/C — velocidades das 10 unidades, uma variante por unidade e inspeção somente leitura disponíveis |
| E. Perfil de veículo | propriedades suportadas + associação + teste | A; pode reutilizar B |
| F. Histórico e Play Mode | undo/redo, persistência e isolamento de teste | B; ampliar para C–E depois |
| G. ECA visual v1 | autor simples, runtime e validação para entrada em área, incluindo ação para script local | B — v1 concluída; próximos eventos pendentes |
| H. Expansões | mais eventos/ações, asset browser, criação/associação de scripts, modelagem, interiores, nodes | resultados e feedback das fases anteriores |

## Verificação e entrega de cada pacote

### Registro — 02/12/2026

- **Pacote C:** em **Gameplay → NPCs civis**, dois multiplicadores ajustam a caminhada inicial de pedestres de rua e NPCs de cena. O editor salva no `data/gameplay-settings.json` pela API existente. O schema v1 preenche arquivos antigos com multiplicadores de 1×. O jogo aplica o ajuste ao criar cada NPC, depois de determinar sua marcha.
- **Inspeção de NPCs:** **Runtime** mostra NPCs civis com posição, modelo, estado, velocidade horizontal e velocidade de caminhada. Cada NPC tem um identificador estável enquanto estiver ativo e um atalho para o ajuste do seu perfil de origem em Gameplay. O snapshot continua temporário em memória.
- **Salvamento local:** a API do editor usa a raiz HTTP do projeto e explica como abrir a engine quando o serviço local está indisponível. No desktop, o aplicativo cria seu próprio servidor. No navegador, use `npm run serve` e abra `http://localhost:8080/__ed/editor.html`. O painel de Gameplay protege os campos e o diálogo durante a gravação.
- **Verificação:** no Electron, o botão de salvar alterou o multiplicador em uma cópia temporária e o valor foi recuperado ao reabrir Gameplay. Um snapshot de teste validou o atalho do Runtime até o campo correspondente no editor. No modo Testar, o jogo publicou 52 NPCs reais e a API retornou posição, modelo e velocidade de um pedestre em movimento. Os testes de Gameplay, perfis policiais, Runtime, Editor de Scripts, Lógica de Gameplay, editor, interface e física passaram.
- **Teste manual:** em **Gameplay → NPCs civis**, ajuste um multiplicador e salve. Abra **Testar**, espere aparecerem pedestres e abra **Runtime** na janela do editor. Selecione um NPC e compare a velocidade de caminhada e o perfil de origem. Use **Ajustar caminhada no Gameplay** para voltar ao campo daquele perfil.

- **Pacote D:** a tela **Unidades policiais** permite duplicar os três valores de velocidade do perfil base em uma variante por unidade. A ativação é explícita, persistida e aplicada às novas viaturas. Desativar usa novamente os valores base. A ativação inicial é desligada.
- **Compatibilidade:** `engine/editor/police-profile-model.js` valida os campos opcionais `variant` e `useVariant` no schema v1. A API e o backup existentes continuam sendo usados. Arquivos antigos carregam os perfis base diretamente. `engine/editor/police-profile-editor.js` edita os dois conjuntos e `projects/neon-coast/js/entities/police.js` aplica o conjunto selecionado na criação de viaturas.
- **Verificação:** `node engine/tools/test-police-profiles.js` cobre validação, persistência, backup, ativação, desativação e isolamento entre unidades. `node engine/tools/test-runtime-inspector.js` cobre a leitura de instâncias. Os dois testes e o autoteste desktop (`npm run test:editor`) passaram. A interação manual com o painel ainda precisa ser conferida.
- **Teste manual:** em **Unidades policiais**, crie a variante de Radiopatrulha, altere uma velocidade, marque **Usar variante em novas viaturas** e salve. Reabra para conferir os dois perfis. Abra **Testar** e confira o comportamento das novas viaturas. Desmarque a variante, salve e abra um novo teste para conferir o retorno ao perfil base.
- **Próximo pacote:** perfis editáveis de veículos. A edição isolada de instâncias durante o teste continua no roteiro.

### Registro — 26/11/2026

- **Pacote B concluído:** configuração de movimento do jogador, entregas e polícia global; Editor de Scripts com criação em `js/custom/`, busca, edição, validação e backup; regras ECA com execução de scripts associados.
- **Pacote D parcial concluído:** painel por unidade policial, schema v1, rota de leitura/gravação e backup, aplicação das velocidades a novas viaturas. Arquivos: `engine/editor/police-profile-model.js`, `engine/editor/police-profile-editor.js`, `engine/app/engine-api.js`, `projects/neon-coast/js/entities/police.js`, `projects/neon-coast/data/police-profiles.json` e `engine/tools/test-police-profiles.js`.
- **Pacote C parcial concluído:** o Gameplay salva `player.defaultSkinId`; o editor oferece os visuais disponíveis e pode pré-visualizar a escolha. A carreira existente mantém a roupa equipada; o valor do projeto serve para nova carreira e para preview do editor. Arquivos: `engine/editor/game-settings-model.js`, `engine/editor/gameplay-settings.js`, `projects/neon-coast/js/gameplay/config.js`, `projects/neon-coast/js/gameplay/economy.js`, `projects/neon-coast/js/entities/player-model.js` e `projects/neon-coast/data/gameplay-settings.json`.
- **Pacote D parcial concluído:** painel por unidade policial, schema v1, rota de leitura/gravação e backup, aplicação das velocidades a novas viaturas. A tela Runtime recebe snapshots limitados e temporários da janela de teste via memória do servidor, lista e inspeciona policiais a pé e viaturas sem persistir no mapa. Arquivos: `engine/editor/police-profile-model.js`, `engine/editor/police-profile-editor.js`, `engine/editor/runtime-inspector.js`, `engine/app/engine-api.js`, `projects/neon-coast/js/entities/police.js`, `projects/neon-coast/js/main.js`, `projects/neon-coast/data/police-profiles.json`, `engine/tools/test-police-profiles.js` e `engine/tools/test-runtime-inspector.js`.
- **Verificações:** `node engine/tools/test-runtime-inspector.js`, `node engine/tools/test-police-profiles.js`, `node engine/tools/test-game-settings.js`, `node engine/tools/test-script-editor.js`, `node engine/tools/test-game-logic.js`, `npm run test:interface` e `npm run test:editor` passaram; `node --check` nos arquivos alterados passou.
- **Teste manual:** abrir **Unidades policiais**, ajustar e salvar uma unidade; clicar **Testar**, iniciar o jogo, abrir **Runtime** na janela do editor, selecionar uma viatura ou policial a pé e usar **Editar template**. Confirmar que o status desaparece após fechar a janela de jogo e esperar o snapshot expirar.
- **Próximo pacote:** perfil de NPC/variantes policiais e inspeção em execução com estados temporários claramente separados; depois perfis de veículos.

Para cada pacote, Claude deve registrar:

- arquivos alterados e motivo;
- schema/API/runtime envolvidos;
- comportamento já funcional e limitações restantes;
- testes executados e resultado;
- passos manuais para o usuário testar no editor;
- dados antigos preservados e estratégia de migração;
- próximo pacote recomendado.

Usar os comandos já definidos no repositório quando forem relevantes: `npm run test:editor`, `npm run test:physics`, `npm run test:interface` e os testes específicos de animação/perfil. Não declarar uma etapa concluída só porque a interface foi criada.

## Delegação por tarefa

1. O agente responsável lê o roteiro, confere alterações locais e escolhe uma entrega verificável. Define arquivos, contrato entre subsistemas e teste de aceite antes de distribuir edições.
2. Use **Luna, esforço baixo** para inventário, localização de código ou execução de verificações. Use **Sol, esforço baixo ou médio** para implementação delimitada com contrato pronto. Reserve **Astra, esforço médio** para decisões de arquitetura, integração entre subsistemas ou invariantes de persistência.
3. Passe a cada agente apenas o contexto necessário e atribua um único responsável por arquivo. Validações e revisões podem rodar em paralelo com a implementação quando forem independentes. O responsável integra, testa pelo fluxo normal do editor e registra os resultados neste roteiro.

Nesta entrega, Luna verificou a linha de base dos testes, Sol implementou o painel, Astra revisou o contrato e o agente responsável integrou schema, runtime e regressões.

## Handoff para Claude

> Leia `PLANO-AUTONOMIA-ENGINE.md`. O usuário esclareceu que a prioridade agora é progredir o jogo sem depender de IA; integração avançada de animações fica para depois. Já existem Gameplay, Editor de Scripts (criação em `js/custom/`) e Lógica de Gameplay v1 com associação e execução de scripts por regra; não reimplemente. Preserve todas as alterações locais existentes: inspecione o diff e não reverta nem sobrescreva trabalho alheio. Continue com perfis editáveis/contextuais de personagem/NPC/polícia e veículos e amplie eventos/ações depois. Entregue fatias funcionais com persistência e verificação reproduzível. Respeite scripts clássicos e execução offline.
