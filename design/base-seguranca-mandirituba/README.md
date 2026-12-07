# Central de Segurança de Mandirituba

Modelo para o NEON COAST baseado nas fotos fornecidas da fachada grafite. O volume, as dimensões e os acabamentos foram estimados pelas referências. Os três emblemas são ilustrações redesenhadas para o cenário.

O arquivo **base-seguranca-mandirituba.glb** contém a fachada, o interior e o calçamento imediato em um único modelo autocontido. A cena mede aproximadamente **25,16 × 8,32 × 24,66 m** em largura, altura e profundidade. O interior é fictício, com recepção, espera, atendimento, arquivo, sala de reunião e estações administrativas no segundo pavimento. A abertura sob a marquise está livre.

## Importação no NEON ENGINE

Use **Importar modelo 3D**, selecione o GLB e mantenha a unidade em **Metros**, com **Z para cima** desmarcado. O modelo usa Y para cima e a entrada está voltada para +Z. As texturas PBR e os letreiros já estão incorporados. A frente do acesso e do estacionamento termina em Z = 16,65 m na origem do arquivo. Em uma rua modular, alinhe essa borda à face interna da calçada da via e ajuste a cota do conjunto conforme o trecho. O meio-fio frontal integra a via modular. O material das paredes usa o [reboco PBR neutro](../materiais/reboco-pintado/README.md), tingido por material.

Para posicionar o cenário visual, desative **Sólido**. A caixa de colisão padrão do objeto inteiro pode bloquear o acesso. As superfícies pisáveis, a colisão das paredes e escadas e a iluminação interativa dependem da integração no mapa.

Para regenerar o modelo, execute na raiz do repositório:

```powershell
node design/base-seguranca-mandirituba/gerar-modelo.cjs
```


