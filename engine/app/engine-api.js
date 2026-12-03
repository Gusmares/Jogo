// NEON ENGINE — API local do editor (rotas /__engine/*), usada pelo app desktop (editor/app/main.js) e pelo servidor de desenvolvimento (tools/serve.js).
// Só aceita pedidos da própria máquina (o servidor escuta em 127.0.0.1) e só escreve dentro de maps/ e dos arquivos de dados fixos do editor/projeto.
// Anti-CSRF / DNS rebinding: todo pedido precisa de Host e (quando houver) Origin = 127.0.0.1:<porta> ou localhost:<porta> da própria engine; POST ainda exige Content-Type application/json (form/fetch simples de outra página não consegue).
'use strict';
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');

module.exports = function engineApi(opts) {
  const root = opts.root, desktop = !!opts.desktop, jobs = new Map(), P = require(path.join(opts.engine || path.resolve(__dirname, '..'), 'tools', 'project.js')), engineTools = path.join(P.ENGINE, 'tools');
  let jobSeq = 0, runtimeSnapshot = null;
  const GAME_SETTINGS_FILE = path.join(root, 'data', 'gameplay-settings.json'), GAME_SETTINGS = require(path.join(__dirname, '..', 'editor', 'game-settings-model.js'));
  const GAME_LOGIC_FILE = path.join(root, 'data', 'gameplay-logic.json'), GAME_LOGIC = require(path.join(__dirname, '..', 'editor', 'game-logic-model.js'));
  const POLICE_PROFILES_FILE = path.join(root, 'data', 'police-profiles.json'), POLICE_PROFILES = require(path.join(__dirname, '..', 'editor', 'police-profile-model.js'));
  const GAME_SCRIPT_DIR = path.resolve(root, 'js');
  const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const body = (req, max = 600e6) => new Promise((ok, fail) => { let n = 0, over = false; const parts = []; req.on('data', d => { if (over) return; n += d.length; if (n > max) { over = true; parts.length = 0; fail(new Error('pedido grande demais (máximo ' + Math.round(max / 1024) + ' KB)')); req.resume(); } else parts.push(d); }); req.on('end', () => { if (over) return; try { ok(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}); } catch (e) { fail(new Error('JSON inválido: ' + e.message)); } }); req.on('error', fail); });
  const SOCKETS_FILE = path.join(root, 'data', 'sockets.json'), { socketsValidate, LIM: SOCKETS_LIM } = require(path.join(engineTools, 'sockets-validate.js'));      // caminho FIXO: nunca vem do cliente
  const ANIM_DIR = path.join(root, 'data', 'anims'), ANIM_BAK = path.join(root, 'data', '.backup', 'anims'), AV = require(path.join(engineTools, 'anim-validate.js')), AB = require(path.join(engineTools, 'anim-bake.js'));      // caminhos FIXOS: o cliente só manda o id [a-z0-9_-]
  const WEAPON_ANIMS_FILE = path.join(root, 'data', 'weapon-anims.json'), WEAPON_ANIMS_SLOTS = ['pose', 'walk', 'fire', 'reload'];
  const animId = v => { if (typeof v !== 'string' || !AV.ID.test(v) || AV.RESERVED.includes(v)) throw new Error('id de animação inválido (use a-z 0-9 _ - de 1 a 64 caracteres)'); return v; };
  const animFile = id => path.join(ANIM_DIR, animId(id) + '.json'), stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
  function scriptPath(rel) {
    if (typeof rel !== 'string' || !/^js\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.js$/.test(rel) || rel.split('/').some(part => part === '..')) throw new Error('caminho de script inválido');
    const file = path.resolve(root, ...rel.split('/')), inner = path.relative(GAME_SCRIPT_DIR, file);
    if (!inner || inner.startsWith('..') || path.isAbsolute(inner)) throw new Error('o editor só acessa arquivos dentro de js/');
    let real; try { real = fs.realpathSync(file); } catch (e) { if (e.code === 'ENOENT') return file; throw e; }
    const realInner = path.relative(GAME_SCRIPT_DIR, real);
    if (!realInner || realInner.startsWith('..') || path.isAbsolute(realInner)) throw new Error('o script aponta para fora de js/');
    return file;
  }
  function listGameScripts(dir = GAME_SCRIPT_DIR, out = []) {
    if (out.length >= 800) return out;
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return out; throw e; }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) listGameScripts(file, out);
      else if (entry.isFile() && entry.name.endsWith('.js')) {
        const rel = path.relative(root, file).split(path.sep).join('/');
        try { const safe = scriptPath(rel); const stat = fs.statSync(safe); if (stat.isFile() && stat.size <= 1024 * 1024) out.push({ file: rel, bytes: stat.size }); } catch (e) { /* ignora links e arquivos fora do limite */ }
      }
      if (out.length >= 800) break;
    }
    return out;
  }
  const animSummary = (d, bytes) => ({ id: d.id, name: d.name, base: d.base, duration: d.duration, loop: d.loop, fps: d.fps, bones: Object.keys(d.bones).length, ik: d.ik.length, events: d.events.length, bytes });
  const fsFail = (what, e) => { console.error('anim: ' + what + ':', e); const x = new Error(what + ' (detalhes no console do servidor)'); x.http = 500; return x; };      // erro de disco: o cliente só vê texto genérico (nada de caminho absoluto)
  const fsDo = (what, fn) => { try { return fn(); } catch (e) { throw e && e.http ? e : fsFail(what, e); } };
  function weaponAnimsNormalize(data) {                                  // { version:1, weapons:{ arma:{ pose,walk,fire,reload } } }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('perfil de animações inválido');
    if (!data.weapons || typeof data.weapons !== 'object' || Array.isArray(data.weapons)) throw new Error('"weapons" deve ser um objeto');
    const ids = Object.keys(data.weapons); if (ids.length > 200) throw new Error('armas demais (máximo 200)');
    const out = { version: 1, weapons: {} };
    for (const id of ids) {
      if (!/^[a-z0-9_]{1,60}$/.test(id)) throw new Error('id de arma inválido: ' + id);
      const src = data.weapons[id]; if (!src || typeof src !== 'object' || Array.isArray(src)) throw new Error('perfil inválido para ' + id);
      const dst = {};
      for (const slot of WEAPON_ANIMS_SLOTS) if (src[slot] !== undefined && src[slot] !== null) dst[slot] = animId(src[slot]);
      if (Object.keys(dst).length) out.weapons[id] = dst;
    }
    return out;
  }
  function weaponAnimsRead() {
    try { return weaponAnimsNormalize(JSON.parse(fs.readFileSync(WEAPON_ANIMS_FILE, 'utf8'))); }
    catch (e) { if (e.code === 'ENOENT') return { version: 1, weapons: {} }; throw e; }
  }
  function weaponAnimsSave(data) {
    const out = weaponAnimsNormalize(data), text = JSON.stringify(out, null, 2) + '\n', tmp = WEAPON_ANIMS_FILE + '.tmp';
    try {
      fs.mkdirSync(path.dirname(WEAPON_ANIMS_FILE), { recursive: true });
      if (fs.existsSync(WEAPON_ANIMS_FILE)) { const bak = path.join(root, 'data', '.backup'); fs.mkdirSync(bak, { recursive: true }); fs.copyFileSync(WEAPON_ANIMS_FILE, path.join(bak, 'weapon-anims.json.bak')); }
      fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, WEAPON_ANIMS_FILE);
    } catch (e) { try { fs.unlinkSync(tmp); } catch (e2) { /* não existia */ } throw fsFail('falha ao gravar o perfil de animações das armas', e); }
    return { data: out, bytes: Buffer.byteLength(text) };
  }
  function animRead(id) { const text = fsDo('falha ao ler o arquivo da animação', () => fs.readFileSync(animFile(id), 'utf8')), v = AV.animValidate(JSON.parse(text)); if (!v.ok) throw new Error('animação "' + id + '" inválida no disco: ' + v.erro); return { data: v.data, bytes: Buffer.byteLength(text) }; }
  function animList() {                                                  // lê a pasta (fonte da verdade); arquivo inválido entra com invalid:true para o editor avisar
    const out = []; if (!fs.existsSync(ANIM_DIR)) return out;
    for (const f of fsDo('falha ao listar as animações', () => fs.readdirSync(ANIM_DIR)).sort()) {
      const m = /^([a-z0-9_-]{1,64})\.json$/.exec(f); if (!m || AV.RESERVED.includes(m[1])) continue;
      try { const r = animRead(m[1]); out.push(animSummary(r.data, r.bytes)); } catch (e) { out.push({ id: m[1], invalid: true, erro: e.http || !e.code ? e.message : 'não foi possível ler o arquivo' }); }
    }
    return out;
  }
  function vehicleMappingFile(id) {
    if (typeof id !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(id)) throw Error('Identificador de veículo inválido.');
    return path.join(root, 'data', 'vehicle-mappings', id.toLowerCase() + '.json');
  }
  const drivetrainFile = path.join(root, 'data', 'vehicle-drivetrains.json');
  const vehicleRepairsFile = path.join(root, 'data', 'vehicle-repairs.json');
  function normalizeVehicleRepair(repair) {
    const vec = (value, limit) => {
      if (!Array.isArray(value) || value.length !== 3 || value.some(n => !Number.isFinite(n) || Math.abs(n) > limit)) {
        throw Error('Coordenadas de reparo inválidas.');
      }
      return value.map(n => Math.round(n * 1000) / 1000);
    };
    if (!repair || !repair.wheels || typeof repair.wheels !== 'object' || Array.isArray(repair.wheels)) throw Error('Reparo inválido.');
    const wheels = {};
    for (const [index, wheel] of Object.entries(repair.wheels)) {
      if (!/^(0|[1-9]\d?)$/.test(index) || !Number.isFinite(wheel?.r) || wheel.r < .1 || wheel.r > 3) throw Error('Roda ou raio inválido.');
      const entry = wheels[index] = { pos: vec(wheel.pos, 30), r: wheel.r };
      if (wheel.rot !== undefined) entry.rot = vec(wheel.rot, 360);
      if (wheel.width !== undefined) {
        if (!Number.isFinite(wheel.width) || wheel.width < .05 || wheel.width > 10) throw Error('Largura de roda inválida.');
        entry.width = Math.round(wheel.width * 1000) / 1000;
      }
    }
    const data = { wheels };
    if (repair.parts !== undefined) {
      if (!repair.parts || typeof repair.parts !== 'object' || Array.isArray(repair.parts) || Object.keys(repair.parts).length > 500) throw Error('Peças inválidas.');
      const parts = {};
      for (const [key, part] of Object.entries(repair.parts)) {
        const ints = [part?.start, part?.count, part?.verts];
        if (!/^(body|door):\d{1,8}$/.test(key) || part?.mesh !== key.split(':')[0] || part.start !== Number(key.split(':')[1])
          || !ints.every(n => Number.isInteger(n) && n >= 0) || !part.count || part.start + part.count > part.verts) throw Error('Peça inválida: ' + key);
        const scale = vec(part.scale, 10);
        if (scale.some(n => n < .05)) throw Error('Escala inválida: ' + key);
        parts[key] = { name: String(part.name || key).slice(0, 80), mesh: part.mesh, start: part.start, count: part.count, verts: part.verts,
          pivot: vec(part.pivot, 30), pos: vec(part.pos, 30), rot: vec(part.rot, 360), scale };
      }
      if (Object.keys(parts).length) data.parts = parts;
    }
    if (repair.door) data.door = { pivot: vec(repair.door.pivot, 30), offset: vec(repair.door.offset, 10) };
    return data;
  }
  function readDrivetrains() {
    if (!fs.existsSync(drivetrainFile)) return { version: 1, models: {} };
    const data = JSON.parse(fs.readFileSync(drivetrainFile, 'utf8'));
    if (data?.version !== 1 || !data.models || typeof data.models !== 'object' || Array.isArray(data.models)) {
      throw Error('Arquivo de configurações de eixos inválido.');
    }
    return data;
  }
  function normalizeVehicleMapping(data) {
    const categories = ['car', 'bike', 'bus', 'truck', 'van', 'other'];
    if (!data || data.version !== 1 || !categories.includes(data.category) || !data.parts || typeof data.parts !== 'object' || Array.isArray(data.parts)) {
      throw Error('Mapeamento de veículo inválido.');
    }
    const parts = {};
    for (const [key, position] of Object.entries(data.parts)) {
      if (!/^(driver-door|front-door|rear-door|engine|wheel-[1-9]\d?|windshield)$/.test(key)
        || !Array.isArray(position) || position.length !== 3 || !position.every(n => Number.isFinite(n) && Math.abs(n) <= 1000)) {
        throw Error('Marcação inválida: ' + key);
      }
      parts[key] = position.map(n => Math.round(n * 1000) / 1000);
    }
    return { version: 1, category: data.category, parts };
  }
  function animWriteAtomic(file, text) { const tmp = file + '.tmp'; try { fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch (e2) { /* não existia */ } console.error('anim: falha ao gravar:', e); const x = new Error('falha ao gravar o arquivo'); x.http = 500; throw x; } }
  function animReindex() {                                               // data/anims/index.json = lista que o jogo lê (id, name, base, duration); reescrito a cada salvar/apagar
    const clips = animList().filter(a => !a.invalid).map(a => ({ id: a.id, name: a.name, base: a.base, duration: a.duration })), text = JSON.stringify({ version: 1, clips }, null, 1) + '\n', file = path.join(ANIM_DIR, 'index.json');
    fsDo('falha ao preparar a pasta das animações', () => fs.mkdirSync(ANIM_DIR, { recursive: true })); let cur = null; try { cur = fs.readFileSync(file, 'utf8'); } catch (e) { /* ainda não existe */ }
    if (cur !== text) animWriteAtomic(file, text); return clips;
  }
  /* cópias de segurança de um id em data/.backup/anims/: novas = <id>@<data>.json (o @ não existe em id, sem ambiguidade); antigas = <id>-<data>.json (continuam valendo); apagadas = <id>.deleted-<data>.json.
     -> [{ file, stamp, kind }] do mais antigo para o mais novo (a data ISO ordena como texto) */
  const STAMP = '(\\d{4}-\\d\\d-\\d\\dT[\\d-]+Z)';
  function animBackups(id) {
    let names; try { names = fs.readdirSync(ANIM_BAK); } catch (e) { if (e.code === 'ENOENT') return []; throw fsFail('falha ao ler as cópias de segurança', e); }
    const rx = [[new RegExp('^' + id + '@' + STAMP + '\\.json$'), 'version'], [new RegExp('^' + id + '-' + STAMP + '\\.json$'), 'version'], [new RegExp('^' + id + '\\.deleted-' + STAMP + '\\.json$'), 'deleted']], out = [];
    for (const f of names) for (const [r, kind] of rx) { const m = r.exec(f); if (m) { out.push({ file: f, stamp: m[1], kind }); break; } }
    return out.sort((x, y) => x.stamp < y.stamp ? -1 : x.stamp > y.stamp ? 1 : 0);
  }
  function animSave(data, overwrite) {                                   // valida, guarda a versão anterior em data/.backup/anims/ e grava com rename atômico
    const v = AV.animValidate(data); if (!v.ok) throw new Error('animação inválida: ' + v.erro);
    const text = AV.animStringify(v.data); if (Buffer.byteLength(text) > AV.LIM.bytes) throw new Error('animação grande demais (máximo ' + (AV.LIM.bytes >> 20) + ' MB)');
    const file = animFile(v.data.id); fsDo('falha ao preparar a pasta das animações', () => fs.mkdirSync(ANIM_DIR, { recursive: true }));
    if (fs.existsSync(file)) {
      if (overwrite === false) throw new Error('já existe uma animação com o id "' + v.data.id + '"');
      fsDo('falha ao guardar a cópia de segurança da versão anterior', () => {
        fs.mkdirSync(ANIM_BAK, { recursive: true }); fs.copyFileSync(file, path.join(ANIM_BAK, v.data.id + '@' + stamp() + '.json'));
        const old = animBackups(v.data.id).filter(x => x.kind === 'version'); while (old.length > 10) fs.unlinkSync(path.join(ANIM_BAK, old.shift().file));
      });
    }
    animWriteAtomic(file, text); animReindex(); return { data: v.data, bytes: Buffer.byteLength(text), avisos: v.avisos || [] };
  }
  function animRestore(id, backup) {                                     // volta a versão mais recente (ou a nomeada) de data/.backup/anims/; a versão atual também vai para o backup (dá para desfazer)
    const list = animBackups(id); if (!list.length) throw new Error('não há versão anterior guardada para "' + id + '"');
    let pick = list[list.length - 1];
    if (backup !== undefined && backup !== null) { pick = list.find(x => x.file === backup); if (!pick) throw new Error('cópia de segurança não encontrada'); }      // só aceita nome que a própria listagem produziu
    const text = fsDo('falha ao ler a cópia de segurança', () => fs.readFileSync(path.join(ANIM_BAK, pick.file), 'utf8'));
    let obj; try { obj = JSON.parse(text); } catch (e) { throw new Error('a cópia de segurança não é um JSON válido'); }
    if (!obj || obj.id !== id) throw new Error('a cópia de segurança é de outra animação');
    const r = animSave(obj, true); return { data: r.data, bytes: r.bytes, file: pick.file, avisos: r.avisos };
  }
  const sameOrigin = req => {                                           // true se Host (e Origin, quando existe) são o endereço local desta engine
    const port = req.socket && req.socket.localPort, hosts = ['127.0.0.1:' + port, 'localhost:' + port], h = req.headers.host, o = req.headers.origin;
    if (!port || typeof h !== 'string' || !hosts.includes(h.toLowerCase())) return false;
    if (o !== undefined && !hosts.some(x => String(o).toLowerCase() === 'http://' + x)) return false;
    return true;
  };
  const mapPath = rel => { if (typeof rel !== 'string' || !/^maps\/[\w\-\/]+\.json$/.test(rel) || rel.includes('..')) throw new Error('arquivo de mapa inválido: ' + rel); return path.join(root, rel); };
  /* roda um script de tools/ com o Node (no app desktop, o próprio Electron em modo Node) e guarda a saída num "job" */
  function runJob(script, args, label) {
    const id = ++jobSeq, job = { id, label, log: '', done: false, code: null, started: Date.now() };
    const env = Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1', NEON_PROJECT: root });   // as ferramentas da engine trabalham no projeto aberto
    const p = spawn(process.execPath, [path.join(engineTools, script)].concat(args), { cwd: root, env, windowsHide: true });
    const add = d => { job.log += d.toString(); if (job.log.length > 200000) job.log = job.log.slice(-150000); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    p.on('error', e => { add('\n' + e.message); job.done = true; job.code = -1; });
    p.on('close', code => { job.done = true; job.code = code; });
    jobs.set(id, job); return job;
  }
  function listModels() {
    const dir = path.join(root, 'assets/models'), out = [];
    if (!fs.existsSync(dir)) return out;
    for (const id of fs.readdirSync(dir)) {
      if (id.startsWith('_')) continue;
      try { const m = JSON.parse(fs.readFileSync(path.join(dir, id, 'model.json'), 'utf8')); out.push({ id, name: m.name || id, kind: m.kind || 'car', dims: m.dims || null }); } catch (e) { /* pasta sem model.json */ }
    }
    const od = path.join(root, 'assets/objects');                    // modelos 3D importados (GLB)
    if (fs.existsSync(od)) for (const id of fs.readdirSync(od)) { try { const m = JSON.parse(fs.readFileSync(path.join(od, id, 'object.json'), 'utf8')); if (fs.existsSync(path.join(od, id, 'model.glb'))) out.push({ id, name: m.name || id, kind: 'object3d', dims: m.dims || null, source: m.source || null, cat: m.cat || null, veg: !!m.veg }); } catch (e) { /* sem object.json */ } }
    return out.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }
  function backup(file) {
    if (!fs.existsSync(file)) return;
    const dir = path.join(root, 'maps', '.backup'); fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    fs.copyFileSync(file, path.join(dir, path.basename(file, '.json') + '-' + stamp + '.json'));
    const old = fs.readdirSync(dir).filter(f => f.startsWith(path.basename(file, '.json') + '-')).sort();
    while (old.length > 30) fs.unlinkSync(path.join(dir, old.shift()));
  }

  return function handle(req, res) {
    const url = req.url.split('?')[0];
    if (!url.startsWith('/__engine/')) return false;
    const route = url.slice('/__engine/'.length);
    if (!sameOrigin(req)) { send(res, 403, { ok: false, error: 'origem não permitida' }); req.resume(); return true; }
    if (req.method === 'POST' && !/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || ''))) { send(res, 415, { ok: false, error: 'use Content-Type: application/json' }); req.resume(); return true; }
    (async () => {
      if (route === 'ping') return send(res, 200, { ok: true, desktop, root: desktop ? root : undefined });
      if (route === 'project') return send(res, 200, { ok: true, root: desktop ? root : undefined, folder: path.basename(root), manifest: P.readManifest(root), projects: P.listProjects().map(p => ({ name: p.name, folder: path.basename(p.root), root: desktop ? p.root : undefined, current: path.resolve(p.root) === path.resolve(root) })), recent: opts.recent ? opts.recent() : [] });
      if (route === 'runtime-state' && req.method === 'GET') return send(res, 200, { ok: true, state: runtimeSnapshot && Date.now() - runtimeSnapshot.sentAt < 10000 ? runtimeSnapshot : null });
      if (route === 'models') return send(res, 200, { ok: true, models: listModels() });
      if (route === 'vehicle-mapping' && req.method === 'GET') {
        const id = new URL(req.url, 'http://x').searchParams.get('id');
        const file = vehicleMappingFile(id);
        const data = fs.existsSync(file) ? normalizeVehicleMapping(JSON.parse(fs.readFileSync(file, 'utf8'))) : null;
        return send(res, 200, { ok: true, data });
      }
      if (route === 'vehicle-parts' && req.method === 'GET') {            // nós do DFF de origem (processo à parte: o leitor usa a raiz do projeto)
        const id = new URL(req.url, 'http://x').searchParams.get('id');
        vehicleMappingFile(id);
        const child = spawn(process.execPath, [path.join(engineTools, 'vehicle-parts.js'), id], { cwd: root, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NEON_PROJECT: root }, windowsHide: true });
        let out = '', err = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { err += d; });
        child.on('error', e => send(res, 200, { ok: false, error: e.message }));
        child.on('close', code => {
          if (res.writableEnded) return;
          try { if (code) throw Error(err.trim() || 'Falha ao ler as peças.'); send(res, 200, { ok: true, parts: JSON.parse(out.slice(out.lastIndexOf('\n{') + 1)) }); }
          catch (e) { send(res, 200, { ok: false, error: e.message }); }
        });
        return;
      }
      if (route === 'maps') { const d = path.join(root, 'maps'); return send(res, 200, { ok: true, maps: fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => 'maps/' + f) : [] }); }
      if (route === 'game-settings' && req.method === 'GET') {
        try {
          const raw = fs.readFileSync(GAME_SETTINGS_FILE, 'utf8'), v = GAME_SETTINGS.validate(JSON.parse(raw));
          return send(res, 200, v.ok ? { ok: true, exists: true, invalid: false, data: v.data } : { ok: true, exists: true, invalid: true, error: v.error, data: GAME_SETTINGS.DEFAULTS });
        } catch (e) {
          if (e.code === 'ENOENT') return send(res, 200, { ok: true, exists: false, invalid: false, data: GAME_SETTINGS.DEFAULTS });
          return send(res, 200, { ok: true, exists: true, invalid: true, error: 'JSON inválido: ' + e.message, data: GAME_SETTINGS.DEFAULTS });
        }
      }
      if (route === 'game-logic' && req.method === 'GET') {
        try {
          const raw = fs.readFileSync(GAME_LOGIC_FILE, 'utf8'), v = GAME_LOGIC.validate(JSON.parse(raw));
          return send(res, 200, v.ok ? { ok: true, exists: true, invalid: false, data: v.data } : { ok: true, exists: true, invalid: true, error: v.error, data: GAME_LOGIC.DEFAULTS });
        } catch (e) {
          if (e.code === 'ENOENT') return send(res, 200, { ok: true, exists: false, invalid: false, data: GAME_LOGIC.DEFAULTS });
          return send(res, 200, { ok: true, exists: true, invalid: true, error: 'JSON inválido: ' + e.message, data: GAME_LOGIC.DEFAULTS });
        }
      }
      if (route === 'police-profiles' && req.method === 'GET') {
        try {
          const raw = fs.readFileSync(POLICE_PROFILES_FILE, 'utf8'), v = POLICE_PROFILES.validate(JSON.parse(raw));
          return send(res, 200, v.ok ? { ok: true, exists: true, invalid: false, data: v.data } : { ok: true, exists: true, invalid: true, error: v.error, data: POLICE_PROFILES.DEFAULTS });
        } catch (e) {
          if (e.code === 'ENOENT') return send(res, 200, { ok: true, exists: false, invalid: false, data: POLICE_PROFILES.DEFAULTS });
          return send(res, 200, { ok: true, exists: true, invalid: true, error: 'JSON inválido: ' + e.message, data: POLICE_PROFILES.DEFAULTS });
        }
      }
      if (route === 'scripts' && req.method === 'GET') return send(res, 200, { ok: true, scripts: listGameScripts().sort((a, b) => a.file.localeCompare(b.file, 'pt-BR')) });
      if (route === 'script' && req.method === 'GET') {
        const rel = new URL(req.url, 'http://x').searchParams.get('file'), file = scriptPath(rel);
        if (!fs.existsSync(file)) return send(res, 404, { ok: false, error: 'script não encontrado' });
        const stat = fs.statSync(file); if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('script acima do limite de 1 MB');
        return send(res, 200, { ok: true, file: rel, text: fs.readFileSync(file, 'utf8'), bytes: stat.size });
      }
      if (route === 'sockets' && req.method === 'GET') {                   // sockets e anexos das armas (data/sockets.json)
        const empty = { version: 1, weapons: {} }; let raw;
        try { raw = fs.readFileSync(SOCKETS_FILE, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return send(res, 200, { ok: true, exists: false, invalid: false, data: empty }); console.error('sockets: leitura falhou:', e); return send(res, 200, { ok: true, exists: true, invalid: true, erro: 'não foi possível ler data/sockets.json', data: empty }); }
        let v; try { v = socketsValidate(JSON.parse(raw)); } catch (e) { v = { ok: false, erro: 'JSON inválido: ' + e.message }; }
        // arquivo existe mas não presta: invalid:true (o editor avisa e bloqueia o salvar até o usuário confirmar, para não sobrescrever e perder dados)
        return send(res, 200, v.ok ? { ok: true, exists: true, invalid: false, data: v.data } : { ok: true, exists: true, invalid: true, erro: v.erro, data: empty });
      }
      if (route === 'skeleton' && req.method === 'GET') {
        const skin = new URL(req.url, 'http://x').searchParams.get('skin');
        if (!/^[a-zA-Z0-9_-]{1,80}$/.test(skin || '')) throw new Error('Skin inválida');
        const file = path.join(root, 'data', 'skeletons', skin + '.json');
        return send(res, 200, { ok: true, data: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null });
      }
      if (route === 'weapon-anims' && req.method === 'GET') {
        try { const data = weaponAnimsRead(); return send(res, 200, { ok: true, exists: fs.existsSync(WEAPON_ANIMS_FILE), invalid: false, data }); }
        catch (e) { return send(res, 200, { ok: true, exists: true, invalid: true, erro: e.message, data: { version: 1, weapons: {} } }); }
      }
      if (req.method === 'GET' && route === 'clip-import') {
        const query=new URL(req.url,'http://x').searchParams,name=query.get('name'),pack=query.get('pack'),id=animId(query.get('id'));
        if(typeof name!=='string'||!name||name.length>64||typeof pack!=='string'||!/^[\w.-]{1,40}$/.test(pack))throw Error('Clipe/pacote IFP inválido');
        const source=AB.findIfp(root,name,pack);if(!source)throw Error('Clipe IFP não encontrado');const baked=AB.bakeIfp(source.clip,{id,name,fps:30,resample:false});return send(res,200,{ok:true,anim:baked.data,reduced:baked.reduced,maxErrDeg:baked.maxErrDeg});
      }
      if (req.method === 'GET' && route === 'clip-source') {
        const id=new URL(req.url,'http://x').searchParams.get('id');if(!/^[a-f0-9]{64}$/.test(id||''))throw Error('Origem inválida');
        const file=path.join(root,'data','clip-sources',id+'.json');if(!fs.existsSync(file))return send(res,404,{ok:false,error:'Origem não encontrada'});const value=AV.animValidate(JSON.parse(fs.readFileSync(file,'utf8')));if(!value.ok)throw Error(value.erro);return send(res,200,{ok:true,anim:value.data});
      }
      if (req.method === 'GET' && route === 'retarget-profiles') {
        const dir=path.join(root,'data','retarget-profiles'),validate=require('../editor/retarget-core').profile,profiles=[];
        if(fs.existsSync(dir))for(const file of fs.readdirSync(dir).filter(n=>/^rt_[a-z0-9_]{1,60}\.json$/.test(n)).slice(0,128)){try{profiles.push(validate(JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'))));}catch(e){profiles.push({id:file.slice(0,-5),invalid:true,name:file,error:e.message});}}
        return send(res,200,{ok:true,profiles});
      }
      if (req.method === 'GET' && route === 'poses') {
        const dir=path.join(root,'data','poses'), validate=require('../editor/pose-model').validate, poses=[];
        if(fs.existsSync(dir))for(const file of fs.readdirSync(dir).filter(n=>/^pose_[a-z0-9_-]{1,60}\.json$/.test(n)).slice(0,256)){try{poses.push(validate(JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'))));}catch(e){poses.push({id:file.slice(0,-5),invalid:true,name:file,error:e.message});}}
        return send(res,200,{ok:true,poses});
      }
      if (req.method === 'GET' && route === 'anims') return send(res, 200, { ok: true, anims: animList(), index: (() => { try { return JSON.parse(fs.readFileSync(path.join(ANIM_DIR, 'index.json'), 'utf8')); } catch (e) { return null; } })(), boneNames: AV.BONE_NAMES, limits: AV.LIM });
      if (req.method === 'GET' && route === 'anim') { const id = new URL(req.url, 'http://x').searchParams.get('id'); try { animId(id); } catch (e) { return send(res, 400, { ok: false, error: e.message }); } if (!fs.existsSync(animFile(id))) return send(res, 404, { ok: false, error: 'animação não encontrada: ' + id }); return send(res, 200, { ok: true, anim: animRead(id).data }); }
      if (req.method === 'GET' && route === 'anim-clips') return send(res, 200, { ok: true, clips: AB.listClips(root), edited: animList().map(a => a.id) });
      if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'use POST' });
      const b = await body(req, route === 'runtime-state' ? 64 * 1024 : route === 'save-script' ? 1024 * 1024 + 4096 : route === 'save-game-logic' ? 256 * 1024 : route === 'save-game-settings' || route === 'save-police-profiles' ? 16 * 1024 : route === 'clip-source' ? AV.LIM.bytes : route === 'save-pose' ? 256*1024 : route === 'timeline-audio' ? 30 * 1024 * 1024 : route === 'save-skeleton' ? 32 * 1024 * 1024 : route === 'save-sockets' ? SOCKETS_LIM.bytes : route === 'save-anim' ? AV.LIM.bytes : route === 'save-weapon-anims' ? 128 * 1024 : route === 'dup-anim' || route === 'delete-anim' || route === 'restore-anim' ? 8 * 1024 : undefined);
      if (route === 'runtime-state') {
        const finite = v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 100000;
        if (!b || !b.player || !finite(b.player.x) || !finite(b.player.z) || typeof b.player.inVehicle !== 'boolean' || !Number.isInteger(b.player.wanted) || b.player.wanted < 0 || b.player.wanted > 3 || !Array.isArray(b.police) || b.police.length > 200 || (b.officers !== undefined && (!Array.isArray(b.officers) || b.officers.length > 20))) throw new Error('estado de runtime inválido');
        const readPolice = (c, i, type) => {
          if (!c || typeof c.unit !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(c.unit) || !finite(c.x) || !finite(c.z) || !finite(c.speed) || typeof c.chase !== 'boolean') throw new Error('instância policial inválida na posição ' + i);
          return { id: type + '_' + i, type, unit: c.unit, x: c.x, z: c.z, speed: c.speed, chase: c.chase, state: typeof c.state === 'string' && /^[a-z_-]{1,32}$/.test(c.state) ? c.state : '', modelId: typeof c.modelId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(c.modelId) ? c.modelId : '' };
        };
        const police = b.police.map((c, i) => readPolice(c, i, 'vehicle'));
        const officers = (b.officers || []).map((c, i) => readPolice(c, i, 'officer'));
        if (b.npcs !== undefined && (!Array.isArray(b.npcs) || b.npcs.length > 150)) throw new Error('lista de NPCs inválida');
        const npcIds = new Set();
        const modes = ['walker', 'scene'];
        const npcs = (b.npcs || []).map(npc => {
          if (!npc || typeof npc.id !== 'string' || !/^npc_[1-9]\d{0,15}$/.test(npc.id) || npcIds.has(npc.id)
            || !modes.includes(npc.mode) || !modes.includes(npc.profile) || !finite(npc.x) || !finite(npc.z)
            || !finite(npc.speed) || npc.speed < 0 || !finite(npc.baseSpeed) || npc.baseSpeed < 0) throw new Error('instância de NPC inválida');
          npcIds.add(npc.id);
          return {
            id: npc.id, type: 'npc', mode: npc.mode, profile: npc.profile, x: npc.x, z: npc.z, speed: npc.speed, baseSpeed: npc.baseSpeed,
            state: typeof npc.state === 'string' && /^[a-z_-]{1,32}$/.test(npc.state) ? npc.state : '',
            modelId: typeof npc.modelId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(npc.modelId) ? npc.modelId : ''
          };
        });
        runtimeSnapshot = { sentAt: Date.now(), player: { x: b.player.x, z: b.player.z, inVehicle: b.player.inVehicle, wanted: b.player.wanted }, police, officers, npcs };
        return send(res, 200, { ok: true });
      }
      if (route === 'create-script') {
        if (typeof b.file !== 'string' || !/^js\/custom\/[A-Za-z0-9_.-]{1,80}\.js$/.test(b.file)) throw new Error('crie scripts associados dentro de js/custom/');
        const file = scriptPath(b.file);
        if (typeof b.text !== 'string' || Buffer.byteLength(b.text, 'utf8') > 1024 * 1024 || b.text.includes('\0')) throw new Error('script inválido (máximo de 1 MB e sem bytes nulos)');
        if (fs.existsSync(file)) throw new Error('já existe um script nesse caminho');
        try { new Function(b.text); } catch (e) { throw new Error('erro de sintaxe: ' + e.message); }
        try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, b.text, { flag: 'wx' }); }
        catch (e) { if (e.code === 'EEXIST') throw new Error('já existe um script nesse caminho'); throw fsFail('falha ao criar o script', e); }
        return send(res, 201, { ok: true, file: b.file, bytes: Buffer.byteLength(b.text, 'utf8') });
      }
      if (route === 'save-game-logic') {
        const v = GAME_LOGIC.validate(b); if (!v.ok) throw new Error('lógica inválida: ' + v.error);
        const text = JSON.stringify(v.data, null, 2) + '\n', dir = path.dirname(GAME_LOGIC_FILE);
        try {
          fs.mkdirSync(dir, { recursive: true });
          if (fs.existsSync(GAME_LOGIC_FILE)) {
            const backupDir = path.join(root, 'data', '.backup', 'gameplay-logic'); fs.mkdirSync(backupDir, { recursive: true });
            fs.copyFileSync(GAME_LOGIC_FILE, path.join(backupDir, new Date().toISOString().replace(/[:.]/g, '-') + '.json'));
            const old = fs.readdirSync(backupDir).filter(n => n.endsWith('.json')).sort(); while (old.length > 20) fs.unlinkSync(path.join(backupDir, old.shift()));
          }
          animWriteAtomic(GAME_LOGIC_FILE, text);
        } catch (e) { throw fsFail('falha ao salvar a lógica de gameplay', e); }
        return send(res, 200, { ok: true, data: v.data, bytes: Buffer.byteLength(text) });
      }
      if (route === 'save-script') {
        const file = scriptPath(b.file);
        if (typeof b.text !== 'string' || Buffer.byteLength(b.text, 'utf8') > 1024 * 1024 || b.text.includes('\0')) throw new Error('script inválido (máximo de 1 MB e sem bytes nulos)');
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error('script não encontrado');
        try {
          const rel = path.relative(GAME_SCRIPT_DIR, file), backupDir = path.join(root, 'data', '.backup', 'scripts', path.dirname(rel));
          fs.mkdirSync(backupDir, { recursive: true });
          const backupFile = path.join(backupDir, path.basename(file) + '.' + stamp() + '.bak'); fs.copyFileSync(file, backupFile);
          const backups = fs.readdirSync(backupDir).filter(n => n.startsWith(path.basename(file) + '.') && n.endsWith('.bak')).sort(); while (backups.length > 20) fs.unlinkSync(path.join(backupDir, backups.shift()));
          animWriteAtomic(file, b.text);
        } catch (e) { throw fsFail('falha ao salvar o script', e); }
        return send(res, 200, { ok: true, file: b.file, bytes: Buffer.byteLength(b.text, 'utf8') });
      }
      if (route === 'save-game-settings') {
        const v = GAME_SETTINGS.validate(b); if (!v.ok) throw new Error('configuração inválida: ' + v.error);
        const text = JSON.stringify(v.data, null, 2) + '\n', dir = path.dirname(GAME_SETTINGS_FILE);
        try {
          fs.mkdirSync(dir, { recursive: true });
          if (fs.existsSync(GAME_SETTINGS_FILE)) {
            const backupDir = path.join(root, 'data', '.backup', 'gameplay-settings'); fs.mkdirSync(backupDir, { recursive: true });
            fs.copyFileSync(GAME_SETTINGS_FILE, path.join(backupDir, new Date().toISOString().replace(/[:.]/g, '-') + '.json'));
            const old = fs.readdirSync(backupDir).filter(n => n.endsWith('.json')).sort(); while (old.length > 20) fs.unlinkSync(path.join(backupDir, old.shift()));
          }
          animWriteAtomic(GAME_SETTINGS_FILE, text);
        } catch (e) { throw fsFail('falha ao salvar as configurações de gameplay', e); }
        return send(res, 200, { ok: true, data: v.data, bytes: Buffer.byteLength(text) });
      }
      if (route === 'save-vehicle-mapping') {
        const file = vehicleMappingFile(b?.id);
        const data = normalizeVehicleMapping(b.data);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (fs.existsSync(file)) {
          const backup = path.join(root, 'data', '.backup', 'vehicle-mappings');
          fs.mkdirSync(backup, { recursive: true });
          fs.copyFileSync(file, path.join(backup, b.id + '.json'));
        }
        animWriteAtomic(file, JSON.stringify(data, null, 2) + '\n');
        return send(res, 200, { ok: true, data });
      }
      if (route === 'save-vehicle-drivetrain') {
        vehicleMappingFile(b?.id); // valida o identificador de catálogo também usado pelo mapeamento
        if (b.settings !== null && (!b.settings || !['front', 'rear', 'all'].includes(b.settings.drive)
          || !['front', 'rear', 'all'].includes(b.settings.steer))) throw Error('Configuração de tração ou esterço inválida.');
        const data = readDrivetrains(), id = b.id.toLowerCase();
        if (b.settings === null) delete data.models[id];
        else Object.defineProperty(data.models, id, { value: { drive: b.settings.drive, steer: b.settings.steer }, enumerable: true, configurable: true, writable: true });
        fs.mkdirSync(path.dirname(drivetrainFile), { recursive: true });
        if (fs.existsSync(drivetrainFile)) {
          const backup = path.join(root, 'data', '.backup');
          fs.mkdirSync(backup, { recursive: true });
          fs.copyFileSync(drivetrainFile, path.join(backup, 'vehicle-drivetrains.json'));
        }
        animWriteAtomic(drivetrainFile, JSON.stringify(data, null, 2) + '\n');
        return send(res, 200, { ok: true, settings: b.settings === null ? null : data.models[id] });
      }
      if (route === 'save-vehicle-repair') {
        vehicleMappingFile(b?.id);
        const repair = normalizeVehicleRepair(b.repair);
        const id = b.id.toLowerCase();
        const manifestFile = path.join(root, 'assets', 'models', id, 'model.json');
        if (!fs.existsSync(manifestFile)) throw Error('Modelo de veículo desconhecido.');
        const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
        if (!Array.isArray(manifest.wheels) || Object.keys(repair.wheels).some(index => !manifest.wheels[index])
          || (repair.door && (!manifest.door || !manifest.meshes?.door))
          || Object.values(repair.parts || {}).some(part => manifest.meshes?.[part.mesh]?.verts !== part.verts)) throw Error('Peça de reparo ausente no modelo.');
        const data = fs.existsSync(vehicleRepairsFile) ? JSON.parse(fs.readFileSync(vehicleRepairsFile, 'utf8')) : { version: 1, models: {} };
        if (data?.version !== 1 || !data.models || typeof data.models !== 'object' || Array.isArray(data.models)) throw Error('Arquivo de reparos inválido.');
        if (!repair.door && !repair.parts && !Object.keys(repair.wheels).length) delete data.models[id];       // tudo restaurado
        else Object.defineProperty(data.models, id, { value: repair, enumerable: true, configurable: true, writable: true });
        fs.mkdirSync(path.dirname(vehicleRepairsFile), { recursive: true });
        if (fs.existsSync(vehicleRepairsFile)) {
          const backup = path.join(root, 'data', '.backup');
          fs.mkdirSync(backup, { recursive: true });
          fs.copyFileSync(vehicleRepairsFile, path.join(backup, 'vehicle-repairs.json'));
        }
        animWriteAtomic(vehicleRepairsFile, JSON.stringify(data, null, 2) + '\n');
        return send(res, 200, { ok: true, repair });
      }
      if (route === 'save-police-profiles') {
        const v = POLICE_PROFILES.validate(b); if (!v.ok) throw new Error('perfil policial inválido: ' + v.error);
        const text = JSON.stringify(v.data, null, 2) + '\n';
        try {
          fs.mkdirSync(path.dirname(POLICE_PROFILES_FILE), { recursive: true });
          if (fs.existsSync(POLICE_PROFILES_FILE)) {
            const backupDir = path.join(root, 'data', '.backup', 'police-profiles'); fs.mkdirSync(backupDir, { recursive: true });
            fs.copyFileSync(POLICE_PROFILES_FILE, path.join(backupDir, new Date().toISOString().replace(/[:.]/g, '-') + '.json'));
            const old = fs.readdirSync(backupDir).filter(n => n.endsWith('.json')).sort(); while (old.length > 20) fs.unlinkSync(path.join(backupDir, old.shift()));
          }
          animWriteAtomic(POLICE_PROFILES_FILE, text);
        } catch (e) { throw fsFail('falha ao salvar os perfis policiais', e); }
        return send(res, 200, { ok: true, data: v.data, bytes: Buffer.byteLength(text) });
      }
      if(route==='clip-source'){
        const result=AV.animValidate(b.anim);if(!result.ok)throw Error(result.erro);const text=AV.animStringify(result.data),id=require('crypto').createHash('sha256').update(text).digest('hex'),dir=path.join(root,'data','clip-sources');fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,id+'.json');if(!fs.existsSync(file))fs.writeFileSync(file,text,{flag:'wx'});return send(res,200,{ok:true,id});
      }
      if(route==='save-retarget-profile'){
        const profile=require('../editor/retarget-core').profile(b),dir=path.join(root,'data','retarget-profiles');fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,profile.id+'.json');
        if(!fs.existsSync(file)&&fs.readdirSync(dir).filter(n=>n.endsWith('.json')).length>=128)throw Error('Limite de 128 perfis');
        if(fs.existsSync(file)){const bak=path.join(root,'data','.backup','retarget-profiles');fs.mkdirSync(bak,{recursive:true});fs.copyFileSync(file,path.join(bak,profile.id+'.json.bak'));}
        animWriteAtomic(file,JSON.stringify(profile,null,2)+'\n');return send(res,200,{ok:true,profile});
      }
      if(route==='save-pose'){
        const pose=require('../editor/pose-model').validate(b),dir=path.join(root,'data','poses');fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,pose.id+'.json');
        if(!fs.existsSync(file)&&fs.readdirSync(dir).filter(n=>n.endsWith('.json')).length>=256)throw Error('Limite de 256 poses');
        if(fs.existsSync(file)){const bak=path.join(root,'data','.backup','poses');fs.mkdirSync(bak,{recursive:true});fs.copyFileSync(file,path.join(bak,pose.id+'.json.bak'));}
        animWriteAtomic(file,JSON.stringify(pose,null,2)+'\n');return send(res,200,{ok:true,pose});
      }
      if (route === 'timeline-audio') {
        if (typeof b.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.data)) throw new Error('Áudio inválido');
        const bytes = Buffer.from(b.data, 'base64'); if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error('Áudio deve ter até 20 MB');
        const file = require('crypto').createHash('sha256').update(bytes).digest('hex') + '.audio', dir = path.join(root, 'data', 'timeline-audio'); fs.mkdirSync(dir, { recursive: true });
        if (!fs.existsSync(path.join(dir, file))) fs.writeFileSync(path.join(dir, file), bytes);
        return send(res, 200, { ok: true, file });
      }
      if (route === 'save-sockets') {
        const v = socketsValidate(b); if (!v.ok) throw new Error('sockets inválidos: ' + v.erro);
        const text = JSON.stringify(v.data, null, 2) + '\n', tmp = SOCKETS_FILE + '.tmp';
        try {
          fs.mkdirSync(path.dirname(SOCKETS_FILE), { recursive: true });
          if (fs.existsSync(SOCKETS_FILE)) { const bd = path.join(path.dirname(SOCKETS_FILE), '.backup'); fs.mkdirSync(bd, { recursive: true }); fs.copyFileSync(SOCKETS_FILE, path.join(bd, 'sockets.json.bak')); }     // data/.backup/ fica fora do build
          fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, SOCKETS_FILE);
        } catch (e) { try { fs.unlinkSync(tmp); } catch (e2) { /* não existia */ } console.error('save-sockets: falha ao gravar:', e); return send(res, 500, { ok: false, error: 'falha ao gravar o arquivo' }); }
        return send(res, 200, { ok: true, bytes: Buffer.byteLength(text), weapons: Object.keys(v.data.weapons).length });
      }
      if (route === 'save-skeleton') {
        const r = require(path.join(engineTools, '..', 'editor', 'skeleton-model.js')).validateSkeleton(b);
        if (!r.ok) throw new Error(r.error);
        const dir = path.join(root, 'data', 'skeletons'), file = path.join(dir, b.skin + '.json');
        fs.mkdirSync(dir, { recursive: true });
        if (fs.existsSync(file)) { const bak = path.join(root, 'data', '.backup', 'skeletons'); fs.mkdirSync(bak, { recursive: true }); fs.copyFileSync(file, path.join(bak, b.skin + '-' + stamp() + '.json')); }
        fs.writeFileSync(file + '.tmp', JSON.stringify(r.data)); fs.renameSync(file + '.tmp', file);
        return send(res, 200, { ok: true });
      }
      if (route === 'save-weapon-anims') { const r = weaponAnimsSave(b.data === undefined ? b : b.data); return send(res, 200, { ok: true, bytes: r.bytes, weapons: Object.keys(r.data.weapons).length, data: r.data }); }
      if (route === 'save-anim') { const r = animSave(b.anim === undefined ? b : b.anim, b.overwrite); return send(res, 200, { ok: true, id: r.data.id, bytes: r.bytes, avisos: r.avisos, anim: animSummary(r.data, r.bytes) }); }
      if (route === 'restore-anim') { const id = animId(b.id); if (b.backup !== undefined && b.backup !== null && (typeof b.backup !== 'string' || b.backup.length > 128)) throw new Error('backup inválido'); const r = animRestore(id, b.backup); return send(res, 200, { ok: true, id, restored: r.file, bytes: r.bytes, avisos: r.avisos, anim: r.data }); }
      if (route === 'delete-anim') {                                       // não apaga de verdade: move para data/.backup/anims/<id>.deleted-<data>.json
        const id = animId(b.id), file = animFile(id); if (!fs.existsSync(file)) throw new Error('animação não encontrada: ' + id);
        fsDo('falha ao mover a animação para o backup', () => { fs.mkdirSync(ANIM_BAK, { recursive: true }); fs.renameSync(file, path.join(ANIM_BAK, id + '.deleted-' + stamp() + '.json')); }); animReindex();
        return send(res, 200, { ok: true, id, moved: 'data/.backup/anims/' });
      }
      if (route === 'dup-anim') {                                          // from: id editável OU nome de clipe .ifp; to: novo id (já existe = erro, a menos que overwrite:true)
        const to = animId(b.to), src = b.source === undefined ? 'auto' : b.source; if (!['auto', 'edit', 'ifp'].includes(src)) throw new Error('source deve ser auto, edit ou ifp');
        if (b.pack !== undefined && (typeof b.pack !== 'string' || !/^[\w.-]{1,40}$/.test(b.pack))) throw new Error('pack inválido');
        if (b.fps !== undefined && !(typeof b.fps === 'number' && b.fps >= 5 && b.fps <= 120)) throw new Error('fps deve ser um número de 5 a 120');
        if (typeof b.from !== 'string' || !b.from || b.from.length > 64) throw new Error('"from" deve ser o id de uma animação editável ou o nome de um clipe .ifp');
        let data, info = { from: 'ifp' };
        const editId = AV.ID.test(b.from) ? b.from : null, hasEdit = !!editId && !AV.RESERVED.includes(editId) && fs.existsSync(animFile(editId));
        if (src === 'edit' || (src === 'auto' && hasEdit)) { if (!hasEdit) throw new Error('animação editável não encontrada: ' + b.from); data = animRead(editId).data; data.id = to; data.name = typeof b.name === 'string' && b.name ? b.name : to; info = { from: 'edit' }; }
        else {
          const f = AB.findIfp(root, b.from, b.pack); if (!f) throw new Error('clipe .ifp não encontrado: ' + b.from);
          const r0 = AB.bakeIfp(f.clip, { id: to, name: typeof b.name === 'string' && b.name ? b.name : to, fps: b.fps || 30, resample: !!b.resample }); data = r0.data; info = { from: 'ifp', pack: f.pack, resampled: r0.resampled, reduced: r0.reduced, maxErrDeg: r0.maxErrDeg, fps: r0.fps };
        }
        const r = animSave(data, b.overwrite === true ? undefined : false); return send(res, 200, Object.assign({ ok: true, id: to, bytes: r.bytes, anim: animSummary(r.data, r.bytes) }, info));
      }
      if (route === 'save') {
        const file = mapPath(b.file), text = typeof b.text === 'string' ? b.text : JSON.stringify(b.data, null, 1);
        JSON.parse(text);                                                   // não grava JSON quebrado
        fs.mkdirSync(path.dirname(file), { recursive: true }); backup(file);
        const tmp = file + '.tmp'; fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, file);
        return send(res, 200, { ok: true, file: b.file, bytes: Buffer.byteLength(text) });
      }
      if (route === 'save-object') {                                       // modelo 3D convertido para GLB no editor
        const id = String(b.id || '').toLowerCase(); if (!/^[a-z0-9_]{2,60}$/.test(id)) throw new Error('ID inválido (letras minúsculas, números e _)');
        const buf = Buffer.from(String(b.glb || ''), 'base64'); if (buf.length < 20 || buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('GLB inválido');
        const dir = path.join(root, 'assets/objects', id); fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'model.glb'), buf);
        const meta = { id, name: String(b.name || id).slice(0, 80), kind: 'object3d', format: 'glb', dims: b.dims || null, source: b.source || null, triangles: b.triangles || null, imported: new Date().toISOString() };
        fs.writeFileSync(path.join(dir, 'object.json'), JSON.stringify(meta, null, 2));
        return send(res, 200, { ok: true, id, bytes: buf.length });
      }
      if (route === 'gta4-import') {                                       // modelos do GTA IV exportados com o OpenIV (.wdr/.wdd/.wft + .wtd)
        if (!b.dir || !fs.existsSync(b.dir)) throw new Error('escolha a pasta com os arquivos do GTA IV');
        const args = [b.dir, '--cat', String(b.cat || 'GTA IV').slice(0, 60)]; if (b.brasil) args.push('--brasil'); if (b.grama) args.push('--grama');
        return send(res, 200, { ok: true, job: runJob('gta4-import.js', args, 'Importar do GTA IV').id });
      }
      if (route === 'import') {
        if (!b.dff || !b.txd) throw new Error('escolha o .dff e o .txd');
        const args = ['--dff', b.dff, '--txd', b.txd]; if (b.id) args.push('--id', b.id); if (b.name) args.push('--name', b.name);
        return send(res, 200, { ok: true, job: runJob('import-object.js', args, 'Importar ' + path.basename(b.dff)).id });
      }
      if (route === 'build') return send(res, 200, { ok: true, job: runJob('build-game.js', [root], 'Gerar o executável do projeto').id });
      if (route === 'open-project') { if (!opts.openProject) return send(res, 200, { ok: false, error: 'só no app desktop' }); return send(res, 200, { ok: true, opened: await opts.openProject(b) }); }
      if (route === 'job') { const j = jobs.get(+b.id); if (!j) throw new Error('tarefa não encontrada'); return send(res, 200, { ok: true, job: j }); }
      if (route === 'pick') { if (!opts.pick) return send(res, 200, { ok: false, error: 'só no app desktop' }); return send(res, 200, { ok: true, files: await opts.pick(b) }); }
      if (route === 'play') { if (!opts.play) return send(res, 200, { ok: false, error: 'só no app desktop' }); await opts.play(b); return send(res, 200, { ok: true }); }
      if (route === 'reveal') { if (!opts.reveal) return send(res, 200, { ok: false }); opts.reveal(b.path ? path.join(root, b.path) : root); return send(res, 200, { ok: true }); }
      send(res, 404, { ok: false, error: 'rota desconhecida' });
    })().catch(e => send(res, e.http || 400, { ok: false, error: e.message }));
    return true;
  };
};
