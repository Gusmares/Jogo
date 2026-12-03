# Timeline e Dope Sheet

Abra Animação e um clipe editável. A timeline acompanha a pose no viewport. As seções recolhíveis **Intervalo e marcadores**, **Tracks** e **Áudio** mantêm as ferramentas avançadas fora da barra principal.

- Transporte: play, pause, stop, reverso, loop e velocidade. Setas avançam/retrocedem um frame; Home/End vão às extremidades; Shift+setas navegam entre keyframes. FPS fica nas propriedades do clipe.
- Unidade da régua: frames, segundos ou timecode HH:MM:SS:FF (FPS inteiro do clipe).
- Arraste a régua para scrubbing; Ctrl+roda dá zoom horizontal; Shift+roda desloca horizontalmente; roda desloca verticalmente. A altura das tracks controla o zoom vertical. Botão central/direito arrastado desloca nos dois eixos.
- Clique na seta do osso para expandir posição, rotação e escala existentes. Os grupos corporais podem ser recolhidos; **Agrupar track** cria grupos personalizados.
- Selecione track ou subtrack para bloquear, silenciar ou isolar. Bloqueio protege os dados inclusive nas operações globais; uma track bloqueada pode impedir encurtar o clipe além de suas chaves. Mute/solo afetam a prévia no editor, sem apagar chaves.
- Arraste no espaço vazio para seleção por região; Shift adiciona à seleção. Arraste chaves para mover; Ctrl/Alt+arraste duplica. Delete remove as selecionadas. Ctrl+Z desfaz.
- Alt+arraste na régua delimita o intervalo temporal; também há campos em segundos. **Selecionar intervalo** seleciona as chaves dos canais desbloqueados nesse intervalo.
- **Retime** altera a duração do intervalo. Com ripple, desloca também as chaves posteriores. **Ripple ±** insere/remove tempo a partir do cursor. Colisões de chaves no mesmo instante são consolidadas, mantendo a última chave processada. Operações são desfeitas como uma única ação.
- Marcadores têm nome e posição no cursor; **Editar marcador** altera o mais próximo, e nome vazio o exclui. Snap pode usar frames, keyframes ou marcadores (tolerância de 12 pixels), ou ser desativado.
- Áudio: importe uma referência de até 20 MB em formato decodificável pelo Electron. A waveform mostra picos do primeiro canal; playback usa todos os canais, inclusive em reverso. Ajuste offset e volume. Pause/stop/saída interrompem o som. Scrubbing atualiza a pose e o cursor; áudio toca durante reprodução.

Marcadores, grupos, estados de tracks, intervalo e referência de áudio ficam no campo `timeline` do JSON do clipe ao salvar. O arquivo sonoro é copiado para `data/timeline-audio/` com nome por hash. Há uma referência sonora por clipe; isto não é um mixer multitrack. Esses metadados organizam a edição e não programam áudio ou mute/solo no jogo. O áudio não é esticado destrutivamente pelo retime; segue a velocidade de reprodução e seu offset.

Validação: `node engine/tools/test-timeline-api.js` testa persistência em projeto temporário; `npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/test-anim-timeline.js` testa edição, transporte, desfazer e áudio no editor, sem salvar o clipe de teste.
