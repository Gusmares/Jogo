/* NEON COAST — Dynamic World: persistência no save do jogo (WorldSave)
   Liga ao save REAL da carreira (economy.js: campo `world` dentro do career-v2) o estado persistente dos módulos novos:
     Env   (environment.js)  relógio de mundo t, seed, hora, modo/perfil;     clima (sky.js, exportar/restaurar)  duração do perfil, chuva, umidades, frente
     Rain  (rain.js)         água por célula (película, saturação/poças) só dos blocos molhados mais perto do jogador
     Soil  (soil.js)         deformação/compactação: só os tiles mais perto do jogador + as trilhas mais recentes
   Roads NÃO é salvo: o grafo é DERIVADO do mapa (placements.js monta Roads.build a partir dos objetos colocados), nada nele muda durante o jogo.
   Formato: { format:'neon-world', v:1, map, env, clima, rain?, soil? }. Rain/Soil usam o codec `dv1` (preditor MED 2D + zigzag + varint + corridas de zero, base64 sem preenchimento),
   que reduz ~3x o formato nativo de soil.js (só a camada `mat` ocupava 10 KB por tile), mais uma quantização maior e tetos por orçamento de bytes (ver LIMITS): Soil guarda sulco/depósito/
   compactação a 0,2 mm e a umidade em 15 níveis; Rain guarda a água RETIDA de cada célula como fração da capacidade em 1/32 (a lâmina que escorre acima da capacidade é transitória e
   não é salva). Os valores que voltam do load já são múltiplos do passo, então save -> load -> save é idêntico bit a bit. Cada seção é validada ANTES de tocar o estado do módulo; seção inválida é ignorada e as outras seguem; versão desconhecida ignora tudo.
   Sem THREE nem DOM: carrega em node (vm) e no editor (window.NEON_EDITOR) sem efeito. Quem decide quando salvar/carregar é economy.js (nada de autosave próprio). */
'use strict';
var WorldSave=(()=>{
  const FORMAT='neon-world',VERSION=1,CODEC='dv1';
  const LIMITS={
    rainChunks:64,rainBytes:20000,rainQ:32,        // blocos de 64 m; Q = 1/32 da capacidade da célula (W) e 1/32 mm (S)
    soilTiles:160,soilBytes:40000,treads:160,      // tiles de 8 m (soilTiles limita a CPU do save; soilBytes o tamanho); trilhas = ~7 KB
    maxChunksIn:512,maxTilesIn:600                 // teto aceito ao LER (arquivo adulterado)
  };
  const fin=Number.isFinite;
  const now=()=>typeof performance!=='undefined'&&performance.now?performance.now():Date.now();

  /* ---------- base64 sem preenchimento ---------- */
  const B64='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const B64R=(()=>{const m=new Int8Array(128).fill(-1);for(let i=0;i<64;i++)m[B64.charCodeAt(i)]=i;return m;})();
  function b64e(u8){
    let s='';const n=u8.length;
    for(let i=0;i<n;i+=3){
      const a=u8[i],b=i+1<n?u8[i+1]:0,c=i+2<n?u8[i+2]:0,v=(a<<16)|(b<<8)|c;
      s+=B64[(v>>18)&63]+B64[(v>>12)&63];if(i+1<n)s+=B64[(v>>6)&63];if(i+2<n)s+=B64[v&63];
    }
    return s;
  }
  function b64d(s){
    if(typeof s!=='string'||s.length%4===1||s.length>400000)return null;
    const out=new Uint8Array(Math.floor(s.length*3/4));let o=0;
    for(let i=0;i<s.length;i+=4){
      let v=0,k=0;
      for(;k<4&&i+k<s.length;k++){const c=s.charCodeAt(i+k),r=c<128?B64R[c]:-1;if(r<0)return null;v=(v<<6)|r;}
      v<<=6*(4-k);
      out[o++]=(v>>16)&255;if(k>2)out[o++]=(v>>8)&255;if(k>3)out[o++]=v&255;
    }
    return out;
  }

  /* ---------- codec dv1: grade w x h de inteiros com sinal -> resíduo do preditor MED (LOCO-I: mediana de esquerda/acima/gradiente; w=0 = 1D, só a esquerda), zigzag, varint de 7 bits;
     o byte 0 abre uma corrida de resíduos nulos (n-1 no varint seguinte). Trilhas/sulcos são listras: o preditor "acima" as transforma em zeros. ---------- */
  function pred(a,i,w){
    if(!w||i<w)return i?a[i-1]:0;                     // 1D, ou primeira linha: esquerda
    const u=a[i-w];
    if(i%w===0)return u;                              // primeira coluna: acima
    const l=a[i-1],ul=a[i-w-1],mx=l>u?l:u,mn=l<u?l:u;
    return ul>=mx?mn:ul<=mn?mx:l+u-ul;
  }
  function packInts(a,w){
    const out=[],n=a.length;let i=0;w=w|0;
    const put=x=>{while(x>=128){out.push((x%128)|128);x=Math.floor(x/128);}out.push(x);};
    while(i<n){
      if(a[i]===pred(a,i,w)){let j=i+1;while(j<n&&a[j]===pred(a,j,w))j++;out.push(0);put(j-i-1);i=j;continue;}
      const d=a[i]-pred(a,i,w);put(d>=0?d*2:-d*2-1);i++;
    }
    return b64e(Uint8Array.from(out));
  }
  /* devolve Int32Array(n) ou null (base64 inválido, truncado, sobrando bytes, fora de [lo,hi]) */
  function unpackInts(s,n,lo,hi,w){
    const u=b64d(s);if(!u)return null;
    const a=new Int32Array(n);let p=0,o=0;w=w|0;
    const rv=()=>{let x=0,m=1;for(let k=0;k<5;k++){if(p>=u.length)return -1;const b=u[p++];x+=(b&127)*m;if(!(b&128))return x;m*=128;}return -1;};
    while(o<n){
      const x=rv();if(x<0)return null;
      if(x===0){const r=rv();if(r<0||o+r+1>n)return null;for(let k=0;k<=r;k++){const v=pred(a,o,w);if(v<lo||v>hi)return null;a[o]=v;o++;}}
      else{const v=pred(a,o,w)+((x%2===0)?x/2:-(x+1)/2);if(v<lo||v>hi)return null;a[o++]=v;}
    }
    return p===u.length?a:null;
  }
  /* Solo (tiles 64x64 em Int16 a 0,1 mm): sulco/depósito/compactação guardados a 0,2 mm (sulco típico de areia: poucos mm; passo menor custa ~1 byte por célula tocada), umidade em 15 níveis (é o que a tabela de
     atrito do Soil lê) e material com 255 ("nenhum") remapeado para 0. save -> load -> save é idêntico: o que volta do load já é múltiplo do passo. */
  const SOIL_W=64,SOIL_Q=2;
  function soilPack(a,kind){
    const n=a.length,v=new Int32Array(n);
    if(kind==='mat')for(let i=0;i<n;i++)v[i]=(a[i]+1)&255;
    else if(kind==='mo')for(let i=0;i<n;i++)v[i]=Math.round(a[i]*15/127);
    else for(let i=0;i<n;i++)v[i]=Math.round(a[i]/SOIL_Q);
    return packInts(v,SOIL_W);
  }
  function soilUnpack(s,n,kind){
    if(kind==='mat'){const v=unpackInts(s,n,0,255,SOIL_W);if(v)for(let i=0;i<n;i++)v[i]=(v[i]+255)&255;return v;}
    if(kind==='mo'){const v=unpackInts(s,n,0,15,SOIL_W);if(v)for(let i=0;i<n;i++)v[i]=Math.round(v[i]*127/15);return v;}
    const v=unpackInts(s,n,-16383,16383,SOIL_W);if(v)for(let i=0;i<n;i++)v[i]*=SOIL_Q;return v;
  }
  const ZERO=packInts(new Int32Array(SOIL_W*SOIL_W),SOIL_W);
  /* Chuva: blocos de 32x32 células; W como fração da capacidade (rel), S absoluto */
  const RAIN_W=32;
  const rainPack=a=>packInts(a,RAIN_W);
  const rainUnpack=hi=>(s,n)=>unpackInts(s,n,0,hi,RAIN_W);
  /* trilhas (soil.js): Int32 x8 por segmento em base64 padrão do soil.js; só o tamanho é conferido aqui, o Soil.load valida o resto */

  /* ---------- seleção por orçamento de bytes: mantém os mais perto do foco; a ordem de saída é a original (determinística) ---------- */
  function trimBytes(list,budget,size,dist){
    let total=0;for(const e of list)total+=size(e);
    if(total<=budget)return list;
    const idx=list.map((e,i)=>({i,d:dist(e),s:size(e)})).sort((a,b)=>a.d-b.d||a.i-b.i);
    const keep=new Set();let acc=0;
    for(const r of idx){if(acc+r.s>budget)continue;acc+=r.s;keep.add(r.i);}
    return list.filter((e,i)=>keep.has(i));
  }

  function create(deps){
    const D=deps||{};
    const get=k=>typeof D[k]==='function'?D[k]():D[k]||null;
    const stats={snapshotMs:0,restoreMs:0,bytes:0,sections:{}};

    function validEnvSection(e){
      return !!e&&typeof e==='object'&&e.version===1&&[e.t,e.seed,e.hour].every(v=>typeof v==='number'&&fin(v))&&e.t>=0&&e.t<1e9&&e.hour>=0&&e.hour<=24&&
        typeof e.mode==='string'&&e.mode.length<32&&typeof e.profile==='string'&&e.profile.length<32;
    }
    /* o objeto salvo só é aceito com formato+versão+mapa certos */
    function header(o,ctx){
      if(!o||typeof o!=='object'||Array.isArray(o)||o.format!==FORMAT)return {ok:false,reason:'formato desconhecido'};
      if(o.v!==VERSION)return {ok:false,reason:typeof o.v==='number'&&o.v>VERSION?'versão mais nova do jogo':'versão desconhecida'};
      if(ctx&&ctx.map!==undefined&&o.map!==ctx.map)return {ok:false,reason:'outro mapa'};
      return {ok:true};
    }

    /* ctx: {x,z} foco (jogador/câmera), map (id do mapa), carry (world salvo antes: seções de módulos desligados por rollback são preservadas) */
    function snapshot(ctx){
      ctx=ctx||{};
      const t0=now(),fx=fin(ctx.x)?ctx.x:0,fz=fin(ctx.z)?ctx.z:0,focus={x:fx,z:fz};
      const carry=header(ctx.carry,ctx).ok?ctx.carry:null;
      const env=get('env'),clima=get('clima'),rain=get('rain'),soil=get('soil');
      const out={format:FORMAT,v:VERSION,map:ctx.map===undefined?null:ctx.map};
      if(env)out.env=env.save();
      if(clima&&clima.exportar)out.clima=clima.exportar();
      if(rain){
        const r=rain.save({focus,maxChunks:LIMITS.rainChunks,q:LIMITS.rainQ,rel:true,encode:rainPack});
        r.chunks=trimBytes(r.chunks,LIMITS.rainBytes,c=>c.W.length+c.S.length+32,c=>Math.hypot(c.cx*64+32-fx,c.cz*64+32-fz));
        r.codec=CODEC;out.rain=r;
      }else if(carry&&carry.rain)out.rain=carry.rain;
      const s=soil&&soil.save?soil.save({focus,maxTiles:LIMITS.soilTiles,maxTreads:LIMITS.treads,pack:soilPack}):null;
      if(s){
        s.tiles=s.tiles.filter(e=>!(e.ex===ZERO&&e.dp===ZERO&&e.cm===ZERO));      // quantizados a 0,2 mm viram vazios: o save seguinte os descartaria
        s.tiles=trimBytes(s.tiles,LIMITS.soilBytes,e=>e.ex.length+e.dp.length+e.cm.length+e.mo.length+e.mat.length+48,e=>Math.hypot((e.tx+.5)*8-fx,(e.tz+.5)*8-fz));
        s.codec=CODEC;out.soil=s;
      }else if(carry&&carry.soil)out.soil=carry.soil;
      stats.snapshotMs=now()-t0;
      return out;
    }

    /* aplica seção por seção; devolve {ok (algo aplicado), reason, applied:{env,clima,rain,soil}}. Nada lança. */
    function restore(o,ctx){
      const t0=now(),res={ok:false,reason:'',applied:{env:false,clima:false,rain:false,soil:false}};
      const h=header(o,ctx);if(!h.ok){res.reason=h.reason;return res;}
      const env=get('env'),clima=get('clima'),rain=get('rain'),soil=get('soil'),A=res.applied;
      try{if(env&&validEnvSection(o.env))A.env=env.load(o.env)===true;}catch(e){A.env=false;}
      try{
        if(clima&&clima.restaurar&&validEnvSection(o.env)){
          const c=o.clima&&typeof o.clima==='object'?o.clima:{};
          A.clima=clima.restaurar({modo:o.env.mode,estado:o.env.profile,hora:o.env.hour,duracao:c.duracao,chuva:c.chuva,umidadeSolo:c.umidadeSolo,umidadeReg:c.umidadeReg,frente:c.frente,origem:c.origem})===true;
        }
      }catch(e){A.clima=false;}
      try{
        const r=o.rain;
        if(rain&&r&&typeof r==='object'&&r.codec===CODEC&&r.rel===true&&r.version===1&&Array.isArray(r.chunks)&&r.chunks.length<=LIMITS.maxChunksIn&&[r.seed,r.t,r.regional,r.q].every(v=>typeof v==='number'&&fin(v))&&r.q>0&&r.q<=1000&&r.t>=0)
          A.rain=rain.load(r,{decode:rainUnpack(Math.min(65535,Math.round(200*r.q)))})===true;
      }catch(e){A.rain=false;}
      try{
        const s=o.soil;
        if(soil&&soil.load&&s&&typeof s==='object'&&s.codec===CODEC&&Array.isArray(s.tiles)&&s.tiles.length<=LIMITS.maxTilesIn)
          A.soil=soil.load(s,{unpack:soilUnpack})===true;
      }catch(e){A.soil=false;}
      res.ok=A.env||A.clima||A.rain||A.soil;
      if(!res.ok)res.reason='nenhuma seção aplicável';
      stats.restoreMs=now()-t0;
      return res;
    }

    return {FORMAT,VERSION,CODEC,LIMITS,stats,snapshot,restore,header,
      size:o=>JSON.stringify(o).length,codec:{packInts,unpackInts,b64e,b64d}};
  }

  /* instância do jogo: lê os módulos globais na hora da chamada (Rain só com RAIN2_ON, Soil só com SOIL2_ON): os rollbacks ?norain2=1 / ?nosoil2=1 ignoram o módulo desligado */
  const game=create({
    env:()=>typeof Env!=='undefined'?Env:null,
    clima:()=>typeof climaMapa!=='undefined'?climaMapa:null,
    rain:()=>typeof Rain!=='undefined'&&typeof RAIN2_ON!=='undefined'&&RAIN2_ON?Rain:null,
    soil:()=>typeof soilSalvar==='function'&&typeof soilCarregar==='function'&&typeof SOIL2_ON!=='undefined'&&SOIL2_ON?{save:soilSalvar,load:soilCarregar}:null
  });
  return Object.assign(game,{create});
})();
