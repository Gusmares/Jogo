/* NEON COAST — efeitos sonoros gravados (assets/audio/manifest.json, gerado por engine/tools/audio-import.js).
   Motor em camadas por giro/carga, pneus, batidas, portas, buzina (tecla E), motores dos carros próximos em 3D e ambiente.
   Observa o estado do jogo a cada quadro; os poucos avisos diretos são sfxImpact (damage.js), sfxDoor (vehicle-anim.js),
   sfxPlay (weapons.js), sfxEngineOn (input.js) e sfxMute (pausa). Sem a pasta de áudio tudo fica desligado e o jogo
   usa o som sintetizado de antes. O rádio não passa por aqui.
   Cada veículo pode ter o seu som: "audio" na definição (data/vehicles), ajustado no Vehicle Studio, que ouve a prévia daqui. */
'use strict';
const SFX_PRELOAD = /^(carro.porta|batida.|pneu.(chiado|estoura)|motor.(partida|marcha|estouro)|arma.|passos|carro.buzina)/;
const SFX_MAX_LOOPS = 48, SFX_MAX_SHOTS = 16, SFX_MAX_OTHERS = 3;
const sfx = {
  m: null, ac: null, master: null, bus: {}, buffers: new Map(), loops: new Map(), engines: new Map(), shots: [], last: {},
  frame: 0, time: 0, dt: 0, car: null, state: null, engineOn: false, others: [], othersT: 0, ambientT: 0, amb: {}, timers: {}, impacts: [], scrapes: new Map(),
  stats: { decoded: 0, failed: 0, played: {}, loopsStarted: {} }
};
const SFX_MOTORES = {
  popular: { pitch: 1, volume: .72, filtro: 2300, rpmMax: 6200, estouros: 0, timbre: [4, .25, .09, .03] },
  turbo_quatro_cilindros: { pitch: 1, volume: .85, filtro: 3400, rpmMax: 6500, estouros: 0, timbre: [4, .46, .19, .07] },
  diesel_leve: { pitch: 1, volume: .86, filtro: 2000, rpmMax: 4300, estouros: 0, timbre: [4, .62, .32, .18] },
  pesado: { pitch: 1, volume: 1.05, filtro: 1650, rpmMax: 3000, estouros: 0, timbre: [6, .66, .34, .2] },
  boxer_ar: { pitch: 1, volume: .83, filtro: 2900, rpmMax: 4900, estouros: 0, timbre: [4, .31, .37, .12] }
};
const SFX_MODELOS = {
  turbo_quatro_cilindros: ['br_vincent', 'br_sabre', 'br_intruder'],
  boxer_ar: ['vw_fusca', 'br_bandito', 'br_hermes', 'br_tampa', 'br_boxville', 'br_camper'],
  pesado: ['br_dft30', 'br_rdtrain', 'br_petro', 'br_coach', 'br_bus'],
  diesel_leve: ['br_ambulan', 'br_boxburg', 'br_burrito', 'br_newsvan', 'br_rnchlure', 'br_moonbeam', 'br_mrwhoop',
    'br_hotrina', 'br_journey', 'br_copcarvg', 'br_slamvan', 'br_towtruck', 'br_voodoo', 'br_fbiranch', 'br_enforcer',
    'br_huntley', 'br_copcarla', 'hilux_rota', 'hilux_tor', 'sw4_ft', 'trailblazer_pc', 'trailblazer_rota'],
  muscle: ['br_alpha', 'br_buffalo', 'br_bullet', 'br_clover']
};
const SFX_CAMADAS = Object.fromEntries(Object.keys(SFX_MOTORES).map(name => {
  const layers = load => [960, 2640, 4800].map(rpm => ({ rpm, arquivo: 'sintetizado/' + name + '/' + rpm + '/' + load }));
  return [name, { acelerando: layers('on'), solto: layers('off') }];
}));
const sfxRead = file => fetch(file, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
async function sfxLoadManifest() {
  const [manifest, catalog] = await Promise.all([sfxRead('assets/audio/manifest.json'), sfxRead('data/vehicle-catalog-labels.json')]);
  if (!manifest?.sons || !manifest.motor) return false;
  manifest.perfis ||= {};
  for (const [name, profile] of Object.entries(SFX_MOTORES)) {
    manifest.perfis[name] = { ...manifest.perfis[name], ...profile };
  }
  sfx.catalog = catalog || {};
  sfx.m = manifest;
  return true;
}
const sfxReady = window.NEON_EDITOR ? Promise.resolve(false) : sfxLoadManifest();   // no editor, só quando pedem a prévia

const sfxClamp = (v, a, b) => v < a ? a : v > b ? b : v;
const sfxSmooth = (a, b, v) => { const t = sfxClamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

function sfxInit() {
  if (sfx.master) return true;
  if (!sfx.m || typeof audio === 'undefined' || !audio) return false;
  sfxBuild(audio.ac);
  return true;
}
function sfxBuild(context) {
  const ac = sfx.ac = context, comp = ac.createDynamicsCompressor();
  comp.threshold.value = -10; comp.knee.value = 8; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.2;
  sfx.master = ac.createGain(); sfx.master.gain.value = 0; sfx.master.connect(comp); comp.connect(ac.destination);
  const g = sfx.m.geral || {};
  for (const name of ['motor', 'pneus', 'batidas', 'carro', 'armas', 'passos', 'ambiente']) {
    const node = ac.createGain(); node.gain.value = g[name] === undefined ? 0.7 : g[name]; node.connect(sfx.master); sfx.bus[name] = node;
  }
  for (const [id, ev] of Object.entries(sfx.m.sons)) if (SFX_PRELOAD.test(id)) (ev.arquivos || []).forEach(sfxBuffer);   // avulsos curtos: prontos já na primeira vez
}

/* ---------- arquivos: carregados só quando pedidos ---------- */
function sfxBuffer(file) {
  const cached = sfx.buffers.get(file);
  if (cached !== undefined) return cached || null;
  sfx.buffers.set(file, null);                                  // carregando
  fetch('assets/audio/' + file.split('/').map(encodeURIComponent).join('/'))
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
    .then(data => sfx.ac.decodeAudioData(data))
    .then(buf => { sfx.buffers.set(file, buf); sfx.stats.decoded++; })
    .catch(e => { sfx.buffers.set(file, false); sfx.stats.failed++; console.warn('Som não carregado: ' + file, e && e.message); });
  return null;
}
/* cópia do som com o fim fundido no começo: o loop não estala */
function sfxLoopBuffer(file, motor) {
  const key = 'loop:' + file, done = sfx.buffers.get(key);
  if (done) return done;
  if (file.startsWith('sintetizado/')) {
    const [, name, rpmText, load] = file.split('/');
    const [cilindros, segundo, terceiro, quarto] = SFX_MOTORES[name].timbre;
    const sampleRate = 24000, length = sampleRate;
    const buffer = sfx.ac.createBuffer(1, length, sampleRate);
    const channel = buffer.getChannelData(0);
    const cycles = Math.round(Number(rpmText) / 120);
    const carga = load === 'on' ? 1 : .48;
    for (let i = 0; i < length; i++) {
      const crank = 2 * Math.PI * cycles * i / length;
      const pulse = crank * cilindros;
      const body = Math.sin(pulse) + carga * (segundo * Math.sin(2 * pulse) + terceiro * Math.sin(3 * pulse) + quarto * Math.sin(4 * pulse));
      channel[i] = .25 * (body * (1 + .14 * Math.sin(crank)) + .18 * Math.sin(crank * 2));
    }
    sfx.buffers.set(key, buffer);
    return buffer;
  }
  const src = sfxBuffer(file); if (!src) return null;
  const fade = Math.min(Math.floor(src.sampleRate * (motor ? 0.03 : 0.12)), Math.floor(src.length / 8)), len = src.length - fade;
  const out = sfx.ac.createBuffer(src.numberOfChannels, len, src.sampleRate);
  for (let ch = 0; ch < src.numberOfChannels; ch++) {
    const a = src.getChannelData(ch), b = out.getChannelData(ch);
    b.set(a.subarray(0, len));
    for (let i = 0; i < fade; i++) {
      const t = i / fade;                                        // motor: fusão linear (sinais em fase); ruído: potência constante
      b[i] = a[i] * (motor ? t : Math.sin(t * Math.PI / 2)) + a[len + i] * (motor ? 1 - t : Math.cos(t * Math.PI / 2));
    }
  }
  sfx.buffers.set(key, out); return out;
}
const sfxEvent = id => sfx.m && sfx.m.sons[id];
const sfxFileGain = file => { const a = sfx.m.arquivos && sfx.m.arquivos[file]; return a && a.ganho !== undefined ? a.ganho : 1; };

function sfxPanner(x, y, z, ref) {
  const p = sfx.ac.createPanner();
  p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = ref || 6; p.rolloffFactor = 1.15; p.maxDistance = 300;
  sfxMove(p, x, y, z, true); return p;
}
function sfxMove(p, x, y, z, now) {
  if (p.positionX) {
    if (now) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }
    else { const t = sfx.ac.currentTime; p.positionX.setTargetAtTime(x, t, 0.03); p.positionY.setTargetAtTime(y, t, 0.03); p.positionZ.setTargetAtTime(z, t, 0.03); }
  } else p.setPosition(x, y, z);
}
const sfxDistance = (x, z) => Math.hypot(x - camera.position.x, z - camera.position.z);

/* ---------- som avulso ---------- */
/* devolve false quando não há arquivo pronto para o evento (quem chamou pode usar o som antigo) */
function sfxPlay(id, opts) {
  if (!sfxInit()) return false;
  const ev = sfxEvent(id); if (!ev || !ev.arquivos || !ev.arquivos.length) return false;
  const o = opts || {};
  if (o.pos && sfxDistance(o.pos[0], o.pos[2]) > (o.range || 130)) return true;
  let i = Math.floor(Math.random() * ev.arquivos.length);
  if (ev.arquivos.length > 1 && i === sfx.last[id]) i = (i + 1) % ev.arquivos.length;
  sfx.last[id] = i;
  const file = ev.arquivos[i], buf = sfxBuffer(file);
  ev.arquivos.forEach(sfxBuffer);
  if (!buf) return false;
  while (sfx.shots.length >= SFX_MAX_SHOTS) { const old = sfx.shots.shift(); try { old.stop(); } catch (e) { /* já parou */ } }
  const ac = sfx.ac, src = ac.createBufferSource(), g = ac.createGain();
  src.buffer = buf; src.playbackRate.value = (o.rate || 1) * (1 + (Math.random() - 0.5) * (o.jitter === undefined ? 0.07 : o.jitter));
  g.gain.value = sfxFileGain(file) * (ev.volume === undefined ? 1 : ev.volume) * (o.vol === undefined ? 1 : o.vol);
  src.connect(g);
  const bus = sfx.bus[ev.grupo] || sfx.master;
  if (o.pos) { const p = sfxPanner(o.pos[0], o.pos[1], o.pos[2], o.ref); g.connect(p); p.connect(bus); } else g.connect(bus);
  sfx.shots.push(src);
  src.onended = () => { const k = sfx.shots.indexOf(src); if (k >= 0) sfx.shots.splice(k, 1); g.disconnect(); };
  src.start();
  sfx.stats.played[id] = (sfx.stats.played[id] || 0) + 1;
  return true;
}

/* ---------- loops: quem não for atualizado num quadro some sozinho ---------- */
function sfxStopLoop(key, v) {
  const t = sfx.ac.currentTime;
  v.g.gain.setTargetAtTime(0, t, 0.05);
  v.src.onended = () => { v.g.disconnect(); if (v.pan) v.pan.disconnect(); };
  v.src.stop(t + 0.3);
  sfx.loops.delete(key);
}
function sfxLoopFile(key, file, vol, rate, o) {
  const t = sfx.ac.currentTime;
  let v = sfx.loops.get(key);
  if (v && (v.file !== file || v.out !== o.out)) { sfxStopLoop(key, v); v = null; }
  if (!v) {
    if (vol < 0.004 || sfx.loops.size >= SFX_MAX_LOOPS) return null;
    const buf = sfxLoopBuffer(file, o.motor); if (!buf) return null;
    const src = sfx.ac.createBufferSource(), g = sfx.ac.createGain();
    src.buffer = buf; src.loop = true; src.playbackRate.value = rate; g.gain.value = 0; src.connect(g);
    v = { src, g, file, out: o.out, quiet: 0, pan: null };
    if (o.pos) { v.pan = sfxPanner(o.pos[0], o.pos[1], o.pos[2], o.ref); g.connect(v.pan); v.pan.connect(o.out); } else g.connect(o.out);
    src.start(0, Math.random() * buf.duration);
    sfx.loops.set(key, v);
    const name = o.id || file; sfx.stats.loopsStarted[name] = (sfx.stats.loopsStarted[name] || 0) + 1;
  }
  v.seen = sfx.frame; v.level = vol;
  v.g.gain.setTargetAtTime(vol, t, o.slow || 0.05);
  v.src.playbackRate.setTargetAtTime(rate, t, 0.04);
  if (v.pan && o.pos) sfxMove(v.pan, o.pos[0], o.pos[1], o.pos[2]);
  v.quiet = vol < 0.004 ? v.quiet + sfx.dt : 0;
  if (v.quiet > 1.5) sfxStopLoop(key, v);
  return v;
}
/* loop de um evento do manifesto (primeiro arquivo da lista) */
function sfxLoop(key, id, vol, rate, opts) {
  const ev = sfxEvent(id); if (!ev || !ev.arquivos || !ev.arquivos.length) return null;
  const o = opts || {}, file = ev.arquivos[0];
  return sfxLoopFile(key, file, vol * sfxFileGain(file) * (ev.volume === undefined ? 1 : ev.volume), rate || 1, { id, pos: o.pos, ref: o.ref, slow: o.slow, out: sfx.bus[ev.grupo] || sfx.master });
}

/* ---------- motor ---------- */
const sfxCarId = c => c._sfxId || (c._sfxId = (sfx.nextId = (sfx.nextId || 0) + 1));
const sfxCarY = c => c.mesh.position.y + 0.7;
/* perfil do manifesto que o modelo ganha sozinho (regras "veiculos") */
function sfxAutoProfile(id, kind) {
  const key = String(id || '').toLowerCase();
  for (const [profile, models] of Object.entries(SFX_MODELOS)) if (models.includes(key)) return profile;
  const types = sfx.catalog?.types;
  if (types?.truck?.includes(key) || types?.bus?.includes(key) || types?.equipment?.includes(key) || ['bus', 'truck'].includes(kind)) return 'pesado';
  if (sfx.catalog?.classes?.sport?.includes(key)) return 'esportivo';
  if (kind === 'bike' || kind === 'moto') {
    return ['br_pizzaboy', 'br_fcr900', 'br_quad'].includes(key) ? 'moto_pequena' : 'moto';
  }
  return 'popular';
}
function sfxMotor(profile) {
  return SFX_CAMADAS[profile.nome] || sfx.m.motor;
}
/* ajuste do veículo (definição) -> campo do perfil */
const SFX_TUNING = { pitch: 'pitch', volume: 'volume', rpmMax: 'rpmMax', filter: 'filtro', pops: 'estouros', hornPitch: 'buzina', hornVolume: 'buzinaVolume',
  tirePitch: 'pneuTom', tireVolume: 'pneuVolume', doorPitch: 'portaTom', doorVolume: 'portaVolume' };
/* perfil final: o do manifesto (o escolhido, ou o automático) e, por cima, os ajustes do veículo */
function sfxResolveProfile(id, kind, own) {
  const perfis = sfx.m.perfis || {}, name = own && perfis[own.profile] ? own.profile : sfxAutoProfile(id, kind);
  const prof = { nome: name, pitch: 1, volume: 1, filtro: 0, rpmMax: 6600, estouros: 0, buzina: 1, buzinaVolume: 1,
    pneuTom: 1, pneuVolume: 1, portaTom: 1, portaVolume: 1, ...(perfis[name] || {}) };
  for (const [key, field] of Object.entries(SFX_TUNING)) if (own && Number.isFinite(own[key])) prof[field] = own[key];
  return prof;
}
function sfxProfile(c) {
  const type = c.mesh.userData.typeId, entry = type && typeof VehicleDefs !== 'undefined' ? VehicleDefs.get(type) : null, own = (entry && entry.audio) || null;
  if (c._sfxProf && c._sfxOwn === own) return c._sfxProf;        // definição recarregada: o perfil é refeito
  const prof = sfxResolveProfile(c.assetId || type || c.modelId, c.kind, own);
  if (type) { c._sfxProf = prof; c._sfxOwn = own; }              // sem id ainda (modelo não montado): reavalia depois
  return prof;
}
/* giro 0..1, acelerador, marcha e estado dos pneus, com ou sem a física completa */
function sfxDrive(c) {
  const p = c.physics, speed = Math.abs(c.speed || 0);
  if (p && p.cfg && Number.isFinite(p.rpm)) {
    const idle = p.cfg.idle || 800, red = p.cfg.redline || 6600;
    return { n: sfxClamp((p.rpm - idle) / (red - idle), 0, 1.03), throttle: p.cutT > 0 ? 0 : sfxClamp(p.throttle || 0, 0, 1), gear: p.gear, speed, p };
  }
  const gear = 1 + Math.min(4, Math.floor(speed / 10));
  return { n: sfxClamp(speed < 0.5 ? 0 : 0.22 + (speed - (gear - 1) * 10) / 10 * 0.6, 0, 1), throttle: c === player.car && keys.KeyW ? 1 : 0.3, gear: c.speed < -0.5 ? -1 : gear, speed, p: null };
}
function sfxEngineNode(key, prof, pos) {
  let e = sfx.engines.get(key);
  if (!e) {
    const ac = sfx.ac, input = ac.createGain();
    e = { input, filter: null, pan: null };
    let node = input;
    if (prof.filtro > 0) { e.filter = ac.createBiquadFilter(); e.filter.type = 'lowpass'; e.filter.frequency.value = prof.filtro; node.connect(e.filter); node = e.filter; }
    if (pos) { e.pan = sfxPanner(pos[0], pos[1], pos[2], 7); node.connect(e.pan); node = e.pan; }
    node.connect(sfx.bus.motor);
    sfx.engines.set(key, e);
  }
  e.seen = sfx.frame;
  if (e.pan && pos) sfxMove(e.pan, pos[0], pos[1], pos[2]);
  return e;
}
/* mistura as duas camadas vizinhas do giro atual; cada uma é afinada para o giro pedido */
function sfxLayers(key, layers, rpm, level, prof, out) {
  if (!layers.length) return 0;
  let i = 0; while (i < layers.length - 1 && rpm > layers[i + 1].rpm) i++;
  const lo = layers[i], hi = layers[i + 1];
  const t = hi ? sfxClamp(Math.log(rpm / lo.rpm) / Math.log(hi.rpm / lo.rpm), 0, 1) : 0;
  let started = 0;
  layers.forEach((l, k) => {
    const w = k === i ? Math.cos(t * Math.PI / 2) : k === i + 1 ? Math.sin(t * Math.PI / 2) : 0;
    const rate = sfxClamp(rpm / l.rpm * prof.pitch, 0.3, 3);
    if (sfxLoopFile(key + ':' + l.rpm, l.arquivo, w * level * sfxFileGain(l.arquivo), rate, { id: 'motor', motor: true, out, slow: 0.03 })) started++;
  });
  return started;
}
function sfxPlayerEngine(c, dt) {
  const prof = sfxProfile(c), motor = sfxMotor(prof), d = sfxDrive(c);
  let s = sfx.state;
  if (!s || sfx.car !== c) {
    sfx.car = c;
    s = sfx.state = { age: c._sfxRunning ? 9 : 0, rpm: 900, load: 0, gear: d.gear, peak: 0, popCd: 0, popN: 0, lost: sfxLostWheels(c), skidding: false, chirpCd: 0 };
    c._sfxRunning = true;
    motor.acelerando.concat(motor.solto || []).forEach(l => sfxLoopBuffer(l.arquivo, true));
    if (s.age === 0 && sfxPlay('motor.partida')) s.starter = true;
  }
  s.age += dt;
  const starting = s.age < 0.9 && !s.starter;                    // sem gravação de partida: o motor "pega" subindo e caindo o giro
  const target = 1000 + d.n * (prof.rpmMax - 1000) + (starting ? Math.sin(s.age / 0.9 * Math.PI) * 1500 : 0);
  s.rpm += (target - s.rpm) * (1 - Math.exp(-dt * 14));
  s.load += (d.throttle - s.load) * (1 - Math.exp(-dt * 11));
  const offMix = (motor.solto || []).length ? (1 - s.load) * sfxSmooth(1300, 2600, s.rpm) : 0;
  const level = prof.volume * (0.62 + 0.38 * s.load) * sfxClamp(s.age / (s.starter ? 1.4 : 0.5), 0, 1) * (1 + (Math.random() - 0.5) * 0.04);
  const node = sfxEngineNode('player:' + sfxCarId(c) + ':' + prof.nome + ':' + prof.filtro, prof, null);
  let n = sfxLayers('on:' + sfxCarId(c), motor.acelerando, s.rpm, level * Math.sqrt(1 - offMix), prof, node.input);
  n += sfxLayers('off:' + sfxCarId(c), motor.solto || [], s.rpm, level * Math.sqrt(offMix) * 0.85, prof, node.input);
  sfx.engineOn = n > 0;
  /* marchas */
  if (d.gear > 0 && s.gear > 0 && d.gear !== s.gear && s.age > 0.8) sfxPlay(d.gear > s.gear ? 'motor.marcha_sobe' : 'motor.marcha_desce', { rate: prof.pitch > 1.3 ? 1.25 : 1 });
  s.gear = d.gear;
  if (d.gear < 0) sfxLoop('re', 'motor.cambio_re', sfxSmooth(0.3, 5, d.speed), 0.6 + d.speed / 14);
  /* estouros ao tirar o pé em giro alto */
  s.popCd -= dt;
  s.peak = d.throttle > 0.7 && d.n > 0.55 ? 0.35 : Math.max(0, s.peak - dt);
  if (prof.estouros > 0 && s.peak > 0 && d.throttle < 0.15 && s.popCd <= 0) {
    s.popCd = 1.4; s.peak = 0;
    if (Math.random() < prof.estouros) { s.popN = 1 + Math.floor(Math.random() * 3); s.popT = 0.05; }
  }
  if (s.popN > 0) { s.popT -= dt; if (s.popT <= 0) { sfxPlay('motor.estouro', { vol: 0.7 + Math.random() * 0.3, jitter: 0.2 }); s.popN--; s.popT = 0.09 + Math.random() * 0.13; } }
}

/* ---------- pneus ---------- */
const sfxLostWheels = c => c.physics ? c.physics.wheels.reduce((n, w) => n + (w.lost ? 1 : 0), 0) : 0;
function sfxTires(c) {
  const p = c.physics, d = { burn: 0, brake: 0, speed: Math.abs(c.speed || 0), surface: 'asfalto', ground: 1 };
  if (!p) { if (c === player.car && keys.Space && d.speed > 6) d.brake = 0.8; return d; }
  d.speed = Math.hypot(p.vx, p.vz); d.surface = p.surface || 'terra'; d.ground = p.grounded ? 1 : 0;
  if (!d.ground) return d;
  let skid = 0;
  if (p.bike) skid = Math.max(sfxSmooth(1.5, 5, p.slip || 0), c === player.car && keys.Space ? sfxSmooth(3, 10, d.speed) : 0);
  else for (const w of p.wheels) if (w.contact && !w.lost) skid = Math.max(skid, w.skidEffect || 0);
  const amount = sfxSmooth(0.12, 0.75, skid);
  if (amount > 0) { const spinning = p.wheelspin && p.throttle > 0.3, drift = Math.abs(p.beta || 0) > 0.22 && d.speed > 6; if (spinning || drift) d.burn = amount; else d.brake = amount; }
  return d;
}
function sfxPlayerTires(c, dt) {
  const t = sfxTires(c), s = sfx.state, paved = t.surface === 'asfalto', v = t.speed, prof = sfxProfile(c), tv = prof.pneuVolume, tp = prof.pneuTom;
  sfxLoop('burn', 'pneu.fritando', (paved ? t.burn : t.burn * 0.25) * tv, (0.88 + Math.min(v, 40) / 130) * tp);
  sfxLoop('brake', 'pneu.derrapagem', (paved ? t.brake : t.brake * 0.25) * tv, (0.82 + Math.min(v, 45) / 110) * tp);
  sfxLoop('roll', 'pneu.rolando', paved ? sfxSmooth(2, 32, v) * t.ground * tv : 0, (0.65 + v / 55) * tp);
  for (const [name, id] of [['terra', 'pneu.terra'], ['areia', 'pneu.areia'], ['lama', 'pneu.lama']])
    sfxLoop('ground:' + name, id, t.surface === name ? sfxSmooth(0.5, 16, v) * t.ground : 0, 0.75 + v / 60);
  sfxLoop('rattle', 'carro.lataria', paved ? 0 : sfxSmooth(5, 22, v) * t.ground, 0.9 + v / 120);
  sfxLoop('wind', 'carro.vento', Math.pow(sfxSmooth(12, 50, v), 1.5)*.48, 0.8 + v / 110);
  const sliding = t.burn + t.brake;
  s.chirpCd -= dt;
  if (paved && !s.skidding && sliding > 0.4 && v > 3 && s.chirpCd <= 0) { sfxPlay('pneu.chiado', { vol: Math.min(1, sliding) * tv, rate: tp }); s.chirpCd = 1.6; }
  s.skidding = s.skidding ? sliding > 0.08 : sliding > 0.4;
  const lost = sfxLostWheels(c);
  if (lost > s.lost) sfxPlay('pneu.estoura');
  s.lost = lost;
  sfxLoop('noWheel', 'pneu.sem_roda', lost ? sfxSmooth(1, 14, v) : 0, 0.7 + v / 40);
}

/* ---------- carros por perto (3D) ---------- */
const sfxRunning = c => c !== player.car && c.mesh.visible !== false &&
  (c.cabin?.engineOn === true || (!c.parked && !c.driverGone && !c.sleep && !c.personal && (c.ai || c.chase)));
function sfxOtherCars(dt) {
  sfx.othersT -= dt;
  if (sfx.othersT <= 0) {
    sfx.othersT = 0.3;
    sfx.others = cars.filter(c => sfxRunning(c) && sfxDistance(c.x, c.z) < 55).sort((a, b) => sfxDistance(a.x, a.z) - sfxDistance(b.x, b.z)).slice(0, SFX_MAX_OTHERS);
  }
  for (const c of sfx.others) {
    if (cars.indexOf(c) < 0 || !sfxRunning(c)) continue;
    c._sfxRunning = true;
    const prof = sfxProfile(c), d = sfxDrive(c), pos = [c.x, sfxCarY(c), c.z], id = sfxCarId(c);
    const layers = sfxMotor(prof).acelerando;
    const low = layers.length > 3 ? layers.filter((l, i) => i === 0 || i === 2 || i === 4) : layers;
    const target = 1000 + d.n * 0.8 * (prof.rpmMax - 1000);
    c._sfxRpm = c._sfxRpm ? c._sfxRpm + (target - c._sfxRpm) * (1 - Math.exp(-dt * 8)) : target;
    const node = sfxEngineNode('car:' + id + ':' + prof.nome + ':' + prof.filtro, prof, pos);
    sfxLayers('car:' + id, low, c._sfxRpm, prof.volume * (0.7 + 0.3 * d.throttle), prof, node.input);
    const t = sfxTires(c);
    sfxLoop('skid:' + id, 'pneu.derrapagem', t.surface === 'asfalto' ? Math.max(t.burn, t.brake) * 0.8 * prof.pneuVolume : 0, (0.9 + t.speed / 120) * prof.pneuTom, { pos });
  }
}
/* motorista da IA buzina quando fica parado com o jogador na frente */
function sfxAIHorns(dt) {
  const px = player.car ? player.car.x : player.x, pz = player.car ? player.car.z : player.z;
  for (const c of sfx.others) {
    if (cars.indexOf(c) < 0 || c.cop || c.ems || !c.ai) continue;
    const dx = px - c.x, dz = pz - c.z, along = dx * Math.sin(c.h) + dz * Math.cos(c.h), lat = Math.abs(-dx * Math.cos(c.h) + dz * Math.sin(c.h));
    c._sfxWait = Math.abs(c.speed) < 0.6 && along > 0 && along < 9 && lat < 2.2 ? (c._sfxWait || 0) + dt : 0;
    c._sfxHornCd = (c._sfxHornCd || 0) - dt;
    if (c._sfxWait > 1.6 && c._sfxHornCd <= 0) { c._sfxHorn = 0.35 + Math.random() * 0.7; c._sfxHornCd = 6 + Math.random() * 6; }
    if (c._sfxHorn > 0) { const p = sfxProfile(c); c._sfxHorn -= dt; sfxLoop('horn:' + sfxCarId(c), 'carro.buzina', 0.8 * p.buzinaVolume, p.buzina, { pos: [c.x, sfxCarY(c), c.z], slow: 0.01 }); }
  }
}

/* ---------- avisos do jogo ---------- */
function sfxDoor(c, open) {
  if (!sfx.master || !c || !c.mesh) return;
  const p = sfxProfile(c);
  sfxPlay(open ? 'carro.porta_abre' : 'carro.porta_fecha', { pos: [c.x, sfxCarY(c), c.z], ref: 4, range: 45, vol: p.portaVolume, rate: p.portaTom });
}
function sfxImpact(c, impact, scrape, x, z, kind) {
  if (!sfx.master || !started || paused || !Number.isFinite(x) || !Number.isFinite(z)) return;
  if (scrape) { sfx.scrapes.set(sfxCarId(c), { until: sfx.time + 0.28, x, y: sfxCarY(c), z, v: Math.abs(c.speed || 0) }); return; }
  sfx.impacts = sfx.impacts.filter(i => sfx.time - i.t < 0.18);                      // os dois carros avisam a mesma batida
  if (sfx.impacts.some(i => Math.hypot(i.x - x, i.z - z) < 4 && i.f >= impact * 0.8)) return;
  sfx.impacts.push({ t: sfx.time, x, z, f: impact });
  const pos = [x, sfxCarY(c), z], mine = c === player.car, ref = mine ? 14 : 7;
  const vol = sfxClamp(0.4 + impact / 20, 0, 1);
  if (kind === 'land') { sfxPlay('batida.media', { pos, ref, vol: vol * 0.7, rate: 0.8 }); return; }
  if (impact < 6) sfxPlay('batida.leve', { pos, ref, vol });
  else if (impact < 14) sfxPlay('batida.media', { pos, ref, vol });
  else { sfxPlay('batida.forte', { pos, ref, vol }); sfxPlay('batida.metal', { pos, ref, vol: vol * 0.8 }); }
}
/* ---------- destruição: sons sintetizados (não há gravação de vidro, fogo nem explosão) + peças que se soltam ---------- */
function sfxNoiseBuffer() {
  if (sfx.noiseBuf) return sfx.noiseBuf;
  const ac = sfx.ac, b = ac.createBuffer(1, ac.sampleRate, ac.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return sfx.noiseBuf = b;
}
/* ruído filtrado com varredura de frequência + (opcional) tom grave; pos = [x,y,z] */
function sfxSynth(o) {
  if (!sfx.master || !sfxInit() || (o.pos && sfxDistance(o.pos[0], o.pos[2]) > (o.range || 160))) return;
  sfx.synthT = sfx.synthT || {}; if (o.key) { if (sfx.time - (sfx.synthT[o.key] || -9) < (o.gap || 0.1)) return; sfx.synthT[o.key] = sfx.time; }
  const ac = sfx.ac, t = ac.currentTime, dur = o.dur || 0.4, g = ac.createGain(), src = ac.createBufferSource(), f = ac.createBiquadFilter();
  src.buffer = sfxNoiseBuffer(); src.loop = true; f.type = o.type || 'lowpass'; f.frequency.setValueAtTime(o.f0 || 1200, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, o.f1 || o.f0 || 400), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(o.vol === undefined ? 0.6 : o.vol, t + (o.attack || 0.005)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f); f.connect(g);
  const out = o.pos ? (() => { const p = sfxPanner(o.pos[0], o.pos[1], o.pos[2], o.ref || 10); p.connect(sfx.bus.batidas || sfx.master); return p; })() : (sfx.bus.batidas || sfx.master);
  g.connect(out); src.start(t); src.stop(t + dur + 0.05);
  if (o.tone) { const osc = ac.createOscillator(), og = ac.createGain(); osc.frequency.setValueAtTime(o.tone[0], t); osc.frequency.exponentialRampToValueAtTime(o.tone[1], t + dur); og.gain.setValueAtTime(o.tone[2], t); og.gain.exponentialRampToValueAtTime(0.0001, t + dur); osc.connect(og); og.connect(out); osc.start(t); osc.stop(t + dur + 0.05); }
  src.onended = () => { g.disconnect(); f.disconnect(); };
}
/* zone: bumperF/bumperR/hood/trunk/door (peça solta), 'glass', 'lamp', 'stall', 'engine' (motor morreu), 'crackle' (fogo), 'explosion' */
function sfxPartBreak(c, zone) {
  if (!sfx.master || !c || !c.mesh) return;
  const pos = [c.x, sfxCarY(c), c.z], mine = c === player.car, ref = mine ? 12 : 7;
  if (zone === 'glass') sfxSynth({ pos, ref, type: 'highpass', f0: 5200, f1: 2400, dur: 0.35, vol: 0.5, key: 'glass:' + sfxCarId(c), gap: 0.2 });
  else if (zone === 'lamp') sfxSynth({ pos, ref, type: 'bandpass', f0: 4200, f1: 1800, dur: 0.16, vol: 0.4, key: 'lamp:' + sfxCarId(c), gap: 0.2 });
  else if (zone === 'stall') { sfxPlay('motor.estouro', { pos, ref, vol: 0.8 }); }
  else if (zone === 'engine') { sfxPlay('motor.estouro', { pos, ref, vol: 1, rate: 0.7 }); sfxSynth({ pos, ref, type: 'lowpass', f0: 900, f1: 120, dur: 0.7, vol: 0.5, tone: [90, 35, 0.4] }); }
  else if (zone === 'crackle') sfxSynth({ pos, ref: 8, type: 'bandpass', f0: 2600 + Math.random() * 2400, f1: 900, dur: 0.07, vol: 0.28, key: 'fire:' + sfxCarId(c), gap: 0.12 });
  else if (zone === 'explosion') {
    sfxSynth({ pos: [c.x, sfxCarY(c), c.z], ref: 40, range: 420, type: 'lowpass', f0: 2600, f1: 70, dur: 2.4, vol: 1, attack: 0.01, tone: [75, 24, 0.9] });
    sfxSynth({ pos: [c.x, sfxCarY(c), c.z], ref: 40, range: 420, type: 'bandpass', f0: 5000, f1: 600, dur: 0.6, vol: 0.55, attack: 0.002 });
  } else {                                                                                       // peça de lataria que solta/arranca
    sfxPlay('batida.metal', { pos, ref, vol: 0.8, rate: 0.75 + Math.random() * 0.5 });
    sfxSynth({ pos, ref, type: 'bandpass', f0: 1800, f1: 500, dur: 0.25, vol: 0.35, key: 'part:' + sfxCarId(c), gap: 0.15 });
  }
}
function sfxEngineOn() { return sfx.engineOn && !!sfx.master && !!player.car; }
function sfxMute() { if (sfx.master) sfx.master.gain.setTargetAtTime(0, sfx.ac.currentTime, 0.03); }

/* ---------- passos (só se o manifesto tiver arquivos) ---------- */
function sfxFootsteps(dt) {
  if (player.car || player.trans || player.dead) return;
  const v = Math.hypot(player.vx, player.vz);
  if (v < 1 || player.y > Hq(player.x, player.z) + 0.8) return;
  sfx.stepDist = (sfx.stepDist || 0) + v * dt;
  if (sfx.stepDist > (v > 6 ? 2.1 : 1.5)) { sfx.stepDist = 0; sfxPlay('passos', { vol: v > 6 ? 1 : 0.65, jitter: 0.15 }); }
}

/* ---------- ambiente ---------- */
function sfxSurroundings(px, pz) {
  const zone = typeof zoneName === 'function' ? zoneName(px, pz) : '', swamp = zone === 'Pântano';
  let water = 0;
  for (const [r, w] of [[25, 1.6], [70, 1]]) for (let k = 0; k < 8; k++) if (Hq(px + Math.cos(k * Math.PI / 4) * r, pz + Math.sin(k * Math.PI / 4) * r) < WL) water += w;
  const city = inCity(px, pz, 40) ? 1 : 0, sea = swamp ? 0 : sfxSmooth(0.4, 7, water), day = 1 - nightF;
  return {
    'ambiente.transito_medio': city * day, 'ambiente.transito_leve': city ? nightF * 0.9 : 0.2,
    'ambiente.multidao': day * city * .8, 'ambiente.ondas': sea*.46,
    'ambiente.vento': city ? 0.09 : 0.35, 'ambiente.arvores': swamp ? 0.8 : city ? 0.1 : 0.6,
    'ambiente.grilos': nightF * (swamp ? 1 : city ? 0.18 : 0.8), city, sea, day, swamp
  };
}
function sfxAmbient(dt) {
  const px = player.car ? player.car.x : player.x, pz = player.car ? player.car.z : player.z;
  sfx.ambientT -= dt;
  if (sfx.ambientT <= 0) { sfx.ambientT = 0.5; sfx.amb = sfxSurroundings(px, pz); }
  const a = sfx.amb, cabin = .62*(player.car ? 0.45 : 1);
  for (const id of ['transito_medio', 'transito_leve', 'multidao', 'ondas', 'vento', 'arvores', 'grilos']) {
    const key = 'ambiente.' + id;
    sfxLoop(key, key, (a[key] || 0) * cabin, 1, { slow: 0.8 });
  }
  const chirp = (id, active, min, max) => {
    sfx.timers[id] = (sfx.timers[id] === undefined ? Math.random() * max : sfx.timers[id]) - dt;
    if (sfx.timers[id] > 0) return;
    sfx.timers[id] = min + Math.random() * (max - min);
    if (!active) return;
    const angle = Math.random() * Math.PI * 2, r = 8 + Math.random() * 22;
    sfxPlay(id, { pos: [px + Math.cos(angle) * r, camera.position.y + 3 + Math.random() * 5, pz + Math.sin(angle) * r], ref: 12, vol: cabin, jitter: 0.1 });
  };
  chirp('ambiente.passaros', a.day > 0.5 && !a.sea, a.city ? 4 : 1.5, a.city ? 11 : 5);
  chirp('ambiente.gaivotas', a.day > 0.4 && a.sea > 0.25, 5, 16);
  chirp('ambiente.corujas', a.day < 0.3 && (!a.city || a.swamp), 14, 40);
}

/* ---------- chuva e trovão (G4): síntese procedural, sem arquivos de som novos ----------
   Chuva = 4 camadas de ruído filtrado (chiado agudo no chão, corpo médio, tamborilar no telhado e ronco grave de tempestade) com ganho pela intensidade da chuva NA POSIÇÃO do jogador
   (climaMapa.intensidade) e abafamento pela cobertura (Rain.exposedAt na câmera: sob telhado o chiado fecha e o tamborilar sobe; dentro do carro abafa). Trovão = ruído
   passa-baixa com envelope de estalo + rolamento, atrasado em distância/343 m/s pelo relógio de Env (Rain.lightning agenda, Rain.popThunder entrega). Só com RAIN2_ON (?norain2=1 = mudo, como antes). */
function sfxRainBuild() {
  const ac = sfx.ac, out = sfx.bus.ambiente || sfx.master, noise = sfxNoiseBuffer();
  const layer = (rate, filters) => {
    const src = ac.createBufferSource(), g = ac.createGain(), nodes = [];
    src.buffer = noise; src.loop = true; src.playbackRate.value = rate; g.gain.value = 0;
    let prev = src;
    for (const [type, f, q] of filters) { const n = ac.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; prev.connect(n); prev = n; nodes.push(n); }
    prev.connect(g); g.connect(out); src.start(ac.currentTime + Math.random() * 0.9);
    return { src, nodes, g };
  };
  return { hiss: layer(1.0, [['highpass', 1800, 0.5], ['lowpass', 9000, 0.4]]), body: layer(0.8, [['bandpass', 650, 0.7]]),
    roof: layer(1.3, [['bandpass', 2600, 1.1]]), rumble: layer(0.5, [['lowpass', 170, 0.5]]), cov: 0 };
}
function sfxThunder(ev) {
  const ac = sfx.ac, t = ac.currentTime, out = sfx.bus.ambiente || sfx.master, near = 1 - sfxSmooth(300, 5000, ev.dist);
  const dur = 2.8 + 4.4 * (1 - near * 0.4), v = ev.gain * (player.car ? 0.6 : 1) * 0.95;
  const src = ac.createBufferSource(), lp = ac.createBiquadFilter(), g = ac.createGain();
  src.buffer = sfxNoiseBuffer(); src.loop = true; src.playbackRate.value = 0.55 + near * 0.3;
  lp.type = 'lowpass'; lp.frequency.setValueAtTime(260 + near * 1800, t); lp.frequency.exponentialRampToValueAtTime(70, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + (near > 0.6 ? 0.02 : 0.35));
  g.gain.exponentialRampToValueAtTime(v * 0.35, t + dur * 0.25); g.gain.linearRampToValueAtTime(v * 0.7, t + dur * 0.42);
  g.gain.exponentialRampToValueAtTime(v * 0.2, t + dur * 0.65); g.gain.linearRampToValueAtTime(v * 0.35, t + dur * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let tail = g; if (ac.createStereoPanner) { const p = ac.createStereoPanner(); p.pan.value = ev.pan * 0.5; g.connect(p); tail = p; }
  src.connect(lp); lp.connect(g); tail.connect(out); src.start(t); src.stop(t + dur + 0.1);
  if (near > 0.35) {   // estalo seco do raio próximo
    const c = ac.createBufferSource(), hp = ac.createBiquadFilter(), cg = ac.createGain();
    c.buffer = sfxNoiseBuffer(); hp.type = 'highpass'; hp.frequency.value = 900;
    cg.gain.setValueAtTime(v * 0.9 * near, t); cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    c.connect(hp); hp.connect(cg); cg.connect(out); c.start(t); c.stop(t + 0.3);
  }
  src.onended = () => { g.disconnect(); lp.disconnect(); if (tail !== g) tail.disconnect(); };
}
function sfxRain(dt) {
  if (typeof RAIN2_ON === 'undefined' || !RAIN2_ON || !sfx.master) return;
  const a = sfx.rain || (sfx.rain = sfxRainBuild()), t = sfx.ac.currentTime, i = climaMapa.intensidade;
  const ex = Rain.exposedAt(camera.position.x, camera.position.z);
  a.cov += ((1 - ex) - a.cov) * Math.min(1, dt * 3);
  const cov = Math.max(a.cov, player.car ? 0.45 : 0), cab = player.car ? 0.6 : 1, w = i > 0.01 ? Math.pow(i, 0.85) : 0;
  const set = (L, v) => L.g.gain.setTargetAtTime(v, t, 0.3);
  set(a.hiss, 0.42 * w * cab * (1 - 0.75 * cov));
  a.hiss.nodes[1].frequency.setTargetAtTime(9000 - 7600 * cov, t, 0.3);
  set(a.body, 0.34 * w * cab * (1 - 0.35 * cov));
  set(a.roof, 0.30 * w * cov * (player.car ? 0.7 : 1));
  set(a.rumble, 0.22 * sfxSmooth(0.5, 1, i) * cab);
  for (const ev of Rain.popThunder(Env.t)) sfxThunder(ev);
}

/* ---------- quadro ---------- */
function sfxListener() {
  const l = sfx.ac.listener, p = camera.position, f = sfx.forward || (sfx.forward = new THREE.Vector3());
  camera.getWorldDirection(f);
  if (l.positionX) {
    const t = sfx.ac.currentTime;
    for (const [param, v] of [[l.positionX, p.x], [l.positionY, p.y], [l.positionZ, p.z], [l.forwardX, f.x], [l.forwardY, f.y], [l.forwardZ, f.z]]) param.setTargetAtTime(v, t, 0.02);
    l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
  } else { l.setPosition(p.x, p.y, p.z); l.setOrientation(f.x, f.y, f.z, 0, 1, 0); }
}
function updateSfx(elapsed) {
  if (!sfxInit()) return;
  const active = started && !paused, dt = Math.min(0.1, Math.max(0, elapsed || 0));
  sfx.frame++; sfx.dt = dt; sfx.time += dt;
  const volume = sfx.m.geral && sfx.m.geral.volume !== undefined ? sfx.m.geral.volume : 0.9;
  sfx.master.gain.setTargetAtTime(active ? volume : 0, sfx.ac.currentTime, active ? 0.15 : 0.03);
  if (!active) return;                                           // pausado: os loops ficam, em silêncio
  sfxListener();
  const c = player.car;
  if (c && !player.dead) {
    if (vehicleCabinEngineOn(c)) sfxPlayerEngine(c, dt);
    else { sfx.car = null; sfx.state = null; sfx.engineOn = false; }
    sfxPlayerTires(c, dt);
    const p = sfxProfile(c);
    sfxLoop('horn:player', 'carro.buzina', keys.KeyE ? p.buzinaVolume : 0, p.buzina, { slow: 0.01 });
  } else { sfx.car = null; sfx.state = null; sfx.engineOn = false; }
  sfxOtherCars(dt);
  sfxAIHorns(dt);
  for (const [id, s] of sfx.scrapes) {
    if (sfx.time > s.until) { sfx.scrapes.delete(id); continue; }
    sfxLoop('scrape:' + id, 'batida.raspando', sfxSmooth(4, 25, s.v), 0.8 + s.v / 80, { pos: [s.x, s.y, s.z], ref: 9, slow: 0.02 });
  }
  sfxFootsteps(dt);
  sfxAmbient(dt);
  sfxRain(dt);
  for (const [key, v] of sfx.loops) if (v.seen !== sfx.frame) sfxStopLoop(key, v);
  for (const [key, e] of sfx.engines) if (sfx.frame - e.seen > 120) { e.input.disconnect(); if (e.filter) e.filter.disconnect(); if (e.pan) e.pan.disconnect(); sfx.engines.delete(key); }
}

/* ---------- prévia do som de um veículo (Vehicle Studio; o jogo não usa) ---------- */
const SFX_PREVIEW = { motor: 4.5, escape: 3.5, pneus: 3, porta: 1.4, buzina: 1 };   // duração em segundos
let sfxPreviewTimer = 0, sfxPreviewRequest = 0;
function sfxPreviewStop() {
  sfxPreviewRequest++;
  clearInterval(sfxPreviewTimer);
  if (!sfx.master) return;
  for (const [key, v] of sfx.loops) sfxStopLoop(key, v);
  for (const shot of sfx.shots.splice(0)) { try { shot.stop(); } catch (e) { /* já parou */ } }
}
/* what: chave de SFX_PREVIEW; prof: sfxResolveProfile(). Devolve false quando não há gravação para tocar. */
async function sfxPreview(what, prof) {
  sfxPreviewStop();
  const request = sfxPreviewRequest;
  if (!sfx.m && !await sfxLoadManifest()) return false;
  if (!sfx.master) sfxBuild(typeof audio !== 'undefined' && audio ? audio.ac : new AudioContext());
  await sfx.ac.resume();
  const ids = { motor: [], escape: ['motor.estouro'], pneus: ['pneu.derrapagem', 'pneu.fritando'], porta: ['carro.porta_abre', 'carro.porta_fecha'], buzina: ['carro.buzina'] }[what];
  const motor = what === 'motor' || what === 'escape';
  const layers = sfxMotor(prof);
  const synth = motor && !!SFX_CAMADAS[prof.nome];
  const files = ids.flatMap(id => (sfxEvent(id) && sfxEvent(id).arquivos) || [])
    .concat(motor && !synth ? layers.acelerando.concat(layers.solto || []).map(l => l.arquivo) : []);
  for (let i = 0; i < 100; i++) {                                // espera os arquivos (até 5 s)
    files.forEach(sfxBuffer);
    if (files.every(f => sfx.buffers.get(f) !== null)) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (request !== sfxPreviewRequest) return true;                // pediram outra prévia no meio
  if (!synth && !files.some(f => sfx.buffers.get(f))) return false;
  sfx.master.gain.setValueAtTime(sfx.m.geral && sfx.m.geral.volume !== undefined ? sfx.m.geral.volume : 0.9, sfx.ac.currentTime);
  const door = id => sfxPlay(id, { vol: prof.portaVolume, rate: prof.portaTom, jitter: 0 });
  if (what === 'porta') door('carro.porta_abre');
  let time = 0, closed = false, pop = 0;
  const step = () => {
    time += 0.05; sfx.frame++; sfx.dt = 0.05;
    const t = time / SFX_PREVIEW[what];
    if (t >= 1) { sfxPreviewStop(); return; }
    if (motor) {                                                 // acelera até o limite e tira o pé
      const up = what === 'motor' ? 0.65 : 0.4, load = t < up ? 1 : 0, rpm = 1000 + (prof.rpmMax - 1000) * (t < up ? t / up : 1 - (t - up) / (1 - up));
      const off = (layers.solto || []).length ? 1 - load : 0;
      const node = sfxEngineNode('previa:' + prof.nome + ':' + prof.filtro, prof, null);
      sfxLayers('previa:on', layers.acelerando, rpm, prof.volume * Math.sqrt(1 - off), prof, node.input);
      sfxLayers('previa:off', layers.solto || [], rpm, prof.volume * Math.sqrt(off) * 0.85, prof, node.input);
      pop -= 0.05;
      if (what === 'escape' && !load && t < 0.75 && prof.estouros > 0 && pop <= 0) { pop = 0.16; sfxPlay('motor.estouro', { vol: prof.estouros, jitter: 0.2 }); }
    } else if (what === 'pneus') sfxLoop('previa:pneu', t < 0.5 ? 'pneu.derrapagem' : 'pneu.fritando', prof.pneuVolume, prof.pneuTom);
    else if (what === 'buzina') sfxLoop('previa:buzina', 'carro.buzina', prof.buzinaVolume, prof.buzina, { slow: 0.01 });
    else if (!closed && time > 0.7) { closed = true; door('carro.porta_fecha'); }
    for (const [key, v] of sfx.loops) if (v.seen !== sfx.frame) sfxStopLoop(key, v);
  };
  step();
  sfxPreviewTimer = setInterval(step, 50);
  return true;
}
