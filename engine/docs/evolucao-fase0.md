# Evolução da engine — Fase 0 (base e segurança)

Concluída em 07/12/2026. Plano completo: relatório de compatibilidade da conversa (Meshoptimizer → Jolt → Recast, nessa ordem; o resto rejeitado ou adiado). Nenhuma biblioteca nova foi instalada nesta fase.

## O que existe agora
| Peça | Onde | Uso |
|---|---|---|
| **Prof** (perfilador) | `js/core/prof.js` | `?prof=1` ou `Prof.ligar()`; `Prof.begin/end/zona`, `Prof.quadro()`, `Prof.resumo()`, `Prof.exportarTrace()` (abre em chrome://tracing / ui.perfetto.dev). Desligado = só uma checagem por chamada. Ainda **não há zonas no laço do jogo**: entram quando cada fase for medir. |
| **NeonSys** (subsistemas) | `js/core/neonsys.js` | `NeonSys.registrar(nome, {legado, outro})`; `?<nome>=<impl>` escolhe; `await NeonSys.iniciar()` nunca lança e cai no legado se a nova falhar (init, WASM ou verificação). Ainda **não há sistemas registrados**; também não é chamado por `main.js` (a Fase 3 liga). |
| **NeonWasm** | idem | `carregar(urlOuBytes)`, `importar(url, prazo)` (import() dinâmico em script clássico), `isolado()`, `info()`. |
| **Isolamento de origem** | `electron/static-server.js`, `engine/tools/static-server.js` | COOP `same-origin` + COEP `credentialless` + MIME `.wasm`. `NEON_ISOLATION=0` desliga. Confirmado no editor: `isolado: true`. |
| **`npm run test:node`** | `engine/tools/test-node.js` | Roda os 32 `test:*` sem janela com resumo. Falhas esperadas em `engine/tools/test-node-known.json`. `test:char-all` fica de fora (abre Electron). |
| **`npm run bench`** | `engine/tools/bench.js`, `projects/neon-coast/tools/bench-core.js` | 3 execuções, mediana, ruído; grava `tools/bench/results/<rótulo>.json`. `bench:compare -- a.json b.json` marca REGRIDE acima de 15% (e acima de 1,5× o ruído). |
| **`npm run assets:manifest`** | `engine/tools/assets-manifest.js` | Inventário dos 6,6 GB de assets; `-- --verify <cópia>` confere um backup. |
| **THIRD-PARTY.md** | raiz | Licenças; coluna "Conferida" mostra o que ainda falta ler nos repositórios oficiais. |

## Linha de base (i5-10400F, Node 24, commit a2d86f8)
`tools/bench/results/fase0-baseline*.json`. Física: ~4,8 µs/passo (reta), ~5,8 (curva), ~5,6 (tombamento); mapa JSON ~3,2 ms; relevo base ~10 ms; zona do Prof ligada ~0,6 µs, desligada ~23 ns.
**Falta a linha de base de renderização/densidade** (precisa de GPU e PC parado): `npx --no-install electron projects/neon-coast/tools/stress-density.js --map=maps/world.json --out=projects/neon-coast/tools/bench/results/fase0-density.json`.

## Pendências da Fase 0 (precisam de você)
1. **Backup dos assets**: `robocopy "projects\neon-coast\assets" "<destino>\assets" /MIR /R:1 /W:1`, depois `npm run assets:manifest -- --verify <destino>\assets`.
2. **Golden do `test:roads`** (3/359): regenerar só com o OK do dono do mapa; hoje é "falha conhecida".
3. **Conferir licenças** nos repositórios oficiais antes da Fase 1 (THIRD-PARTY.md).
4. `test-economy.js` não foi reexecutado (abre Electron).
