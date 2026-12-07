/* NEON COAST — Dynamic World, Gate 08: ruas inteligentes (Roads)
   Núcleo PURO (sem THREE, sem DOM, sem laço do jogo): seguro no editor (window.NEON_EDITOR) e em node (vm). Unidades SI (m, s, m/s). x = leste, y = cima, z = sul.
   Convenção de frame (spec): T = tangente, N = normalize(cima × T) (lado ESQUERDO de quem anda no sentido de s: u > 0 = esquerda), U = T × N. O jogo antigo usa
   roadNormal = -N (lado direito positivo); este módulo nunca lê roadNormal. V(s,u) = C(s) + N(s)·u + U(s)·perfil(s,u). Trânsito pela direita: faixas com u < 0 andam no sentido +s.

   1) CURVA: spline Catmull-Rom centrípeta pelos pontos de controle (x,y,z); a amostragem é por comprimento de arco horizontal com passo ADAPTATIVO pelo erro de curvatura
      (flecha da corda <= `tol`, também em 1/4 e 3/4 do trecho; passo máx. `maxStep`), não por t fixo. Frame por parallel transport (reflexão dupla, 3D) guardado em
      `twist` e usado quando a tangente é quase vertical; senão N é o horizontal (sem inversão em curva). Curvatura κ (esquerda +) e raio por amostra.
   2) SEÇÃO: template parametrizado (rua local, avenida, avenida com canteiro, rodovia, rodovia dupla, pista rural, ciclovia, calçada): faixas, acostamento, sarjeta,
      meio-fio, calçada, canteiro; caimento transversal (centro mais alto, sarjeta nas bordas) e superelevação contínua e=e(s) (suavizada e afinada nas pontas).
      `extrude` gera a malha (UV por distância percorrida em m, normais da seção, vértices compartilhados entre amostras) e uma versão simples para colisão.
   3) VALIDAÇÃO: raio mínimo × largura (offset interno cruza), continuidade, rampa, trechos curtos, braços muito fechados, polígonos de cruzamento, links do grafo.
   4) CRUZAMENTOS: eventos de cruzamento/toque entre vias -> clusters -> braços; contorno com fillets (corpo da pista e calçada), triangulação por ear clipping própria,
      recorte das vias no limite (trechos `via#k`), ids estáveis (`J|viaA+viaB@x,z`). Plano de altura ajustado por mínimos quadrados.
   5) LANE GRAPH INDEPENDENTE DA MALHA: Road{id,nodes,referenceSpline,elevationProfile,crossSection,materialId,laneIds,predecessor,successor,junctionId} e
      Lane{id,roadId,direction,widthProfile,offsetProfile,speedLimitMps,nextLaneIds,allowedTurns,signalGroup} (+ campos extras: kind, laneIndex, yieldTo, priority, length...).
      Conectores de conversão (uma Road por par de faixas, `junctionId` preenchido), calçadas, travessias, grupos semafóricos, prioridades. A* em `route`.
   6) CUT/FILL (item 10): modelo único `daylight` (talude de corte 1V:1,5H e aterro 1V:2H, cantos suaves, plataforma exata) usado por `shapeTerrain` (grade; é o que terrain.js aplica ao HG em tempo
      de carga) e por `terrainMask`/`adaptHeight` (consultas; nunca alteram o heightfield). Pontes (>4 m acima do terreno por >=20 m) e túneis (>6 m abaixo por >=30 m) vêm de `structureRuns` (regra
      única): sem aterro nem corte sobre eles, efeito nasce em `CUTFILL.structTaper` m depois. 7) DRENAGEM: bueiros (sumidouros) em pontos baixos do perfil, a cada `inletSpacing` e nos cantos;
      `drainSinks`/`drainLines` (sarjetas em polilinha) consultáveis; `flowAt`; `meshSection` = perfil da pista para a malha (centro mais alto, sarjeta mais baixa).
   Rollback no jogo: ?noroads2=1 (ver placements.js). */
'use strict';
var Roads=(()=>{
  const VERSION=1,G=9.81,PI=Math.PI,TAU=PI*2;
  const fin=Number.isFinite,abs=Math.abs,hyp=Math.hypot,sqrt=Math.sqrt;
  const clamp=(v,a,b)=>v<a?a:v>b?b:v,lerp=(a,b,t)=>a+(b-a)*t;
  const smooth01=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
  const r4=v=>Math.round(v*1e4)/1e4;
  const cross2=(ax,az,bx,bz)=>ax*bz-az*bx;
  const wrapPi=a=>{a%=TAU;if(a>PI)a-=TAU;else if(a<-PI)a+=TAU;return a;};
  const DEF={tol:.03,maxStep:8,minStep:.25,simplifyTol:.02,cell:24,inletSpacing:50,filletRadius:0,sidewalkCorners:true,hermiteStep:1.2,minSegment:.5,maxJunctionHeight:Infinity,speedLatMps2:2.5,laneChange:true};
  let cur=null,uid=0;

  /* ===================== templates e seção transversal ===================== */
  const BASE={surface:'asfalto',kind:'urban',lanesPerSide:1,laneW:3,median:0,medianRaised:false,shoulder:0,gutterW:.3,gutterDepth:.025,crown:.02,shoulderSlope:.04,curbH:.12,curbW:.15,sidewalk:0,sidewalkFall:.015,speed:11.1,rank:1,emax:0,Rref:60,pedWidth:0};
  const TEMPLATES={
    ruaLocal:{name:'Rua local',lanesPerSide:1,laneW:3,sidewalk:1.8,speed:11.1,rank:1,emax:0},
    avenida:{name:'Avenida',lanesPerSide:2,laneW:3.4,sidewalk:2.5,speed:16.7,rank:2,emax:.02,Rref:120},
    avenidaCanteiro:{name:'Avenida com canteiro',lanesPerSide:2,laneW:3.4,median:3,medianRaised:true,sidewalk:2.5,speed:16.7,rank:3,emax:.02,Rref:120},
    rodovia:{name:'Rodovia',kind:'highway',lanesPerSide:1,laneW:3.6,shoulder:2.5,gutterW:0,gutterDepth:0,curbH:0,curbW:0,speed:25,rank:4,emax:.07,Rref:250},
    rodoviaDupla:{name:'Rodovia dupla',kind:'highway',lanesPerSide:2,laneW:3.6,median:5,shoulder:2.5,gutterW:0,gutterDepth:0,curbH:0,curbW:0,speed:27.8,rank:5,emax:.07,Rref:300},
    pistaRural:{name:'Pista rural',kind:'rural',surface:'terra',lanesPerSide:1,laneW:3,shoulder:.5,gutterW:0,gutterDepth:0,crown:.03,curbH:0,curbW:0,speed:8.3,rank:0,emax:.04,Rref:40},
    ciclovia:{name:'Ciclovia',kind:'bike',surface:'concreto',lanesPerSide:1,laneW:1.5,gutterW:0,gutterDepth:0,crown:.01,curbH:.05,curbW:.1,speed:5.5,rank:0,emax:0},
    calcada:{name:'Calçada',kind:'pedestrian',surface:'calcada',lanesPerSide:0,laneW:0,pedWidth:3,gutterW:0,gutterDepth:0,crown:.01,curbH:0,curbW:0,speed:1.4,rank:0,emax:0}
  };
  function finalize(t){
    t.medianHalf=t.median/2;
    t.paveHalf=t.kind==='pedestrian'?t.pedWidth/2:t.medianHalf+t.lanesPerSide*t.laneW;
    t.edge=t.paveHalf+(t.kind==='pedestrian'?0:t.shoulder);
    t.curbW=t.curbH>0?t.curbW:0;
    t.outerHalf=t.edge+t.curbW+t.sidewalk;
    t.width=2*t.edge;
    return t;
  }
  function resolveTemplate(spec){
    let t;
    if(typeof spec==='string')t=Object.assign({id:spec},BASE,TEMPLATES[spec]||TEMPLATES.ruaLocal);
    else if(spec&&typeof spec==='object'){const b=spec.base||spec.id;t=Object.assign({id:b&&TEMPLATES[b]?b:'custom'},BASE,TEMPLATES[b]||TEMPLATES.ruaLocal,spec);}
    else t=Object.assign({id:'ruaLocal'},BASE,TEMPLATES.ruaLocal);
    for(const k of ['lanesPerSide','laneW','median','shoulder','sidewalk','crown','curbH','curbW'])if(!fin(t[k])||t[k]<0)t[k]=BASE[k];
    t.lanesPerSide=Math.round(t.lanesPerSide);
    return finalize(t);
  }
  /* via do jogo/mapa ({tipo,largura,calcada}) -> template com a MESMA largura de pista */
  function templateFor(v){
    if(v&&v.template)return resolveTemplate(v.template);
    const tipo=v&&v.tipo,L=v&&fin(v.largura)?v.largura:null,cal=v&&fin(v.calcada)?v.calcada:null;
    if(tipo==='terra'){
      const w=L||6,shoulder=Math.min(.5,w/12),lps=Math.max(1,Math.floor((w-2*shoulder)/6));
      return resolveTemplate({base:'pistaRural',id:'pistaRural',lanesPerSide:lps,laneW:(w-2*shoulder)/(2*lps),shoulder});
    }
    if(tipo==='br'){const w=L||16,lps=w>=14?2:1;return resolveTemplate({base:'rodovia',id:'rodovia',lanesPerSide:lps,laneW:Math.max(2.5,(w-3)/(2*lps)),shoulder:1.5,sidewalk:cal||0});}
    const w=L||14,lps=w>=11?2:1,c=cal===null?2:cal;
    return resolveTemplate({base:lps===2?'avenida':'ruaLocal',lanesPerSide:lps,laneW:w/(2*lps),sidewalk:c});
  }
  /* pontos da seção em ordem CRESCENTE de u (da direita para a esquerda): [{u,z,mat}]; mat = material da faixa que termina neste ponto (lado de fora) */
  function sectionPoints(t,e,simple){
    e=e||0;
    const E=t.edge,mh=t.medianHalf,pave=t.paveHalf;
    const crown=t.crown*(t.emax>0?1-Math.min(1,abs(e)/t.emax):1);
    const zc=au=>au<=pave?-crown*Math.max(0,au-mh):-crown*Math.max(0,pave-mh)-t.shoulderSlope*(au-pave);
    if(simple)return [{u:-E,z:zc(E)+e*E,mat:'pista'},{u:0,z:0,mat:'pista'},{u:E,z:zc(E)-e*E,mat:'pista'}];
    const side=sg=>{
      const o=[],P=(au,z,mat)=>o.push({au,z,mat}),bank=au=>-e*sg*Math.min(au,E);
      if(t.kind==='pedestrian'){P(0,0,'calcada');P(E,-.01*E,'calcada');return o;}
      if(mh>0){const mz=t.medianRaised?t.curbH:0;P(0,mz,'canteiro');P(mh,mz,'canteiro');if(t.medianRaised)P(mh,zc(mh)+bank(mh),'meiofio');}
      else P(0,0,'pista');
      const knots=[];
      for(let i=1;i<=t.lanesPerSide;i++)knots.push([mh+i*t.laneW,'pista']);
      if(t.shoulder>0)knots.push([E,'acostamento']);
      if(!knots.length||knots[knots.length-1][0]<E-1e-6)knots.push([E,'pista']);
      for(const [au,mat] of knots){
        const last=au>=E-1e-6;
        if(last&&t.gutterW>0&&au-t.gutterW>o[o.length-1].au+1e-6)P(au-t.gutterW,zc(au-t.gutterW)+bank(au-t.gutterW),mat);
        P(au,zc(au)+bank(au)-(last?t.gutterDepth:0),mat);
      }
      const zE=o[o.length-1].z;
      if(t.curbH>0){P(E,zE+t.curbH,'meiofio');P(E+t.curbW,zE+t.curbH,'meiofio');}
      if(t.sidewalk>0){const base=zE+t.curbH;P(E+t.curbW+t.sidewalk,base+t.sidewalkFall*t.sidewalk,'calcada');}
      return o;
    };
    const L=side(1),Rr=side(-1),pts=[];
    for(let i=Rr.length-1;i>=0;i--)pts.push({u:-Rr[i].au,z:Rr[i].z,mat:Rr[i].mat});
    for(let i=1;i<L.length;i++)pts.push({u:L[i].au,z:L[i].z,mat:L[i].mat});
    return pts;
  }
  /* material da faixa k (entre pts[k] e pts[k+1]): o do ponto mais afastado do centro */
  const stripMat=(pts,k)=>abs(pts[k].u)>abs(pts[k+1].u)?pts[k].mat:pts[k+1].mat;
  const profileZ=(t,e,u)=>{
    const p=sectionPoints(t,e);
    if(u<=p[0].u)return p[0].z;
    for(let k=0;k<p.length-1;k++){
      if(u<=p[k+1].u+1e-12){const du=p[k+1].u-p[k].u;if(du<1e-9)return p[k+1].z;return lerp(p[k].z,p[k+1].z,(u-p[k].u)/du);}
    }
    return p[p.length-1].z;
  };
  /* Perfil da pista PARA A MALHA do jogo (item 10): centro mais alto (caimento `crown` do template), borda e sarjeta mais baixas.
     Os valores são RELATIVOS ao plano físico das vias (z=0 no meio da faixa externa): a física (roadSurfaceAt) segue um plano, e a malha casa
     com ele onde as rodas andam (meio da meia-pista), subindo no eixo e descendo até a sarjeta. pts = [{a,z}] com a (|distância ao eixo|) crescente. */
  const MESH_Y0=.065;
  function meshProfile(t,withCurb){
    const E=t.edge,pave=t.paveHalf,cr=t.crown,ref=pave*.5;
    const zc=a=>a<=pave?-cr*a:-cr*pave-t.shoulderSlope*(a-pave),z0=zc(ref),pts=[{a:0,z:zc(0)-z0}];
    const g=withCurb&&t.gutterW>0?Math.min(t.gutterW,E*.5):0,add=(a,z)=>{if(a>pts[pts.length-1].a+1e-6)pts.push({a,z});};
    if(E>pave+1e-6)add(pave,zc(pave)-z0);
    if(g>0)add(E-g,zc(E-g)-z0);
    add(E,zc(E)-z0-(withCurb?t.gutterDepth:0));
    return {y0:MESH_Y0,edge:E,ref,crown:cr,gutterW:g,gutterDepth:withCurb?t.gutterDepth:0,pts,
      maxDevM:Math.max(...pts.map(p=>abs(p.z)))};
  }
  const meshZ=(pf,a)=>{const p=pf.pts;a=abs(a);if(a<=p[0].a)return p[0].z;for(let k=0;k<p.length-1;k++)if(a<=p[k+1].a+1e-12)return lerp(p[k].z,p[k+1].z,(a-p[k].a)/Math.max(1e-9,p[k+1].a-p[k].a));return p[p.length-1].z;};
  /* v = {tipo,largura,calcada} (como as vias do jogo); a calçada liga meio-fio e sarjeta */
  const meshSection=v=>meshProfile(templateFor(v),!!(v&&fin(v.calcada)?v.calcada>0:true));

  /* ===================== curva, amostragem e frames ===================== */
  function dist3(a,b){return hyp(a[0]-b[0],a[1]-b[1],a[2]-b[2]);}
  function crPoint(p0,p1,p2,p3,u){
    const k=(a,b)=>Math.max(Math.pow(dist3(a,b),.5),1e-4);
    const t0=0,t1=k(p0,p1),t2=t1+k(p1,p2),t3=t2+k(p2,p3),t=t1+(t2-t1)*u,out=[0,0,0];
    for(let c=0;c<3;c++){
      const A1=(t1-t)/t1*p0[c]+(t-t0)/t1*p1[c],A2=(t2-t)/(t2-t1)*p1[c]+(t-t1)/(t2-t1)*p2[c],A3=(t3-t)/(t3-t2)*p2[c]+(t-t2)/(t3-t2)*p3[c];
      const B1=(t2-t)/t2*A1+(t-t0)/t2*A2,B2=(t3-t)/(t3-t1)*A2+(t-t1)/(t3-t1)*A3;
      out[c]=(t2-t)/(t2-t1)*B1+(t-t1)/(t2-t1)*B2;
    }
    return out;
  }
  function makeCurve(pts,closed){
    const n=pts.length;
    const P=i=>{
      if(closed)return pts[((i%n)+n)%n];
      if(i<0)return pts[0].map((v,c)=>2*v-pts[1][c]);
      if(i>=n)return pts[n-1].map((v,c)=>2*v-pts[n-2][c]);
      return pts[i];
    };
    return {segs:closed?n:n-1,at:(k,u)=>crPoint(P(k-1),P(k),P(k+1),P(k+2),u)};
  }
  function distToChord(p,a,b){
    const ax=b[0]-a[0],ay=b[1]-a[1],az=b[2]-a[2],l2=ax*ax+ay*ay+az*az;
    if(l2<1e-12)return dist3(p,a);
    const t=clamp(((p[0]-a[0])*ax+(p[1]-a[1])*ay+(p[2]-a[2])*az)/l2,0,1);
    return hyp(p[0]-a[0]-ax*t,p[1]-a[1]-ay*t,p[2]-a[2]-az*t);
  }
  /* amostragem adaptativa pelo erro de curvatura (flecha); devolve [[x,y,z]...] incluindo as pontas */
  function sampleCurve(curve,o){
    const tol=o.tol,maxStep=o.maxStep,minStep=o.minStep,out=[];
    const rec=(k,u0,p0,u1,p1,depth)=>{
      const chord=dist3(p0,p1);
      if(depth<18&&chord>minStep){
        const um=(u0+u1)/2,pm=curve.at(k,um);
        let dev=distToChord(pm,p0,p1);
        if(dev<=tol){dev=Math.max(dev,distToChord(curve.at(k,u0+(u1-u0)*.25),p0,p1),distToChord(curve.at(k,u0+(u1-u0)*.75),p0,p1));}
        if(dev>tol||chord>maxStep){rec(k,u0,p0,um,pm,depth+1);out.push(pm);rec(k,um,pm,u1,p1,depth+1);}
      }
    };
    let prev=curve.at(0,0);out.push(prev);
    for(let k=0;k<curve.segs;k++){
      const p1=curve.at(k,1);
      rec(k,0,prev,1,p1,0);out.push(p1);prev=p1;
    }
    return out;
  }
  /* Douglas–Peucker 3D iterativo (decima os pontos densos do jogo antes do Catmull-Rom) */
  function simplify(pts,tol){
    const n=pts.length;if(n<3)return pts.slice();
    const keep=new Uint8Array(n);keep[0]=keep[n-1]=1;
    const st=[[0,n-1]];
    while(st.length){
      const [a,b]=st.pop();let md=-1,mi=-1;
      for(let i=a+1;i<b;i++){const d=distToChord(pts[i],pts[a],pts[b]);if(d>md){md=d;mi=i;}}
      if(md>tol){keep[mi]=1;st.push([a,mi],[mi,b]);}
    }
    return pts.filter((_,i)=>keep[i]);
  }
  /* preenche tangente, frame (N horizontal; PT de reserva), curvatura e twist a partir de x,y,z,s */
  function frames(R){
    const n=R.n,A=()=>new Array(n).fill(0);
    for(const k of ['tx','ty','tz','nx','ny','nz','ux','uy','uz','kappa','twist','ptx','pty','ptz'])R[k]=A();
    const nb=(i)=>R.closed?[i===0?n-2:i-1,i===n-1?1:i+1]:[Math.max(0,i-1),Math.min(n-1,i+1)];
    for(let i=0;i<n;i++){
      const [a,b]=nb(i),dx=R.x[b]-R.x[a],dy=R.y[b]-R.y[a],dz=R.z[b]-R.z[a],l=hyp(dx,dy,dz)||1;
      R.tx[i]=dx/l;R.ty[i]=dy/l;R.tz[i]=dz/l;
    }
    /* parallel transport (reflexão dupla de Wang et al. 2008) */
    let rx,ry,rz;
    {const hz=hyp(R.tx[0],R.tz[0]);if(hz>.2){rx=R.tz[0]/hz;ry=0;rz=-R.tx[0]/hz;}else{rx=1;ry=0;rz=0;const d=rx*R.tx[0];rx-=d*R.tx[0];ry-=d*R.ty[0];rz-=d*R.tz[0];const l=hyp(rx,ry,rz)||1;rx/=l;ry/=l;rz/=l;}}
    R.ptx[0]=rx;R.pty[0]=ry;R.ptz[0]=rz;
    for(let i=0;i<n-1;i++){
      const vx=R.x[i+1]-R.x[i],vy=R.y[i+1]-R.y[i],vz=R.z[i+1]-R.z[i],c1=vx*vx+vy*vy+vz*vz||1e-12;
      const d1=2/c1*(vx*rx+vy*ry+vz*rz),rLx=rx-d1*vx,rLy=ry-d1*vy,rLz=rz-d1*vz;
      const d2=2/c1*(vx*R.tx[i]+vy*R.ty[i]+vz*R.tz[i]),tLx=R.tx[i]-d2*vx,tLy=R.ty[i]-d2*vy,tLz=R.tz[i]-d2*vz;
      const v2x=R.tx[i+1]-tLx,v2y=R.ty[i+1]-tLy,v2z=R.tz[i+1]-tLz,c2=v2x*v2x+v2y*v2y+v2z*v2z;
      if(c2>1e-14){const d3=2/c2*(v2x*rLx+v2y*rLy+v2z*rLz);rx=rLx-d3*v2x;ry=rLy-d3*v2y;rz=rLz-d3*v2z;}else{rx=rLx;ry=rLy;rz=rLz;}
      const l=hyp(rx,ry,rz)||1;rx/=l;ry/=l;rz/=l;
      R.ptx[i+1]=rx;R.pty[i+1]=ry;R.ptz[i+1]=rz;
    }
    for(let i=0;i<n;i++){
      const hz=hyp(R.tx[i],R.tz[i]);
      let nx,ny,nz;
      if(hz>.2){nx=R.tz[i]/hz;ny=0;nz=-R.tx[i]/hz;}else{nx=R.ptx[i];ny=R.pty[i];nz=R.ptz[i];}
      R.nx[i]=nx;R.ny[i]=ny;R.nz[i]=nz;
      R.ux[i]=R.ty[i]*nz-R.tz[i]*ny;R.uy[i]=R.tz[i]*nx-R.tx[i]*nz;R.uz[i]=R.tx[i]*ny-R.ty[i]*nx;
      const sx=R.ptx[i],sy=R.pty[i],sz=R.ptz[i],cx=sy*nz-sz*ny,cy=sz*nx-sx*nz,cz=sx*ny-sy*nx;
      R.twist[i]=Math.atan2(cx*R.tx[i]+cy*R.ty[i]+cz*R.tz[i],sx*nx+sy*ny+sz*nz);
    }
    /* curvatura horizontal (esquerda +): κ = -Δθ/ds */
    const th=[],ds=[];
    for(let i=0;i<n-1;i++){th.push(Math.atan2(R.z[i+1]-R.z[i],R.x[i+1]-R.x[i]));ds.push(hyp(R.x[i+1]-R.x[i],R.z[i+1]-R.z[i]));}
    for(let i=0;i<n;i++){
      let a=i-1,b=i;
      if(i===0||i===n-1){if(!R.closed){R.kappa[i]=0;continue;}a=n-2;b=0;}
      R.kappa[i]=-wrapPi(th[b]-th[a])/(((ds[a]+ds[b])/2)||1e-6);
    }
  }
  function makeRef(pts,closed,tpl){
    const n=pts.length,R={n,closed:!!closed,s:new Array(n),x:new Array(n),y:new Array(n),z:new Array(n),e:new Array(n).fill(0)};
    let s=0;
    for(let i=0;i<n;i++){
      if(i)s+=hyp(pts[i][0]-pts[i-1][0],pts[i][2]-pts[i-1][2]);
      R.s[i]=r4(s);R.x[i]=r4(pts[i][0]);R.y[i]=r4(pts[i][1]);R.z[i]=r4(pts[i][2]);
    }
    frames(R);
    if(tpl)superelevation(R,tpl);
    return R;
  }
  /* superelevação contínua: e ∝ κ·Rref até emax, suavizada (janela triangular de 24 m) e levada a 0 nas pontas */
  function superelevation(R,t,keepEnds){
    const n=R.n,L=R.s[n-1];
    if(!(t.emax>0)){R.e.fill(0);return;}
    const raw=R.kappa.map(k=>t.emax*clamp(k*t.Rref,-1,1)),W=12;
    for(let i=0;i<n;i++){
      let a=0,w=0;
      for(let j=i;j>=0&&R.s[i]-R.s[j]<=W;j--){const q=1-(R.s[i]-R.s[j])/W;a+=raw[j]*q;w+=q;}
      for(let j=i+1;j<n&&R.s[j]-R.s[i]<=W;j++){const q=1-(R.s[j]-R.s[i])/W;a+=raw[j]*q;w+=q;}
      const tap=R.closed||keepEnds?1:smooth01(Math.min(R.s[i],L-R.s[i])/12);
      R.e[i]=r4(w>0?a/w*tap:0);
    }
  }
  function seek(R,s){
    const n=R.n;let a=0,b=n-1;
    if(s<=R.s[0])return [0,0];
    if(s>=R.s[n-1])return [n-2,1];
    while(b-a>1){const m=(a+b)>>1;if(R.s[m]<=s)a=m;else b=m;}
    return [a,(s-R.s[a])/Math.max(1e-9,R.s[b]-R.s[a])];
  }
  function at(road,s,o){
    const R=road.referenceSpline,[i,t]=seek(R,s),j=Math.min(i+1,R.n-1),f=k=>lerp(R[k][i],R[k][j],t);
    let nx=f('nx'),ny=f('ny'),nz=f('nz');const nl=hyp(nx,ny,nz)||1;nx/=nl;ny/=nl;nz/=nl;
    let tx=f('tx'),ty=f('ty'),tz=f('tz');const tl=hyp(tx,ty,tz)||1;tx/=tl;ty/=tl;tz/=tl;
    const r=o||{};
    r.i=i;r.t=t;r.s=clamp(s,0,R.s[R.n-1]);r.x=f('x');r.y=f('y');r.z=f('z');r.tx=tx;r.ty=ty;r.tz=tz;r.nx=nx;r.ny=ny;r.nz=nz;
    r.ux=ty*nz-tz*ny;r.uy=tz*nx-tx*nz;r.uz=tx*ny-ty*nx;r.kappa=f('kappa');r.e=f('e');
    return r;
  }
  /* V(s,u) = C + N·u + U·perfil(s,u) */
  function vertex(road,s,u){
    const p=at(road,s),z=profileZ(road.crossSection.template,p.e,u);
    return {x:p.x+p.nx*u+p.ux*z,y:p.y+p.ny*u+p.uy*z,z:p.z+p.nz*u+p.uz*z};
  }

  /* ===================== geometria 2D: interseção, polígonos, ear clipping ===================== */
  function segInter(ax,az,bx,bz,cx,cz,dx,dz){
    const rx=bx-ax,rz=bz-az,sx=dx-cx,sz=dz-cz,den=cross2(rx,rz,sx,sz);
    if(abs(den)<1e-12)return null;
    const qx=cx-ax,qz=cz-az,t=cross2(qx,qz,sx,sz)/den,u=cross2(qx,qz,rx,rz)/den;
    if(t<0||t>1||u<0||u>1)return null;
    return [t,u];
  }
  function polyArea(p){let a=0;for(let i=0;i<p.length;i++){const q=p[(i+1)%p.length];a+=p[i][0]*q[1]-q[0]*p[i][1];}return a/2;}
  function polySimple(p){
    const n=p.length;if(n<3)return false;
    for(let i=0;i<n;i++){
      const a=p[i],b=p[(i+1)%n];
      if(hyp(a[0]-b[0],a[1]-b[1])<1e-9)return false;
      for(let j=i+1;j<n;j++){
        if(j===i||(j+1)%n===i||(i+1)%n===j)continue;
        const c=p[j],d=p[(j+1)%n],h=segInter(a[0],a[1],b[0],b[1],c[0],c[1],d[0],d[1]);
        if(h)return false;
      }
    }
    return true;
  }
  function inPoly(x,z,p){
    let c=false;
    for(let i=0,j=p.length-1;i<p.length;j=i++){
      if((p[i][1]>z)!==(p[j][1]>z)&&x<(p[j][0]-p[i][0])*(z-p[i][1])/(p[j][1]-p[i][1])+p[i][0])c=!c;
    }
    return c;
  }
  /* triangulação por ear clipping (entrada simples; saída anti-horária no sentido math (x,z) com área positiva) */
  function earClip(poly){
    const n=poly.length;if(n<3)return {tris:[],ok:false};
    const idx=[];for(let i=0;i<n;i++)idx.push(i);
    if(polyArea(poly)<0)idx.reverse();
    const tris=[];let guard=n*n+10,ok=true;
    const ccw=(a,b,c)=>cross2(poly[b][0]-poly[a][0],poly[b][1]-poly[a][1],poly[c][0]-poly[a][0],poly[c][1]-poly[a][1]);
    const inTri=(p,a,b,c)=>{
      const d1=ccw(a,b,p),d2=ccw(b,c,p),d3=ccw(c,a,p);
      return d1>1e-12&&d2>1e-12&&d3>1e-12;
    };
    const idxPt=(p,a,b,c)=>{const q=poly[p];return inTri(p,a,b,c)&&!((q[0]===poly[a][0]&&q[1]===poly[a][1])||(q[0]===poly[b][0]&&q[1]===poly[b][1])||(q[0]===poly[c][0]&&q[1]===poly[c][1]));};
    while(idx.length>3&&guard-->0){
      let cut=-1;
      for(let k=0;k<idx.length;k++){
        const a=idx[(k+idx.length-1)%idx.length],b=idx[k],c=idx[(k+1)%idx.length];
        if(ccw(a,b,c)<=1e-12)continue;
        let bad=false;
        for(const p of idx){if(p===a||p===b||p===c)continue;if(idxPt(p,a,b,c)){bad=true;break;}}
        if(!bad){cut=k;break;}
      }
      if(cut<0){
        /* sem orelha (colinear/degenerado): remove o vértice de menor área e marca */
        ok=false;let best=0,bv=1e30;
        for(let k=0;k<idx.length;k++){const a=idx[(k+idx.length-1)%idx.length],b=idx[k],c=idx[(k+1)%idx.length],v=abs(ccw(a,b,c));if(v<bv){bv=v;best=k;}}
        idx.splice(best,1);continue;
      }
      const a=idx[(cut+idx.length-1)%idx.length],b=idx[cut],c=idx[(cut+1)%idx.length];
      tris.push([a,b,c]);idx.splice(cut,1);
    }
    if(idx.length===3&&ccw(idx[0],idx[1],idx[2])>1e-12)tris.push([idx[0],idx[1],idx[2]]);else if(idx.length===3&&abs(ccw(idx[0],idx[1],idx[2]))>1e-12){ok=false;}
    return {tris,ok};
  }
  function polyline2Simple(pts){return polySimple(pts.map(p=>[p[0],p[1]]));}

  /* ===================== construção das vias ===================== */
  function resolveVias(vias){
    /* resolve pontos com encaixe {id,fracao} (ponto sobre outra via): usa a spline da via referenciada */
    const byId=new Map(),cache=new Map();
    for(const v of vias||[])if(v&&v.id!==undefined)byId.set(String(v.id),v);
    const resolving=new Set();
    const pts=id=>{
      if(cache.has(id))return cache.get(id);
      const v=byId.get(id);if(!v||resolving.has(id))return null;
      resolving.add(id);
      const out=[];
      for(const p of v.pontos||[]){
        const enc=p&&p[3];
        if(enc&&enc.id!==undefined&&fin(enc.fracao)){
          const ref=pts(String(enc.id));
          if(ref&&ref.length>=2){
            const curve=makeCurve(ref.map(q=>[q[0],q[2]||0,q[1]]),false),sm=sampleCurve(curve,{tol:.1,maxStep:20,minStep:.5});
            let L=0;const cs=[0];for(let i=1;i<sm.length;i++){L+=hyp(sm[i][0]-sm[i-1][0],sm[i][2]-sm[i-1][2]);cs.push(L);}
            const want=clamp(enc.fracao,0,1)*L;let i=1;while(i<cs.length-1&&cs[i]<want)i++;
            const t=(want-cs[i-1])/Math.max(1e-9,cs[i]-cs[i-1]);
            out.push([lerp(sm[i-1][0],sm[i][0],t),lerp(sm[i-1][2],sm[i][2],t),lerp(sm[i-1][1],sm[i][1],t)]);continue;
          }
        }
        out.push(p&&p.slice?p.slice(0,3):p);
      }
      resolving.delete(id);cache.set(id,out);return out;
    };
    return (vias||[]).map(v=>v&&v.id!==undefined?Object.assign({},v,{pontos:pts(String(v.id))||v.pontos}):v);
  }
  function makeRoad(v,o,W){
    const id=String(v.id),tpl=templateFor(v);
    let raw;
    if(Array.isArray(v.samples)&&v.samples.length>=2)raw=v.samples.map(p=>Array.isArray(p)?[+p[0],+p[1],+p[2]]:[+p.x,+p.y,+p.z]);
    else raw=(Array.isArray(v.pontos)?v.pontos:[]).map(p=>{
      if(!Array.isArray(p)||!fin(p[0])||!fin(p[1]))return null;
      const y=fin(p[2])?p[2]:(o.terrainHeight?o.terrainHeight(p[0],p[1]):0);
      return [+p[0],+y,+p[1]];
    }).filter(Boolean);
    if(raw.some(p=>!fin(p[0])||!fin(p[1])||!fin(p[2]))){W.push({severity:'error',road:id,s:0,msg:'ponto de controle com valor inválido (NaN/Infinity)'});return null;}
    const pts=[];for(const p of raw)if(!pts.length||hyp(p[0]-pts[pts.length-1][0],p[2]-pts[pts.length-1][2])>=.05)pts.push(p);
    if(pts.length<2){W.push({severity:'error',road:id,s:0,msg:'via com menos de 2 pontos distintos'});return null;}
    const closed=v.fechada===true&&pts.length>=3;
    if(closed&&hyp(pts[0][0]-pts[pts.length-1][0],pts[0][2]-pts[pts.length-1][2])<.05)pts.pop();
    const exact=v.samples&&o.keepSamples;
    const ctrl=v.samples&&!exact?simplify(pts,o.simplifyTol):pts;
    const sm=exact?ctrl.slice():sampleCurve(makeCurve(ctrl,closed),o);
    if(closed&&dist3(sm[0],sm[sm.length-1])>1e-6)sm.push(sm[0].slice());
    const ref=makeRef(sm,closed,tpl);
    const road={id,name:v.name||id,kind:v.tipo||tpl.kind,nodes:ctrl.map((p,k)=>({id:id+':n'+k,x:r4(p[0]),y:r4(p[1]),z:r4(p[2])})),referenceSpline:ref,length:ref.s[ref.n-1],
      elevationProfile:null,crossSection:{templateId:tpl.id,template:tpl},materialId:tpl.surface,laneIds:[],predecessor:null,successor:null,junctionId:null,
      structures:Array.isArray(v.estruturas)?v.estruturas.filter(q=>q&&(q.kind==='bridge'||q.kind==='tunnel')&&fin(q.s0)&&fin(q.s1)).map(q=>({kind:q.kind,s0:q.s0,s1:q.s1,auto:false})):[],
      oneWay:v.mao_unica===true||v.oneWay===true,closed,parent:null};
    road.elevationProfile=ref.s.map((s,i)=>[s,ref.y[i]]);
    return road;
  }
  function sliceRoad(P,s0,s1,id){
    const R=P.referenceSpline,pts=[],es=[];
    const a=at(P,s0),b=at(P,s1);
    pts.push([a.x,a.y,a.z]);es.push(a.e);
    for(let i=0;i<R.n;i++)if(R.s[i]>s0+1e-6&&R.s[i]<s1-1e-6){pts.push([R.x[i],R.y[i],R.z[i]]);es.push(R.e[i]);}
    pts.push([b.x,b.y,b.z]);es.push(b.e);
    const ref=makeRef(pts,false,null);
    ref.e=es.map(r4);
    const road=Object.assign({},P,{id,nodes:[{id:id+':n0',x:ref.x[0],y:ref.y[0],z:ref.z[0]},{id:id+':n1',x:ref.x[ref.n-1],y:ref.y[ref.n-1],z:ref.z[ref.n-1]}],
      referenceSpline:ref,length:ref.s[ref.n-1],laneIds:[],predecessor:null,successor:null,junctionId:null,closed:false,parent:P.id,s0:r4(s0),s1:r4(s1),
      structures:P.structures.filter(q=>q.s1>s0&&q.s0<s1).map(q=>({kind:q.kind,s0:Math.max(0,q.s0-s0),s1:Math.min(s1,q.s1)-s0,auto:q.auto}))});
    road.elevationProfile=ref.s.map((s,i)=>[s,ref.y[i]]);
    return road;
  }
  function nearestOn(road,x,z){
    const R=road.referenceSpline;let best={d:1e30,s:0,i:0,t:0};
    for(let i=0;i<R.n-1;i++){
      const ax=R.x[i],az=R.z[i],dx=R.x[i+1]-ax,dz=R.z[i+1]-az,l2=dx*dx+dz*dz;
      const t=l2>1e-12?clamp(((x-ax)*dx+(z-az)*dz)/l2,0,1):0,d=hyp(x-ax-dx*t,z-az-dz*t);
      if(d<best.d)best={d,s:lerp(R.s[i],R.s[i+1],t),i,t};
    }
    return best;
  }

  /* ===================== cruzamentos ===================== */
  function detectEvents(roads,o){
    const ev=[],grid=new Map(),cell=o.cell,seen=new Set();
    roads.forEach((r,ri)=>{
      const R=r.referenceSpline;
      for(let i=0;i<R.n-1;i++){
        const x0=Math.floor(Math.min(R.x[i],R.x[i+1])/cell),x1=Math.floor(Math.max(R.x[i],R.x[i+1])/cell),z0=Math.floor(Math.min(R.z[i],R.z[i+1])/cell),z1=Math.floor(Math.max(R.z[i],R.z[i+1])/cell);
        for(let cx=x0;cx<=x1;cx++)for(let cz=z0;cz<=z1;cz++){const k=cx+','+cz;let l=grid.get(k);if(!l)grid.set(k,l=[]);l.push(ri,i);}
      }
    });
    for(const l of grid.values()){
      for(let a=0;a<l.length;a+=2)for(let b=a+2;b<l.length;b+=2){
        let ra=l[a],ia=l[a+1],rb=l[b],ib=l[b+1];
        if(ra===rb)continue;
        if(ra>rb){[ra,rb]=[rb,ra];[ia,ib]=[ib,ia];}
        const key=ra+'_'+ia+'_'+rb+'_'+ib;if(seen.has(key))continue;seen.add(key);
        const A=roads[ra].referenceSpline,B=roads[rb].referenceSpline;
        const h=segInter(A.x[ia],A.z[ia],A.x[ia+1],A.z[ia+1],B.x[ib],B.z[ib],B.x[ib+1],B.z[ib+1]);
        if(h&&abs(lerp(A.y[ia],A.y[ia+1],h[0])-lerp(B.y[ib],B.y[ib+1],h[1]))<=o.maxJunctionHeight)ev.push({type:'cross',a:ra,b:rb,x:lerp(A.x[ia],A.x[ia+1],h[0]),z:lerp(A.z[ia],A.z[ia+1],h[0]),sa:lerp(A.s[ia],A.s[ia+1],h[0]),sb:lerp(B.s[ib],B.s[ib+1],h[1]),
          r:1.2*Math.max(roads[ra].crossSection.template.outerHalf,roads[rb].crossSection.template.outerHalf)+2});
      }
    }
    /* pontas que tocam a pista de outra via (T) ou outra ponta (continuação / Y) */
    roads.forEach((A,ia)=>{
      if(A.closed)return;
      const R=A.referenceSpline;
      for(const end of ['start','end']){
        const px=end==='start'?R.x[0]:R.x[R.n-1],pz=end==='start'?R.z[0]:R.z[R.n-1];
        roads.forEach((B,ib)=>{
          if(ib===ia)return;
          const nr=nearestOn(B,px,pz),tol=Math.max(.75,B.crossSection.template.outerHalf);
          const ay=R.y[end==='start'?0:R.n-1],by=at(B,nr.s).y;
          if(nr.d>tol||abs(ay-by)>o.maxJunctionHeight)return;
          const key='t'+ia+end+'_'+ib;
          ev.push({type:'touch',a:ia,end,b:ib,x:lerp(B.referenceSpline.x[nr.i],B.referenceSpline.x[nr.i+1],nr.t),z:lerp(B.referenceSpline.z[nr.i],B.referenceSpline.z[nr.i+1],nr.t),
            sa:end==='start'?0:A.length,sb:nr.s,d:nr.d,r:1.2*Math.max(A.crossSection.template.outerHalf,B.crossSection.template.outerHalf)+2,key});
        });
      }
    });
    return ev;
  }
  function encontrosDeNivel(vias){
    const o={...DEF,keepSamples:true,maxJunctionHeight:Infinity};
    const viasValidas=vias.map(v=>makeRoad(v,o,[])).filter(Boolean);
    return clusterEvents(detectEvents(viasValidas,o)).map(c=>c.roads.map(i=>{
      const via=viasValidas[i],s=nearestOn(via,c.x,c.z).s;
      return {id:via.id,s};
    }));
  }
  function clusterEvents(ev){
    const par=ev.map((_,i)=>i),f=i=>{while(par[i]!==i){par[i]=par[par[i]];i=par[i];}return i;};
    for(let i=0;i<ev.length;i++)for(let j=i+1;j<ev.length;j++){
      if(hyp(ev[i].x-ev[j].x,ev[i].z-ev[j].z)<=Math.max(ev[i].r,ev[j].r))par[f(i)]=f(j);
    }
    const m=new Map();
    ev.forEach((e,i)=>{const k=f(i);let c=m.get(k);if(!c)m.set(k,c={ev:[]});c.ev.push(e);});
    return [...m.values()].map(c=>{
      let x=0,z=0;for(const e of c.ev){x+=e.x;z+=e.z;}
      c.x=x/c.ev.length;c.z=z/c.ev.length;
      c.roads=[...new Set(c.ev.flatMap(e=>[e.a,e.b]))].sort((a,b)=>a-b);
      return c;
    });
  }
  function makeArms(cl,roads,o){
    const arms=[];
    for(const ri of cl.roads){
      const road=roads[ri],R=road.referenceSpline,t=road.crossSection.template,nr=nearestOn(road,cl.x,cl.z),sc=nr.s,L=road.length;
      const p=at(road,sc),hz=hyp(p.tx,p.tz)||1,dx=p.tx/hz,dz=p.tz/hz,stubMin=2+t.edge;
      const margem=Math.min(stubMin,L*.25);
      const hasAfter=road.closed||L-sc>margem,hasBefore=road.closed||sc>margem;
      if(hasAfter)arms.push({road:ri,dir:+1,sc,dx,dz,half:t.edge,outer:t.outerHalf,rank:t.rank,tail:!hasBefore});
      if(hasBefore)arms.push({road:ri,dir:-1,sc,dx:-dx,dz:-dz,half:t.edge,outer:t.outerHalf,rank:t.rank,tail:!hasAfter});
    }
    for(const a of arms)a.ang=Math.atan2(a.dz,a.dx);
    arms.sort((a,b)=>a.ang-b.ang||a.road-b.road);
    return arms;
  }
  function cornerGeom(phi,wi,wj,rho,shrink,tcap){
    if(abs(phi-PI)<.035)return {kind:'straight',a:0,b:0,t:0,phi};
    const sn=Math.sin(phi),cs=Math.cos(phi),a=(wj+wi*cs)/sn,b=(wi+wj*cs)/sn;
    if(phi>PI){
      if(abs(a)>6*(wi+wj)||abs(b)>6*(wi+wj))return {kind:'straight',a:0,b:0,t:0,phi};
      return {kind:'miter',a,b,t:0,phi};
    }
    /* ângulo agudo (< 60°, X/Y oblíquo; os cantos do mapa real são >= 66° e não mudam): o ponto de tangência do arredondamento anda r/tan(φ/2) além do canto e o remendo virava uma mancha enorme; o recuo é limitado a ~1,6 meia-largura */
    if(phi<PI/3)tcap=Math.min(tcap,Math.max(6,1.6*Math.max(wi,wj)));
    let rr=Math.max(.3,rho-shrink),t=rr/Math.tan(phi/2);
    if(t>tcap){rr=tcap*Math.tan(phi/2);t=tcap;}
    return {kind:'fillet',a,b,t,rho:rr,phi};
  }
  function computeCorners(arms,key,rho,shrink){
    const n=arms.length,out=[];
    for(let i=0;i<n;i++){
      const j=(i+1)%n;let phi=arms[j].ang-arms[i].ang;if(phi<=1e-6)phi+=TAU;
      out.push(cornerGeom(phi,arms[i][key],arms[j][key],rho,shrink,30));
    }
    return out;
  }
  function buildOutline(P,arms,key,corners,r,tol){
    const pts=[],n=arms.length;
    const push=(x,z,cut)=>{const L=pts[pts.length-1];if(L&&hyp(L.x-x,L.z-z)<1e-6){if(cut)L.cut=true;return;}pts.push({x,z,cut:!!cut});};
    const posL=i=>{const c=corners[i];return c.kind==='fillet'?c.a+c.t:c.kind==='miter'?c.a:0;};
    const posR=j=>{const c=corners[(j+n-1)%n];return c.kind==='fillet'?c.b+c.t:c.kind==='miter'?c.b:0;};
    for(let i=0;i<n;i++){
      const A=arms[i],w=A[key],nx=-A.dz,nz=A.dx;
      push(P.x+r[i]*A.dx-w*nx,P.z+r[i]*A.dz-w*nz,true);
      push(P.x+r[i]*A.dx+w*nx,P.z+r[i]*A.dz+w*nz,false);
      const c=corners[i],j=(i+1)%n,B=arms[j],wj=B[key],mx=B.dz,mz=-B.dx;
      const lx=P.x+posL(i)*A.dx+w*nx,lz=P.z+posL(i)*A.dz+w*nz;
      if(c.kind==='miter'){push(lx,lz,false);continue;}
      push(lx,lz,false);
      if(c.kind==='fillet'){
        const ox=lx+c.rho*nx,oz=lz+c.rho*nz,th0=Math.atan2(-nz,-nx),sweep=PI-c.phi,m=Math.max(2,Math.ceil(sweep/(2*Math.acos(clamp(1-tol/c.rho,-1,1))||.3)));
        for(let k=1;k<m;k++){const a=th0-k*sweep/m;push(ox+c.rho*Math.cos(a),oz+c.rho*Math.sin(a),false);}
      }
      push(P.x+posR(j)*B.dx+wj*mx,P.z+posR(j)*B.dz+wj*mz,false);
    }
    return pts;
  }
  function fitPlane(pts,cx,cz){
    /* y = y0 + gx(x-cx) + gz(z-cz) por mínimos quadrados; degenera para plano constante/rampa */
    const n=pts.length;let sx=0,sz=0,sy=0,sxx=0,szz=0,sxz=0,sxy=0,szy=0;
    for(const p of pts){const x=p[0]-cx,z=p[1]-cz,y=p[2];sx+=x;sz+=z;sy+=y;sxx+=x*x;szz+=z*z;sxz+=x*z;sxy+=x*y;szy+=z*y;}
    const M=[[n,sx,sz,sy],[sx,sxx,sxz,sxy],[sz,sxz,szz,szy]];
    for(let c=0;c<3;c++){
      let p=c;for(let r=c+1;r<3;r++)if(abs(M[r][c])>abs(M[p][c]))p=r;
      if(abs(M[p][c])<1e-9)return {y0:sy/n,gx:0,gz:0,cx,cz};
      [M[c],M[p]]=[M[p],M[c]];
      for(let r=0;r<3;r++)if(r!==c){const f=M[r][c]/M[c][c];for(let k=c;k<4;k++)M[r][k]-=f*M[c][k];}
    }
    const y0=M[0][3]/M[0][0],gx=clamp(M[1][3]/M[1][1],-.25,.25),gz=clamp(M[2][3]/M[2][2],-.25,.25);
    return {y0,gx,gz,cx,cz};
  }
  function buildJunction(cl,arms,roads,o){
    const P={x:cl.x,z:cl.z},n=arms.length,maxEdge=Math.max(...arms.map(a=>a.half)),maxOuter=Math.max(...arms.map(a=>a.outer));
    const rho0=o.filletRadius>0?o.filletRadius:clamp(1.2*maxEdge+2,4,14);
    const cabe=r=>r.every((m,i)=>m<=(arms[i].limiteCorte??Infinity));
    if(n===2&&abs(abs(arms[0].ang-arms[1].ang)-PI)<PI/6){
      const r=arms.map(a=>Math.min(Math.max(3,maxEdge),(a.dir>0?roads[a.road].length-a.sc:a.sc)*.75,a.limiteCorte??Infinity));
      const outline=key=>arms.flatMap((a,i)=>[-1,1].map(side=>({
        x:P.x+r[i]*a.dx-side*a[key]*a.dz,z:P.z+r[i]*a.dz+side*a[key]*a.dx,cut:side<0
      })));
      const pave=outline('half'),outer=outline('outer');
      const pp=pave.map(p=>[p.x,p.z]),op=outer.map(p=>[p.x,p.z]);
      if(polyArea(pp)>0&&polySimple(pp)&&polyArea(op)>0&&polySimple(op))
        return {r,pave,outer,valid:true,rho:0,cp:arms.map(()=>({kind:'straight',phi:PI}))};
    }
    let res=null;
    for(const f of [1,.6,.35,.15,.02]){
      const rho=rho0*f,shrink=(maxOuter-maxEdge);
      const cp=computeCorners(arms,'half',rho,0),co=computeCorners(arms,'outer',rho,shrink);
      const r=arms.map((a,i)=>{
        let m=2.5;
        for(const [c,idx] of [[cp[i],i],[co[i],i]]){if(c.kind==='fillet')m=Math.max(m,c.a+c.t);else if(c.kind==='miter')m=Math.max(m,c.a);}
        const pv=(i+n-1)%n;for(const c of [cp[pv],co[pv]]){if(c.kind==='fillet')m=Math.max(m,c.b+c.t);else if(c.kind==='miter')m=Math.max(m,c.b);}
        return m+.6;
      });
      const pave=buildOutline(P,arms,'half',cp,r,.04),outer=buildOutline(P,arms,'outer',co,r,.04);
      const pp=pave.map(p=>[p.x,p.z]),op=outer.map(p=>[p.x,p.z]);
      const okp=pp.length>=3&&polyArea(pp)>0&&polySimple(pp),oko=op.length>=3&&polyArea(op)>0&&polySimple(op);
      res={rho,rho0,scale:f,cp,co,r,pave,outer,valid:okp&&oko,validPave:okp,validOuter:oko};
      if(okp&&oko&&cabe(r))return res;
    }
    return res;
  }

  /* ===================== lanes ===================== */
  function mkLane(road,id,kind,dir,idx,u,w,speed,extra){
    const L=road.length;
    const lane=Object.assign({id,roadId:road.id,kind,direction:dir,laneIndex:idx,widthProfile:[[0,r4(w)],[r4(L),r4(w)]],offsetProfile:[[0,r4(u)],[r4(L),r4(u)]],speedLimitMps:r4(speed),
      nextLaneIds:[],prevLaneIds:[],allowedTurns:[],signalGroup:null,yieldTo:[],priority:0,length:r4(L),junctionId:road.junctionId||null,neighbors:{left:null,right:null}},extra||{});
    return lane;
  }
  const laneU=(l,s)=>{const p=l.offsetProfile;if(p.length===2){const L=p[1][0]||1;return lerp(p[0][1],p[1][1],clamp(s/L,0,1));}let i=1;while(i<p.length-1&&p[i][0]<s)i++;const a=p[i-1],b=p[i];return lerp(a[1],b[1],clamp((s-a[0])/Math.max(1e-9,b[0]-a[0]),0,1));};
  const laneW=(l,s)=>{const p=l.widthProfile;if(p.length===2){const L=p[1][0]||1;return lerp(p[0][1],p[1][1],clamp(s/L,0,1));}let i=1;while(i<p.length-1&&p[i][0]<s)i++;const a=p[i-1],b=p[i];return lerp(a[1],b[1],clamp((s-a[0])/Math.max(1e-9,b[0]-a[0]),0,1));};
  function makeLanes(net,road){
    const t=road.crossSection.template,lps=t.lanesPerSide,mh=t.medianHalf,add=l=>{net.lanes[l.id]=l;road.laneIds.push(l.id);return l;};
    if(t.kind==='pedestrian'){add(mkLane(road,road.id+':sw',  'sidewalk',0,1,0,t.pedWidth,t.speed));return;}
    const dk=t.kind==='bike'?'bike':'driving';
    const R=[],Lf=[];
    for(let i=1;i<=lps;i++){
      R.push(add(mkLane(road,road.id+':-'+i,dk,+1,i,-(mh+(i-.5)*t.laneW),t.laneW,t.speed)));
      Lf.push(add(mkLane(road,road.id+':+'+i,dk,road.oneWay?+1:-1,i,+(mh+(i-.5)*t.laneW),t.laneW,t.speed)));
    }
    for(const grp of [R,Lf])for(let i=0;i<grp.length;i++){grp[i].neighbors.left=i>0?grp[i-1].id:null;grp[i].neighbors.right=i<grp.length-1?grp[i+1].id:null;}
    if(t.shoulder>0){
      add(mkLane(road,road.id+':shR','shoulder',0,1,-(mh+lps*t.laneW+t.shoulder/2),t.shoulder,0));
      add(mkLane(road,road.id+':shL','shoulder',0,1,+(mh+lps*t.laneW+t.shoulder/2),t.shoulder,0));
    }
    if(t.sidewalk>0){
      add(mkLane(road,road.id+':swR','sidewalk',0,1,-(t.edge+t.curbW+t.sidewalk/2),t.sidewalk,1.4));
      add(mkLane(road,road.id+':swL','sidewalk',0,1,+(t.edge+t.curbW+t.sidewalk/2),t.sidewalk,1.4));
    }
  }
  /* ponta da faixa: posição e direção de marcha */
  function laneEnd(net,lane,which){
    const road=net.roads[lane.roadId],s=which==='start'?0:road.length,p=at(road,s),u=laneU(lane,s),d=lane.direction||1;
    return {x:p.x+p.nx*u,y:p.y+p.ny*u,z:p.z+p.nz*u,tx:p.tx*d,tz:p.tz*d,s};
  }
  const flowsInto=(lane,end)=>(end==='end'&&lane.direction===1)||(end==='start'&&lane.direction===-1);
  const flowsOutOf=(lane,end)=>(end==='start'&&lane.direction===1)||(end==='end'&&lane.direction===-1);
  function link(net,a,b){
    const A=net.lanes[a],B=net.lanes[b];if(!A||!B)return;
    if(!A.nextLaneIds.includes(b))A.nextLaneIds.push(b);
    if(!B.prevLaneIds.includes(a))B.prevLaneIds.push(a);
  }
  function connectorRoad(net,id,pts,tpl,junctionId,kind){
    const ref=makeRef(pts,false,null),road={id,name:id,kind:'conector',nodes:[{id:id+':n0',x:ref.x[0],y:ref.y[0],z:ref.z[0]},{id:id+':n1',x:ref.x[ref.n-1],y:ref.y[ref.n-1],z:ref.z[ref.n-1]}],
      referenceSpline:ref,length:ref.s[ref.n-1],elevationProfile:ref.s.map((s,i)=>[s,ref.y[i]]),crossSection:{templateId:tpl.id,template:tpl},materialId:tpl.surface,laneIds:[],
      predecessor:null,successor:null,junctionId,structures:[],oneWay:true,closed:false,parent:null,connector:kind||'driving'};
    net.roads[id]=road;return road;
  }
  function hermite(p0,t0,p1,t1,step){
    const d=hyp(p1.x-p0.x,p1.z-p0.z),m=Math.max(3,Math.min(60,Math.ceil(d/step)+1)),pts=[];
    for(let k=0;k<=m;k++){
      const u=k/m,h00=2*u*u*u-3*u*u+1,h10=u*u*u-2*u*u+u,h01=-2*u*u*u+3*u*u,h11=u*u*u-u*u;
      pts.push([h00*p0.x+h10*t0[0]*d+h01*p1.x+h11*t1[0]*d,lerp(p0.y,p1.y,u),h00*p0.z+h10*t0[1]*d+h01*p1.z+h11*t1[1]*d]);
    }
    return pts;
  }
  const CONN_TPL=(w)=>{const t=resolveTemplate({base:'ruaLocal',id:'conector',lanesPerSide:1,laneW:w,sidewalk:0,curbH:0,curbW:0,gutterW:0,gutterDepth:0,crown:0});return t;};
  const turnOf=d=>{const a=abs(d);return a>150*PI/180?'uturn':a<=30*PI/180?'straight':d>0?'left':'right';};
  function connectJunction(net,J,o){
    const arms=J.arms.map((a,idx)=>Object.assign(a,{idx})).filter(a=>a.segId&&net.roads[a.segId]);
    /* faixas que entram/saem em cada braço */
    for(const a of arms){
      const seg=net.roads[a.segId];
      a.in=seg.laneIds.map(id=>net.lanes[id]).filter(l=>(l.kind==='driving'||l.kind==='bike')&&flowsInto(l,a.end)).sort((x,y)=>x.laneIndex-y.laneIndex);
      a.out=seg.laneIds.map(id=>net.lanes[id]).filter(l=>(l.kind==='driving'||l.kind==='bike')&&flowsOutOf(l,a.end)).sort((x,y)=>x.laneIndex-y.laneIndex);
    }
    const conns=[];
    for(let i=0;i<arms.length;i++)for(let j=0;j<arms.length;j++){
      if(i===j)continue;
      const A=arms[i],B=arms[j];if(!A.in.length||!B.out.length)continue;
      const vin=[-A.dx,-A.dz],vout=[B.dx,B.dz],delta=-Math.atan2(cross2(vin[0],vin[1],vout[0],vout[1]),vin[0]*vout[0]+vin[1]*vout[1]),turn=turnOf(delta);
      if(turn==='uturn')continue;
      const nin=A.in.length,nout=B.out.length,pairs=[];
      if(turn==='straight'){for(let k=0;k<nin;k++)pairs.push([A.in[k],B.out[Math.min(k,nout-1)]]);}
      else if(turn==='right')pairs.push([A.in[nin-1],B.out[nout-1]]);
      else pairs.push([A.in[0],B.out[0]]);
      for(const [li,lo] of pairs){
        const e0=laneEnd(net,li,A.end),e1=laneEnd(net,lo,B.end),cid=J.id+'/'+li.id+'>'+lo.id;
        const pts=hermite(e0,[e0.tx,e0.tz],e1,[e1.tx,e1.tz],o.hermiteStep);
        const road=connectorRoad(net,cid,pts,CONN_TPL(Math.min(laneW(li,0),laneW(lo,0))),J.id,'driving');
        const chord=hyp(e1.x-e0.x,e1.z-e0.z),Rm=abs(delta)>.09?chord/(2*Math.sin(abs(delta)/2)):1e9;
        const vmax=Math.max(2.8,sqrt(o.speedLatMps2*Rm)),speed=Math.min(li.speedLimitMps,lo.speedLimitMps,turn==='straight'?1e9:vmax);
        const lane=mkLane(road,cid+':1','connector',+1,1,0,Math.min(laneW(li,0),laneW(lo,0)),speed,{junctionId:J.id,from:li.id,to:lo.id,turn,armFrom:A.idx,armTo:B.idx,allowedTurns:[turn]});
        net.lanes[lane.id]=lane;road.laneIds.push(lane.id);
        road.predecessor={type:'road',id:li.roadId,contact:A.end};road.successor={type:'road',id:lo.roadId,contact:B.end};
        link(net,li.id,lane.id);link(net,lane.id,lo.id);
        if(!li.allowedTurns.includes(turn))li.allowedTurns.push(turn);
        lane.priority=A.rank*10+(turn==='straight'?3:turn==='right'?2:1);
        conns.push({lane,road,turn,i,j,pts});
      }
    }
    for(const a of arms)for(const l of a.in)l.allowedTurns.sort();
    /* conflitos: cruzamento de trajetórias e fusão (mesma faixa de destino) */
    J.conflicts=[];
    for(let a=0;a<conns.length;a++)for(let b=a+1;b<conns.length;b++){
      const A=conns[a],B=conns[b];
      if(A.lane.from===B.lane.from)continue;
      let kind=null;
      if(A.lane.to===B.lane.to)kind='merge';
      else{
        const pa=A.road.referenceSpline,pb=B.road.referenceSpline;
        outer:for(let i=0;i<pa.n-1;i++)for(let j=0;j<pb.n-1;j++)
          if(segInter(pa.x[i],pa.z[i],pa.x[i+1],pa.z[i+1],pb.x[j],pb.z[j],pb.x[j+1],pb.z[j+1])){kind='cross';break outer;}
      }
      if(!kind)continue;
      J.conflicts.push([A.lane.id,B.lane.id,kind]);
      const sameGroup=!J.signalized||(A.lane.signalGroup===B.lane.signalGroup);
      if(!sameGroup)continue;
      let yielder=null;
      if(A.lane.priority!==B.lane.priority)yielder=A.lane.priority<B.lane.priority?A:B;
      else{
        /* prioridade igual: dá a vez a quem vem da direita (a direita de quem anda no sentido -d do braço) */
        const aa=arms[A.i],bb=arms[B.i],rightX=aa.dz,rightZ=-aa.dx;   // direita de quem anda com v=-d (frame esquerda+)
        yielder=(bb.dx*rightX+bb.dz*rightZ>0)?A:B;
      }
      const other=yielder===A?B:A;
      if(!yielder.lane.yieldTo.includes(other.lane.id))yielder.lane.yieldTo.push(other.lane.id);
    }
    J.connectorRoadIds=conns.map(c=>c.road.id);J.connectorLaneIds=conns.map(c=>c.lane.id);
    J.turns={};for(const c of conns)J.turns[c.turn]=(J.turns[c.turn]||0)+1;
    /* calçadas: ligam o fim da calçada de um braço ao início da do vizinho pelo canto; travessias cruzam cada braço */
    J.crossings=[];
    if(!o.sidewalkCorners)return;
    const sideLane=(a,sgn)=>{
      const seg=net.roads[a.segId],t=seg.crossSection.template;if(!(t.sidewalk>0))return null;
      const p=at(seg,a.end==='start'?0:seg.length),nx2=-a.dz,nz2=a.dx,dotN=p.nx*nx2+p.nz*nz2;   // lado math-esquerdo do braço (n_i) corresponde a u com sinal dotN
      const u=sgn*Math.sign(dotN||1);return net.lanes[seg.id+(u>0?':swL':':swR')]||null;
    };
    const n=arms.length;
    for(let i=0;i<n;i++){
      const j=(i+1)%n,A=arms[i],B=arms[j],c=J.cornersPave[i];
      const la=sideLane(A,+1),lb=sideLane(B,-1);
      if(!la||!lb||la.id===lb.id)continue;
      const ea=laneEnd(net,la,A.end),eb=laneEnd(net,lb,B.end),cid=J.id+'/pc'+i;
      const pts=hermite(ea,[-A.dx,-A.dz],eb,[B.dx,B.dz],o.hermiteStep);
      const road=connectorRoad(net,cid,pts,CONN_TPL(2),J.id,'sidewalk');
      const lane=mkLane(road,cid+':1','sidewalk',0,1,0,2,1.4,{junctionId:J.id,from:la.id,to:lb.id});
      net.lanes[lane.id]=lane;road.laneIds.push(lane.id);
      link(net,la.id,lane.id);link(net,lane.id,lb.id);link(net,lb.id,lane.id);link(net,lane.id,la.id);
    }
    for(let i=0;i<n;i++){
      const A=arms[i],seg=net.roads[A.segId],t=seg.crossSection.template;
      if(!(t.sidewalk>0)||seg.length<6||t.kind==='highway')continue;
      const sc=A.end==='start'?2:seg.length-2,uo=t.edge+t.curbW+.3;
      const pl=at(seg,sc),a={x:pl.x+pl.nx*uo,z:pl.z+pl.nz*uo},b={x:pl.x-pl.nx*uo,z:pl.z-pl.nz*uo};
      const cid=J.id+'/cw'+i,lL=net.lanes[seg.id+':swL'],lR=net.lanes[seg.id+':swR'];if(!lL||!lR)continue;
      const road=connectorRoad(net,cid,[[a.x,pl.y,a.z],[b.x,pl.y,b.z]],CONN_TPL(3),J.id,'crosswalk');
      const lane=mkLane(road,cid+':1','crosswalk',0,1,0,3,1.4,{junctionId:J.id,from:lL.id,to:lR.id});
      net.lanes[lane.id]=lane;road.laneIds.push(lane.id);
      link(net,lL.id,lane.id);link(net,lane.id,lR.id);link(net,lR.id,lane.id);link(net,lane.id,lL.id);
      J.crossings.push({id:cid,junctionId:J.id,roadId:seg.id,laneId:lane.id,s:r4(sc),a:[r4(a.x),r4(a.z)],b:[r4(b.x),r4(b.z)],widthM:3,signalGroup:null,fromLaneId:lL.id,toLaneId:lR.id,armIndex:A.idx});
    }
  }

  /* ===================== construção da rede ===================== */
  function build(vias,opts){
    const t0=typeof performance!=='undefined'?performance.now():Date.now();
    const o=Object.assign({},DEF,opts||{}),W=[];
    const net={version:VERSION,opts:{tol:o.tol,maxStep:o.maxStep,inletSpacing:o.inletSpacing,filletRadius:o.filletRadius},roads:{},lanes:{},junctions:[],drains:[],warnings:W,
      terrainHeight:typeof o.terrainHeight==='function'?o.terrainHeight:null,stats:{},_idx:null};
    const list=(vias||[]).filter(v=>v&&v.id!==undefined).slice().sort((a,b)=>String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0);
    const seenIds=new Set(),orig=[];
    for(const v of list){
      const id=String(v.id);
      if(seenIds.has(id)){W.push({severity:'error',road:id,s:0,msg:'id de via duplicado'});continue;}
      seenIds.add(id);
      const r=makeRoad(v,o,W);if(r)orig.push(r);
    }
    /* pontes e túneis automáticos (só marcação; o terreno não é projetado sob ponte) */
    if(net.terrainHeight){const so={};for(const k of ['bridgeH','tunnelH','minBridge','minTunnel'])if(fin(o[k]))so[k]=o[k];if(o.bridges2)so.bridges2=true;for(const r of orig)autoStructures(r,net.terrainHeight,so);}
    /* cruzamentos */
    let clusters=clusterEvents(detectEvents(orig,o)).map(c=>({c,arms:makeArms(c,orig,o)}));
    const junctions=[],continuations=[],cuts=new Map(orig.map(r=>[r.id,[]]));
    const jBuilt=[];
    for(const {c,arms} of clusters){
      const [A,B]=arms;
      const a=A&&orig[A.road],b=B&&orig[B.road];
      const simples=arms.length===2&&a.kind===b.kind&&a.materialId!=='terra'&&
        A.half===B.half&&A.outer===B.outer&&abs(abs(A.ang-B.ang)-PI)<.035&&
        hyp(at(a,A.sc).x-at(b,B.sc).x,at(a,A.sc).z-at(b,B.sc).z)<.05;
      if(arms.length<2||simples){
        if(simples)continuations.push({c,arms});
        else W.push({severity:'warning',road:orig[c.roads[0]].id,s:0,msg:'toque de via sem braços suficientes ('+arms.length+')'});
        continue;
      }
      jBuilt.push({c,arms});
    }
    // Divide o espaço entre entroncamentos vizinhos e reserva uma faixa de ligação entre os cortes.
    const portasPorVia=new Map();
    for(const {arms} of jBuilt)for(const a of arms){
      if(!portasPorVia.has(a.road))portasPorVia.set(a.road,[]);
      portasPorVia.get(a.road).push(a);
    }
    for(const [ri,portas] of portasPorVia){
      const rua=orig[ri],estacoes=[...new Set(portas.map(a=>a.sc))].sort((a,b)=>a-b);
      for(const a of portas){
        const i=estacoes.indexOf(a.sc),proxima=estacoes[i+a.dir];
        const volta=a.dir>0?estacoes[0]+rua.length:estacoes.at(-1)-rua.length;
        const vizinha=proxima??(rua.closed&&estacoes.length>1?volta:null);
        if(vizinha!==null)a.limiteCorte=Math.max(.7,(abs(vizinha-a.sc)-o.minSegment-.5)*.5);
        /* via curta: o corte não pode passar do fim da via (senão o braço fica sem trecho e o cruzamento não vira remendo) */
        if(!rua.closed)a.limiteCorte=Math.min(a.limiteCorte??Infinity,Math.max(.7,(a.dir>0?rua.length-a.sc:a.sc)-o.minSegment-.5));
      }
    }
    for(const {c,arms} of jBuilt){
      const b=buildJunction(c,arms,orig,o);
      const ids=[...new Set(arms.map(a=>orig[a.road].id))].sort();
      const id='J|'+ids.join('+')+'@'+Math.round(c.x)+','+Math.round(c.z);
      const closedRing=arms.some(a=>orig[a.road].closed);
      const nOpp=(()=>{let k=0;for(let i=0;i<arms.length;i++)for(let j=i+1;j<arms.length;j++)if(abs(abs(wrapPi(arms[i].ang-arms[j].ang))-PI)<25*PI/180)k++;return k;})();
      const kind=arms.length===2?'transicao':closedRing?'rotatoria':arms.length===3?(nOpp>=1?'T':'Y'):arms.length===4?(nOpp>=2?'X':'multi'):'multi';
      const J={id,kind,x:r4(c.x),z:r4(c.z),y:0,arms:[],pavement:b.pave.map(p=>[r4(p.x),r4(p.z)]),pavementCut:b.pave.map(p=>!!p.cut),outer:b.outer.map(p=>[r4(p.x),r4(p.z)]),polygonValid:b.valid,rho:r4(b.rho),
        triangles:null,outerTriangles:null,plane:null,area:0,connectorRoadIds:[],connectorLaneIds:[],conflicts:[],crossings:[],signalized:false,phases:[],cornersPave:b.cp.map(q=>({kind:q.kind,phi:r4(q.phi||0),rho:r4(q.rho||0)}))};
      J.area=r4(polyArea(J.pavement));
      const ec=earClip(J.pavement);J.triangles=ec.tris;J.triangulationOk=ec.ok;
      J.outerTriangles=earClip(J.outer).tris;
      const hp=[];
      arms.forEach((a,i)=>{
        const road=orig[a.road],rcut=b.r[i],s=a.dir>0?a.sc+rcut:a.sc-rcut;
        const pc=at(road,road.closed?((s%road.length)+road.length)%road.length:clamp(s,0,road.length));
        J.arms.push({tail:!!a.tail,roadId:road.id,dir:a.dir,sCenter:r4(a.sc),cutR:r4(rcut),sCut:r4(s),ang:r4(a.ang),dx:r4(a.dx),dz:r4(a.dz),half:a.half,outer:a.outer,rank:a.rank,segId:null,end:null,y:r4(pc.y)});
        hp.push([pc.x,pc.z,pc.y]);
        if(!J.polygonValid||!J.triangulationOk)return;
        if(a.tail&&!road.closed)cuts.get(road.id).push(a.dir>0?[-1,s]:[s,road.length+1]);
        else cuts.get(road.id).push(a.dir>0?[a.sc,s]:[s,a.sc]);
      });
      hp.push([c.x,c.z,hp.reduce((q,p)=>q+p[2],0)/hp.length]);
      J.plane=fitPlane(hp,c.x,c.z);J.y=r4(J.plane.y0);
      J.plane={y0:r4(J.plane.y0),gx:r4(J.plane.gx),gz:r4(J.plane.gz),cx:r4(c.x),cz:r4(c.z)};
      junctions.push(J);
      J._arms=arms;J._r=b.r;
    }
    /* trechos: complemento dos recortes de cada via */
    const segsOf=new Map(),seams=[];
    for(const r of orig){
      let iv=cuts.get(r.id).slice();
      if(r.closed){const t=[];for(const [a,b] of iv){if(a<0)t.push([a+r.length,r.length],[0,Math.max(0,b)]);else if(b>r.length)t.push([a,r.length],[0,b-r.length]);else t.push([a,b]);}iv=t;}
      iv.sort((a,b)=>a[0]-b[0]);const merged=[];
      for(const q of iv){const L=merged[merged.length-1];if(L&&q[0]<=L[1]+1e-6)L[1]=Math.max(L[1],q[1]);else merged.push(q.slice());}
      if(!merged.length){net.roads[r.id]=r;segsOf.set(r.id,[r]);continue;}
      const out=[];let s=0,k=0;
      const emit=(a,b)=>{if(b-a>=o.minSegment){const id=r.id+'#'+k++;const sr=sliceRoad(r,a,b,id);net.roads[id]=sr;out.push(sr);}else if(b-a>1e-6)W.push({severity:'info',road:r.id,s:r4(a),msg:'trecho de '+r4(b-a)+' m entre cruzamentos descartado'});};
      for(const q of merged){emit(s,Math.max(s,q[0]));s=Math.max(s,q[1]);}
      if(s<r.length-1e-6)emit(s,r.length);
      segsOf.set(r.id,out);
      if(r.closed&&out.length>1&&out[0].s0<.02&&abs(out[out.length-1].s1-r.length)<.02)seams.push([out[out.length-1],out[0]]);
    }
    /* braço -> trecho */
    for(const J of junctions){
      J.arms.forEach(a=>{
        const segs=segsOf.get(a.roadId)||[];
        const Lr=(orig.find(q=>q.id===a.roadId)||{}).length||1,eqS=(x,y)=>abs(x-y)<.02||(abs(abs(x-y)-Lr)<.02&&orig.find(q=>q.id===a.roadId).closed);
        const hit=segs.find(sg=>sg.parent&&(a.dir>0?eqS(sg.s0,a.sCut):eqS(sg.s1,a.sCut)));
        if(hit){a.segId=hit.id;a.end=a.dir>0?'start':'end';const sc=a.dir>0?hit:hit;if(a.dir>0)hit.predecessor={type:'junction',id:J.id};else hit.successor={type:'junction',id:J.id};}
        else W.push({severity:'warning',road:a.roadId,s:a.sCut,msg:'braço do cruzamento '+J.id+' sem trecho de via (cruzamentos muito próximos ou via curta)'});
      });
    }
    /* faixas */
    for(const id of Object.keys(net.roads))makeLanes(net,net.roads[id]);
    /* semáforos: cruzamentos de 4+ braços com via de classe >= 2 */
    for(const J of junctions){
      const maxRank=Math.max(...J.arms.map(a=>a.rank));
      J.signalized=o.signalAll===true||(J.arms.length>=4&&maxRank>=2);
      if(J.signalized){
        const a0=J.arms[0].ang;
        J.arms.forEach(a=>{const d=abs(wrapPi(a.ang-a0));a.phase=(d<PI/4||d>3*PI/4)?'A':'B';});
        J.phases=[{id:J.id+'#A',green:12,yellow:2.4,allRed:1.6},{id:J.id+'#B',green:12,yellow:2.4,allRed:1.6}];
        for(const a of J.arms)if(a.segId)for(const lid of net.roads[a.segId].laneIds){const l=net.lanes[lid];if(l.kind==='driving'&&flowsInto(l,a.end))l.signalGroup=J.id+'#'+a.phase;}
      }
    }
    /* conectores */
    for(const J of junctions){
      const jarms=J.arms.map((a,i)=>Object.assign({},a,{rank:a.rank}));
      const tmp={id:J.id,arms:jarms,signalized:J.signalized,cornersPave:J.cornersPave};
      connectJunction(net,tmp,o);
      J.connectorRoadIds=tmp.connectorRoadIds||[];J.connectorLaneIds=tmp.connectorLaneIds||[];J.conflicts=tmp.conflicts||[];J.turns=tmp.turns||{};J.crossings=tmp.crossings||[];
      for(const cr of J.crossings){
        if(J.signalized){const ar=J.arms[cr.armIndex];cr.signalGroup=J.id+'#'+(ar.phase==='A'?'B':'A');const l=net.lanes[cr.laneId];if(l)l.signalGroup=cr.signalGroup;}
      }
      for(const cid of J.connectorLaneIds){const l=net.lanes[cid];if(J.signalized){const a=J.arms[l.armFrom];if(a)l.signalGroup=J.id+'#'+a.phase;}}
      delete J._arms;delete J._r;
    }
    /* continuações (duas pontas que se encontram): liga pistas e vias sem cruzamento */
    const endSeg=(rid,end)=>{const sg=segsOf.get(rid)||[];if(!sg.length)return null;const q=end==='start'?sg[0]:sg[sg.length-1];return q;};
    const lanesAt=(road,end,into)=>road.laneIds.map(id=>net.lanes[id]).filter(l=>(l.kind==='driving'||l.kind==='bike')&&(into?flowsInto(l,end):flowsOutOf(l,end))).sort((x,y)=>x.laneIndex-y.laneIndex);
    for(const {arms} of continuations){
      const [A,B]=arms;if(A.road===B.road)continue;
      /* braço dir>0: a via segue a partir do ponto (o ponto é o INÍCIO dela); dir<0: o ponto é o FIM */
      const ea=A.dir>0?'start':'end',eb=B.dir>0?'start':'end',ra=endSeg(orig[A.road].id,ea),rb=endSeg(orig[B.road].id,eb);
      if(!ra||!rb)continue;
      const ia=lanesAt(ra,ea,true),oa=lanesAt(ra,ea,false),ib=lanesAt(rb,eb,true),ob=lanesAt(rb,eb,false);
      for(let k=0;k<ia.length;k++)if(ob.length)link(net,ia[k].id,ob[Math.min(k,ob.length-1)].id);
      for(let k=0;k<ib.length;k++)if(oa.length)link(net,ib[k].id,oa[Math.min(k,oa.length-1)].id);
      const set=(road,end,other,oend)=>{const v={type:'road',id:other.id,contact:oend};if(end==='start')road.predecessor=v;else road.successor=v;};
      set(ra,ea,rb,eb);set(rb,eb,ra,ea);
    }
    /* anel fechado: as duas pontas do trecho que cruza a emenda (s=0) seguem ligadas */
    for(const [last,first] of seams){
      const ia=lanesAt(last,'end',true),ob=lanesAt(first,'start',false),ib=lanesAt(first,'start',true),oa=lanesAt(last,'end',false);
      for(let k=0;k<ia.length;k++)if(ob.length)link(net,ia[k].id,ob[Math.min(k,ob.length-1)].id);
      for(let k=0;k<ib.length;k++)if(oa.length)link(net,ib[k].id,oa[Math.min(k,oa.length-1)].id);
      last.successor={type:'road',id:first.id,contact:'start'};first.predecessor={type:'road',id:last.id,contact:'end'};
    }
    net.junctions=junctions;
    /* altura dos cruzamentos e drenagem */
    drainage(net,o);
    /* ids em ordem estável */
    const sortObj=ob=>Object.fromEntries(Object.keys(ob).sort().map(k=>[k,ob[k]]));
    net.roads=sortObj(net.roads);net.lanes=sortObj(net.lanes);
    net.junctions.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    net.stats={roads:Object.keys(net.roads).length,original:orig.length,lanes:Object.keys(net.lanes).length,junctions:junctions.length,drains:net.drains.length,
      ms:(typeof performance!=='undefined'?performance.now():Date.now())-t0};
    cur=net;net._idx=null;
    validate(net);
    return net;
  }

  /* ===================== estruturas, drenagem, cut/fill ===================== */
  /* limiares de ponte/túnel (item 10): via mais de `bridgeH` m ACIMA do terreno = ponte; mais de `tunnelH` (18) m ABAIXO (corte MUITO fundo; abaixo disso é corte aberto com talude 1V:1,5H) = túnel; trecho mínimo em metros.
     structureRuns é a regra ÚNICA: o jogo (terrain.js, ao aplicar o corte/aterro) e o grafo (autoStructures) chamam esta mesma função. */
  const STRUCT={bridgeH:4,tunnelH:18,minBridge:20,minTunnel:40};
  function structureRuns(S,D,o){
    o=Object.assign({},STRUCT,o||{});const out=[];let run=null;
    const flush=i=>{if(run&&S[i]-S[run.i]>=(run.kind==='bridge'?o.minBridge:o.minTunnel))out.push({kind:run.kind,s0:S[run.i],s1:S[i]});run=null;};
    for(let i=0;i<S.length;i++){
      const d=D[i],kind=d>o.bridgeH?'bridge':d<-o.tunnelH?'tunnel':null;
      if(run&&run.kind!==kind)flush(i);
      if(kind&&!run)run={kind,i};
    }
    if(S.length)flush(S.length-1);
    return out;
  }
  /* PONTES (lote 2, passo 5) - regras da pesquisa (docs/pistas-modulares-pesquisa.md, secoes 1.4 e 2.5):
     bridgeRuns: histerese - liga com greide > on m sobre o terreno (6 m; 8 m em rodovia aberta), segue enquanto > off (3 m), vao minimo minSpan (30 m), une trechos a menos de merge (40 m);
       vao molhado > 6,1 m (wet[i] = terreno sob agua) tambem liga ponte. So rua/rodovia: estrada de terra NUNCA vira ponte (quem chama nao a passa por aqui: aterro + bueiro).
     bridgePlan: vao-alvo S por altura (22 m < 6 m; 30 m 6-15 m; 37 m 15-30 m; 50 m >= 30 m), pilares = ceil(L/S)-1 igualmente espacados, viga ~0,052*vao, laje 0,20 m.
     pierSpec: portico de 2 a 4 colunas (D 0,9-1,2 m, espacamento ~5,5 m) se o pilar tem < 9 m; coluna unica/martelo (D 1,2-2,4 m, travessa 0,75 x largura) se >= 9 m. */
  const BRIDGE={on:6,onBr:8,off:3,minSpan:30,merge:40,wetSpan:6.1,laje:.2,vigaK:.052,transicao:6,barreira:.81,barreiraCalcada:1.07};
  function bridgeRuns(S,D,o){
    o=Object.assign({},BRIDGE,o||{});const wet=o.wet,raw=[];let run=null;
    const sai=()=>{if(run){raw.push(run);run=null;}};
    for(let i=0;i<S.length;i++){
      const molhado=!!(wet&&wet[i]),d=molhado?Math.max(D[i],o.off+.01):D[i];
      if(d>o.off){if(!run)run={i0:i,i1:i,max:d,w0:molhado?S[i]:null,wlen:0};run.i1=i;run.max=Math.max(run.max,d);
        if(molhado){if(run.w0===null)run.w0=S[i];run.wlen=Math.max(run.wlen,S[i]-run.w0);}else run.w0=null;}
      else sai();
    }
    sai();
    const ok=raw.filter(q=>q.max>o.on||q.wlen>o.wetSpan),m=[];
    for(const q of ok){const l=m[m.length-1];if(l&&S[q.i0]-S[l.i1]<o.merge){l.i1=q.i1;l.max=Math.max(l.max,q.max);}else m.push({...q});}
    return m.filter(q=>S[q.i1]-S[q.i0]>=o.minSpan).map(q=>({kind:'bridge',s0:S[q.i0],s1:S[q.i1]}));
  }
  function bridgePlan(o){
    const L=Math.max(0,o.L),H=Math.max(0,o.H||0),S=H<6?22:H<15?30:H<30?37:50,n=Math.max(1,Math.ceil(L/S)),vao=L/n;
    const hViga=clamp(BRIDGE.vigaK*vao,.45,2.8);
    return {S,nVaos:n,vao,nPilares:n-1,posicoes:Array.from({length:n-1},(_,i)=>(i+1)*vao),laje:BRIDGE.laje,hViga,espessura:BRIDGE.laje+hViga};
  }
  function pierSpec(Hp,W){
    if(Hp<9){const capW=Math.max(4,W-1),nCol=clamp(Math.round(capW/5.5)+1,2,4);return {tipo:'portico',nCol,D:clamp(Hp/12,.9,1.2),capW,espacamento:capW/(nCol-1)};}
    return {tipo:'martelo',nCol:1,D:clamp(Hp/12,1.2,2.4),capW:.75*W,espacamento:0};
  }
  function autoStructures(r,H,o){
    const R=r.referenceSpline,S=[],D=[];
    for(let i=0;i<R.n;i++){S.push(R.s[i]);D.push(R.y[i]-H(R.x[i],R.z[i]));}
    if(o&&o.bridges2){   // lote 2: ponte so em rua/rodovia, com histerese; tunel como antes
      const terra=r.crossSection.template.surface==='terra',runs=structureRuns(S,D,Object.assign({},o,{bridgeH:1e12}));
      if(!terra)runs.push(...bridgeRuns(S,D,{on:r.crossSection.template.rank>=3||r.crossSection.template.kind==='highway'?BRIDGE.onBr:BRIDGE.on}));
      for(const q of runs.sort((a,b)=>a.s0-b.s0))r.structures.push({kind:q.kind,s0:q.s0,s1:q.s1,auto:true});
      return;
    }
    for(const q of structureRuns(S,D,o))r.structures.push({kind:q.kind,s0:q.s0,s1:q.s1,auto:true});
  }
  const structureAt=(road,s)=>{for(const q of road.structures)if(s>=q.s0&&s<=q.s1)return q.kind;return null;};
  const structureDist=(road,s)=>{let b=Infinity;for(const q of road.structures){const d=Math.max(0,q.s0-s,s-q.s1);if(d<b)b=d;}return b;};
  function drainage(net,o){
    net.drains=[];
    for(const id of Object.keys(net.roads)){
      const r=net.roads[id];
      if(r.junctionId||r.crossSection.template.surface==='terra'||r.crossSection.template.curbH<=0&&r.crossSection.template.kind!=='urban')continue;
      const R=r.referenceSpline,t=r.crossSection.template,u=t.edge-Math.max(.15,t.gutterW/2),pos=[],mp=meshProfile(t,true);
      for(let i=1;i<R.n-1;i++)if(R.y[i]<R.y[i-1]-1e-6&&R.y[i]<=R.y[i+1]+1e-6)pos.push(R.s[i]);
      for(let s=o.inletSpacing/2;s<r.length;s+=o.inletSpacing)pos.push(s);
      pos.sort((a,b)=>a-b);
      const ded=[];for(const s of pos)if(!ded.length||s-ded[ded.length-1]>8)ded.push(s);
      ded.forEach((s,k)=>{
        for(const sg of [-1,1]){
          const p=at(r,s),x=p.x+p.nx*u*sg,z=p.z+p.nz*u*sg,y=p.y+profileZ(t,p.e,u*sg);
          net.drains.push({id:r.id+':d'+k+(sg<0?'R':'L'),roadId:r.id,s:r4(s),u:r4(u*sg),x:r4(x),y:r4(y),z:r4(z),ym:r4(p.y+mp.y0+meshZ(mp,u)),capacityLps:20,kind:'bueiro'});
        }
      });
    }
  }
  /* bueiros (pontos); `ym` = altura na malha do jogo (plano físico + perfil de meshProfile), `y` = altura do perfil teórico do template */
  function drainSinks(rect,netArg){
    const net=netArg||cur;if(!net)return [];
    if(!rect)return net.drains.slice();
    return net.drains.filter(d=>d.x>=rect.x0&&d.x<=rect.x1&&d.z>=rect.z0&&d.z<=rect.z1);
  }
  /* sarjetas (linhas): uma polilinha por lado de cada via urbana, no eixo da sarjeta; com `rect` só entram as que têm algum ponto dentro (a linha vem inteira) */
  function drainLines(rect,netArg){
    const net=netArg||cur;if(!net)return [];
    const out=[];
    for(const id of Object.keys(net.roads)){
      const r=net.roads[id],t=r.crossSection.template;
      if(r.junctionId||t.surface==='terra'||t.curbH<=0&&t.kind!=='urban')continue;
      const R=r.referenceSpline,u=t.edge-Math.max(.15,t.gutterW/2),mp=meshProfile(t,true);
      for(const sg of [-1,1]){
        const pts=[];let dentro=!rect;
        for(let i=0;i<R.n;i++){
          const nl=hyp(R.nx[i],R.nz[i])||1,x=R.x[i]+R.nx[i]/nl*u*sg,z=R.z[i]+R.nz[i]/nl*u*sg;
          pts.push([r4(x),r4(R.y[i]+mp.y0+meshZ(mp,u)),r4(z),r4(R.s[i])]);
          if(rect&&x>=rect.x0&&x<=rect.x1&&z>=rect.z0&&z<=rect.z1)dentro=true;
        }
        if(dentro&&pts.length>1)out.push({roadId:r.id,side:sg,widthM:t.gutterW||.3,pts});
      }
    }
    return out;
  }
  /* Item 11 (chuva sobre ruas): raster das vias para o Rain, sem THREE. Preenche, para n x n células de lado `cell` com origem (x0,z0) (centro = origem + (i+.5)*cell):
       out.type (Uint8) 0 = fora de via; 1 = pista; 2 = borda COM meio-fio (faixa de `band` m junto à sarjeta); 3 = borda sem meio-fio (rodovia/acostamento: a água sai para fora);
                4 = meio-fio/calçada (a água não passa);
       out.y (Float32) altura (m) da superfície da MALHA da pista (plano físico + meshProfile: centro alto, sarjeta baixa); nas bordas é a altura da SARJETA na posição s da
                célula (monótona ao longo da via: o deslocamento lateral do centro da célula não cria falsos mínimos ao longo da sarjeta);
       out.nx/out.nz (Float32) normal lateral unitária; out.inlet (Float32) vazão nominal (L/s) do bueiro atribuído à célula de borda mais próxima dele.
     Só vias de asfalto/concreto (não 'terra', não conectores de cruzamento); a ponta da via vale até `tail` m além do último ponto. Devolve o nº de células de via (0 = nada por perto). */
  const STREET={band:2,tail:.9};
  const mpCache=new WeakMap();
  function streetProfile(r){let m=mpCache.get(r);if(!m){m=meshProfile(r.crossSection.template,true);mpCache.set(r,m);}return m;}
  function streetCells(x0,z0,n,cell,out,netArg,o){
    const net=netArg||cur,N2=n*n;
    out.type.fill(0);out.y.fill(0);out.nx.fill(0);out.nz.fill(0);out.inlet.fill(0);
    if(!net)return 0;
    o=o||STREET;const band=o.band||STREET.band,tail=o.tail===undefined?STREET.tail:o.tail;
    const x1=x0+n*cell,z1=z0+n*cell,half=n*cell*.5,cands=candidates(net,x0+half,z0+half,half*1.4143+16);
    if(!cands.length)return 0;
    const bd=new Float32Array(N2).fill(Infinity),bi=new Int16Array(N2).fill(-1),bu=new Float32Array(N2),by=new Float32Array(N2),bs=[];
    const roadIdx=new Map(),roadsL=[];
    let count=0;
    for(const [id,i] of cands){
      const r=net.roads[id];if(!r||r.junctionId||r.connector)continue;
      const t=r.crossSection.template;if(t.surface==='terra'||t.kind==='pedestrian'||t.kind==='bike')continue;
      let ri=roadIdx.get(id);if(ri===undefined){ri=roadsL.length;roadIdx.set(id,ri);roadsL.push(r);}
      const R=r.referenceSpline,ax=R.x[i],az=R.z[i],bx=R.x[i+1],bz=R.z[i+1],dx=bx-ax,dz=bz-az,l2=dx*dx+dz*dz,outer=t.outerHalf+.01;
      const pad=outer+tail;
      const i0=Math.max(0,Math.floor((Math.min(ax,bx)-pad-x0)/cell)),i1=Math.min(n-1,Math.floor((Math.max(ax,bx)+pad-x0)/cell));
      const j0=Math.max(0,Math.floor((Math.min(az,bz)-pad-z0)/cell)),j1=Math.min(n-1,Math.floor((Math.max(az,bz)+pad-z0)/cell));
      for(let j=j0;j<=j1;j++)for(let ii=i0;ii<=i1;ii++){
        const x=x0+(ii+.5)*cell,z=z0+(j+.5)*cell,tt=l2>1e-12?clamp(((x-ax)*dx+(z-az)*dz)/l2,0,1):0;
        const px=ax+dx*tt,pz=az+dz*tt,ex=x-px,ez=z-pz,d2=ex*ex+ez*ez,k=j*n+ii;
        if(d2>=bd[k]*bd[k])continue;
        const nx=R.nx[i]+(R.nx[i+1]-R.nx[i])*tt,nz=R.nz[i]+(R.nz[i+1]-R.nz[i])*tt,nl=hyp(nx,nz)||1,u=(ex*nx+ez*nz)/nl;
        if(abs(u)>outer)continue;
        if((tt===0||tt===1)&&sqrt(Math.max(0,d2-u*u))>tail&&!(r.closed))continue;   // além da ponta da via
        bd[k]=sqrt(d2);bi[k]=ri;bu[k]=u;by[k]=R.y[i]+(R.y[i+1]-R.y[i])*tt;
        out.nx[k]=nx/nl;out.nz[k]=nz/nl;
      }
    }
    for(let k=0;k<N2;k++){
      const ri=bi[k];if(ri<0)continue;
      const r=roadsL[ri],t=r.crossSection.template,E=t.edge,au=abs(bu[k]),mp=streetProfile(r),kerb=t.curbH>0||t.kind==='urban';
      if(au<=E){
        const edge=au>E-Math.min(band,E);
        out.type[k]=edge?(kerb?2:3):1;
        out.y[k]=by[k]+mp.y0+meshZ(mp,edge?E:au);
        count++;
      }else if(kerb&&t.outerHalf>E+1e-6){out.type[k]=4;out.y[k]=by[k]+mp.y0+meshZ(mp,E)+t.curbH;}
      else{out.nx[k]=0;out.nz[k]=0;}
    }
    /* bueiros: cada um vai para a célula de borda (tipo 2/3) mais próxima dele, entre as 3x3 da célula que o contém (só os que têm essa vizinhança toda dentro do retângulo) */
    for(const d of net.drains){
      const gi=Math.floor((d.x-x0)/cell),gj=Math.floor((d.z-z0)/cell);
      if(gi<1||gj<1||gi>n-2||gj>n-2)continue;
      let best=-1,bdd=Infinity;
      for(let dj=-1;dj<=1;dj++)for(let di=-1;di<=1;di++){
        const k=(gj+dj)*n+gi+di,ty=out.type[k];if(ty!==2&&ty!==3)continue;
        const dd=hyp(x0+(gi+di+.5)*cell-d.x,z0+(gj+dj+.5)*cell-d.z);
        if(dd<bdd-1e-9){bdd=dd;best=k;}
      }
      if(best>=0)out.inlet[best]=Math.max(out.inlet[best],d.capacityLps||20);
    }
    return count;
  }
  /* índice espacial por células */
  function index(net){
    if(net._idx)return net._idx;
    const cell=DEF.cell,g=new Map();
    for(const id of Object.keys(net.roads)){
      const r=net.roads[id],R=r.referenceSpline,pad=r.crossSection.template.outerHalf+2;
      for(let i=0;i<R.n-1;i++){
        const x0=Math.floor((Math.min(R.x[i],R.x[i+1])-pad)/cell),x1=Math.floor((Math.max(R.x[i],R.x[i+1])+pad)/cell),z0=Math.floor((Math.min(R.z[i],R.z[i+1])-pad)/cell),z1=Math.floor((Math.max(R.z[i],R.z[i+1])+pad)/cell);
        for(let cx=x0;cx<=x1;cx++)for(let cz=z0;cz<=z1;cz++){const k=cx+','+cz;let l=g.get(k);if(!l)g.set(k,l=[]);l.push(id,i);}
      }
    }
    return net._idx={cell,g};
  }
  function projectSeg(r,i,x,z){
    const R=r.referenceSpline,ax=R.x[i],az=R.z[i],dx=R.x[i+1]-ax,dz=R.z[i+1]-az,l2=dx*dx+dz*dz,t=l2>1e-12?clamp(((x-ax)*dx+(z-az)*dz)/l2,0,1):0;
    const px=ax+dx*t,pz=az+dz*t,nx=lerp(R.nx[i],R.nx[i+1],t),nz=lerp(R.nz[i],R.nz[i+1],t),nl=hyp(nx,nz)||1;
    return {s:lerp(R.s[i],R.s[i+1],t),i,t,d:hyp(x-px,z-pz),u:((x-px)*nx+(z-pz)*nz)/nl,px,pz};
  }
  function candidates(net,x,z,radius){
    const {cell,g}=index(net),out=[],seen=new Set(),cx0=Math.floor((x-radius)/cell),cx1=Math.floor((x+radius)/cell),cz0=Math.floor((z-radius)/cell),cz1=Math.floor((z+radius)/cell);
    for(let cx=cx0;cx<=cx1;cx++)for(let cz=cz0;cz<=cz1;cz++){
      const l=g.get(cx+','+cz);if(!l)continue;
      for(let k=0;k<l.length;k+=2){const key=l[k]+'#'+l[k+1];if(seen.has(key))continue;seen.add(key);out.push([l[k],l[k+1]]);}
    }
    return out;
  }
  function nearestRoad(x,z,radius,net){
    net=net||cur;if(!net)return null;
    let best=null;
    for(const [id,i] of candidates(net,x,z,radius)){
      const r=net.roads[id];if(r.connector==='crosswalk')continue;
      const p=projectSeg(r,i,x,z);if(p.d>radius)continue;
      if(!best||p.d<best.d)best=Object.assign(p,{road:r});
    }
    return best;
  }
  function nearestLane(x,z,o){
    o=o||{};const net=o.net||cur;if(!net)return null;
    const radius=o.maxDist||12;let best=null;
    for(const [id,i] of candidates(net,x,z,radius)){
      const r=net.roads[id],p=projectSeg(r,i,x,z);
      if(p.d>radius+r.crossSection.template.outerHalf)continue;
      for(const lid of r.laneIds){
        const l=net.lanes[lid];
        if(o.kind&&l.kind!==o.kind)continue;
        if(!o.kind&&(l.kind==='crosswalk'))continue;
        if(o.drivable&&l.kind!=='driving'&&l.kind!=='connector')continue;
        const off=laneU(l,p.s),w=laneW(l,p.s),du=abs(p.u-off),lon=sqrt(Math.max(0,p.d*p.d-p.u*p.u)),score=hyp(Math.max(0,du-w/2),lon);
        if(!best||score<best.score||(score===best.score&&du<best.du))best={lane:l,roadId:r.id,s:p.s,u:p.u,offset:off,du,score,inside:score===0,distance:score,x:p.px,z:p.pz};
      }
    }
    if(!best||best.score>radius)return null;
    return best;
  }
  const laneAt=(x,z,o)=>{const q=nearestLane(x,z,Object.assign({maxDist:6},o||{}));return q&&q.inside?q.lane:null;};
  /* A* no grafo de faixas (custo = comprimento; troca de faixa entre vizinhas do mesmo sentido com penalidade) */
  function route(a,b,o){
    o=o||{};const net=o.net||cur;if(!net||!net.lanes[a]||!net.lanes[b])return null;
    if(a===b)return {ok:true,lanes:[a],length:net.lanes[a].length};
    const lc=o.laneChange!==undefined?o.laneChange:DEF.laneChange,pen=o.laneChangePenalty||8;
    const goal=net.lanes[b],gs=laneEnd(net,goal,'start'),cache=new Map();
    const endOf=l=>{let e=cache.get(l.id);if(!e)cache.set(l.id,e=laneEnd(net,l,'end'));return e;};
    const h=l=>{const e=endOf(l);return hyp(e.x-gs.x,e.z-gs.z);};
    const gsc=new Map([[a,net.lanes[a].length]]),from=new Map(),open=[[gsc.get(a)+h(net.lanes[a]),a]],closed=new Set();
    const pushH=it=>{open.push(it);let i=open.length-1;while(i>0){const p=(i-1)>>1;if(open[p][0]<=open[i][0])break;[open[p],open[i]]=[open[i],open[p]];i=p;}};
    const popH=()=>{const top=open[0],last=open.pop();if(open.length){open[0]=last;let i=0;for(;;){let l=2*i+1,r=l+1,m=i;if(l<open.length&&open[l][0]<open[m][0])m=l;if(r<open.length&&open[r][0]<open[m][0])m=r;if(m===i)break;[open[m],open[i]]=[open[i],open[m]];i=m;}}return top;};
    while(open.length){
      const [,id]=popH();if(closed.has(id))continue;closed.add(id);
      if(id===b){const path=[id];let c=id;while(from.has(c)){c=from.get(c);path.push(c);}path.reverse();return {ok:true,lanes:path,length:r4(gsc.get(b))};}
      const l=net.lanes[id],nb=[];
      for(const n of l.nextLaneIds)nb.push([n,0]);
      if(lc&&(l.kind==='driving'||l.kind==='bike')){if(l.neighbors.left)nb.push([l.neighbors.left,pen]);if(l.neighbors.right)nb.push([l.neighbors.right,pen]);}
      for(const [n,c] of nb){
        const ln=net.lanes[n];if(!ln||closed.has(n))continue;
        if(o.kinds&&!o.kinds.includes(ln.kind))continue;
        const g=gsc.get(id)+ln.length+c;
        if(g<(gsc.has(n)?gsc.get(n):1e30)){gsc.set(n,g);from.set(n,id);pushH([g+h(ln),n]);}
      }
    }
    return null;
  }

  /* ===================== cut/fill (talude com inclinação limitada) e fluxo de drenagem ===================== */
  /* Modelo ÚNICO de terraplenagem (usado por terrain.js ao aplicar as vias e por terrainMask): ao lado da plataforma da via (cota yP),
     o terreno fica dentro de um envelope de taludes: nunca acima de yP+cut·e (corte, 1V:1,5H) nem abaixo de yP-fill·e (aterro, 1V:2H),
     com e = distância além da borda da plataforma. Dentro do envelope o terreno natural é preservado. Cantos arredondados (mínimo/máximo suave
     de largura `soft`, que cresce de 0 na borda até 3 m, para a plataforma ficar exata) e, além de `reach`, volta ao natural em `taper` m.
     Constantes expostas em Roads.CUTFILL; nunca altera o heightfield salvo (quem chama aplica em tempo de carga/consulta). */
  const CUTFILL={cut:2/3,fill:.5,soft:1.2,reach:40,taper:16,structTaper:16};
  const smin=(a,b,k)=>{if(!(k>0))return Math.min(a,b);const h=Math.max(k-abs(a-b),0)/k;return Math.min(a,b)-h*h*k*.25;};
  function daylight(ground,yP,e,o){
    o=o?Object.assign({},CUTFILL,o):CUTFILL;e=Math.max(0,e);
    const k=o.soft*smooth01(e/3);
    let h=smin(ground,yP+o.cut*e,k);
    h=-smin(-h,-(yP-o.fill*e),k);
    if(e>o.reach)h=lerp(h,ground,smooth01((e-o.reach)/o.taper));
    return h;
  }
  /* Aplica o modelo de talude a uma grade de alturas (o que terrain.js faz sobre o HG do jogo; função PURA, testada em node).
     o = {HG,W1,NX,NZ,X0,Z0,CS, roads:[{amostras:[{x,y,z,roadEstrutura?,roadDistEstr?}],largura,calcada,drop?}], margin?, drop?, chunk?, cutfill?}.
     Cada via reivindica cada vértice da grade pelo trecho (4 amostras) mais próximo que NÃO seja ponte/túnel: plataforma plana na cota da via -drop até
     largura/2+calçada+margin (margem de 1,45 célula: a pista cabe na face inteira, inclusive na diagonal), depois Roads.daylight. Trechos de ponte/túnel não
     moldam nada (terreno livre sob a ponte, morro intacto sobre o túnel: o vértice cujo trecho mais próximo DESSA via é uma estrutura fica de fora) e a influência nasce em structTaper m depois deles. Vias diferentes que chegam ao
     mesmo vértice (cotas diferentes) se misturam com peso (1/d^4 - 1/alcance^4)+, que vai a 0 no alcance: sem degrau na fronteira entre elas; com uma via só o
     resultado é exato. Devolve Map(índice -> delta) SEM alterar HG (quem chama soma). */
  function shapeTerrain(o){
    const {HG,W1,NX,NZ,X0,Z0,CS}=o,cf=o.cutfill?Object.assign({},CUTFILL,o.cutfill):CUTFILL;
    const margin=o.margin!==undefined?o.margin:CS*1.45,drop0=o.drop!==undefined?o.drop:.28,passo=o.chunk||4,alcance=cf.reach+cf.taper,alvos=new Map();
    // lote 3: o.rect={ix0,ix1,iz0,iz1} (índices de vértice) limita o cálculo a uma região (reconformação incremental: cada vértice só depende das vias, então o resultado dentro da região é IGUAL ao da grade inteira);
    // o.yKey = campo da amostra com a cota (padrão 'y'; terrain.js usa 'yPerfil' = greide antes do ajuste fino do asfalto)
    const R=o.rect||null,yk=o.yKey||'y';
    o.roads.forEach((rd,ri)=>{
      const am=rd.amostras,centro=rd.largura/2+rd.calcada+margin,faixa=centro+alcance,drop=rd.drop!==undefined?rd.drop:drop0;   // rd.drop: folga por via (asfalto .12, terra .28)
      for(let k=1;k<am.length;k++){
        if(k%passo&&k!==am.length-1)continue;
        const a=am[Math.max(0,k-(k%passo||passo))],b=am[k],est=!!(a.roadEstrutura||b.roadEstrutura);
        const vx=b.x-a.x,vz=b.z-a.z,dist2=vx*vx+vz*vz;
        if(dist2<1e-8)continue;
        const ds=Math.min(a.roadDistEstr===undefined?Infinity:a.roadDistEstr,b.roadDistEstr===undefined?Infinity:b.roadDistEstr);
        let x0=Math.max(0,Math.ceil((Math.min(a.x,b.x)-faixa-X0)/CS)),x1=Math.min(NX,Math.floor((Math.max(a.x,b.x)+faixa-X0)/CS));
        let z0=Math.max(0,Math.ceil((Math.min(a.z,b.z)-faixa-Z0)/CS)),z1=Math.min(NZ,Math.floor((Math.max(a.z,b.z)+faixa-Z0)/CS));
        if(R){x0=Math.max(x0,R.ix0);x1=Math.min(x1,R.ix1);z0=Math.max(z0,R.iz0);z1=Math.min(z1,R.iz1);}
        for(let iz=z0;iz<=z1;iz++)for(let ix=x0;ix<=x1;ix++){
          const x=X0+ix*CS-a.x,z=Z0+iz*CS-a.z,t=clamp((x*vx+z*vz)/dist2,0,1),d=hyp(x-t*vx,z-t*vz);
          if(d>=faixa)continue;
          const i=iz*W1+ix;let l=alvos.get(i);if(!l)alvos.set(i,l=[]);
          let q=null;for(const c of l)if(c.ri===ri){q=c;break;}
          if(q&&d>=q.d)continue;
          if(!q)l.push(q={ri});
          q.d=d;q.y=lerp(a[yk],b[yk],t)-drop;q.e=Math.max(0,d-centro);q.ds=ds;q.faixa=faixa;q.est=est;q.centro=centro;
        }
      }
    });
    const deltas=new Map();
    for(const [i,l] of alvos){
      const base=HG[i];let sw=0,sd=0;
      // plataforma EXCLUSIVA (lote 2, passo 6): vértice dentro da plataforma de uma via é dela; outra via a 30-60 m não o contamina (a mistura 1/d^4 só vale fora das plataformas)
      let dono=false;if(o.platformExclusive)for(const q of l)if(!q.est&&q.d<=q.centro){dono=true;break;}
      for(const q of l){
        if(dono&&q.d>q.centro)continue;
        const w=Math.max(0,1/Math.pow(Math.max(q.d,1),4)-1/Math.pow(q.faixa,4));
        if(w<=0||q.est)continue;   // o trecho mais próximo desta via é ponte/túnel: ela não mexe aqui
        sw+=w;sd+=w*(lerp(base,daylight(base,q.y,q.e,cf),smooth01(q.ds/cf.structTaper))-base);
      }
      const dl=sw>0?sd/sw:0;
      if(abs(dl)>=1e-6)deltas.set(i,dl);
    }
    return deltas;
  }
  /* consulta: altura final do terreno em (x,z) e peso. targetY já é a altura final (daylight); w = 0 sob ponte/túnel, sobe de 0 a 1 em structTaper m ao
     sair de um deles e é 0 além do alcance; adaptHeight = lerp(base,targetY,w). opts: ground, terrainHeight, net, shoulder (faixa plana extra além da calçada), cutfill, reach. */
  function terrainMask(x,z,o){
    o=o||{};const net=o.net||cur;if(!net)return null;
    const H=o.terrainHeight||net.terrainHeight,ground=o.ground!==undefined?o.ground:(H?H(x,z):0),cf=o.cutfill?Object.assign({},CUTFILL,o.cutfill):CUTFILL;
    const reach=o.reach||cf.reach+cf.taper,shoulder=o.shoulder||0;
    for(const J of net.junctions){
      if(hyp(x-J.x,z-J.z)>60||!inPoly(x,z,J.outer))continue;
      const pl=J.plane,ty=pl.y0+pl.gx*(x-pl.cx)+pl.gz*(z-pl.cz)-.1;
      return {w:1,roadId:J.id,kind:'cruzamento',cutFill:ty<ground-.02?'cut':ty>ground+.02?'fill':null,structure:null,targetY:ty,transitionM:0,over:0,delta:ty-ground};
    }
    let best=null;
    for(const [id,i] of candidates(net,x,z,reach)){
      const r=net.roads[id];if(r.junctionId)continue;
      const t=r.crossSection.template,p=projectSeg(r,i,x,z),half=t.outerHalf+shoulder;
      if(p.d>half+reach)continue;
      const over=Math.max(0,abs(p.u)-half);
      if(!best||over<best.over-1e-9||(abs(over-best.over)<=1e-9&&p.d<best.p.d))best={r,p,t,over};   // empate na faixa lateral: vale o trecho mais próximo
    }
    if(!best)return {w:0,roadId:null,kind:null,cutFill:null,structure:null,targetY:ground,transitionM:0,over:0,delta:0};
    const {r,p,t,over}=best,pc=at(r,p.s),au=Math.min(abs(p.u),t.edge),yP=pc.y+profileZ(t,pc.e,Math.sign(p.u||1)*au)-.1;
    const st=structureAt(r,p.s),ds=structureDist(r,p.s),dif=yP-ground;
    const alvo=daylight(ground,yP,over,cf),wS=st?0:smooth01(ds/cf.structTaper),dentro=over<=cf.reach+cf.taper;
    const toe=dif<0?-dif/cf.cut:dif/cf.fill;
    return {w:dentro?wS:0,roadId:r.id,s:p.s,u:p.u,kind:abs(p.u)<=t.outerHalf?'pista':'transicao',cutFill:dif<-.02?'cut':dif>.02?'fill':null,structure:st,targetY:dentro?alvo:ground,
      transitionM:Math.min(cf.reach+cf.taper,toe),over,delta:(dentro?alvo:ground)-ground,platformY:yP};
  }
  const edgeOf=t=>t.outerHalf;
  const adaptHeight=(x,z,baseY,o)=>{const m=terrainMask(x,z,Object.assign({ground:baseY},o||{}));return m?lerp(baseY,m.targetY,m.w):baseY;};
  function flowAt(x,z,o){
    const net=(o&&o.net)||cur;if(!net)return null;
    const q=nearestRoad(x,z,28,net);if(!q)return null;
    const r=q.road,t=r.crossSection.template;if(r.junctionId&&r.connector!=='driving')return null;
    if(abs(q.u)>t.outerHalf)return null;
    const pc=at(r,q.s),au=abs(q.u),sg=q.u>=0?1:-1;
    /* inclinação transversal local: derivada do perfil, positiva = sobe para fora */
    const dz=(profileZ(t,pc.e,sg*(au+.05))-profileZ(t,pc.e,sg*Math.max(0,au-.05)))/.1;
    const grade=pc.ty;
    let fx=-dz*sg*pc.nx*1+(-grade)*pc.tx,fz=-dz*sg*pc.nz*1+(-grade)*pc.tz;
    /* água corre para onde o perfil desce: -dz/du ao longo de N·sg */
    const l=hyp(fx,fz);
    return {x:l>1e-9?fx/l:0,z:l>1e-9?fz/l:0,slope:hyp(dz,grade),crossfall:-dz,grade,onRoad:au<=t.edge,region:au<=t.edge?'pista':'calcada',roadId:r.id,s:q.s,nearestInletM:nearestInlet(net,x,z)};
  }
  function nearestInlet(net,x,z){let b=1e9;for(const d of net.drains){const q=hyp(d.x-x,d.z-z);if(q<b)b=q;}return b<1e9?b:null;}
  function signalState(group,t,net){
    net=net||cur;if(!net||!group)return null;
    const jid=group.slice(0,group.lastIndexOf('#')),ph=group.slice(-1),J=net.junctions.find(j=>j.id===jid);if(!J||!J.signalized)return null;
    const G=12,Y=2.4,AR=1.6,half=G+Y+AR,cycle=half*2,u=((t%cycle)+cycle)%cycle,mine=ph==='A'?u<half:u>=half,v=mine?u%half:null;
    if(!mine)return 'red';return v<G?'green':v<G+Y?'yellow':'red';
  }

  /* ===================== extrusão (malha) ===================== */
  function extrude(road,o){
    o=o||{};const R=road.referenceSpline,t=road.crossSection.template,texLen=o.texLen||1;
    let idx=[];for(let i=0;i<R.n;i++)idx.push(i);
    const simple=!!o.collision;
    if(simple){const keep=simplify(idx.map(i=>[R.x[i],R.y[i],R.z[i]]),o.collisionTol||.08);const set=new Set(keep.map(p=>p[0]+','+p[1]+','+p[2]));idx=idx.filter(i=>set.has(R.x[i]+','+R.y[i]+','+R.z[i]));}
    const sec0=sectionPoints(t,0,simple),m=sec0.length-1,secs=idx.map(i=>sectionPoints(t,R.e[i],simple));
    const pos=[],nor=[],uv=[],byMat=new Map(),mats=[];
    const cum=[0];for(let k=0;k<m;k++)cum.push(cum[k]+hyp(sec0[k+1].u-sec0[k].u,sec0[k+1].z-sec0[k].z));
    let vbase=0;
    for(let k=0;k<m;k++){
      const nI=idx.length,mat=stripMat(sec0,k);
      idx.forEach((i,ii)=>{
        const sec=secs[ii],a=sec[k],b=sec[k+1];
        const du=b.u-a.u,dz=b.z-a.z,l=hyp(du,dz)||1,nn=-dz/l,nu=du/l;
        const nx=R.nx[i]*nn+R.ux[i]*nu,ny=R.ny[i]*nn+R.uy[i]*nu,nz=R.nz[i]*nn+R.uz[i]*nu;
        for(const [q,c] of [[a,cum[k]],[b,cum[k+1]]]){
          pos.push(R.x[i]+R.nx[i]*q.u+R.ux[i]*q.z,R.y[i]+R.ny[i]*q.u+R.uy[i]*q.z,R.z[i]+R.nz[i]*q.u+R.uz[i]*q.z);
          nor.push(nx,ny,nz);uv.push(R.s[i]/texLen,c/texLen);
        }
      });
      let arr=byMat.get(mat);if(!arr){byMat.set(mat,arr=[]);mats.push(mat);}
      for(let ii=1;ii<nI;ii++){const A=vbase+2*(ii-1),B=A+1,C=vbase+2*ii,D=C+1;arr.push(A,C,B,B,C,D);}
      vbase+=2*nI;
    }
    const indices=[],groups=[];
    for(const mat of mats){const a=byMat.get(mat);groups.push({mat,start:indices.length,count:a.length});for(const v of a)indices.push(v);}
    return {positions:new Float32Array(pos),normals:new Float32Array(nor),uvs:new Float32Array(uv),indices:pos.length/3>65535?new Uint32Array(indices):new Uint16Array(indices),groups,materials:mats,
      vertexCount:pos.length/3,triangleCount:indices.length/3,samples:idx.length};
  }

  /* ===================== validação ===================== */
  function offsetIssues(road,u){
    /* o offset lateral u cruza a si mesmo? fator 1-κu <= 0 (analítico) e laços geométricos */
    const R=road.referenceSpline,out=[];
    let minF=1e9,minS=0;
    for(let i=0;i<R.n;i++){const f=1-R.kappa[i]*u;if(f<minF){minF=f;minS=R.s[i];}}
    out.push({kind:'factor',minF,s:minS});
    const pts=[];for(let i=0;i<R.n;i++)pts.push([R.x[i]+R.nx[i]*u,R.z[i]+R.nz[i]*u]);
    let rev=0,revS=0;
    for(let i=0;i<R.n-1;i++){const dx=pts[i+1][0]-pts[i][0],dz=pts[i+1][1]-pts[i][1],tx=R.x[i+1]-R.x[i],tz=R.z[i+1]-R.z[i];if(dx*tx+dz*tz<0){rev++;revS=R.s[i];}}
    out.push({kind:'reversal',count:rev,s:revS});
    return out;
  }
  function validateRoad(net,road,L){
    const R=road.referenceSpline,t=road.crossSection.template,id=road.id;
    if(road.junctionId)return;
    for(let i=0;i<R.n;i++)for(const k of ['x','y','z','s','kappa','tx','ty','tz','nx','nz','e'])if(!fin(R[k][i])){L.push({severity:'error',road:id,s:fin(R.s[i])?R.s[i]:0,msg:'valor não finito em '+k});return;}
    const W=t.outerHalf;
    let worst=1e9,ws=0,tight=1e9,ts=0;
    for(const u of [W,-W]){const q=offsetIssues(road,u);worst=Math.min(worst,q[0].minF);if(q[0].minF===worst)ws=q[0].s;if(q[1].count>0)L.push({severity:'error',road:id,s:r4(q[1].s),msg:'offset lateral de '+r4(u)+' m inverte o sentido (curva fechada demais para a largura)'});}
    if(worst<=0)L.push({severity:'error',road:id,s:r4(ws),msg:'raio de curva menor que a meia-largura ('+r4(W)+' m): o lado interno se cruza'});
    else if(worst<.35)L.push({severity:'warning',road:id,s:r4(ws),msg:'curva apertada para a largura (fator interno '+r4(worst)+'; raio mín. '+r4(W/Math.max(1e-6,1-worst))+' m)'});
    let maxG=0,gs=0,maxTurn=0,turnS=0,maxStep=0;
    for(let i=0;i<R.n-1;i++){
      const ds=R.s[i+1]-R.s[i];if(ds>maxStep)maxStep=ds;
      const g=abs(R.y[i+1]-R.y[i])/Math.max(1e-6,ds);if(g>maxG){maxG=g;gs=R.s[i];}
    }
    for(let i=1;i<R.n-1;i++){const a=abs(wrapPi(Math.atan2(R.tz[i],R.tx[i])-Math.atan2(R.tz[i-1],R.tx[i-1])));if(a>maxTurn){maxTurn=a;turnS=R.s[i];}}
    if(maxG>.18)L.push({severity:'error',road:id,s:r4(gs),msg:'rampa de '+r4(maxG*100)+'% (máx. 18%)'});else if(maxG>.12)L.push({severity:'warning',road:id,s:r4(gs),msg:'rampa de '+r4(maxG*100)+'% (acima de 12%)'});
    if(maxTurn>.35)L.push({severity:'warning',road:id,s:r4(turnS),msg:'quebra de tangente de '+r4(maxTurn*180/PI)+'° entre amostras (descontinuidade)'});
    if(maxStep>DEF.maxStep*1.05+.01)L.push({severity:'warning',road:id,s:0,msg:'passo de amostra de '+r4(maxStep)+' m acima do máximo'});
    let maxRate=0;for(let i=0;i<R.n-1;i++)maxRate=Math.max(maxRate,abs(R.e[i+1]-R.e[i])/Math.max(1e-6,R.s[i+1]-R.s[i]));
    if(maxRate>.02)L.push({severity:'warning',road:id,s:0,msg:'superelevação varia '+r4(maxRate*100)+'%/m (máx. 2%/m)'});
    if(road.length<4&&!road.parent)L.push({severity:'warning',road:id,s:0,msg:'via muito curta ('+r4(road.length)+' m)'});
    if(road.parent&&road.length<3)L.push({severity:'info',road:id,s:0,msg:'trecho curto entre cruzamentos ('+r4(road.length)+' m)'});
    if(!road.laneIds.length)L.push({severity:'warning',road:id,s:0,msg:'via sem faixas'});
  }
  function validate(net){
    net=net||cur;if(!net)return {ok:false,errors:1,warnings:0,list:[{severity:'error',road:null,s:0,msg:'nenhuma rede construída'}]};
    const L=net.warnings.filter(w=>w.severity!=='x').slice();
    for(const id of Object.keys(net.roads))validateRoad(net,net.roads[id],L);
    /* topologia do grafo */
    for(const id of Object.keys(net.lanes)){
      const l=net.lanes[id],r=net.roads[l.roadId];
      if(!r){L.push({severity:'error',road:l.roadId,s:0,msg:'faixa '+id+' sem via'});continue;}
      if(!r.laneIds.includes(id))L.push({severity:'error',road:r.id,s:0,msg:'faixa '+id+' não consta em laneIds da via'});
      for(const n of l.nextLaneIds){const q=net.lanes[n];if(!q)L.push({severity:'error',road:r.id,s:0,msg:'faixa '+id+' aponta para faixa inexistente '+n});else if(!q.prevLaneIds.includes(id))L.push({severity:'error',road:r.id,s:0,msg:'link '+id+' -> '+n+' sem prevLaneIds'});}
      for(const n of l.prevLaneIds){const q=net.lanes[n];if(!q)L.push({severity:'error',road:r.id,s:0,msg:'faixa '+id+' tem anterior inexistente '+n});else if(!q.nextLaneIds.includes(id))L.push({severity:'error',road:r.id,s:0,msg:'link '+n+' -> '+id+' sem nextLaneIds'});}
      if(l.kind==='connector'&&(!l.nextLaneIds.length||!l.prevLaneIds.length))L.push({severity:'error',road:r.id,s:0,msg:'conector '+id+' sem entrada ou saída'});
    }
    for(const J of net.junctions){
      if(!J.polygonValid)L.push({severity:'error',road:J.arms[0]&&J.arms[0].roadId,s:J.arms[0]?J.arms[0].sCenter:0,msg:'polígono do cruzamento '+J.id+' inválido'});
      if(J.area<=0)L.push({severity:'error',road:null,s:0,msg:'cruzamento '+J.id+' com área não positiva'});
      for(const a of J.arms){
        if(!a.segId)L.push({severity:'warning',road:a.roadId,s:a.sCut,msg:'braço sem trecho em '+J.id});
      }
      const sorted=J.arms.slice().sort((a,b)=>a.ang-b.ang);
      for(let i=0;i<sorted.length;i++){const j=(i+1)%sorted.length;let d=sorted[j].ang-sorted[i].ang;if(d<=0)d+=TAU;if(d<.35)L.push({severity:'warning',road:sorted[i].roadId,s:sorted[i].sCenter,msg:'braços muito fechados em '+J.id+' ('+r4(d*180/PI)+'°)'});}
    }
    const errors=L.filter(q=>q.severity==='error').length,warnings=L.filter(q=>q.severity==='warning').length;
    net.report={ok:errors===0,errors,warnings,list:L};
    return net.report;
  }

  /* ===================== persistência versionada ===================== */
  const REFK=['s','x','y','z','e'];
  function save(net){
    net=net||cur;if(!net)return null;
    const roads=Object.keys(net.roads).map(id=>{
      const r=net.roads[id],R=r.referenceSpline,ref={closed:R.closed};
      for(const k of REFK)ref[k]=R[k].slice();
      return {id:r.id,name:r.name,kind:r.kind,nodes:r.nodes,ref,elevationProfile:r.elevationProfile,crossSection:r.crossSection,materialId:r.materialId,laneIds:r.laneIds,predecessor:r.predecessor,successor:r.successor,
        junctionId:r.junctionId,structures:r.structures,oneWay:r.oneWay,closed:r.closed,parent:r.parent,s0:r.s0,s1:r.s1,connector:r.connector||null};
    });
    return JSON.stringify({format:'neon-roads',version:VERSION,opts:net.opts,roads,lanes:Object.keys(net.lanes).map(k=>{return net.lanes[k];}),
      junctions:net.junctions,drains:net.drains,warnings:net.warnings});
  }
  function load(str,o){
    let d;
    try{d=typeof str==='string'?JSON.parse(str):str;}catch(e){return {ok:false,error:'JSON inválido'};}
    if(!d||d.format!=='neon-roads')return {ok:false,error:'formato desconhecido'};
    if(d.version!==VERSION)return {ok:false,error:'versão '+d.version+' não suportada (esperado '+VERSION+')'};
    if(!Array.isArray(d.roads)||!Array.isArray(d.lanes)||!Array.isArray(d.junctions))return {ok:false,error:'estrutura inválida'};
    const net={version:VERSION,opts:d.opts||{},roads:{},lanes:{},junctions:d.junctions,drains:d.drains||[],warnings:d.warnings||[],terrainHeight:(o&&o.terrainHeight)||null,stats:{},_idx:null};
    for(const r of d.roads){
      if(!r||!r.ref||!REFK.every(k=>Array.isArray(r.ref[k])&&r.ref[k].length===r.ref.s.length&&r.ref[k].every(fin))||r.ref.s.length<2)return {ok:false,error:'via inválida '+(r&&r.id)};
      const tpl=finalize(Object.assign({},r.crossSection.template)),R={n:r.ref.s.length,closed:!!r.ref.closed};
      for(const k of REFK)R[k]=r.ref[k].slice();
      frames(R);
      net.roads[r.id]=Object.assign({},r,{crossSection:{templateId:r.crossSection.templateId,template:tpl},referenceSpline:R,length:R.s[R.n-1],ref:undefined});
      delete net.roads[r.id].ref;
    }
    for(const l of d.lanes)net.lanes[l.id]=l;
    for(const id of Object.keys(net.lanes)){
      const l=net.lanes[id];
      if(!net.roads[l.roadId])return {ok:false,error:'faixa '+id+' sem via'};
      for(const n of l.nextLaneIds.concat(l.prevLaneIds))if(!net.lanes[n])return {ok:false,error:'link inválido '+id+' -> '+n};
    }
    for(const id of Object.keys(net.roads))for(const lid of net.roads[id].laneIds)if(!net.lanes[lid])return {ok:false,error:'laneIds inválido em '+id};
    net.stats={roads:Object.keys(net.roads).length,lanes:Object.keys(net.lanes).length,junctions:net.junctions.length,drains:net.drains.length,loaded:true};
    cur=net;validate(net);
    return {ok:true,net};
  }

  return {VERSION,TEMPLATES,resolveTemplate,templateFor,sectionPoints,profileZ,sampleCurve,makeCurve,simplify,resolveVias,encontrosDeNivel,build,validate,laneAt,nearestLane,nearestRoad,route,save,load,at,vertex,extrude,
    terrainMask,adaptHeight,daylight,shapeTerrain,CUTFILL,structureRuns,bridgeRuns,bridgePlan,pierSpec,BRIDGE,structureDist,STRUCT,meshProfile,meshSection,meshZ,drainSinks,drainLines,streetCells,STREET,flowAt,signalState,structureAt,
    geom:{earClip,polyArea,polySimple,segInter,inPoly,fitPlane,cornerGeom},
    get net(){return cur;},setNet(n){cur=n;},defaults:DEF};
})();
