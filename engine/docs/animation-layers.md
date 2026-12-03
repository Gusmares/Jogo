# Animation Layers e NLA

No editor de animação, abra **Animation Layers · NLA** na barra da timeline. O botão **NLA / Dope Sheet** alterna a visualização. A paleta usa cinzas e tons discretos de azul e bege.

- Crie uma camada, escolha um clipe salvo e adicione um strip. Também é possível copiar o clipe base ou a composição atual como subsequência.
- Arraste o corpo do strip para mover; arraste as bordas para alterar sua duração. Os campos permitem valores exatos. Ctrl + roda amplia o tempo; Shift + roda desloca horizontalmente; roda desloca as camadas.
- As camadas de cima têm maior prioridade. Subir/Descer muda a ordem; Excluir remove a camada ou strip selecionado. Undo recupera as operações.
- **Override** interpola com a pose resultante das camadas inferiores. **Additive** aplica a diferença em relação à pose no início do trecho da fonte, em coordenadas locais dos ossos. Rotações usam quaternions e escalas usam razões.
- O campo Peso cria/atualiza uma chave no cursor. **Keys de peso** permite editar e excluir chaves como `0:0; 0.5:1; 2:0`. Os pesos interpolam linearmente.
- Máscaras podem usar o corpo inteiro, os ossos selecionados, regiões por nome ou IDs explícitos. Máscara vazia não afeta nenhum osso. Mute exclui a camada da avaliação; Solo restringe às camadas solo; Lock protege sua edição.
- Ajuste início/fim da fonte, repetição, reverso e fades. **Crossfade sequencial** sobrepõe os strips da camada selecionada. Durante a sobreposição, os pesos das fontes são normalizados.
- **Time Remap** usa pontos normalizados `tempo:posição na fonte`, por exemplo `0:0; 0.5:0; 1:1` segura a primeira pose na metade inicial. Cada repetição usa esse remapeamento.
- **Mesclar resultado em camada** consolida toda a composição visível em uma camada override. **Bake no clipe** converte o resultado em canais de posição, rotação e escala, removendo NLA, curvas e rig já avaliados. Ambas as operações aceitam Undo.

As fontes são snapshots embutidos: editar a composição não modifica o clipe salvo de origem. Subsequences também são snapshots, sem ligação dinâmica ou ciclos. Fontes com IK, rig ou curvas são amostradas ao adicionar; eventos, áudio e propriedades personalizadas das fontes não são sobrepostos pelo NLA. A composição é esquelética. A avaliação acontece após os canais base e o Control Rig.

Limites: 120 segundos, 32 camadas, 128 strips por composição, 32 fontes contando subsequências, quatro níveis de subsequências e 600 chaves por canal no bake. O limite de tamanho do documento da engine também se aplica. Para cortar/retimar toda a composição, use o Clip Editor, que materializa as camadas antes da operação. O corte antigo da timeline é recusado se invalidar strips.

O runtime do jogo ainda não avalia NLA. Faça **Bake no clipe** e salve a versão consolidada para uso no jogo. O arquivo original e o histórico de undo do editor permitem voltar à composição durante a sessão; salve uma cópia da composição antes de exportar o resultado consolidado.

Validação: `node engine/tools/test-nla-core.js` e `npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/test-anim-nla.js`.
