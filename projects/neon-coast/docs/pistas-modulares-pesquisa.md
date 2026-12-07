# Pistas modulares: guia técnico (pesquisa)

Objetivo: regras numéricas, baseadas em engenharia real e em técnicas de jogos, para o implementador montar ruas, avenidas, rodovias e estradas de chão por módulos/splines, com pontes, pilares, aterros, bueiros e conformação ao terreno. Unidade do jogo: 1 unidade = 1 m.

Convenções deste documento:
- **[FONTE]** = número tirado de manual/artigo citado ao fim do tópico (conversões ft->m feitas aqui).
- **[DERIVADO]** = calculado a partir de fórmula de engenharia citada.
- **[REC]** = recomendação deste guia para o jogo (julgamento, calibrado com as faixas reais). Não é norma.
- Itens marcados "(não verificado)" são prática corrente que eu não consegui confirmar em fonte aberta nesta pesquisa.

Lacunas honestas: não encontrei documentação aberta e confiável sobre o sistema de ruas do GTA SA/V, do CityEngine, nem do RoadArchitect. Para Cities: Skylines só achei dados de mods. As técnicas de jogo abaixo vêm de Unreal (docs oficiais), EasyRoads3D (manual), tutoriais de carving por spline e issues de projetos sobre altura de terreno.

---

## 1. Ponte/viaduto vs aterro vs bueiro vs vau

### 1.1 Definições reais
- **Ponte** (norma norte-americana NBIS, 23 CFR 650.305): estrutura com abertura medida no eixo da via **> 20 ft = 6,1 m** entre faces de apoio. Bueiro celular (caixa) com vão estrutural > 6,1 m já é tratado como ponte (WSDOT). Abaixo de 6,1 m é "bueiro".
- **Bueiro de grande vão**: 20 a 40 ft (6,1 a 12 m) aparece na literatura FHWA como "long-span culverts".
- **Aterro com bueiro** vence a ponte quando o vale/curso d'água é estreito e raso; **ponte/viaduto** vence quando o vão livre é grande, a altura do greide sobre o terreno é grande (aterro vira volume enorme e instável), ou o espaço lateral é limitado (urbano).
- Não existe altura de "virada" universal em fonte aberta: o TRB trata como otimização de custo anual (aterro vs vão da ponte). O que há de objetivo:
  - Aterros de solo granular acima de ~3 m (10 ft) passam a ter recalque como questão de projeto (VTRC).
  - Aterro com talude 2H:1V tem pé de base B = largura da plataforma + 4*H. Para H = 6 m e plataforma de 12 m, B = 36 m; para H = 10 m, B = 52 m. É isso que torna aterro alto inviável em rua/avenida urbana.

### 1.2 Bueiros (drenagem transversal)
- **Tubular (BSTC, DNIT)**: diâmetros 0,60 a 1,50 m, em 1 a 3 linhas; espaçamento entre linhas >= 1,5 x diâmetro externo, mínimo 0,60 m.
- **Celular (BSCC, DNIT)**: células quadradas ou retangulares de 1,0 x 1,0 a 3,0 x 3,0 m moldadas no local; pré-moldadas de 1,0 a 4,0 m. Álbum DNIT cobre alturas de aterro de 0 a 15 m (estrutura dimensionada pela altura de aterro).
- Altura de água a montante: HW/D <= 1,25 (WSDOT, 25 anos) a 1,5 (Oklahoma, Wisconsin). Cobertura mínima sobre o tubo: 0,30 m (12 in) em estradas em geral; em estrada não pavimentada, cobertura >= metade do diâmetro e nunca < 0,30 m (Alabama) ou >= 1 diâmetro (NY).
- Estrada de chão, drenagem transversal: diâmetro mínimo 18 in = 0,45 m (Alabama, NY). Fontes canadenses pedem 0,60 m.

### 1.3 Vau / travessia de baixo nível (estrada de chão)
- Vau (ford) ou travessia com tubos (vented ford): curvas de acesso com rampa <= 10% (USFS e Iowa); o fundo do vau precisa de curva vertical suave para não raspar o carro; cobertura mínima 0,30 m sobre tubos.
- Valeta de drenagem larga (broad-based dip): trecho de 4,5 a 23 m (15 a 75 ft), contra-rampa ~3%, 0,30 a 0,45 m abaixo do greide. Espaçamento entre dispositivos de drenagem depende da rampa (mais íngreme = mais próximo); fórmula garbled na fonte, não usar sem conferir.

### 1.4 Regra prática para o jogo [REC]
| Situação | Rua / Avenida / Rodovia | Estrada de chão |
|---|---|---|
| Altura do greide sobre o terreno H <= 3 m, sem água | Aterro | Aterro |
| Curso d'água, largura (vão) <= 1,5 m | Bueiro tubular Ø 1,0 a 1,5 m | Bueiro tubular Ø 0,6 a 1,0 m |
| Vão 1,5 a 3 m | Bueiro tubular 2 a 3 linhas ou celular 2x2 | Celular 2x2 ou tubular em linha dupla |
| Vão 3 a 6 m | Bueiro celular 3x3 (1 a 3 células) | Celular 3x3, ou vau se a água for rasa |
| Vão > 6 m ou água permanente larga | Ponte | **Vau (travessia de baixo nível)**; se não der, o roteador deve desviar. NUNCA ponte |
| H entre 3 e 6 m, vale curto (<= 40 m) | Aterro (talude 2:1) se espaço sobrar; senão muro de arrimo | Aterro, talude 2:1 a 3:1 |
| H > 6 m (urbano) ou H > 8 m (rodovia aberta), ou vale > 60 m com H > 4 m | Ponte/viaduto com pilares | Reduzir o greide (corte/aterro mais suave) ou desviar. Nunca ponte |
| Cruzamento com outra via (desnível) | Viaduto, gabarito vertical >= 5,2 m | Não faz desnível; estrada de chão cruza em nível ou termina |

Histerese para detecção automática (padrão do EasyRoads3D v3.2+: liga ponte quando a diferença terreno/estrada passa de um limiar e desliga quando cai abaixo de outro): ligar ponte com H > 6 m, desligar com H < 3 m; vão mínimo de ponte 30 m; se dois trechos de ponte estiverem a menos de 40 m um do outro, unir em uma só (não vale fazer corcova de aterro entre eles).

Gabaritos verticais para viaduto sobre via: 16,5 ft = 5,03 m (WSDOT, ponte nova sobre rodovia), 16 ft = 4,9 m (Interstate), passarela 17,5 ft = 5,33 m, ferrovia 23,5 ft = 7,2 m. [REC] 5,2 m sob qualquer viaduto; 5,5 m sob passarela; 7,5 m sobre ferrovia. Sobre água: fundo da viga >= nível de cheia + 1,0 m (não verificado, prática comum).

Fontes: 23 CFR 650.305 via WSDOT Design Manual cap. 720 (https://wsdot.wa.gov/publications/manuals/fulltext/m22-01/720.pdf); NDLTAP NBI (https://www.ndltap.org/resources/downloads/bridge-manual-nbi-pontis.pdf); TRB Bulletin 320 (https://onlinepubs.trb.org/Onlinepubs/HRBbulletin/320/320-004.pdf); VTRC 00-R4 (https://vtrc.virginia.gov/media/vtrc/vtrc-pdf/vtrc-pdf/00-r4.pdf); DNIT manual de drenagem IPR-724 (https://www.gov.br/dnit/pt-br/assuntos/planejamento-e-pesquisa/ipr/coletanea-de-manuais/vigentes/724_manual_drenagem_rodovias.pdf); DNIT ES 025/2025 bueiros celulares (https://www.gov.br/dnit/pt-br/assuntos/planejamento-e-pesquisa/ipr/coletanea-de-normas/coletanea-de-normas/especificacao-de-servico-es/dnit_025_2025_es.pdf); WSDOT Hydraulics cap. 3 (https://wsdot.wa.gov/publications/manuals/fulltext/m23-03/chapter3.pdf); Oklahoma DOT cap. 9 (https://oklahoma.gov/content/dam/ok/en/odot/documents/chapter-9-culverts.pdf); Alabama Extension (https://www.aces.edu/blog/topics/forestry/forest-roads-and-construction-of-associated-water-diversion-devices/); USFS Low-Water Crossings (https://www.fs.usda.gov/t-d/pubs/pdf/LowWaterCrossings/LoWholeDoc.pdf); Iowa LWSC (https://ctre.iastate.edu/wp-content/uploads/2018/03/LWSCguide.pdf); OSM wiki embankment/cutting/ford/culvert (https://wiki.openstreetmap.org/Key:embankment, https://wiki.openstreetmap.org/wiki/Tag:tunnel=culvert); EasyRoads3D (https://www.easyroads3d.com/v3/html/creating_roads.html).

---

## 2. Pilares, vãos, tabuleiro e encontros

### 2.1 Vão entre apoios por tipo de superestrutura (Caltrans BDM 5.3, 2023) [FONTE]
| Tipo | Vão possível | Vão preferido |
|---|---|---|
| Laje alveolada (voided slab) | 6 a 21 m (20-70 ft) | 6 a 15 m |
| Viga I Caltrans | 15 a 38 m (50-125 ft) | 15 a 29 m |
| Viga bulb-tee | 24 a 46 m (80-150 ft) | 29 a 46 m |
| Viga caixão pré-moldada | 12 a 37 m (40-120 ft) | 12 a 30 m |
| Viga wide-flange | 24 a 61 m (80-200 ft) | 24 a 55 m |
| Pré-tensionada (geral) | 9 a 61 m (30-200 ft) | 9 a 55 m |
| Viga emendada com pós-tensão | 30 a 99 m (100-325 ft) | 37 a 76 m |
| Pré-tensionada segmentada | 61 a 137 m (200-450 ft) | 76 a 122 m |

Outros números: limite prático de pré-tensão convencional ~46 a 49 m (150-160 ft) por transporte e içamento; vigas I AASHTO tradicionais (tipos I-III) são econômicas até ~21 m, bulb-tee de 27 a 40 m (Indiana); balanço sucessivo em caixão é econômico acima de ~49 m (160 ft); construção vão a vão (span-by-span) até ~46 m (150 ft) (ASBI). Estudos de custo (ETH Zurique): custo total de pontes em viga tem mínimo largo em torno de **30 m** de vão (infra cai com o vão, superestrutura sobe). Em vão muito alto o ótimo sobe (estudo chinês: vãos de 50 e 75 m equivalentes a 60 m de altura de pilar).

### 2.2 Relação vão/altura da superestrutura [FONTE]
- Viga I protendida: altura da viga ~0,050 a 0,055 x L (Caltrans/Idaho).
- Viga de aço composta: seção total (laje+viga) 0,033 a 0,040 x L (TxDOT).
- Caixão pré-moldado adjacente: >= 0,035 x L para L > 27 m (Caltrans).
- Caixão moldado in loco: L/21 (célula única) a L/25 (multicelular); segmentado: L/17 a L/20; seção variável: 1/12 a 1/16 do vão maior no apoio (ASBI).
- Laje maciça/alveolada: não achei regra citável; [REC] L/20 para L <= 12 m.
- [REC] altura total visível do tabuleiro = altura da viga + 0,20 (laje) + 0,05 (mísula). Exemplo: L = 30 m -> viga 1,5 m, total ~1,75 m.

### 2.3 Tabuleiro, vigas, barreira [FONTE]
- Espessura mínima da laje do tabuleiro: 7 in = 0,18 m estrutural (FHWA); típico 8 in = 0,20 m incluindo 1/2 in de desgaste. Balanço (overhang) mínimo de 8 in = 0,20 m sob parapeito de concreto; comprimento do balanço ~0,35 a 0,50 x espaçamento das vigas.
- Espaçamento de vigas: máximo prático 9,5 ft = 2,9 m (vigas leves) e 11 a 11,5 ft = 3,4 a 3,5 m (demais) (Missouri). [REC] 2,8 m; número de vigas n = round((W - 2*balanço)/2,8) + 1.
- Barreira de concreto tipo New Jersey/F: altura mínima AASHTO TL-4 = 32 in = 0,81 m (ensaios MASH recentes propõem 36 in = 0,91 m). Com calçada: guarda-corpo/barreira de 42 in = 1,07 m medidos da calçada (TxDOT, AZDOT, NDOT). Largura de base da barreira 0,45 a 0,60 m (valor típico; não verificado).
- Diafragmas intermediários: 1 a meio vão para vigas > 24 m (80 ft); 2 ou 3 acima de 36 m (120 ft) (Caltrans). Em jogo, visual: diafragma a cada 8 a 12 m sob o tabuleiro.
- Laje de transição (approach slab): mínimo 3 m (NJ), 4,6 m (15 ft, AZDOT), 7,6 m (25 ft, WSDOT, exemplo), 9,1 m (VTRC). [REC] 6 m.
- Talude de aterro na cabeceira: não mais íngreme que 2H:1V (AZDOT), protegido com pavimentação/grama.
- Juntas de dilatação: tabuleiro contínuo sem junta intermediária até 122 m (400 ft, Georgia DOT) a 137 m (450 ft, WSDOT, encontro semi-integral). Selos de junta comuns permitem 43 a 79 m (140-260 ft, Iowa). [REC] vão simplesmente apoiado: junta em todo pilar; tabuleiro contínuo: junta nos encontros e a cada 4 vãos (~120 m).

### 2.4 Pilares (colunas) [FONTE]
- Pórtico de várias colunas (multi-column bent): usado para altura de coluna < 30 ft = 9 m; espaçamento entre colunas custo-efetivo 15 a 20 ft = 4,6 a 6,1 m (VDOT); TxDOT 10 a 18 ft = 3,0 a 5,5 m; Iowa mínimo 16 ft = 4,9 m.
- Diâmetro de coluna: mínimo 2,5 ft = 0,76 m (WisDOT), 36 in = 0,91 m para passagens inferiores (TxDOT); exemplos FHWA 3,5 ft = 1,07 m; coluna única 36 a 96 in = 0,9 a 2,4 m.
- TxDOT: coluna circular dispensa análise de colisão se espaçamento <= 18 ft (5,5 m) e altura <= 12 x diâmetro. Pórtico de 2 colunas tem pouca redundância; 3 ou mais é preferido.
- Distância horizontal de pilares ao bordo da faixa/acostamento de via inferior: pelo menos 0,6 m (2 ft) além do acostamento (Interstate), com barreira.
- Vão cresce com a altura de pilar (a infra fica cara): ver 2.5.

### 2.5 Regras de cálculo [REC] (calibradas nas faixas acima)
Dado comprimento de ponte L e altura média do greide sobre o terreno H:

1. **Vão-alvo S** (viga pré-moldada / caixão):
   - H < 6 m: S = 20 a 25 m (laje/viga I curta)
   - 6 <= H < 15 m: S = 30 m
   - 15 <= H < 30 m: S = 35 a 40 m (bulb-tee/wide-flange/U)
   - H >= 30 m: S = 45 a 60 m (caixão), pilares ocos retangulares
   - Rios: pilar em leito só se necessário; vão de navegação/cheia livre >= 20 m.
2. **Número de vãos** n = ceil(L / S); vão real s = L / n. Pilares internos = n - 1 (encontros são os apoios das pontas). Opcional: vãos extremos = 0,8 x s interno (convenção de tabuleiro contínuo, não verificada) -> s_int = L / (n - 2 + 1,6).
3. Posição dos pilares: x_i = i * s (i = 1..n-1) medido do encontro inicial ao longo do eixo; encaixar pilares fora de leito de rio e fora da faixa da via cruzada (afastar >= 0,6 m + largura de barreira; se cair sobre via, deslocar o pilar para o canteiro/lateral e aumentar o vão local).
4. **Pilar duplo (pórtico) vs único**:
   - H_pilar < 9 m: pórtico de colunas. Largura de viga-travessa (cap) Wcap = W_tabuleiro - 2*0,5 m; n_col = round(Wcap / 5,5) + 1 (W = 12 m -> cap ~11 m -> 3 colunas a ~5,5 m); diâmetro D = max(1,0 m; H_col/12).
   - H_pilar >= 9 m e W <= 15 m: coluna única/martelo (hammerhead) com cap de 0,7 a 0,8 x W; D = max(1,2 m; H/12) (circular) ou seção retangular oca para H > 20 m (transversal 0,2 W, longitudinal 0,10 a 0,12 x S).
   - W > 15 m (rodovia dupla): duas pistas independentes (dois tabuleiros com pilares próprios) ou pórtico de 3+ colunas até H < 9 m.
5. **Fundação visível**: bloco de coroamento (pilecap) 1,2 m de espessura, 0,6 a 1,0 m maior que a coluna em cada lado, enterrado no terreno (topo 0,3 a 0,5 m abaixo do solo). Em água: pilar com ponta arredondada alinhada à corrente, largura 1,5 a 2,5 m.
6. **Cabeceira (encontro)**: caixa de concreto de altura = altura do tabuleiro + folga, largura = W, com muros-ala (wingwalls) inclinados 45 graus, laje de transição 6 m, aterro de acesso talude 2:1. A transição aterro -> ponte deve ser gradual: o aterro termina no encontro, não no meio do vão.
7. **Perfil na ponte**: continua o greide e as curvas verticais da via (sem quebra); superelevação plena ou abaulamento normal, evitar transição de superelevação sobre estrutura (WSDOT: permitido mas não desejável).
8. Verificação rápida: pilares por 100 m ~ 3 (S = 30 m) a 1,7 (S = 60 m); um viaduto de 300 m e 12 m de altura tem 10 vãos de 30 m e 9 pilares.

Fontes: Caltrans BDM 5.3 (https://dot.ca.gov/-/media/dot-media/programs/engineering/documents/bridgedesignmemos/09/092023bdm-53--precast-prestressed-girders-a11y.pdf); Idaho ITD A5.4 (https://apps.itd.idaho.gov/apps/bridge/manual/05%20Concrete%20Structures/A5.4%20Prestressed%20Girders.pdf); ETH Zurique, Superstructure notes (https://concrete.ethz.ch/assets/superstructure-part-i-2023-02-28_notes_inv.pdf); ASBI Design Manual (https://asbi-assoc.org/wp-content/uploads/2025/10/ASBI-Design-Manual-for-Concrete-Segmental-Bridges-1st-Edition-2.pdf); Poon, U. Toronto (https://tspace.library.utoronto.ca/bitstream/1807/18974/1/Poon_Sandy_SY_200911_MASc_thesis.pdf); TxDOT Preferred Practices Steel Bridge (https://www.dot.state.tx.us/brg/Publications/SteelBridge.pdf); FHWA deck design example (https://www.fhwa.dot.gov/bridge/Lrfd/pscus04.cfm); Caltrans BDM 9.4 deck (https://dot.ca.gov/-/media/dot-media/programs/engineering/documents/bridgedesignmemos/09/202410-bdm0904typicaldecktypicaloverhangandsoffitdesign-a11y.pdf); Texas TTI continuous girders (https://static.tti.tamu.edu/tti.tamu.edu/documents/0-6651-1.pdf); VDOT cap. 15 (https://www.virginiadot.org/business/resources/bridge/Manuals/Part2/Chapter15.pdf); TxDOT colunas multi-column (http://onlinemanuals.txdot.gov/txdotmanuals/lrf/columns_for_multicolumn_bents.htm); Iowa DOT pilares (https://iowadot.gov/bridge/policy/06-06-00PierLRFD.pdf); WisDOT cap. 13 (https://wisconsindot.gov/dtsdManuals/strct/manuals/bridge/ch13.pdf); barreiras: TxDOT (https://www.txdot.gov/manuals/brg/rlg/chapter-3---pedestrian--bicycle--and-ada-requireme/section-2---bridge-railing-for-pedestrians.html), NCHRP 2024 (https://www.nationalacademies.org/read/27893/chapter/3); Approach slabs: AZDOT seção 11 (https://azdot.gov/sites/default/files/2025-08/section11-abutments_piers_walls.pdf), WSDOT (https://wsdot.wa.gov/eesc/bridge/designmemos/Bridge%20Approach%20Slab.htm); Juntas: Georgia DOT RP 10-29 (https://www.dot.ga.gov/BuildSmart/research/Documents/RP%2010-29_Final%20Report.pdf); Interstate standards (https://en.wikipedia.org/wiki/Interstate_Highway_standards); Ave River Bridge, PCI (https://www.pci.org/PCI_Docs/Publications/PCI%20Journal/2004/July-Aug/Ave%20River%20Bridge%20-%20A%20Major%20Precast%20Prestressed%20Concrete%20U-Girder%20Bridge%20in%20Portugal.pdf).

---

## 3. Classes de via e geometria

### 3.1 Larguras [FONTE]
- Faixa: 12 ft = 3,66 m predominante em alta velocidade/alto volume; 11 ft (3,35 m) urbano restrito; 10 ft (3,05 m) baixa velocidade e NACTO urbano; 9 ft (2,75 m) rural de baixo volume/residencial. DNIT travessias urbanas: >= 3,60 m para fluxo ininterrupto.
- Acostamento: rodovia de alto volume 10 ft = 3,0 m (esq. 1,2 m em pista dupla); montanha 8 ft = 2,4 m; baixo volume 2 ft = 0,6 m (preferível 1,8 a 2,4 m). Distância mínima do acostamento a barreira/parede: 0,6 m; barreira a >= 1,2 m da faixa em baixo volume.
- Canteiro central: 15 m (50 ft) mínimo em rodovia rural (18 m preferível); urbano ou montanha: 3 m + barreira.
- Estacionamento: 7 a 9 ft = 2,1 a 2,7 m (NACTO).
- Meio-fio: vertical 6 a 8 in = 0,15 a 0,20 m (só vias de baixa velocidade); inclinado/mountable 4 a 6 in = 0,10 a 0,15 m. Sarjeta 0,3 a 1,8 m com inclinação 5 a 8%.
- Calçada (NBR 9050/prefeitura de SP): faixa livre >= 1,20 m, inclinação transversal <= 3%, altura livre 2,10 m; faixa de serviço ~0,70 m; faixa de acesso só se > 2,0 m. [REC] calçada urbana 2,5 m (rua) a 3,5 m (avenida).
- Zona livre (clear zone): histórico 30 ft = 9 m em alta velocidade; talude de recuperação <= 1V:4H, típico 1V:6H em Interstate; meio-fio <= 10 cm em alta velocidade.

### 3.2 Abaulamento e superelevação [FONTE]
- Pista pavimentada: caimento transversal 1,5 a 2% (2% é o alvo; 2,5% em chuva intensa; nunca > 3% em tangente). Acostamento pavimentado 2 a 6%, brita/cascalho 4 a 6%, grama 6 a 8%. Diferença algébrica máxima entre faixa e acostamento 8% (WSDOT; 6 a 7% em acostamento de grama).
- Estrada de chão: abaulamento maior que o de pista pavimentada, **~4% (1/2 in por pé)** ideal; faixa 2 a 6%; não usar abaulamento parabólico (centro raso, causa poças e buracos); forma de "A" (telhado de casa). Acima de 6% o motorista tende a andar no meio e há risco de escorregamento lateral.
- Superelevação máxima: 10% (WSDOT, só sem gelo), 8% (rodovia, Green Book), 6% (urbano e onde há gelo/neblina/baixa velocidade). Urbano em ruas <= 40 mph: até 4 a 6%.
- Transição de superelevação (comprimento de "runoff" para uma faixa de 12 ft, WSDOT): para e = 4%: 23 m a 30 mph (75 ft), 29 m a 50 mph (95 ft), 41 m a 80 mph (135 ft). Para e = 8%: 44 m a 30 mph (145 ft), 58 m a 50 mph (190 ft), 84 m a 80 mph (275 ft). Equivale a gradiente relativo de borda ~0,7% (30 mph) a ~0,35% (80 mph), isto é, 1:145 a 1:290. Fórmula (Wsdot) para mais de uma faixa: LR = LB(1 + 0,04167 X) com X em ft além de 12 ft.
- Em curvas muito suaves (R acima do raio de seção normal) não é necessário superelevar: raio mínimo para manter a seção em abaulamento normal (WSDOT): 30 mph (48 km/h) = 1.013 m (3.325 ft); 50 mph (80 km/h) = 2.534 m (8.315 ft); 60 mph (97 km/h) = 3.559 m (11.675 ft); 70 mph (113 km/h) = 4.473 m (14.675 ft). Em curvas mais fechadas que isso, superelevar.

### 3.3 Raio mínimo por velocidade [FONTE + DERIVADO]
Tabela WSDOT (e máx = 8%), convertida: R = 24 m (20 mph = 32 km/h), 66 m (30 mph = 48 km/h), 137 m (40 mph = 64 km/h), 232 m (50 mph = 80 km/h), 367 m (60 mph = 97 km/h), 555 m (70 mph = 113 km/h). Para e máx = 6%: 26 m, 72 m, 149 m, 256 m, 408 m, 625 m.
DNIT classe 0 (e = 8%): 120 km/h -> 665 m; 100 km/h -> 395 m; 80 km/h -> 230 m (relevos plano/ondulado/montanhoso).
Fórmula (métrica): R = V^2 / (127 (e + f)), V em km/h; f (atrito lateral) AASHTO: 0,17 (30-40), 0,16 (50), 0,15 (60), 0,14 (70-80), 0,13 (90), 0,12 (100), 0,11 (110), 0,09 (120). [DERIVADO] com e = 8%: 30 km/h = 28 m; 50 = 82 m; 60 = 123 m; 80 = 229 m; 100 = 394 m; 120 = 667 m. Com e = 4% (urbano): 30 km/h = 34 m; 50 = 98 m; 60 = 149 m.
Estrada de chão: atrito baixo; usar f ~0,10 a 0,15 e e <= 6% (Nebraska limita 6% em não pavimentada) -> 30 km/h = 37 m; 40 = 66 m; 50 = 103 m. Raios mínimos absolutos em estrada florestal: 15 m (50 ft, USFS) coletora 25 m; 70 m para 30 mph em padrão de condado (Nebraska). Estrada rural de baixo volume a 50 km/h pede R = 70 a 85 m (ERA Etiópia).

### 3.4 Rampas máximas [FONTE]
(Green Book via University of Kentucky, tabelas por classe/terreno/velocidade; mph entre parênteses)
| Classe | Plano | Ondulado | Montanhoso |
|---|---|---|---|
| Freeway / Interstate | 3 a 4% | 4 a 5% | 5 a 6% |
| Arterial rural (40-60 mph) | 3 a 5% | 4 a 6% | 6 a 8% |
| Arterial urbana (40 mph) | 7% | 8% | 10% |
| Coletora urbana (40 mph) | 9% | 10% | 12% |
| Local rural (30-40 mph) | 7% | 10% | 13 a 14% |
| Local urbana residencial | 15% (valor único) | - | - |
| Local rural 15 mph | 9% | 12% | 17% |
DNIT classe 0: 3% (plano), 4% (ondulado), 5% (montanhoso); rampa mínima desejável 0,5%, absoluta 0,35%; vias expressas urbanas 3% desejável. Rampa mínima em geral 0,5% (0,3% se pista bem abaulada); em via sem meio-fio com abaulamento e caimento suficientes, pode ser nula.
Estrada de chão/vau: rampas de acesso a vau <= 10% (USFS, Iowa). [REC] sustentada <= 10%, trechos curtos (<= 50 m) até 14%.

### 3.5 Curvas verticais [FONTE]
K = L / A (L em ft, A em %). Mínimos TxDOT (stopping sight distance): crista 7 / 12 / 19 / 29 / 44 / 61 / 84 / 114 / 151 para 20 / 25 / 30 / 35 / 40 / 45 / 50 / 55 / 60 mph; sag 17 / 26 / 37 / 49 / 64 / 79 / 96 / 115 / 136. Em metros por %, multiplicar por 0,3048: 30 km/h (20 mph) crista 2,1 / sag 5,2; 48 km/h: crista 5,8 / sag 11,3; 64 km/h: crista 13,4 / sag 19,5; 80 km/h: crista 25,6 / sag 29,3; 97 km/h: crista 46 / sag 41; 113 km/h (70 mph): crista 75 / sag 55. Comprimento mínimo de curva: 3 x velocidade em ft (Iowa) = ~0,6 x V (km/h) em metros. K > 167 ft/% (51 m/%) é considerado plano demais para drenagem.
Para jogo (veículos com suspensão, câmera a baixa altura): [REC] suavizar com K >= valores acima, nunca raio vertical < 100 m.

### 3.6 Taludes de corte e aterro [FONTE]
- Aterro: 1,5H:1V ou mais suave (USFS); 2H:1V ou mais suave facilita vegetação; 2H:1V a 3H:1V conforme solo (MoDOT); 3H:1V desejável em solo argiloso tropical de alta chuva (USFS).
- Corte em solo: 0,75H:1V a 1H:1V para a maioria dos solos (USFS); 2H:1V em solo de cobertura e rocha desagregada (Caltrans/MoDOT); argila 2:1 a 3:1 (USDA).
- Corte em rocha: 0,25H:1V a 0,5H:1V (USFS); rocha fraturada 0,75:1 (USDA).
- Prática brasileira comum (não verificado): aterro 1V:1,5H, corte 1V:1H, bermas de 3 a 4 m a cada 8 a 10 m de altura.
- [REC] aterro 1V:2H padrão (1V:3H em rodovia sem defensa, 1V:1,5H com defensa/barreira e H <= 3 m); corte solo 1V:1,5H (1V:1H em solo firme), rocha 1V:0,5H a 1V:0,25H; altura de corte > 8 m: berma de 3 m a cada 6 a 8 m.

### 3.7 Transições entre trechos
Raio de curva horizontal: preceder curva circular por espiral (clotoide) com Ls >= comprimento de runoff; quando houver mudança de classe/largura, usar transição de >= 20 a 30 m (relação de afunilamento 1:15 a 1:30 por borda).

Fontes: WSDOT cap. 1250 (https://wsdot.wa.gov/publications/manuals/fulltext/m22-01/1250.pdf); CED Gerges, Geometric Design II (https://www.cedengineering.com/userfiles/C06-017%20-%20Roadway%20Geometric%20Design%20II%20-%20Cross-sections%20and%20Road%20Types%20-%20US.pdf); Interstate standards (https://en.wikipedia.org/wiki/Interstate_Highway_standards); Univ. Kentucky Roadway Grade (https://kykp.gov/knowledge-portal/articles/roadway-grade/); TxDOT vertical curves (https://www.txdot.gov/manuals/des/rdw/chapter-4--basic-design-criteria/4-8-vertical-alignment/4-8-2-vertical-curves.html); DNIT travessias urbanas IPR-740 (https://www.gov.br/dnit/pt-br/assuntos/planejamento-e-pesquisa/ipr/coletanea-de-manuais/vigentes/ipr_740_manual_projetos_geometricos_travessias_urbanas.pdf); DNIT IPR-742 (https://www.gov.br/dnit/pt-br/assuntos/planejamento-e-pesquisa/ipr/coletanea-de-manuais/vigentes/742_manual_de_implantacao_basica.pdf); GOINFRA projeto geométrico (https://www.goinfra.go.gov.br/arquivos/arquivos/Normas/PROJETOS/IP_08_2018_001_GOINFRA_Proje.pdf); Iowa DOT 2C vertical (https://iowadot.gov/design-manual/chapter-2-alignments/2c-vertical-alignment); NACTO lane width (https://nacto.org/publication/urban-street-design-guide/street-design-elements/lane-width/); Cartilha de calçadas SP (https://www.prefeitura.sp.gov.br/cidade/secretarias/upload/Cartilha%20de%20Cal%C3%A7adas%202020.PDF); Nebraska 428 NAC (https://www.law.cornell.edu/regulations/nebraska/428-Neb-Admin-Code-ch-2-SS-001); NZ Forest Road Engineering Manual (https://docs.nzfoa.org.nz/live/nz-forest-road-engineering-manual/3-planning-for-roads/3.14-horizontal-alignment/); ERA Manual LVR (https://www.research4cap.org/wp-content/uploads/ral/ERA_2016_ManualLVR_PartBDesignofLVR_AfCAP_ETH2052A_161229.compressed.pdf); USFS Road Prism (http://courses.washington.edu/fe346/Linked_Doc/FAO%20HB%20Chapt%203.2%20Road%20Prism.pdf); USDA Tech Note 10 (https://efotg.sc.egov.usda.gov/references/public/wa/eng_tech_note_10.pdf); MoDOT 321.1 (https://epg.modot.org/index.php/321.1_Design_of_Earth_Slopes).

---

## 4. Estrada de chão realista

### 4.1 Perfil (seção transversal) [FONTE + REC]
- Três elementos (FHWA): pista abaulada, acostamento que escoa direto para fora do bordo, e vala (ditch).
- Abaulamento em "A" reto, **~4%** (1/2 in por pé); não exceder 6%; nunca parabólico. Acostamento (ombro) com mesmo caimento ou maior (4 a 6%) para fora; sem "bermas" ou cordões de material na borda (secondary ditch com > 15 cm de profundidade bloqueia a drenagem).
- Vala lateral: fundo plano recomendado, difícil de construir com menos de 2,4 m (8 ft) de largura; forma parabólica/trapezoidal com grama. [REC] vala em V ou trapezoidal: 0,3 a 0,5 m de profundidade, largura 1,0 a 1,5 m; contra-talude (backslope) em corte 1V:1,5H.
- Cascalho (revestimento): [REC] camada de 0,10 a 0,20 m sobre sub-base; granulometria típica de revestimento: 4 a 15% de finos (peneira #200), IP (índice de plasticidade) 4 a 12 (revestimento) contra 0 a 6 (base) — finos plásticos dão "ligação" e superfície lisa em tempo seco.
- Largura da pista [REC]: 1 faixa 3,5 a 4,0 m (com bolsões de cruzamento a cada ~150 a 250 m); 2 faixas 5,5 a 6,0 m; ombros 0,5 a 1,0 m de cada lado; total com valas 9 a 12 m.
- Interseção com pavimentada: eliminar o abaulamento a ~30 m (100 ft) antes do pavimento; cruzamentos e vias laterais retomam abaulamento gradual; antes de pontes/guardas, tirar o abaulamento 15 a 30 m antes.

### 4.2 Aparência (arte) [REC; números de arte não são de fonte]
- **Trilhas das rodas**: eixo das trilhas a ~±0,8 m do eixo da pista (bitola de carro 1,5 a 1,8 m), largura de cada trilha 0,5 a 0,8 m. Material compactado, mais escuro (albedo -15 a -25%) e mais liso (rugosidade 0,55 a 0,70 contra 0,85 a 0,95 do cascalho solto) — compactado e polido pelo pneu. Profundidade de sulco realista: ~20 mm é comum em qualquer estrada de solo/cascalho (fonte); [REC] normal map/deslocamento 2 a 4 cm; em estrada molhada/mole até 6 a 10 cm.
- **Faixa central** entre as trilhas: material solto, mais claro, com cordão (windrow) de cascalho no centro e nas bordas (fenômeno real: tráfego empurra agregado para centro e bordas), mato ralo/grama; largura 0,6 a 1,2 m, mais mato em estrada de pouco uso (cobertura de vegetação crescente de 0 a 70% com o desuso).
- **Bordas**: sem linha dura. Misturar com o solo do terreno por faixa de 0,5 a 1,5 m com ruído (alfa por vértice ou peso de splat). Cor: albedo da estrada é uma versão ligeiramente mais clara e menos saturada do solo local (mesma cor-base do terreno ao redor).
- **Poeira**: partículas só em estrada seca, taxa proporcional à velocidade (acima de ~20 km/h), levantada a ~0,3 a 0,5 m, deriva com o vento, persiste 2 a 4 s; mais poeira em estrada de cascalho fino. Molhada: sem poeira e com respingo de lama.
- **Poças**: nos sulcos, onde a profundidade do sulco > 1 cm e na parte baixa do greide; máscara de poça com rugosidade 0,05 a 0,10 e albedo -30%, borda suave; encher com chuva (variável de chuva do mundo), secar em 5 a 10 min de jogo.
- **Altura**: a estrada de chão está na mesma altura do chão (pista = terreno conformado), sem degrau; transição suave nas bordas. É a classe de via com menos movimento de terra: o perfil longitudinal segue o terreno suavizado (média móvel) respeitando rampa máxima e K.

Fontes: FHWA Gravel Roads Construction and Maintenance Guide (https://www.fhwa.dot.gov/construction/pubs/ots15002.pdf); cópia SD LTAP "Gravel Roads: Maintenance and Design Manual" (https://www.cedengineering.com/userfiles/Gravel%20Roads%20Maintenance%20and%20Design.pdf); Penn State Center for Dirt and Gravel Road Studies, Crown & Cross-Slope (https://dirtandgravel.psu.edu/wp-content/uploads/2022/06/TB_Crown_and_Cross_Slope.pdf); USFS Traveled Way Surface Shape (https://www.fs.usda.gov/biology/nsaec/assets/traveledwaysurfaceshape.pdf); Maine Camp Road Manual (https://www.maine.gov/dep/land/watershed/camp/road/gravel_road_manual.pdf); NY Unpaved Forest Road Handbook (https://extapps.dec.ny.gov/docs/lands_forests_pdf/sfunpavedroad.pdf); USFS Low-Volume Roads Engineering ch. 4 (https://www.fs.usda.gov/t-d/programs/forest_mgmt/projects/lowvolroads/ch4.pdf).

---

## 5. Técnicas de jogo para vias que acompanham o terreno

### 5.1 Pipeline recomendado (spline -> perfil -> terreno -> malha)
1. **Planta**: spline em XZ (Catmull-Rom/Bezier com tangentes compartilhadas nos nós = continuidade G1; Unreal: Tangent Len, Auto Rotate, sentido consistente). Amostrar a 1 a 2 m (tutorial de carving: 16 pontos por segmento de spline).
2. **Perfil longitudinal** y(s):
   a. Amostrar o terreno **final** (ver 5.4) ao longo do eixo.
   b. Suavizar por média móvel iterativa (algumas dezenas de passadas, extremos fixos), sempre a partir do terreno original, nunca do terreno já alterado.
   c. Forçar limites: |dy/ds| <= rampa máxima da classe; curvas verticais com K mínimo (seção 3.5); pontos de ancoragem (cabeceiras de ponte, nós de cruzamento) travados.
   d. Estrada de chão: parar em (c), quase colada ao terreno. Rodovia: a suavização é mais forte (comprimento de janela maior) e o corte/aterro maior.
3. **Seção transversal**: abaulamento/superelevação aplicados **na malha da pista**, não no terreno. Terreno plano na largura da plataforma.
4. **Terreno (corte/aterro)**: peso w(d) = 1 na plataforma (meia-largura + ombro), smoothstep até 0 no pé do talude; a largura da faixa de transição é variável: Wtrans = |Δh| x razão do talude (2 para aterro 1V:2H), em vez de fixa (Unreal usa largura fixa de falloff cosseno por segmento, por controle). Altura final = lerp(terreno_original, y_pista, w).
5. **Malha da via**: faixas (ribbons) em passo de 2 a 5 m (menor em curvas fechadas, maior em retas), vértices do eixo nos pontos amostrados, seção transversal extrudada com frames de rotação mínima (evitar torção de Frenet em subidas); UV em metros (V = distância acumulada).
6. **Marcas, defensas, postes, valetas** como instâncias ao longo do mesmo y(s).

### 5.2 Deformação e blend com o terreno: o que cada engine faz [FONTE]
- **Unreal Landscape Splines**: eleva/rebaixa o heightmap para casar com o spline; blend por falloff cosseno nos dois lados (Half-Width, Side Falloff, fatores esquerdo/direito); End Falloff nas pontas; pinta uma camada de material (Layer Name, Layer Width Ratio, Layer Falloff) separada do falloff de altura; meshes de spline ao longo do eixo (Scale to Width, Forward/Up axis); "End" encaixa pontos no Landscape para evitar pontos flutuando ou enterrados; ligar splines com Ctrl+clique, auto-rotate de pontos; só afeta o terreno após adicionar uma camada de edição "Spline" (e as camadas padrão são aditivas, o que gerou offsets em camadas diferentes).
- **EasyRoads3D**: deformação do terreno com "Deformation Level Distance" (distância da plataforma de volta à altura original); botões Smooth Edges / Smooth Surrounding; "Bake road into splatmap" para misturar visualmente; ponte automática pela diferença terreno/estrada com dois limiares; avisa que com poucos pontos de heightmap em curvas a estrada flutua ou o terreno fura a estrada.
- **Tutorial de carving (Pinwheel)**: ler sempre uma **cópia do heightmap original** (recarve substitui, não acumula); peso 1 no leito, smoothstep nas laterais (linear deixa vinco visível); leito com >= 4 amostras de heightmap de largura (um mapa 513 em 400 m dá 0,8 m/amostra, então leito de 8 m = 10 amostras; leito estreito dá degraus); loop **por segmento** visitando só as células ao alcance (7,4 s -> 109 ms, 68x mais rápido); cruzamentos: o segmento mais próximo ganha e a altura vira imprevisível, então tratar o cruzamento como remendo plano próprio. Exemplo: leito 8 m, ombros voltam ao terreno em 18 m.
- **Cities: Skylines** (só dados de mods): limite de inclinação de ruas ~25% no jogo base (o mod SmoothSlopes baixa para 15%); elevação em degraus (aterro/elevado/ponte) por altura; pilares automáticos a cada 80 m (CS2 padrão) ou segmentos de 96 m (CS1): são bem mais espaçados que o real (25 a 40 m): para realismo, espaçar pilares pelas regras da seção 2.5.
- Tese Chalmers: ajustar vértices do terreno a amostras da estrada com interpolação RBF dá transição mais suave que outras alternativas (útil em terreno não regular).
- Referências sem dados abertos achados: GTA SA/V (nós de caminho separados da malha; sem fonte), CityEngine, RoadArchitect.

### 5.3 Reconformar quando o terreno é editado (região suja)
1. Guardar o **terreno original** (antes das vias) + a lista de "carimbos" de via, cada um com AABB e prioridade (estrada de chão < rua < avenida < rodovia; vias maiores por último nos cruzamentos).
2. Ao editar o terreno em retângulo R: marcar sujos todos os carimbos cujo AABB (com margem = largura de talude máxima) cruza R.
3. Para cada via suja: re-amostrar o perfil (5.1 passos 1 a 2) **só no trecho afetado + 30 a 50 m de cada lado** para manter continuidade com o perfil anterior (ancorar nos pontos fora de R); re-aplicar o carimbo sobre a cópia original dentro de R (ordem por prioridade); reconstruir só os blocos de malha tocados.
4. Idempotência: reaplicar o mesmo carimbo duas vezes não muda o resultado (sempre a partir do original).
5. Se o usuário pinta/escava terreno por cima de uma via já carimbada: oferecer "reconformar via" (re-amostra) ou travar a região da via (máscara de edição).
6. Ponte: nunca mexer no terreno sob o vão (só nas cabeceiras); checar gabarito vertical no terreno novo após edição (aviso se < 5,2 m para viaduto, ou ponte virar aterro por H < 3 m).

### 5.4 Evitar via flutuante, enterrada e z-fight
- **Mesma triangulação em tudo**: a malha do terreno divide cada quadrado em dois triângulos por uma diagonal; altura por interpolação **bilinear** difere da malha desenhada em até |a + d - b - c|/4 dentro do quadrado (issues de projetos: 2 m no caso extremo, 72 cm em outro). Amostrar a altura com **baricêntrica nos mesmos triângulos e mesma diagonal** da malha usada para desenhar e para colisão. Isso vale também para a altura que o jogador/carro "vê".
- **LOD**: se o terreno tem LOD (neste projeto sim), a malha que o jogador vê longe tem outros triângulos. Opções: (a) a malha da via é a referência e o terreno é conformado a ela em todos os LODs (vértices do terreno sob a via fixados em y_pista), (b) manter plataforma >= 4 amostras do LOD mais grosso usado perto de vias, (c) levantar a via com um offset que cubra o erro do LOD, mais máscara de descarte do terreno sob a via. Recomendado: (a) + elevação pequena de 0,03 a 0,05 m (próximo item).
- **Z-fight**: elevar a via sobre o terreno 0,02 a 0,05 m + polygonOffset (fator e unidades negativos pequenos, ex. -1/-1 a -2/-2, ajustar) + near plane >= 0,3 a 0,5 m (ou depth buffer logarítmico/reversed-Z). Offsets de profundidade grandes (-8/-32) ainda deixaram manchas triangulares do terreno em ângulos rasantes (issue de projeto): o remédio principal é fazer o terreno de fato coincidir com a pista (item acima). Elevação em cm some em distâncias grandes (2 cm não é resolvido por z-buffer a 100+ m): usar offset de profundidade, não só de altura, ou aumentar a elevação com a distância à câmera.
- **Epsilon de verificação**: após o carimbo, validar em amostras de 1 m ao longo do eixo e nas bordas: |y_terreno - y_pista| <= 0,05 m em estradas e <= 0,10 m nas bordas de talude; em violação, aumentar a resolução local ou emitir aviso. Pontes: checar que o terreno sob o tabuleiro está >= gabarito abaixo da viga.
- **Snap vertical dos nós**: nós de interseção em y = média ponderada dos terrenos das pernas; os ramos adotam essa altura nos primeiros 8 a 15 m e depois acompanham o seu perfil (curva vertical).

### 5.5 Mescla visual estrada-terreno
- Alfa por vértice (ou peso de splat) nas bordas, 0,5 a 1,5 m de transição, com ruído; terreno recebe peso da camada "terra/cascalho" sob a via e ombros (como a camada de pintura do spline do Unreal e a "bake em splatmap" do EasyRoads).
- Misturar também por altura (height-based blend) para o cascalho "entrar" nas irregularidades do solo.
- Decals de sulco, poça, óleo e rachadura sobre a pista com z-offset e polygonOffset próprio (nunca no mesmo plano de outro decal).

### 5.6 Junções e conexões
- **Ponta com ponta**: nós compartilhados com mesma posição/tangente/seção; alargar/estreitar transições >= 20 a 30 m; soldar vértices no nó (sem fresta); normais calculadas na malha soldada.
- **T e X**: polígono do nó = envoltória das arestas das pernas ordenadas por ângulo, preenchido em leque na altura do nó; cada perna recua do centro por d = (meia-largura)/tan(theta/2) + raio de esquina (6 a 12 m em ruas, 15 a 25 m em avenidas/rodovias); tirar o abaulamento nos últimos 30 m de estrada de chão que chega em pavimentada, que deve receber um aventalzinho pavimentado de 5 a 10 m.
- **Rotatória**: raio da ilha central 10 a 25 m, anel de 6 a 9 m (1 a 2 faixas), plana (nó em uma altura única); entradas com ilha de canalização e ângulo de entrada 20 a 60 graus.
- **Remendos**: polígono plano único para o nó que também é carimbado no heightmap como disco/polígono (evita o "segmento mais próximo ganha").
- **Cruzamento em desnível**: um carimbo por camada; ao cruzar viaduto sobre via, o terreno sob o viaduto fica como o da via inferior; rampas de acesso com rampa <= 6% (rodovia) / 8% (avenida).

Fontes: Unreal Landscape Splines (https://dev.epicgames.com/documentation/en-us/unreal-engine/landscape-splines-in-unreal-engine; https://docs.unrealengine.com/4.27/en-US/BuildingWorlds/Landscape/Editing/Splines); EasyRoads3D (https://www.easyroads3d.com/tutorials/terrain.php; https://www.easyroads3d.com/v3/html/creating_roads.html; http://unityterraintools.com/EasyRoads3D/v3/html/scene.html); Pinwheel Studio, carve roads with splines (https://www.pinwheelstud.io/post/how-to-carve-roads-into-terrain-with-splines); Chalmers, terreno 3D a partir de malha de estrada (https://publications.lib.chalmers.se/records/fulltext/251139/251139.pdf); Procedural dirt road system (https://github.com/SeloSlav/spline-based-procedural-dirt-road-system); Cities: Skylines PillarSpacing (https://github.com/Ethan87685/PillarSpacing), Network Anarchy (https://www.nexusmods.com/citiesskylines/mods/149), SmoothSlopes (https://github.com/BramFokke/SmoothSlopes); bilinear vs triângulos (https://github.com/awakekt/awake/issues/1768, https://github.com/AssetRipper/TerrainHeightmapInterpolation, https://github.com/tobsnti/openroad/pull/227); z-fighting (https://github.com/freaxnx01/game-rhyflitzer/issues/688, https://github.com/codepawl/67.js/issues/310, https://deepraster.com/articles/z-fighting-explained/, https://discussions.unity.com/t/path-road-forming-to-terrain-mesh/812460); Gamedeveloper roads/splat (https://www.gamedeveloper.com/programming/roads, https://www.gamedeveloper.com/programming/advanced-terrain-texture-splatting); OSM bridge/embankment (https://wiki.openstreetmap.org/wiki/Bridge).

---

## 6. Tabela final de regras recomendadas (unidades do jogo, 1 u = 1 m) [REC]

Todos os valores são recomendações calibradas nas fontes dos tópicos 1 a 5. "Vão máx. sem pilar" = vão máximo do tipo de ponte que a classe usa.

| Parâmetro | Rua | Avenida | Rodovia (pista dupla) | Estrada de chão |
|---|---|---|---|---|
| Velocidade de projeto | 30 a 40 km/h | 50 a 60 km/h | 100 km/h (80 em relevo ondulado) | 30 a 40 km/h |
| Faixas / largura de faixa | 2 x 3,0 a 3,3 | 2 a 3 por sentido x 3,3 a 3,6 | 2 a 3 por sentido x 3,6 | 1 x 3,5 a 4,0 ou 2 x 2,8 a 3,0 |
| Largura pavimentada | 6,0 a 6,6 (+2,2 de cada lado se com estacionamento) | 13 a 22 | 2 x (7,2 a 10,8) | 5,5 a 6,0 (cascalho) |
| Acostamento | 0 (meio-fio) | 0 a 1,5 (faixa de ônibus/bicicleta opcional) | externo 3,0; interno 1,2 | ombro 0,5 a 1,0 |
| Canteiro central | 0 | 1,5 a 3,0 | 6 (com barreira; 15 em rodovia rural aberta) | 0 (faixa central de mato 0,6 a 1,2) |
| Calçada | 2,5 (livre >= 1,2) | 3,0 a 3,5 | 0 | 0 |
| Meio-fio | 0,15, vertical | 0,15, vertical | 0,10 inclinado ou barreira | 0 |
| Abaulamento | 2% | 2% | 2% (cada pista) | 4% (3 a 6%) |
| Superelevação máx. | 2% (4% em curva) | 4 a 6% | 6% | 0 a 6% |
| Rampa máxima (sustentada) | 12% (15% em morro, curto) | 8% | 4% (5% em montanha) | 10% (14% em trecho curto) |
| Rampa mínima | 0,5% | 0,5% | 0,5% | 0 a 0,5% |
| Raio mínimo de eixo | 25 m (esquina 6 a 12 m) | 130 m | 450 m (230 m a 80 km/h) | 30 m (15 m absoluto) |
| K vertical mín. (crista / sag) | 8 / 12 | 20 / 25 | 50 / 40 | 8 / 12 |
| Talude de aterro | 1V:2H com muro se H > 3 m | 1V:2H | 1V:3H (1V:2H com defensa) | 1V:2H (1V:3H em argila) |
| Talude de corte | muro de arrimo | 1V:1,5H | solo 1V:1,5H; rocha 1V:0,5H | 1V:1H a 1V:1,5H |
| Ponte permitida? | Sim | Sim | Sim | **Nunca** (aterro, bueiro ou vau) |
| Altura que exige ponte (greide sobre terreno) | H > 6 m | H > 6 m | H > 8 m | nunca: reduzir greide ou desviar |
| Altura mínima de viaduto sobre via | 5,2 | 5,2 | 5,2 | n.a. |
| Vão típico entre pilares | 20 a 30 | 25 a 35 | 30 a 40 (até 60 caixão em H >= 30) | n.a. |
| Vão máx. sem pilar (tipo de viga) | 30 (viga I) | 38 (viga I/bulb-tee) | 46 a 61 (bulb-tee/wide-flange); 76 (emendada) | n.a. |
| Pilares: tipo | pórtico 2 colunas D 0,9 ou coluna única | pórtico 2 a 3 colunas ou martelo D 1,2 | 2 pistas independentes, martelo D 1,5 a 2,4 | n.a. |
| Espaçamento de colunas no pórtico | 4,6 a 6,1 | 4,6 a 6,1 | 4,6 a 6,1 | n.a. |
| Altura total do tabuleiro (viga 0,05 a 0,055 L + 0,25) | ~1,3 a 1,8 | ~1,5 a 2,0 | ~1,8 a 3,0 | n.a. |
| Barreira/guarda-corpo na ponte | 1,07 com calçada | 1,07 com calçada | 0,81 (New Jersey/F) | n.a. |
| Laje de transição | 6 | 6 | 6 a 8 | n.a. |
| Bueiro | tubular Ø 0,6 a 1,5; celular 2x2 | idem | celular 3x3 (1 a 3 células) | tubular Ø 0,45 a 1,0 (min 0,45), cobertura >= 0,3 a 0,5 |
| Vau/travessia | não | não | não | sim, rampa de acesso <= 10%, água <= 0,3 a 0,5 m |

Resumo executável (o "quando cria ponte"):
1. Estrada de chão: nunca ponte. Curso d'água: bueiro (vão <= 6 m) ou vau; senão o roteador/spline recusa ou desvia.
2. Via com H > 6 m (ou 8 m em rodovia aberta) sobre terreno, ou vão > 6 m de água permanente: ponte/viaduto. Histerese (liga H > 6, desliga H < 3, vão mín. 30 m).
3. Vão-alvo S pela tabela (2.5), pilares = ceil(L/S) - 1, pórtico se H_pilar < 9 m, martelo se >= 9 m.
4. Greide sempre do perfil suavizado com limites de rampa e K; terreno conformado à pista (não o contrário); amostrar a altura na malha final do terreno com baricêntrica; offset de 0,03 a 0,05 m + polygonOffset; verificação de |erro| <= 0,05 m.

---

## 7. Lista consolidada de fontes
Normas e manuais de engenharia
- WSDOT Design Manual M 22-01, cap. 720 Pontes: https://wsdot.wa.gov/publications/manuals/fulltext/m22-01/720.pdf
- WSDOT Design Manual, cap. 1250 Abaulamento e superelevação: https://wsdot.wa.gov/publications/manuals/fulltext/m22-01/1250.pdf
- WSDOT Hydraulics cap. 3 (bueiros): https://wsdot.wa.gov/publications/manuals/fulltext/m23-03/chapter3.pdf
- Caltrans BDM 5.3 (vigas pré-moldadas): https://dot.ca.gov/-/media/dot-media/programs/engineering/documents/bridgedesignmemos/09/092023bdm-53--precast-prestressed-girders-a11y.pdf
- Caltrans BDM 9.4 (tabuleiro): https://dot.ca.gov/-/media/dot-media/programs/engineering/documents/bridgedesignmemos/09/202410-bdm0904typicaldecktypicaloverhangandsoffitdesign-a11y.pdf
- Idaho ITD A5.4: https://apps.itd.idaho.gov/apps/bridge/manual/05%20Concrete%20Structures/A5.4%20Prestressed%20Girders.pdf
- VDOT Bridge Manual, cap. 15: https://www.virginiadot.org/business/resources/bridge/Manuals/Part2/Chapter15.pdf
- TxDOT colunas multi-column: http://onlinemanuals.txdot.gov/txdotmanuals/lrf/columns_for_multicolumn_bents.htm
- TxDOT curvas verticais: https://www.txdot.gov/manuals/des/rdw/chapter-4--basic-design-criteria/4-8-vertical-alignment/4-8-2-vertical-curves.html
- TxDOT Preferred Practices Steel Bridge: https://www.dot.state.tx.us/brg/Publications/SteelBridge.pdf
- FHWA LRFD design example (deck): https://www.fhwa.dot.gov/bridge/Lrfd/pscus04.cfm
- ASBI Design Manual for Concrete Segmental Bridges: https://asbi-assoc.org/wp-content/uploads/2025/10/ASBI-Design-Manual-for-Concrete-Segmental-Bridges-1st-Edition-2.pdf
- ETH Zurique, Superstructure / Girder Bridges: https://concrete.ethz.ch/assets/superstructure-part-i-2023-02-28_notes_inv.pdf
- Poon (U. Toronto), span-to-depth: https://tspace.library.utoronto.ca/bitstream/1807/18974/1/Poon_Sandy_SY_200911_MASc_thesis.pdf
- TRB Bulletin 320 (aterro vs ponte): https://onlinepubs.trb.org/Onlinepubs/HRBbulletin/320/320-004.pdf
- VTRC 00-R4 (aterros/lajes de transição): https://vtrc.virginia.gov/media/vtrc/vtrc-pdf/vtrc-pdf/00-r4.pdf
- Georgia DOT RP 10-29 (juntas): https://www.dot.ga.gov/BuildSmart/research/Documents/RP%2010-29_Final%20Report.pdf
- Interstate Highway standards: https://en.wikipedia.org/wiki/Interstate_Highway_standards
- University of Kentucky, Roadway Grade (Green Book): https://kykp.gov/knowledge-portal/articles/roadway-grade/
- CED / Gerges, Geometric Design II: https://www.cedengineering.com/userfiles/C06-017%20-%20Roadway%20Geometric%20Design%20II%20-%20Cross-sections%20and%20Road%20Types%20-%20US.pdf
- NACTO Urban Street Design Guide: https://nacto.org/publication/urban-street-design-guide/street-design-elements/lane-width/
- Cartilha de calçadas, Prefeitura de São Paulo: https://www.prefeitura.sp.gov.br/cidade/secretarias/upload/Cartilha%20de%20Cal%C3%A7adas%202020.PDF
Brasil (DNIT)
- IPR-742 Manual de Implantação Básica: https://www.gov.br/dnit/pt-br/assuntos/planejamento-e-pesquisa/ipr/coletanea-de-manuais/vigentes/742_manual_de_implantacao_basica.pdf
- IPR-740 Travessias urbanas: https://www.gov.br/dnit/pt-br/assuntos/planejamento-e-pesquisa/ipr/coletanea-de-manuais/vigentes/ipr_740_manual_projetos_geometricos_travessias_urbanas.pdf
- IPR-724 Drenagem: https://www.gov.br/dnit/pt-br/assuntos/planejamento-e-pesquisa/ipr/coletanea-de-manuais/vigentes/724_manual_drenagem_rodovias.pdf
- DNIT ES 025/2025 Bueiros celulares: https://www.gov.br/dnit/pt-br/assuntos/planejamento-e-pesquisa/ipr/coletanea-de-normas/coletanea-de-normas/especificacao-de-servico-es/dnit_025_2025_es.pdf
- GOINFRA IP-08/2018 Projeto geométrico: https://www.goinfra.go.gov.br/arquivos/arquivos/Normas/PROJETOS/IP_08_2018_001_GOINFRA_Proje.pdf
Estradas não pavimentadas
- FHWA Gravel Roads Construction and Maintenance Guide: https://www.fhwa.dot.gov/construction/pubs/ots15002.pdf
- Gravel Roads Maintenance and Design Manual (cópia): https://www.cedengineering.com/userfiles/Gravel%20Roads%20Maintenance%20and%20Design.pdf
- Penn State Dirt and Gravel Road Studies: https://dirtandgravel.psu.edu/wp-content/uploads/2022/06/TB_Crown_and_Cross_Slope.pdf
- USFS Traveled Way Surface Shape: https://www.fs.usda.gov/biology/nsaec/assets/traveledwaysurfaceshape.pdf
- USFS Low-Volume Roads Engineering: https://www.fs.usda.gov/t-d/programs/forest_mgmt/projects/lowvolroads/ch4.pdf
- USFS Low-Water Crossings: https://www.fs.usda.gov/t-d/pubs/pdf/LowWaterCrossings/LoWholeDoc.pdf
- Iowa Low Water Stream Crossings: https://ctre.iastate.edu/wp-content/uploads/2018/03/LWSCguide.pdf
- Alabama Extension, forest roads: https://www.aces.edu/blog/topics/forestry/forest-roads-and-construction-of-associated-water-diversion-devices/
- NY Unpaved Forest Road Handbook: https://extapps.dec.ny.gov/docs/lands_forests_pdf/sfunpavedroad.pdf
- ERA Manual Low Volume Roads: https://www.research4cap.org/wp-content/uploads/ral/ERA_2016_ManualLVR_PartBDesignofLVR_AfCAP_ETH2052A_161229.compressed.pdf
- NZ Forest Road Engineering Manual 3.14: https://docs.nzfoa.org.nz/live/nz-forest-road-engineering-manual/3-planning-for-roads/3.14-horizontal-alignment/
- Nebraska 428 NAC ch. 2: https://www.law.cornell.edu/regulations/nebraska/428-Neb-Admin-Code-ch-2-SS-001
- USFS Road Prism (taludes): http://courses.washington.edu/fe346/Linked_Doc/FAO%20HB%20Chapt%203.2%20Road%20Prism.pdf
- USDA Eng. Tech Note 10: https://efotg.sc.egov.usda.gov/references/public/wa/eng_tech_note_10.pdf
- MoDOT 321.1: https://epg.modot.org/index.php/321.1_Design_of_Earth_Slopes
Jogos/engines e técnicas
- Unreal Landscape Splines: https://dev.epicgames.com/documentation/en-us/unreal-engine/landscape-splines-in-unreal-engine
- EasyRoads3D (terreno, criação): https://www.easyroads3d.com/tutorials/terrain.php, https://www.easyroads3d.com/v3/html/creating_roads.html
- Pinwheel Studio, carving: https://www.pinwheelstud.io/post/how-to-carve-roads-into-terrain-with-splines
- Chalmers, terreno a partir de malha de estrada: https://publications.lib.chalmers.se/records/fulltext/251139/251139.pdf
- Procedural dirt road system (GitHub): https://github.com/SeloSlav/spline-based-procedural-dirt-road-system
- Cities: Skylines mods (PillarSpacing, Network Anarchy, SmoothSlopes): https://github.com/Ethan87685/PillarSpacing, https://www.nexusmods.com/citiesskylines/mods/149, https://github.com/BramFokke/SmoothSlopes
- Altura de terreno bilinear vs triângulos: https://github.com/awakekt/awake/issues/1768, https://github.com/AssetRipper/TerrainHeightmapInterpolation, https://github.com/tobsnti/openroad/pull/227
- Z-fighting em estradas: https://github.com/freaxnx01/game-rhyflitzer/issues/688, https://github.com/codepawl/67.js/issues/310, https://deepraster.com/articles/z-fighting-explained/
- OSM wiki (bridge/embankment/cutting/culvert/ford): https://wiki.openstreetmap.org/wiki/Bridge, https://wiki.openstreetmap.org/Key:embankment, https://wiki.openstreetmap.org/wiki/Tag:tunnel=culvert
