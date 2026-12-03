# Skeleton Editor

Abra **Animação → Viewport · opções → Abrir Skeleton Editor** depois de carregar o personagem.

O modo estrutural pausa a animação e apresenta a Rest Pose. As alterações são realizadas em uma cópia da malha e do rig, sem modificar os assets originais.

## Estrutura e organização

- Árvore hierárquica, busca por nome e filtro de Bone Collections.
- Criar, renomear, duplicar e espelhar um osso em X local. IDs são estáveis e usados pelas trilhas.
- Alterar parentesco preserva a transformação mundial na pose atual e rejeita ciclos.
- Excluir transfere filhos, pesos, alvos virtuais e sockets para o pai. A raiz não pode ser excluída.
- Coleções são nomes editáveis; as regiões corporais são preenchidas inicialmente a partir dos grupos existentes.
- Ocultar/isolar afeta a representação dos ossos. Bloquear impede alterações estruturais e de transformação no osso.
- Limite atual: 64 ossos, compatível com o formato de animação da engine.

## Transformações e poses

Posição do pivô e orientação são editadas numericamente no espaço do pai. Alterar comprimento ajusta os deslocamentos dos filhos imediatos. Eixos individuais mostram orientação e comprimento, inclusive nos ossos terminais. Reset retorna à transformação existente ao abrir o editor.

Rest Pose e Bind Pose podem ser visualizadas separadamente. **Usar Rest Pose como Bind Pose** recalcula as inversas de vínculo da malha. Essa operação participa do desfazer/refazer.

Virtual Bones são referências de posição dirigidas por outro osso, convertidas para o espaço do pai. Não são um solver de IK.

Limites de rotação têm mínimo/máximo nos três eixos relativos à Rest Pose. O preview de animação aplica esses limites. Os presets de cotovelo/joelho usam X como eixo de flexão e precisam ser ajustados à orientação de cada rig; não há inferência anatômica automática.

## Sockets e pesos

Sockets são pontos nomeados associados a um osso, com posição e rotação locais e eixos visíveis. São salvos no rig; o editor de sockets de armas existente continua usando seu formato próprio.

Skin Weights são inspecionados por índice de vértice, com mapa de cores do osso selecionado. É possível editar o peso numericamente; as outras influências são normalizadas, mantendo até quatro por vértice. Esta versão não oferece pintura por pincel.

## Salvar e validar

**Salvar rig** grava `data/skeletons/<skin>.json`. As versões anteriores ficam em `data/.backup/skeletons/`. O editor carrega o rig salvo ao montar o personagem novamente.

O validador verifica raiz única, parentesco, ciclos, IDs, nomes, transformações, limites, alvos virtuais, sockets, quantidade de influências e soma dos pesos. A quantidade de vértices também é conferida ao aplicar o rig à malha.

Esses arquivos são consumidos pela engine. O runtime do jogo ainda precisa de integração para utilizar os rigs editados durante a gameplay.

## Testes

```powershell
node engine/tools/test-skeleton-api.js
npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/test-skeleton-editor.js
```

Os testes da API usam uma pasta temporária; os testes visuais/estruturais usam apenas dados em memória e não salvam mudanças no projeto.
