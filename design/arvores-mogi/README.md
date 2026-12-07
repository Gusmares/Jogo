# Árvores de Mogi das Cruzes

Modelos individuais para compor praças, canteiros e ruas do NEON COAST. Os portes são opções de composição para o jogo.

| Modelo | Arquivo | Altura | Triângulos |
|---|---|---:|---:|
| Jerivá alto | jeriva-alto.glb | 11,40 m | 20.200 |
| Jerivá jovem | jeriva-jovem.glb | 6,59 m | 15.350 |
| Ipê-amarelo em flor | ipe-amarelo.glb | 8,32 m | 21.364 |
| Quaresmeira em flor | quaresmeira.glb | 10,24 m | 20.864 |
| Manacá-da-serra em flor | manaca-da-serra.glb | 6,05 m | 19.484 |
| Sibipiruna de copa verde | sibipiruna.glb | 10,15 m | 30.674 |

Os GLBs têm texturas incorporadas, usam metros e Y para cima. A base do tronco está no nível do solo e as árvores podem ser importadas separadamente pelo NEON ENGINE. Os modelos são detalhados para uso em praças e pontos de interesse. A colisão precisa ser definida por tronco na integração, pois o colisor padrão do modelo abrange também a copa.

A escolha das espécies se baseia no [levantamento da arborização do centro de Mogi](https://www.infraestruturameioambiente.sp.gov.br/institutodebotanica/wp-content/uploads/sites/235/2019/04/anais_21_22_04_2019.pdf#page=143), na [atualização publicada pela Universidade de Mogi das Cruzes](https://www.umc.br/_img/_diversos/pesquisa/pibic_pvic/XXII_congresso/artigos/a/Yolanda_Rafaela_Racanelli.pdf#page=3) e nas [ações de plantio do município](https://www.mogidascruzes.sp.gov.br/pagina/conselho-de-saude/noticia/prefeita-mara-bertaiolli-participa-de-plantio-de-730-mudas-na-avenida-prefeito-waldemar-costa-filho).

Para regenerar os arquivos a partir da raiz do repositório:

```powershell
node design/arvores-mogi/gerar-arvores.cjs
```
