// NEON ENGINE — rotas da Biblioteca de personagens (/__engine/character-library*). A conferência de origem e Content-Type é do engine-api.js.
//   GET  character-library                lista de personagens com situação, usos e problemas (library.list)
//   GET  character-library-item?id=       um personagem (library.inspect)        GET character-library-history   (library.history)
//   POST character-library-command { command: 'library.set-status', args: { ids, status: 'enabled'|'retired'|'needs-fix', hidden? } }   (mesmos comandos da CLI e do core)
// Nenhuma regra mora aqui: tools/character-library.js decide; este arquivo só transporta. Nada em assets/ é apagado.
'use strict';
const path = require('path');
const { createCharacterLibrary, LibraryError } = require(path.join(__dirname, '..', 'tools', 'character-library.js'));

module.exports = function characterLibraryApi({ root, send, body }) {
  const core = createCharacterLibrary({ root });
  const reply = (res, command, args) => {
    try { send(res, 200, { ok: true, ...core.run(command, args) }); }
    catch (e) {
      if (!(e instanceof LibraryError)) throw e;
      send(res, e.http, { ok: false, error: e.message, code: e.code, references: e.references, revision: e.revision });
    }
  };
  /* devolve false se a rota não é da biblioteca de personagens */
  async function handle(req, res, route) {
    const get = req.method === 'GET', query = () => Object.fromEntries(new URL(req.url, 'http://x').searchParams);
    if (get && route === 'character-library') reply(res, 'library.list', {});
    else if (get && route === 'character-library-item') reply(res, 'library.inspect', { id: query().id });
    else if (get && route === 'character-library-history') reply(res, 'library.history', {});
    else if (req.method === 'POST' && route === 'character-library-command') {
      const b = (await body(req, 256 * 1024)) || {};
      if (typeof b.command !== 'string') return send(res, 400, { ok: false, error: 'informe "command"', code: 'invalid' }), true;
      reply(res, b.command, b.args);
    } else return false;
    return true;
  }
  handle.core = core;
  return handle;
};
