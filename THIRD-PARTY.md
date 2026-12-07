# Bibliotecas de terceiros

Todas as bibliotecas abaixo (ou candidatas) têm licença permissiva: exigem **manter o aviso de copyright e o texto da licença** ao distribuir o `.exe`. Nenhuma é GPL.

**Coluna "Conferida"**: `npm` = licença lida no registro npm em 07/12/2026; `pendente` = veio de memória, **conferir no repositório oficial antes de adicionar ao projeto** (tarefa da Fase 0 que ainda precisa ser feita à mão; esta máquina não leu os repositórios).

## Já usadas
| Biblioteca | Onde | Licença | Conferida |
|---|---|---|---|
| three.js r128 | `projects/neon-coast/vendor/three.min.js`, `engine/editor/vendor/*` (loaders, exportadores, TransformControls) | MIT | pendente |
| Electron 45 | app do jogo e da engine | MIT (+ Chromium/ffmpeg com licenças próprias) | pendente |
| meshoptimizer | ferramentas (redução de triângulos) | MIT | npm |
| pngjs | ferramentas | MIT | pendente |
| fflate | `engine/editor/vendor/fflate.min.js` | MIT | pendente |
| @electron/packager, electron-builder | empacotamento | MIT | pendente |

## Em teste (devDependencies, só nos spikes; fora do jogo e do .exe)
| Biblioteca | Fase | Licença | Conferida |
|---|---|---|---|
| Jolt Physics (`jolt-physics` 1.1.2) | 3 | MIT | npm |
| Recast Navigation (`recast-navigation` 0.44.0; o núcleo Recast/Detour é zlib, a conferir) | 4 | MIT (wrapper) | npm |

## Candidatas (plano de evolução; **ainda não instaladas**)
| Biblioteca | Fase | Licença | Conferida |
|---|---|---|---|
| FastNoise Lite (`fastnoise-lite` 1.1.1) | 6 | MIT | npm |
| Effekseer (runtime WebGL) | 6 | MIT | pendente |
| Ozz Animation | 6 (condicional) | zlib/MIT | pendente |

## Conteúdo (não é código)
Modelos, animações, sons e músicas dos mods de GTA SA/IV e dos packs de terceiros **não** são cobertos por esta lista e têm direitos próprios; ver "Direitos autorais" em `ARQUITETURA.md`.
