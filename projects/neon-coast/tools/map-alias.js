/* Alias de mapa para testes/capturas: NEON_MAP_ALIAS="maps/nome.json=C:\caminho\copia.json[;outro=arquivo]" faz o servidor estatico das ferramentas
   responder `maps/nome.json` com o conteudo de OUTRO arquivo (copia fora de maps/), sem criar nem alterar nada em maps/. Sem a variavel, nao faz nada. */
'use strict';
const fs = require('fs');
module.exports = function mapAlias(base) {
  const spec = process.env.NEON_MAP_ALIAS;
  if (!spec) return base;
  const alias = new Map(spec.split(';').filter(Boolean).map(s => { const i = s.indexOf('='); return [s.slice(0, i).replace(/^\/+/, ''), s.slice(i + 1)]; }));
  return (req, res) => {
    let p; try { p = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, ''); } catch (e) { return base(req, res); }
    const f = alias.get(p); if (!f) return base(req, res);
    fs.readFile(f, (err, buf) => { if (err) { res.writeHead(404); res.end('alias sem arquivo'); return; } res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' }); res.end(buf); });
  };
};
