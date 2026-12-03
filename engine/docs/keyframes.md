# Editor de keyframes

Na timeline, abra **Keyframes**. As ferramentas usam a seleção da Dope Sheet, incluindo subtracks de posição, rotação, escala, influência IK, propriedades numéricas e visibilidade.

## Seleção e edição

- Clique, Shift+clique e seleção por região selecionam chaves. **Todas do osso** seleciona seus canais de transformação.
- **＋ Chave** ou I insere o **Keying Set** escolhido no osso selecionado: LocRotScale, LocRot, posição, rotação ou escala. Auto-key continua disponível para alterações com gizmo.
- Ctrl+C, Ctrl+X e Ctrl+V copiam, recortam e colam keyframes. Colar posiciona o primeiro no cursor e mantém os intervalos e os ossos/canais originais. A área de transferência é interna ao editor; poses completas continuam disponíveis pelos controles de pose existentes.
- **Duplicar** duplica um frame adiante; Ctrl/Alt+arraste também duplica. Arrastar ou **Offset** move a seleção inteira. Operações numéricas que ultrapassariam o clipe são rejeitadas.
- **Valores** altera os componentes dos canais selecionados: XYZ para posição/escala, XYZW para quaternion, um número para IK/propriedades e 0/1 para visibilidade. Quaternios são normalizados; selecione canais compatíveis. O inspetor continua oferecendo rotação em ângulos.
- **Inverter** reflete tempos entre a primeira e última chave selecionada. **Escalar tempo** comprime/expande em torno do cursor. O retime da seção Intervalo também inclui os novos canais.
- **Espelhar** copia as transformações selecionadas para os ossos correspondentes E/D. Rotações usam o repouso e a hierarquia do rig; posição reflete X local e escala é copiada. Isso pressupõe um rig bilateral com essa convenção de eixos.
- **Reduzir chaves** remove intermediárias redundantes nas tracks desbloqueadas; tolerância angular em radianos, demais canais na própria unidade. Mantém extremidades e transições de visibilidade.

## Gravação e bake

**Gravar** avança no FPS do clipe e grava a pose do osso selecionado com o Keying Set atual. Ajuste a pose com gizmo/inspetor enquanto grava. O botão muda para **Parar gravação**; ao atingir o fim, para automaticamente. Desfazer após parar reverte a tomada inteira. Não é captura de movimento externa.

**Bake Animation** avalia a pose composta e o IK em cada frame e grava posição, rotação e escala de todos os ossos, removendo a dependência de IK/base do clipe. Requer tracks desbloqueadas e respeita o limite existente de 600 chaves por canal e 64 ossos. O resultado permanece editável e a alteração de dados pode ser desfeita.

## Novos canais e persistência

**Propriedade** cria uma track escalar por nome, interpolada linearmente. **Visível/Oculto** cria chaves discretas para o personagem inteiro. Esses canais aparecem como linhas na timeline e ficam em `keyframes` no JSON do clipe. A prévia publica propriedades em `actor.group.userData.animationProperties`; não executa código nem altera campos arbitrários do jogo.

O runtime atual do jogo não interpreta esses novos canais nem a extensão de escala. Sua avaliação nesta etapa é no editor. Para uma propriedade comandar gameplay, é necessário definir e implementar seu consumidor no runtime.

Validação: `npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/test-anim-keyframes.js` e `node engine/tools/test-timeline-api.js`. Os testes usam clipes em memória ou projeto temporário.
