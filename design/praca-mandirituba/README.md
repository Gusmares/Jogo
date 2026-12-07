# Igreja e praça de Mandirituba

Modelo 3D para o NEON COAST, construído a partir das fotos fornecidas. As medidas e o traçado foram estimados pelas referências visuais.

| Arquivo | Conteúdo | Largura × altura × comprimento |
|---|---|---:|
| igreja-e-praca-mandirituba.glb | Conjunto alinhado para importar de uma vez | 44,23 × 38,10 × 99,11 m |
| igreja-mandirituba.glb | Fachada, portal, campanário, cobertura e nave mobiliada | 23,60 × 32,86 × 34,25 m |
| interior-mandirituba.glb | Interior separado, com a origem do conjunto | 16,13 × 11,12 × 33,38 m |
| calcamento-mandirituba.glb | Passeios, canteiros vazios, escadaria e balaustrada com mosaico | 44,23 × 6,73 × 69,02 m |

As paredes de reboco ocre, as molduras, a pedra, a cerâmica e a cobertura têm texturas PBR originais, com mapas de cor, normal e rugosidade incorporados aos GLBs. A praça está pronta para receber as árvores como objetos separados. O interior é uma interpretação sem fotos de referência. Tem seis pares de pilares, 24 bancos de madeira, piso com corredor em terracota, teto abobadado, luminárias e presbitério com altar, retábulo e ambão.

O patamar da igreja fica nivelado. Depois da escadaria, o calçamento desce 5° (8,75%) no sentido +Z, com cerca de 5,2 m de desnível até a extremidade inferior. O ângulo foi estimado pelas fotos. Para alinhar com a cota do patamar ao colocar o conjunto, desmarque a centralização na importação; a parte baixa fica abaixo da origem e precisa de terreno compatível.

## Importação no NEON ENGINE

Use **Importar modelo 3D**. Selecione o GLB do conjunto para colocar a implantação alinhada de uma vez. Mantenha a unidade em **Metros** e deixe a conversão **Z para cima** desmarcada, pois os arquivos usam Y para cima. Ao importar igreja e calçamento separadamente para combiná-los, desmarque também a centralização em ambos e coloque-os na mesma posição e rotação para preservar a origem compartilhada.

Para colocar o conjunto como cenário visual, desative **Sólido**. O colisor padrão do objeto importado é uma caixa que abrange o modelo e pode bloquear toda a praça ou fechar o portal. As superfícies pisáveis, a colisão detalhada do acesso e a iluminação da nave ficam para a integração no mapa. O GLB separado do interior serve para edição ou reuso. O arquivo da igreja e o conjunto completo já incluem o interior. A entrada fica sem folhas de porta, com o vão livre abaixo da bandeira de vidro para a futura porta interativa.

Para regenerar os GLBs a partir do código-fonte, execute na raiz do repositório:

```powershell
node design/praca-mandirituba/gerar-modelos.cjs 5
```




