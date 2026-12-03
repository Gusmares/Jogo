# Rigging, IK e FK

Em Animação, abra **Rigging · IK / FK** na timeline. FK continua sendo a edição manual dos ossos com os gizmos. Para IK, escolha uma mão/pé e um solver, depois **Criar IK**. O nó contém IDs de ossos consecutivos; é possível editar a cadeia para usar outros membros do esqueleto.

## Solvers e alvos

- **Two Bone IK:** solução analítica para raiz, articulação intermediária e extremidade, com pole para orientar a dobra.
- **FABRIK:** reposicionamento iterativo da cadeia preservando comprimentos, convertido em rotações das articulações.
- **CCD:** rotações iterativas, da extremidade para a raiz; aplica os Joint Limits do rig a cada iteração.
- **Full Body IK:** múltiplos effectors de mãos/pés, cadeias compartilhadas e deslocamento limitado da raiz. A mobilidade da raiz e as iterações são ajustáveis. É um solver iterativo próprio baseado em CCD, não uma implementação do PBIK da Unreal. Alvos conflitantes ou inalcançáveis podem deixar erro residual.

Selecione o controlador na lista ou no grafo para anexar o gizmo. W move e E gira. Controles têm nome, tamanho e formas esfera/caixa/anel. Posição pode ser editada numericamente. O pole é um controlador independente.

**IK → FK (snap)** grava a pose resolvida no frame atual e desliga o nó. **FK → IK (snap)** encaixa alvo e pole na pose atual e religa. Essas ações preservam a pose corrente; não criam automaticamente uma transição animada entre modos.

**Foot / Hand Lock** captura posição e orientação da extremidade num alvo em espaço de mundo e liga sua influência. Desligue o nó para liberar. Não há detecção automática de contato ou raycast de terreno. A influência aceita valores 0–1 e insere uma chave no tempo atual.

**Space Switching** suporta mundo, personagem e osso selecionado, mantendo a transformação mundial do controlador durante a troca.

## Constraints

Selecione o osso e use **Criar constraint**. A fonte pode ser um controlador ou o ID de outro osso.

- Look At/Aim alinham um eixo local configurável à direção do alvo. A diferença de uso é semântica; ambos usam alinhamento de eixo, sem estabilizador de roll/up-vector adicional.
- Parent combina posição/rotação; Copy Rotation e Copy Position copiam somente seu componente. **Manter offset** captura a diferença da pose atual.
- Distance mantém a distância configurada entre osso e fonte.
- Stretch ajusta a translação do filho direto para alcançar a distância ao alvo, limitado pelo fator máximo; não altera skin weights nem o esqueleto salvo.
- Joint Limits restringe Euler XYZ local por eixo, em graus. São restrições duras aplicadas ao final; com FABRIK/Two Bone podem reduzir a precisão do alvo. CCD também as aplica durante a solução.

## Grafo visual

**Grafo / Dope Sheet** alterna o canvas. Arraste cartões para organizar; botão central/direito desloca e roda aproxima/afasta. Clique na saída e depois na entrada para conectar:

- Controlador → nó define a fonte/alvo.
- Nó → nó define uma dependência de execução.

O grafo é executado em ordem topológica. Ciclos e referências inválidas são rejeitados. **Desconectar entradas** remove dependências de execução; os campos Alvo/Pole/Fonte mudam as fontes. Full Body cria seus quatro effectors automaticamente. Não é um editor de código ou grafo matemático arbitrário: trabalha com os tipos de nó oferecidos.

## Persistência e bake

O campo `controlRig` do clipe guarda nós, controles, espaços, pesos e disposição do grafo. Salvar o clipe persiste o rig; undo/redo usa o histórico do editor. A avaliação ocorre depois da animação, do IK legado e da composição no palco. Pose Mode e Skeleton Editor suspendem esta camada.

**Bake rig no clipe** avalia todos os frames e grava posição, rotação e escala, removendo o rig, curvas e IK procedural da cópia editável. É desfeito com Ctrl+Z e só vai ao disco ao salvar. Limites atuais: 600 chaves por canal, 64 ossos, 64 nós/controladores e 16 effectors por Full Body. O jogo não executa o grafo: use bake para levar as rotações/posições ao runtime. A extensão de escala continua dependendo do suporte do jogo.

Referências: [Two Bone IK da Unity](https://docs.unity.cn/Packages/com.unity.animation.rigging%401.3/manual/constraints/TwoBoneIKConstraint.html) e [Full Body IK da Unreal](https://dev.epicgames.com/documentation/unreal-engine/control-rig-full-body-ik-in-unreal-engine).

Testes: `node engine/tools/test-rig-core.js`, `node engine/tools/test-timeline-api.js` e `npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/test-anim-rig.js`.
