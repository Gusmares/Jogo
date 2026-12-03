# Animation Retargeting

Abra **Retargeting · origem → destino** na barra da timeline. O módulo gera novos clipes amostrados; não modifica o clipe nem o esqueleto original. Perfis ficam em `data/retarget-profiles/`, com backup ao sobrescrever. As saídas ficam na biblioteca de animações do projeto.

## Fluxo de trabalho

1. Abra um personagem e clipe editável. Clique em **Preparar perfil**. Selecione os personagens de origem e destino, ou importe esqueletos JSON.
2. Clique em **Usar clipe aberto** para capturar uma cópia avaliada do clipe, incluindo suas curvas, rig e camadas. Alternativamente, importe um clipe JSON já consolidado.
3. Escolha Automático/NEON, Mixamo, Unreal Mannequin ou 3ds Max Biped e clique em **Mapear automaticamente**. Os presets reconhecem convenções de nomes; não importam arquivos dessas plataformas. Correspondências ambíguas ficam sem mapa. Confira o contador de cobertura e ajuste cada associação manualmente. Ossos sem mapa permanecem na referência do destino.
4. Configure **Retarget Pose** para origem e destino. T-Pose e A-Pose alinham a direção dos braços no plano XY; os campos XYZ permitem corrigir cada rotação local. **Ver poses de referência** mostra ambas as referências. A orientação padrão assume Y para cima; esqueletos com outros eixos precisam da correção XYZ. Os presets não inferem a anatomia de rigs arbitrários.
5. Ajuste a razão de altura, proporções e root motion. **Calcular altura** usa a extensão vertical das posições dos ossos na referência. Prefira valor manual para esqueletos com acessórios ou poses que distorçam essa medida.
6. Para retarget IK, revise as cadeias e habilite **IK nas cadeias**. O editor reconhece braços e pernas; o campo aceita cadeias manuais como `braço:2,3,4>12,13,14`, uma por linha. A primeira lista contém IDs da origem, a segunda do destino; cada lista deve seguir a hierarquia. O solver FABRIK transfere a posição relativa do efetor, escalada pela altura, preservando os comprimentos do destino. Alvos inalcançáveis ficam no alcance máximo; não há garantia de contato com chão/objetos nem prevenção de colisões.
7. Use **Preview lado a lado**. A origem aparece à esquerda, o destino à direita, sincronizados com o cursor da timeline, limitados à duração do clipe. Personagens selecionados exibem a malha; esqueletos importados por JSON exibem linhas ósseas. O preview não altera a animação aberta.
8. **Salvar animação retarget** cria um clipe independente, pronto para edição na biblioteca. **Salvar perfil** preserva esqueletos de referência, mapeamento, cadeias e opções. **Duplicar perfil** cria outro identificador sem substituir o perfil anterior. **Atualizar perfis** lista os perfis do projeto para carregar.

## Lote e formatos

Selecione vários clipes da biblioteca com Ctrl/Shift e clique em **Retarget do lote selecionado**. Todos precisam corresponder ao esqueleto de origem do perfil. O lote valida e gera todas as saídas antes de começar a salvar, usa IDs novos e informa as saídas já salvas caso uma gravação falhe. Clipes de lote com rig, IK, curvas ou NLA precisam de bake prévio. O lote não altera as fontes.

O esqueleto JSON usa `{ "name": "Personagem", "bones": [...] }`. Cada osso contém `id`, `name`, `parent` (ID do pai ou `null`), `pos` (XYZ em metros), `rot` (quaternion XYZW normalizado) e `scale` (XYZ). Pais precedem filhos e há uma única raiz. Também é possível usar um JSON exportado pelo Skeleton Editor, cujos campos adicionais são ignorados. O clipe importado usa o formato JSON de animação da engine, com canais locais absolutos e os mesmos IDs do esqueleto de origem.

Esta etapa não inclui leitores FBX/BVH/glTF. Animações dessas bibliotecas precisam ser convertidas ao formato da engine. Os presets Mixamo/Unreal/Biped auxiliam o mapa dos ossos; não garantem mapeamento facial, twist bones ou rigs não humanoides. Eventos do clipe são copiados; propriedades personalizadas, áudio, constraints e sockets não são retargetados. A saída contém posição, rotação e escala amostradas, sem dependência do perfil para reprodução.

Limites: 64 ossos por esqueleto, 16 cadeias, 600 chaves por canal, 32 clipes por lote e 128 perfis no projeto. Aplicam-se os limites de duração e tamanho do formato de animação existente. A malha/esqueleto de destino deve existir no projeto para usar o resultado com esse personagem.

Referência conceitual para cadeias e poses equivalentes: [IK Rig Animation Retargeting — Epic Games](https://dev.epicgames.com/documentation/en-us/unreal-engine/ik-rig-animation-retargeting-in-unreal-engine). A implementação é própria, em Three.js r128.

Testes: `node engine/tools/test-retarget-core.js`, `node engine/tools/test-retarget-api.js` e `npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/test-anim-retarget.js`.
