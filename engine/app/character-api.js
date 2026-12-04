// NEON ENGINE — rotas de personagem (/__engine/character*). A conferência de origem e Content-Type é do engine-api.js. Mesma camada de comandos de
// tools/character-core.js (Character Studio, CLI e agentes/MCP compartilham): nenhuma regra mora aqui, só transporte.
//   GET  character-commands            lista de comandos com schemas (formato de ferramentas MCP: name, description, inputSchema, annotations)
//   GET  character-state[?section=]    atalho para character.inspect        GET character-history   atalho para history.list
//   POST character-command { command: 'rig.configureJoint', args: { ... } }   (dryRun / confirm / expectedRevision nos comandos que gravam)
//   Ao vivo (a janela do jogo/Studio): POST character-live { snapshot }  (estado por tick: owner, erros, frames)  e  GET character-live?after=N
//   devolve as alterações novas (flags, overrides do rig, alvos de IK de teste). character.trace e telemetry.export usam o CharTrace do jogo se ele existir.
'use strict';
const path = require('path');
const { createCharacterCore, CharacterError } = require(path.join(__dirname, '..', 'tools', 'character-core.js'));

module.exports = function characterApi({ root, send, body, gameRoot }) {
  const core = createCharacterCore({ root, gameRoot });
  const fail = (res, e) => {
    if (!(e instanceof CharacterError)) throw e;
    const { code, http, message, issues, diff, preview, revision } = e;
    send(res, http, { ok: false, error: message, code, issues, diff, preview, revision });
  };
  const reply = (res, command, args) => { try { send(res, 200, { ok: true, command, ...core.run(command, args) }); } catch (e) { fail(res, e); } };
  /* devolve false se a rota não é de personagem */
  async function handle(req, res, route) {
    const get = req.method === 'GET', post = req.method === 'POST', query = () => Object.fromEntries(new URL(req.url, 'http://x').searchParams);
    if (get && route === 'character-commands') send(res, 200, { ok: true, tools: core.tools(), scenarios: core.SCENARIOS, phases: core.PHASES, flags: Object.keys(core.FLAGS) });
    else if (get && route === 'character-state') reply(res, 'character.inspect', query().section ? { section: query().section } : {});
    else if (get && route === 'character-history') reply(res, 'history.list', {});
    else if (get && route === 'character-live') { try { send(res, 200, { ok: true, ...core.pollLive(query().after) }); } catch (e) { fail(res, e); } }
    else if (post && route === 'character-live') { try { const b = await body(req, 3 * 1024 * 1024); send(res, 200, core.postSnapshot(b && b.snapshot)); } catch (e) { if (e instanceof CharacterError) fail(res, e); else send(res, 400, { ok: false, error: e.message }); } }
    else if (post && route === 'character-command') {
      const b = (await body(req, 1024 * 1024)) || {};
      if (typeof b.command !== 'string') return send(res, 400, { ok: false, error: 'informe "command"', code: 'invalid' }), true;
      reply(res, b.command, b.args);
    } else return false;
    return true;
  }
  handle.core = core;
  return handle;
};
