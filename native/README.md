# C++ no NEON ENGINE — migração gradual (WebAssembly)

Regra de ouro: **o JS continua sendo o caminho padrão e a volta automática.** Cada módulo C++ nasce como porta fiel de um núcleo JS puro, compila para `.wasm`, é carregado pelo `NeonWasm`/`NeonSys` (que já existem) e só vira o padrão depois de passar no **teste de paridade** (mesma entrada → mesma saída) e no **benchmark** (`npm run bench:compare`). Falhou o carregamento? O `NeonSys` volta ao JS sozinho.

## Como compilar
Precisa de UM compilador (nenhum está instalado hoje): Emscripten (`emcc`), Zig (`zig c++`) ou `clang++` com alvo `wasm32-wasi`.
`npm run build:native` → `native/dist/*.wasm` (fora do git) · `npm run test:native` → paridade JS × C++ (pula se não compilou).

## Estado
| Módulo | JS (referência) | C++ | Compilado/validado |
|---|---|---|---|
| `worldgen` (montanha procedural) | `engine/editor/world-gen.js` | `native/worldgen/worldgen.cpp` | **sim**: Zig 0.17.1, paridade com o JS em 15.840 pontos (diferença máx. 2e-13 m); 937 KB; **sem ganho**: grade 240×240 leva 11,6 ms no JS e 14,1 ms no WASM |
| `roadcurv` (solver de curvatura das vias) | `roadLimitarCurvaturaVertical` em `projects/neon-coast/js/world/terrain.js` | `native/roadcurv/roadcurv.cpp` | **sim**: idêntico ao JS (diferença 0); só 7–15% mais rápido (≈ 3 ms numa atualização de via de ≈ 200 ms): permanece JS. Medições em `engine/docs/desempenho-editor.md` |

**Leitura:** o pipeline funciona de ponta a ponta, mas o gerador de montanhas não ganha com C++ (é um clique, V8 já é rápido nessa conta e o libm do WASI pesa). Por isso continua em JS como padrão. O ganho esperado está em laços com milhões de iterações por quadro (itens 2 e 3 abaixo); a próxima candidata é o esculpir/LOD do terreno ou o culling de vegetação, medidas antes de portar.

Zig instalado via winget (zig.zig); em shell novo o comando `zig` já está no PATH.

## Ordem sugerida (do mais seguro ao mais arriscado)
1. **Núcleos puros e numéricos** (entram números, saem números, sem DOM/Three): `WorldGen`, ruído, erosão/hidráulica do terreno, `Soil`, `Rain`, `Atmos`, `Roads` (curvas, junções, grafo, A*), `Prof`.
2. **Laços quentes com dados em arrays tipados** (memória compartilhada com o JS, sem cópia): esculpir/suavizar do terreno, atualização do LOD de ladrilhos, culling de vegetação em lote, animação/skinning de multidão.
3. **Bibliotecas nativas prontas em WASM**: Jolt (física 3D), Recast/Detour (navmesh e multidão), meshoptimizer (já usado offline) — já avaliados nos spikes; entram quando o mundo vivo voltar.
4. **Só no fim, e só se valer a pena**: laço principal/renderização. Three.js e WebGL ficam em JS: a ponte JS↔WASM custa por chamada, então o C++ deve receber lotes grandes, nunca chamadas por objeto.

## Regras para cada módulo
- API `extern "C"` com tipos numéricos e ponteiros para arrays; sem exceções, sem `new` no caminho quente, sem estado global.
- Mesmos números do JS: usar `double`, mesma ordem de operações; o teste de paridade tem tolerância 1e-6.
- O JS de referência **não é apagado**: serve de fallback, de teste e de documentação viva.
- Um módulo só entra como padrão com: paridade ok + benchmark melhor + rollback por parâmetro de URL (`?<sistema>=js`).
