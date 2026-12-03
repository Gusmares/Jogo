# Pose Editor

Em Animação, abra **Pose Editor → Entrar no Pose Mode**. A pose visível é capturada num clipe temporário independente, com reprodução pausada. Gizmos e campos numéricos do inspetor continuam funcionando; Ctrl+Z/Ctrl+Y operam no histórico da pose. O clipe original e seu histórico ficam preservados.

- **Salvar pose** grava na biblioteca do projeto (`data/poses/`); após a primeira gravação, atualiza essa pose, mantendo backup. **Salvar como nova** cria outra entrada. Dê um nome antes de salvar. A biblioteca pode ser atualizada sem reiniciar.
- **Aplicar completa** aplica a pose A; **Aplicar selecionados** limita a aplicação aos ossos selecionados. Intensidade 0–1 controla a influência sobre a pose atual; a rotação usa SLERP.
- Escolha poses A/B e use **Misturar A/B** com o peso da mistura. Ctrl+C/Ctrl+V e os botões copiam/colam a pose internamente.
- **Espelhar** usa a correspondência E/D do rig e reflete deslocamentos locais em X em relação ao repouso. **Reset completo/selecionados** restaura as transformações de repouso.
- **Tween entre vizinhos** mistura as poses avaliadas nos keyframes anterior e posterior ao cursor original, capturadas ao entrar. Inclui a composição e o IK da avaliação. Sem clipe, usa a pose capturada como ambos os extremos.
- **Original / modificada** alterna a comparação A/B; a original é somente leitura.
- Selection Sets incluem corpo, tronco/braços, pernas, mãos e face. Salve sua seleção com nome e grave a pose para persistir os conjuntos. Use **Importar conjuntos da pose** para recuperá-los da biblioteca.
- Mãos: aberta, empunhadura e punho fechado, para cada lado, usando os dedos articulados reconhecidos pelo rig. Face: neutra, surpresa e raiva usando mandíbula e sobrancelhas. Rigs sem esses ossos recebem uma indicação de indisponibilidade; não são criados movimentos faciais fictícios nem morph targets.

**Sair do Pose Mode** retorna ao clipe e descarta a pose de trabalho que não tenha sido salva na biblioteca. **Gravar pose no clipe** retorna e insere suas transformações no tempo original, como uma única operação desfeita por Ctrl+Z. Respeita tracks bloqueadas e atualiza as curvas existentes naquele instante, sem remover suas outras chaves. Salve o clipe normalmente para persistir essa alteração.

Poses exigem a mesma hierarquia e nomes de ossos; esta etapa não faz retargeting entre esqueletos diferentes. Limites atuais: 64 ossos por pose e 256 poses na biblioteca. A biblioteca não modifica automaticamente animações de gameplay; a ligação é a gravação explícita no clipe.

Testes: `node engine/tools/test-pose-api.js` e `npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/test-anim-poses.js`.
