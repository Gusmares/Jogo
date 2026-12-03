// NEON ENGINE — leitor de FSB5 (o pacote de sons dentro dos .bank do FMOD Studio). Só lê dados: não usa nenhuma DLL do FMOD.
// PCM 16 bits vira .wav; Vorbis vira .ogg (o FSB guarda só os pacotes, então os cabeçalhos são refeitos com o libvorbis do
// ffmpeg: a qualidade certa é a que dá o mesmo CRC32 gravado na amostra). Bancos criptografados não são suportados.
'use strict';
const fs = require('fs'), zlib = require('zlib'), { execFileSync } = require('child_process');
const RATES = [4000, 8000, 11000, 11025, 16000, 22050, 24000, 32000, 44100, 48000, 96000];
const PCM16 = 2, VORBIS = 15;

function readBank(file) {
  const b = fs.readFileSync(file), o = b.indexOf('FSB5');
  if (o < 0) throw new Error('Sem FSB5 (banco vazio, criptografado ou de outro formato): ' + file);
  const ver = b.readUInt32LE(o + 4), num = b.readUInt32LE(o + 8), headersSize = b.readUInt32LE(o + 12), namesSize = b.readUInt32LE(o + 16), dataSize = b.readUInt32LE(o + 20), mode = b.readUInt32LE(o + 24);
  let p = o + (ver === 1 ? 60 : 64);
  const names = p + headersSize, data = names + namesSize, samples = [];
  for (let i = 0; i < num; i++) {
    const m = b.readBigUInt64LE(p); p += 8;
    let more = Number(m & 1n);
    const s = { rate: RATES[Number((m >> 1n) & 15n)], channels: [1, 2, 6, 8][Number((m >> 5n) & 3n)], offset: Number((m >> 7n) & 0x7ffffffn) * 32, frames: Number((m >> 34n) & 0x3fffffffn), crc: 0 };
    while (more) {
      const h = b.readUInt32LE(p); p += 4; more = h & 1;
      const size = (h >> 1) & 0xffffff, type = h >>> 25;
      if (type === 1) s.channels = b[p];
      else if (type === 2) s.rate = b.readUInt32LE(p);
      else if (type === 11) s.crc = b.readUInt32LE(p);
      p += size;
    }
    const q = names + b.readUInt32LE(names + i * 4);
    s.name = namesSize ? b.slice(q, b.indexOf(0, q)).toString() : 'sample_' + i;
    samples.push(s);
  }
  samples.forEach((s, i) => { const end = i + 1 < num ? samples[i + 1].offset : dataSize; s.data = b.slice(data + s.offset, data + end); });
  return { mode, samples };
}

/* ---------- WAV ---------- */
function toWav(s) {
  const bytes = s.frames * s.channels * 2, h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(s.channels, 22);
  h.writeUInt32LE(s.rate, 24); h.writeUInt32LE(s.rate * s.channels * 2, 28); h.writeUInt16LE(s.channels * 2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(bytes, 40);
  return Buffer.concat([h, s.data.slice(0, bytes)]);
}

/* ---------- Ogg Vorbis ---------- */
const OGG_CRC = Array.from({ length: 256 }, (_, i) => { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; return r >>> 0; });
function oggPage(packets, granule, seq, flags) {
  const lace = [];
  for (const p of packets) { let n = p.length; while (n >= 255) { lace.push(255); n -= 255; } lace.push(n); }
  const h = Buffer.alloc(27 + lace.length);
  h.write('OggS', 0); h[5] = flags; h.writeBigUInt64LE(BigInt(granule), 6); h.writeUInt32LE(0x4e454f4e, 14); h.writeUInt32LE(seq, 18); h[26] = lace.length;
  lace.forEach((v, i) => { h[27 + i] = v; });
  const page = Buffer.concat([h, ...packets]);
  let crc = 0; for (const x of page) crc = ((crc << 8) ^ OGG_CRC[((crc >>> 24) ^ x) & 255]) >>> 0;
  page.writeUInt32LE(crc, 22);
  return page;
}
function firstPackets(b, count) {
  const out = []; let p = 0, cur = [];
  while (p + 27 <= b.length && out.length < count) {
    const n = b[p + 26]; let q = p + 27 + n;
    for (let i = 0; i < n && out.length < count; i++) { const l = b[p + 27 + i]; cur.push(b.slice(q, q + l)); q += l; if (l < 255) { out.push(Buffer.concat(cur)); cur = []; } }
    p = q;
  }
  return out;
}
const headerCache = new Map();
function vorbisHeaders(crc, channels, rate, ffmpeg) {
  const key = crc + ':' + channels + ':' + rate;
  if (headerCache.has(key)) return headerCache.get(key);
  for (let q = 10; q <= 100; q++) {          // mais comuns primeiro; depois as qualidades negativas
    const quality = (q > 100 - 10 ? q - 101 : q) / 10;
    const ogg = execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `anullsrc=r=${rate}:cl=${channels === 1 ? 'mono' : 'stereo'}`, '-t', '0.05', '-c:a', 'libvorbis', '-q:a', quality.toFixed(1), '-f', 'ogg', '-'], { maxBuffer: 1e7 });
    const [id, , setup] = firstPackets(ogg, 3);
    if (setup && zlib.crc32(setup) === crc) { const found = { id, setup }; headerCache.set(key, found); return found; }
  }
  throw new Error('Nenhuma qualidade do libvorbis bate com o CRC ' + crc + ' (' + channels + ' canais, ' + rate + ' Hz)');
}
function toOgg(s, ffmpeg) {
  const { id, setup } = vorbisHeaders(s.crc, s.channels, s.rate, ffmpeg || 'ffmpeg');
  const short = 1 << (id[28] & 15), long = 1 << (id[28] >> 4);
  const comment = Buffer.concat([Buffer.from('\x03vorbis', 'latin1'), Buffer.from([4, 0, 0, 0]), Buffer.from('NEON'), Buffer.from([0, 0, 0, 0, 1])]);
  const pages = [oggPage([id], 0, 0, 2), oggPage([comment, setup], 0, 1, 0)];
  const audio = [];
  for (let p = 0; p + 2 <= s.data.length;) { const n = s.data.readUInt16LE(p); p += 2; if (!n || p + n > s.data.length) break; audio.push(s.data.slice(p, p + n)); p += n; }
  let granule = 0, prev = 0, seq = 2, batch = [], segments = 0;
  audio.forEach((packet, i) => {
    const size = (packet[0] >> 1) & 1 ? long : short;          // o libvorbis usa dois modos: 0 = bloco curto, 1 = longo
    if (prev) granule += (prev + size) / 4;
    prev = size; batch.push(packet); segments += Math.floor(packet.length / 255) + 1;
    const last = i === audio.length - 1;
    if (last || segments > 200 || batch.length >= 40) {
      pages.push(oggPage(batch, last ? Math.min(granule, s.frames) : granule, seq++, last ? 4 : 0));
      batch = []; segments = 0;
    }
  });
  return Buffer.concat(pages);
}

function extract(bank, sample, ffmpeg) {
  if (bank.mode === PCM16) return { ext: '.wav', data: toWav(sample) };
  if (bank.mode === VORBIS) return { ext: '.ogg', data: toOgg(sample, ffmpeg) };
  throw new Error('Formato FSB5 não suportado (modo ' + bank.mode + ')');
}
module.exports = { readBank, extract };

if (require.main === module) {          // node engine/tools/fsb5.js <arquivo.bank> : lista as amostras
  const bank = readBank(process.argv[2]);
  bank.samples.forEach((s, i) => console.log(i, s.name, (s.frames / s.rate).toFixed(2) + 's', s.channels + 'ch', s.rate));
}
