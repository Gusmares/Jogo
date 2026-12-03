# Graph Editor

Na timeline abra **Graph Editor** e clique em **Curvas / Dope Sheet**. Escolha um canal: posição, escala ou rotação Euler XYZ em graus, propriedade numérica ou influência IK. O canal começa com os keyframes existentes; a primeira alteração cria um override de curva no clipe.

Clique numa chave para editar tempo, valor, interpolação e tangentes. Arraste a chave ou seus handles. A interpolação escolhida controla o segmento que sai da chave: Constant, Linear, Bézier, Hermite, Ease In, Ease Out ou Ease In Out. Esses modos também funcionam como presets. As tangentes podem ser automáticas, livres ou alinhadas; **Ponderadas** habilita comprimentos variáveis dos handles. Os comprimentos Bézier são limitados a metade do segmento para manter o tempo monotônico.

Roda dá zoom horizontal, Shift+roda dá zoom vertical e botão central/direito arrastado desloca a vista. **Enquadrar** ajusta os limites. **Normalizar vista** mostra os valores entre 0 e 1 sem alterar a animação; desligue para editar handles. Velocidade e aceleração podem ser exibidas como derivadas numéricas. **Aplicar v/a** define as derivadas iniciais do próximo segmento Hermite, ajustando também sua tangente final. Derivadas em descontinuidades não representam velocidades físicas finitas.

Extrapolação: constante, linear, cíclica ou cíclica com offset. O modificador de ruído é determinístico e suave, com amplitude, frequência e seed. **Suavizar** aplica uma média ponderada aos valores interiores. **Filtro Euler** desembrulha saltos de ±360° no eixo selecionado; não resolve todas as singularidades de Euler/gimbal lock. **Reduzir** remove chaves com erro abaixo da tolerância verificado em 513 amostras; não é uma garantia analítica entre amostras.

No modo Euler, cada eixo tem sua própria curva e handles. O modo **Quaternion · SLERP** reconstrói orientações e interpola pelo arco curto entre os tempos das chaves, usando Constant/Linear/easing temporal; os handles Bézier/Hermite dos eixos destinam-se ao modo Euler.

As curvas são salvas em `curves.channels`, com undo/redo. Elas substituem os canais originais na prévia enquanto existirem. Para voltar a editar exclusivamente os keyframes da Dope Sheet, use **Bake das curvas** ou **Remover override**. Stretch, corte, ripple e retime da timeline também transformam os tempos das curvas.

## Prévia e integração com o jogo

O runtime atual não interpreta handles. A engine compila as curvas de posição/rotação/IK para a prévia: no mínimo 60 amostras/s, limitadas a 600 amostras por canal. Em clipes longos, a resolução temporal diminui; transições Constant são aproximadas entre amostras. Escala e propriedades são avaliadas diretamente na prévia do editor. Posição, escala e influência IK respeitam os limites do formato.

Salvar preserva as curvas editáveis. **Bake das curvas** converte seus resultados em keyframes convencionais e remove os overrides; pode ser desfeito. É necessário fazer bake para o jogo usar posição/rotação/IK das curvas. Escala e propriedades continuam dependendo do suporte correspondente no runtime do projeto, como na etapa anterior.

Testes: `node engine/tools/test-curve-model.js`, `node engine/tools/test-timeline-api.js` e `npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/test-anim-curves.js`.
