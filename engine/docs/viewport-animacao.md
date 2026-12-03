# Viewport de animação

As opções ficam em **Viewport · opções**, no canto superior direito da área 3D.
O palco é uma cena separada do mapa, renderizada somente durante a edição de animação.

## Controles

- Botão direito: orbitar. Botão do meio ou Shift + direito: deslocar a câmera.
- Roda ou botões −/+: aproximar/afastar. F: foco no osso. Corpo inteiro: reenquadrar.
- Frente, trás, lado e topo funcionam em perspectiva e ortográfica.
- W/E/R: posição, rotação e escala. L percorre global, local e osso pai.
- Shift/Ctrl + clique na hierarquia ou no viewport: selecionar vários ossos.
- O último osso selecionado é o pivô; filhos selecionados acompanham o pai sem receber a transformação duas vezes.

## Exibição

Wireframe, Solid, Textured sem iluminação e Lit com iluminação. X-Ray usa transparência da malha.
O esqueleto pode aparecer sobre a malha. Ocultar/isolar usa a região de influência dominante dos ossos selecionados e seus descendentes; não recorta triângulos nas fronteiras.
Armas anexadas podem ser exibidas ou ocultadas.

Grid e chão têm controles independentes. Estúdio, sala, escada e obstáculo são os cenários disponíveis, com tamanho, cores e luz principal/ambiente ajustáveis.

## Diagnóstico e comparação

Onion Skin mostra uma pose anterior e uma posterior, com intervalo em segundos ajustável.
A trajetória amostra 49 pontos do osso selecionado durante o clipe. A trajetória é da pose no palco; não simula deslocamento do personagem no mundo.
Limites são guias angulares configurados pelo usuário para o osso, relativos ao pai, com escolha de eixo X/Y/Z. Não são limites anatômicos inferidos nem restrições físicas automáticas.

Até quatro personagens adicionais podem ser carregados com roupa e clipe próprios. Eles compartilham o tempo do editor com deslocamento temporal, velocidade e posição lateral individuais. A edição de ossos ocorre no personagem principal; os adicionais servem para comparação simultânea.

## Escala

A engine preserva `bones[id].scale: [[tempo,x,y,z], ...]`, com valores de 0,01 a 10. A trilha participa do gizmo, desfazer/refazer, timeline, mover/duplicar quadros, cortar/esticar duração, reamostragem e fechamento de loop.
O palco aplica essa trilha depois da avaliação da pose. O runtime atual do projeto NEON COAST ainda ignora escala: usar essa extensão em gameplay requer integração no código do projeto. As outras trilhas continuam compatíveis com o runtime existente.

## Verificação

`npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/test-anim-viewport.js`

O teste cria um clipe apenas na memória e confere câmera, materiais, escala, seleção, desfazer, personagens, onion skin, trajetória, limites e limpeza ao sair. Não salva animações ou mapas do usuário.
