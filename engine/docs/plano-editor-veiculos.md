# Plano do Editor de Veículos

O objetivo é abrir um veículo do NEON COAST, descobrir o que está errado, corrigir o modelo, testar o comportamento no jogo e publicar uma variante independente. O editor começa como uma área própria da NEON ENGINE com catálogo, visor 3D, árvore de peças e propriedades. O projeto define os modelos e quais propriedades seu runtime suporta.

## Ponto de partida

| Sistema | O que já existe | Trabalho para o editor |
|---|---|---|
| Importação | O conversor DFF lê a hierarquia e os materiais, extrai rodas e a porta do motorista, une a maior parte da carroceria e filtra variantes de dano e LOD. | Preservar a origem das peças antes de unir malhas. Para modelos já convertidos, mostrar o que ainda pode ser selecionado e oferecer reimportação quando necessário. |
| Montagem | O manifesto atual traz dimensões, materiais, rodas, luzes, bancos e um pivô de porta. O jogo monta a visualização com níveis de detalhe. | Expor pontos de montagem, eixos e dimensões. Usar a mesma montagem no visor e no jogo para evitar discrepâncias. |
| Física | `CarPhysics.configFor` resolve perfis por tipo e modelo. Carros e motos têm parâmetros distintos. | Mostrar o valor efetivo e sua origem. Começar com carros e publicar ajustes por variante. |
| Dano | O jogo já aplica deformação localizada, distingue vidro pelo material, contabiliza perdas de rodas e pode restaurar o veículo. | Preservar esse caminho para modelos legados. Acrescentar partes endereçáveis e ligar cada estado ao efeito visual e mecânico correspondente. |

## Fluxo de uso

1. Abrir pelo catálogo ou pelo veículo selecionado no mapa. Mostrar nome, formato de origem, miniatura quando disponível e alertas de importação.
2. No visor, alternar entre perspectiva, frente, lado e topo. Sobrepor eixos, pivôs, colisão, contatos dos pneus e centro de massa. Selecionar uma peça pela árvore ou clicando no modelo. Isolar, ocultar e comparar com o original.
3. Criar uma variante. Ajustar com gizmo ou valores numéricos. As ferramentas de espelhamento e alinhamento oferecem uma prévia antes de aplicar. Ações compostas entram como um passo no histórico. Mostrar mudanças pendentes, desfazer/refazer e restaurar valores.
4. Validar a variante, testar em uma sessão descartável e publicar explicitamente para uso no catálogo. A seleção para mapa, tráfego ou outros sistemas do jogo deve ser explícita. Reabrir a variante deve mostrar o mesmo resultado.

## Contrato para modelos e peças

- O perfil editável referencia um modelo de origem e sua revisão. Guarda transformações, associações de peça, pontos de montagem, parâmetros físicos e regras de dano em dados versionados. Edições de geometria geram um derivado com identificação própria. O modelo importado e as variantes já usadas no mapa ficam disponíveis.
- Cada peça recebe um identificador estável no importador. O nome mostrado ao usuário pode ser alterado. Uma reimportação tenta preservar vínculos e apresenta ao usuário as peças ambíguas ou ausentes. Índices de triângulos só são válidos na revisão de geometria à qual pertencem.
- Separar a ligação visual da física. Uma roda pode reunir eixo, aro, pneu e cubo. O pneu pode usar a mesma malha do aro, mas precisa de raio, ponto de contato e estado próprios. A roda deve apontar para uma única posição no eixo e ter vínculos explícitos de direção, tração e freio quando o runtime usar esses atributos.
- Portas usam pivô, eixo e curso de abertura. Vidros usam peça ou região e regra de material. Motor, radiador e outros componentes podem ter volumes funcionais mesmo quando faltam as respectivas malhas no arquivo.
- Registrar unidades e convenção de eixos no importador. Validar referências, ciclos de hierarquia, escalas, limites e números não finitos. Conferir o centro da roda física contra o visual e o alinhamento do veículo ao chão.
- Manter a malha detalhada, a malha simplificada e a colisão com papéis distintos. Veículos distantes preservam o LOD e o orçamento atual. O dano de um carro em jogo pertence à instância, com restauração completa no teste.
- Desenhar o contorno efetivo de colisão à parte dos limites visuais. Hoje o contorno usa círculos no plano horizontal. A altura do impacto é estimada nas colisões comuns, o que limita a distinção entre peças sobrepostas. Até haver contato 3D, usar volumes simples e mostrar a aproximação na prévia de dano.
- Calcular o estado de dano antes das decisões de renderização. Validar que a peça quebrada também some nos níveis detalhados e simplificados. Reaproveitar as perdas de potência e rodas existentes sem duplicar penalidades.

## Entregas

| Etapa | Entrega | Teste de aceite |
|---|---|---|
| 0. Diagnóstico | Escolher um carro íntegro e dois defeituosos. Capturar o original, a prévia e os dados efetivos. Classificar defeitos de conversão, montagem, material ou geometria. | Reproduzir pelo menos uma falha de alinhamento e uma falha de material, pivô ou malha com roteiro e capturas. |
| 1. Oficina de montagem | Catálogo, visor, árvore e gizmo. Corrigir orientação, escala, posição e raio das rodas, pivô da porta existente e material de vidro. Salvar a primeira variante em dados do projeto com restauração da versão anterior. | Corrigir um modelo real com roda deslocada ou girada, salvar, reabrir, gerar o carro da variante no jogo e verificar chão, esterço e giro. O carro original mantém os valores anteriores. |
| 2. Peças e reimportação | Preservar peças DFF e aceitar hierarquia GLB/glTF. Atribuição manual por nome, grupo de material ou ilhas desconectadas, com sugestões revisáveis. Abrir portas, isolar vidros e vincular as rodas aos eixos. Capturar a versão danificada existente quando a fonte a trouxer. | Reparar um carro com porta e vidro mal classificados. Reimportar com uma peça renomeada ou ausente e revisar o vínculo antes de publicar. |
| 3. Física e pista | Expor massa, parâmetro de aceleração existente e frenagem conforme a integração de cada campo. Mostrar origem, unidade, valor efetivo e limites. Comparar original e variante no mesmo percurso. | Comparar 0–100 km/h, distância de frenagem e velocidade máxima. O campo de aceleração deve alterar o resultado mensurável. Apenas a variante selecionada recebe os ajustes. |
| 4. Dano por componente | Prévia intacta, trincada, danificada e quebrada. Aplicar impacto controlado à peça pelo visor e em pista. Ligar primeiro vidro, pneu e motor à física e aos efeitos existentes. | Um impacto no vidro altera seu estado. Um pneu sem pressão altera a resposta do lado afetado. Um motor danificado reduz a força disponível. Reparar recompõe atributos, peças e estados. |
| 5. Expansão | Portas e capô empenados, radiador e aquecimento, LOD específico de dano, motos e modelos pesados conforme testes e uso. | Regredir carros antigos, tráfego distante, exportação offline e isolamento entre instâncias antes de publicar. |

## Registro do diagnóstico

O botão **Veículos** abre o inspetor 3D em modo de leitura. A ação **Inspecionar modelo** no gerador selecionado abre o mesmo visor. O inspetor oferece vistas fixas, níveis de detalhe, seleção de peças, destaque dos limites e marcação dos pivôs. As medidas pertencem ao modelo carregado, como ele é montado no jogo.

Rode `node engine/tools/diagnose-vehicles.js vw_gol br_coach pmerj_viatura_seda_3_pmerj` para reproduzir as medições. Sem IDs, o comando analisou 163 veículos do catálogo classificados como carros, com cinco alertas em dois modelos.

| Modelo | Evidência estática |
|---|---|
| VW Gol G2 | Referência sem alertas. As quatro rodas coincidem com o contato esperado. |
| Paradiso G7 | As quatro rodas estão 8 cm acima do contato esperado pela física, mesmo quando o centro de uma roda já está na posição prevista no manifesto. |
| Sedã 3 da PMERJ | Pivô da porta em X 0,950 m e Z 1,062 m, fora da malha medida nesses eixos. A geometria atribuída à porta também precisa ser examinada antes de corrigir o pivô. |

O teste desktop é `npm run test:editor -- --script engine/tools/test-vehicle-inspector-renderer.js`. A confirmação em jogo e as capturas para comparação antes/depois ficam para a primeira correção. O próximo trabalho é salvar uma variante de montagem e reproduzir o contato de roda ou a abertura da porta no jogo.

## Classificação e pontos de referência

No inspetor **Veículos**, selecione a categoria editorial do modelo, escolha a peça em **Mapeamento do modelo** e clique na superfície no visor. A marca mostra a posição em metros no sistema local do veículo. Um segundo clique reposiciona a marca. A opção **Limpar marcação** remove a marca escolhida do rascunho.

**Salvar mapeamento** grava `data/vehicle-mappings/<modelo>.json` e guarda a versão anterior em `data/.backup/vehicle-mappings/`. O Paradiso G7 começa como **Ônibus**. Os pontos guiam a futura associação de malhas, pivôs e volumes. A categoria do mapeamento é editorial e a física usa a classificação já definida no catálogo.

## Tração e direção

Na seção **Tração e direção**, escolha separadamente o eixo que recebe torque e o eixo que esterça. A lista usa a numeração de rodas do inspetor. Em um carro de tração traseira com direção dianteira, as rodas de trás recebem torque e as da frente esterçam, embora todas possam rodar em contato com a pista. A opção de dois eixos esterçantes move o traseiro no sentido oposto ao dianteiro, com metade do ângulo.

**Salvar eixos** grava um ajuste por modelo em `data/vehicle-drivetrains.json`. Abra um novo **Testar** para carregar. **Usar perfil original** remove o ajuste daquele modelo. A marcação visual de motor continua sendo um ponto de referência. O torque usa os eixos da física atual. O ajuste por roda individual e as motos ficam para uma etapa posterior.

## Órbita, reparo de montagem e pinturas

Arraste no visor para orbitar e role para aproximar. Os botões de vista reenquadram o veículo. O gesto de arrastar é separado do clique usado para marcar peças.

O carregador alinha as rodas de todos os modelos no jogo e no editor: pares do mesmo eixo espelhados no plano central da carroceria, com mesmo Y, Z e raio; bitolas quase iguais são unificadas e diferenças grandes (rodado duplo) ficam. A malha da roda é centrada no próprio eixo de giro. Os arquivos do modelo não mudam.

Em **Peças e ajustes**, clique numa peça no visor (sem marcação de mapeamento escolhida) ou na lista. Use **Mover**, **Girar** e **Escalar** (W, E, R) no gizmo ou os campos numéricos; **Desfazer**/**Refazer** (Ctrl+Z, Ctrl+Y) e **Restaurar peça**. Nas rodas, **Espelhar na roda oposta** copia o ajuste para o outro lado. Na porta do motorista continuam o pivô e **Abrir porta**. **Salvar reparo** grava `data/vehicle-repairs.json` (com backup); o jogo aplica pelo mesmo carregador, e o ajuste manual de roda vale sobre o alinhamento automático. As peças são os nós do DFF de origem, listados por `engine/tools/vehicle-parts.js`; sem DFF correspondente, só rodas e porta. As peças de baú não são editáveis.

**Pintura da família** alterna entre Belém, Sinoscap e São José no Comil Svelto. Os binários de malha e seis texturas são idênticos nas três variantes. A textura `skin` é diferente em cada uma. O jogo compartilha os recursos comuns e mantém os IDs de catálogo e os reparos por modelo. A análise do catálogo encontrou essa família como o único conjunto com malhas convertidas byte a byte idênticas.

O caminhão **1113 ou 1519** usa quatro recortes diferentes da mesma textura de baú. O importador separa esses recortes da carroceria, e cada instância usa um único painel. **Logo do baú** permite trocar a opção na prévia. A conversão local pode ser refeita com `node engine/tools/convert-vehicle-variant.js br_dft30 --replace`. A ferramenta preserva o pacote anterior em `assets/.backup/vehicles/`.

Esse caminhão também usa malhas próprias para seus três eixos. A importação preserva as seis rodas, centraliza cada malha no cubo e mantém a numeração das quatro posições que já existiam no inspetor. O eixo intermediário passa a girar e participar da suspensão como as demais rodas.

## Primeira variante com peças da importação

O sedã 3 da PMERJ tinha oito nós de malha cujo deslocamento local cancelava a posição dos encaixes. O preset `data/vehicle-import-variants.json` zera essas translações no importador para recolocar as quatro portas, capô, tampa do porta-malas e para-choques. A variante `pmerj_seda_3_reparado` tem seu próprio ID. Para gerá-la a partir dos assets locais, rode `node engine/tools/convert-vehicle-variant.js pmerj_seda_3_reparado`. O comando publica somente a variante e recusa sobrescrever um ID existente.

O conversor preserva onze peças em binários de oficina, com nome de origem, nó pai e pivô. O inspetor carrega essas malhas sob demanda em **Peças da importação**. **Testar veículo** abre o modelo selecionado no ponto inspecionado no mapa. O diagnóstico do pivô da porta passou na variante. A porta do motorista está articulada no runtime, e as demais peças já podem ser isoladas para preparação de reparo ou customização.

Para uma oficina de customização, um primeiro carro de referência pode ser o Jetta `br_vincent`. Ele já tem quatro rodas montadas separadamente, porta do motorista e três materiais que aceitam pintura. Uma primeira entrega de garagem pode combinar cor e jogos de rodas compatíveis, com prévia e configuração salva por carro. Depois, criar encaixes para para-choques, saias e aerofólios e validar folga, pivô e colisão para cada peça.

## Dano que vale implementar

| Parte | Primeiro comportamento | Expansão após teste |
|---|---|---|
| Vidro | Trinca e quebra localizadas por painel. | Permitir variante de malha quebrada e comportamento diferente no para-brisa. |
| Pneu e roda | Pneu furado reduz aderência naquela roda. Impacto forte aproveita a perda de roda que já existe. | Pressão gradual, aro empenado e suspensão danificada se os testes mostrarem resposta estável. |
| Motor | Impacto na zona do motor reduz potência em faixas. Estado crítico pode impedir que o motor funcione. | Radiador com perda de eficiência e aquecimento gradual, caso acrescente algo à condução. |
| Porta e capô | Abrir pelo pivô para verificar folgas. Usar malha de dano existente ou visual compatível quando disponível. | Travar abertura ou desprender a peça em impactos fortes com orçamento de detritos. |
| Carroceria | Aproveitar a deformação visual atual com colisão simplificada. | Reavaliar zonas e níveis de detalhe depois de medir custo na rua. |

Edição de topologia, geração automática de peças a partir de faces soldadas, colisão baseada em cada triângulo e simulação estrutural ficam fora das primeiras entregas. Quando material e ilhas desconectadas não forem suficientes, exportar para corrigir no Blender e reimportar preservando a associação de peças é o caminho inicial.

## Verificação e divisão do trabalho

- **Luna, esforço baixo** inventaria modelos e defeitos, roda verificações e compara capturas. **Sol, esforço baixo ou médio** implementa painel, seleção, gizmo e testes com contratos definidos. **Astra, esforço médio** revisa conversão e compatibilidade, regras entre peças e física, além do custo de dano em cena. Cada agente recebe arquivos e um critério de aceite.
- Testes automatizados cobrem importação, eixos, referências, gravação, reabertura e isolamento de variantes. Rodar `npm run test:physics` e `npm run test:physics-world` e usar um cenário com partida, frenagem e impactos conhecidos. No Electron, verificar edição, validação, comparação e viagem de ida e volta ao jogo sem gravar os efeitos da sessão de teste.
- Reaproveitar o padrão de gizmo, transação por arrasto e histórico do Editor de Sockets. Os sockets de arma existentes são específicos de acessórios do personagem. Veículos precisam de dados próprios para encaixes e pivôs.
- Medir quadro de referência com carros intactos e com dano perto e longe, na mesma cena. Preservar o caminho dos modelos antigos e medir física, geometria e objetos descartados antes de liberar o recurso para o tráfego inteiro.

Referências de formato e autoria: [especificação glTF 2.0](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html) e [separação por material e por partes soltas no Blender](https://docs.blender.org/manual/en/5.2/modeling/meshes/editing/mesh/separate.html).
## Classificação da biblioteca

O catálogo separa a carroceria (`vehicleType`) da função (`serviceRole`). Por exemplo, uma Hilux da ROTA é uma picape policial e o veículo dos bombeiros é um caminhão. Os filtros podem ser combinados. O cadastro permite ajustar os dois campos por veículo. As classificações descrevem o catálogo e servem como base para futuros presets.

No Studio, **Voltar à biblioteca** restaura a lista com a seleção e os filtros anteriores quando a navegação começou na biblioteca.

