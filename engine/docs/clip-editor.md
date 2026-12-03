# Animation Clip Editor

Na timeline, abra **Animation Clip Editor**. O módulo trabalha com clipes editáveis do projeto e animações importadas já reconhecidas pelo editor (incluindo IFP). Não altera o arquivo importado. Ao selecionar um IFP, usa o pacote escolhido, mesmo que outro pacote tenha um clipe de mesmo nome. Importações acima do limite de chaves usam a redução já existente no importador, com aviso de erro angular; a cópia comparável representa essa importação, enquanto o arquivo IFP original permanece intacto.

## Cópias e histórico

**Novo do zero** cria um clipe de 1 segundo/30 FPS na pose de repouso. **Duplicar / cópia de trabalho** cria um novo ID. A primeira operação sobre um clipe sem origem registrada também cria essa cópia automaticamente.

A origem é guardada de forma imutável em `data/clip-sources/<hash>.json`. O clipe editável referencia esse arquivo em `clipEdit`; mantenha essa pasta junto do projeto para preservar a comparação. **Salvar cópia** grava a versão editada em `data/anims/`, sem substituir a origem. **Renomear** altera o nome exibido; o ID técnico permanece estável para não quebrar referências de armas e gameplay.

Ctrl+Z/Refazer usam o histórico da sessão. O histórico textual das últimas 128 operações acompanha o JSON; salvamentos usam também os backups existentes da engine. O histórico textual não é uma pilha procedural reexecutável. **Restaurar versão salva anterior** recupera um backup do clipe editável.

## Operações

- **Cortar início/final:** mantém o intervalo em segundos e cria chaves interpoladas nos dois limites. Eventos, marcadores, pesos IK, propriedades e visibilidade são recortados junto.
- **Extrair trecho:** abre um novo rascunho contendo o intervalo. Salve para persistir.
- **Dividir no cursor:** cria e salva duas animações com IDs novos, visíveis na lista de clipes. A origem continua intacta.
- **Unir clipes:** concatena com o segundo clipe escolhido; transição zero faz um corte, valor positivo mistura o trecho sobreposto. O segundo movimento da raiz é alinhado ao primeiro. Ambos devem usar o esqueleto carregado. Há uma referência de áudio por resultado; remova uma antes de unir dois clipes que já tenham áudio.
- **Alterar duração / aplicar velocidade:** redistribui os tempos das chaves. Velocidade 2 reduz a duração à metade. Isso é separado da velocidade temporária de reprodução.
- **Converter FPS:** reamostra os canais preservando a duração e incluindo o último instante. Rotações usam SLERP; visibilidade usa passos discretos.
- **Reproduzir reverso:** muda o sentido da prévia sem reescrever os dados. **Reproduzir normal** retorna ao sentido padrão.
- **Espelhar clipe inteiro:** usa o mapa E/D do rig, espelha as rotações e os deslocamentos locais em X em relação ao repouso.
- **Extrair pose:** abre o Pose Editor no instante atual; use Salvar pose para colocá-la na biblioteca.
- **Gerar loop / corrigir emenda:** aproxima as extremidades da primeira pose, com suavização nas janelas inicial/final. A janela não pode superar metade da duração. Preserva o deslocamento da raiz para loops de locomoção; não garante correção automática de contatos dos pés.

Curvas e Control Rig são convertidos para keyframes na cópia antes das operações estruturais. IK também é avaliado para espelhamento, união e loop. A origem conserva os dados procedurais. O bake usa o FPS do clipe, limitado a 600 chaves por canal; operações que excedam o formato são rejeitadas.

## Root Motion

**Root Motion → In-Place** remove a trajetória horizontal X/Z do osso de ID 0, preservando Y e a rotação. A trajetória extraída fica guardada em `clipEdit.rootMotion`. **In-Place → Root Motion** restaura essa trajetória, inclusive após corte/conversão de FPS. Duplicar uma cópia In-Place preserva essa informação.

Quando não existe trajetória guardada, informe um deslocamento XYZ total: será criada uma trajetória linear. Não é possível inferir automaticamente o movimento original a partir dos pés. Esta etapa trata translação; extração de yaw/rotação de raiz não está implementada. A prévia padrão do projeto mantém o ator estacionário; o runtime usa os dados de raiz para locomoção conforme sua lógica existente.

## Comparação

**Origem / editada** alterna a pose exibida, no mesmo tempo em segundos (limitado à duração da origem). O gizmo fica desativado na origem. Para editar, retorne à versão modificada. A comparação continua disponível ao reabrir um clipe salvo, desde que sua origem esteja no projeto.

Limites do formato permanecem: 120 segundos, 64 ossos e 600 chaves por canal. A referência de áudio acompanha os offsets de corte, mas não recebe processamento de time-stretch.

Testes: `node engine/tools/test-clip-model.js`, `node engine/tools/test-clip-api.js` e `npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/test-anim-clips.js`.
