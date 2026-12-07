# Ruas de Mandirituba (Ilha do Vale do Sul)

Rede de vias montada a partir da captura do Google Maps (`referencia-google-maps.png`, 902x1442 px, norte para cima).
Nada aqui grava em `projects/neon-coast/maps/*.json`: o resultado vai para `ruas.json` e para uma COPIA do mapa (`vale-do-sul.com-ruas.json`).

## Escala
**4,55 m/px (+-3%)**. Calibrada com geometria publica do OpenStreetMap (eixo da BR-116 e as duas rotatorias do trevo com a BR-138) contra o que aparece na captura. A captura cobre ~4,1 x 6,6 km.
Para outra escala: `node gerar-ruas.cjs --escala 4.7` (e `extrair-rede.cjs --escala` so muda os limiares em metros).

## Pipeline (reproduzivel)
```
node extrair-rede.cjs                      # PNG -> rede-px.json (classifica por cor, afina, grafo, poda, cadeias)
node gerar-ruas.cjs --previa-sobreposta previa-sobreposta.png --previa-mapa previa-no-mapa.png   # -> ruas.json
node aplicar-ruas.cjs --saida design/ruas-mandirituba/vale-do-sul.com-ruas.json                  # copia do mapa + ruas
node validar-ruas.cjs                      # motor de vias (node): cruzamentos, avisos, A*, tempo
```
Parametros de `gerar-ruas.cjs`: `--origem x,z` `--rot graus` `--escala` `--tol` `--perna-min` `--ponte-baixa-h/-l` `--sem-corte` `--sem-pontes` `--sem-exclusoes`; os valores escolhidos ficam em `posicao.json`.
Validacao no jogo (Electron): `NEON_MAP_ALIAS="maps/mand-teste.json=<abs>/vale-do-sul.com-ruas.json" npx electron projects/neon-coast/tools/test-roads-fit.js --map maps/mand-teste.json --no-fixtures` (alias em `tools/map-alias.js`; sem a variavel nada muda). `analisar-fit.cjs` le o JSON dele e lista os trechos que reprovaram.

## Resultado (139 vias `mand-*`, ~53 km)
BR-116 1 (5,8 km, largura 18), avenidas 28 (18 m), ruas 59 (14 m), estradas de terra 50 (6 m). Larguras de rua/BR sao no minimo 14 por limite do motor (a captura tem ruas mais estreitas).
Pontas e cruzamentos caem exatamente nos nos do grafo (pontos auxiliares retos de +-7 m; a BR +-10 m), entao o motor forma T/X (68 cruzamentos no motor de node, 94 no jogo).

## Onde fica no mapa
Origem do centro da captura em (0, 700) com rotacao de 30 graus horarios: a BR-116 atravessa a ilha de SW a NE ao longo das cristas, onde o greide do jogo menos precisa de ponte.
O mapa tem relevo forte (declividade mediana sob as vias 9,5%, p90 33%); o trecho com relevo real (recorte georreferenciado em torno de (-56, 2072)) e pequeno demais para a cidade inteira.
Alternativas em `posicoes-alternativas.txt` (a georreferenciada, rot 0, daria ~6,8 km de ponte). Cortado: ~8,2 km pelo mar/penhasco (cota < mar+0,6 m) e ~7,7 km onde o jogo faria ponte/tunel (rua/terra) ou ponte alta/tunel (BR).
Nao edita o heightfield. A BR cruza as vias3/via4 do dono (o jogo trata como cruzamento/passagem) e passa por cima de parte da zona de Curitiba.

## Desvios da captura
- Trevo BR-116/BR-138 simplificado (cruzamento em nivel); rotatorias e alcas omitidas. Ruas de terra tambem so onde a cor diz "estrada rural".
- Ruas muito claras/sob rotulos podem ter sido perdidas; becos < ~110 m e grupos isolados < 200 m foram podados (limite de ~200 vias).
- ~43 trechos foram excluidos de `posicao.json` (`excluirPontos`) porque o `test-roads-fit` os reprovou (cruzamento com degrau, ponte com via por baixo). Isso deixa a rede em ~75 grupos desconectados (maior: 17,5 km, 36%); A* ponta a ponta na BR funciona nos dois sentidos, mas entre bairros nao. Versao completa (mais conexa, ~179 vias, 51% no maior grupo, Lagoinha->Centro ok, porem ~18 reprovacoes no fit): `gerar-ruas.cjs --sem-exclusoes --ponte-baixa-h 9`.

## Problemas conhecidos (test-roads-fit: 8 reprovacoes, ver `validacao-fit.txt`)
- Degrau remendo-via no cruzamento BR x via3 do dono e em alguns cruzamentos em ladeira (ate ~1,5 m; desnivel entre bracos ate ~1,7 m). Em terreno ingreme o nivelamento de cruzamentos do motor nao fecha.
- Asfalto fora de +-2 cm em ~3,7% dos 13,4 km (max 22 cm) e cabeceira/platô de cruzamento (2,3 m) em poucos pontos; ponte da via4 do dono fica com a BR por baixo (0,34 m).
- Reconstrucao completa no jogo ~14 s (terreno 3,2 s, rede 1,7 s, malhas 1,9 s, remendos 7,4 s) contra 0,7 s do mapa original; `Roads.build` em node ~1,7 s.
- Motor de vias: 58 erros de raio/offset de curva (concentrados em pontas de rua) e ~90 avisos de rampa/braco curto.

## O que o dono deve conferir
1. Feche o editor antes de copiar `vale-do-sul.com-ruas.json` por cima de `vale-do-sul.json` (ou abra a copia no editor). `aplicar-ruas.cjs` remove `mand-*` antigas antes de inserir.
2. Cruzamentos da BR com a via3/via4 e a sobreposicao com a zona de Curitiba (NE).
3. Capturas em `capturas/` (BR baixa e lateral, cruzamento no Centro, vista alta da cidade) e `previa-*.png`.
