const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const ENGINE = path.resolve(__dirname, '..');
const PROJECT = path.resolve(ENGINE, '..', 'projects', 'neon-coast');
const outDir = path.join(process.env.USERPROFILE, 'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores', 'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'chao-branco-fix');
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-chao-diag2-' + Date.now()));
  const statics = require(path.join(ENGINE, 'tools', 'static-server.js'))(PROJECT, { '/__ed/': path.join(ENGINE, 'editor') });
  const api = require(path.join(ENGINE, 'app', 'engine-api.js'))({ root: PROJECT, engine: ENGINE, desktop: true, recent: () => [], pick: async () => [], play: async () => {}, reveal: () => {}, abrirSite: () => {}, openProject: async () => false });
  const server = http.createServer((req, res) => { if (!api(req, res)) statics(req, res); });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1400, height: 800, show: false, webPreferences: { contextIsolation: true, backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', ev => { if (ev.level >= 2) errors.push(String(ev.message||'').slice(0,300)); });
  win.webContents.once('did-finish-load', async () => {
    try {
      const info = await win.webContents.executeJavaScript(`(async()=>{
        for(let i=0;i<160&&(typeof ED==='undefined'||document.getElementById('edBoot'));i++) await new Promise(r=>setTimeout(r,500));
        if(typeof ED==='undefined') return {ok:false};
        await new Promise(r=>setTimeout(r,8000));
        try{ cam.position.set(-62,45,1784); camTarget.set(-40,22,1760); cam.lookAt(-40,22,1760);}catch(e){}
        renderer.render(scene,camera);
        const tile = TERRAIN && TERRAIN.tiles && TERRAIN.tiles[0];
        const mat = tile && tile.mesh && tile.mesh.material;
        const props = mat && renderer.properties.get(mat);
        const prog = props && (props.currentProgram || props.program);
        let samplers=[], fragSrc='', vertSrc='', maxF=0, used=0;
        try{
          const gl=renderer.getContext();
          maxF=gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
          if(prog && prog.program){
            const n=gl.getProgramParameter(prog.program, gl.ACTIVE_UNIFORMS);
            for(let i=0;i<n;i++){
              const u=gl.getActiveUniform(prog.program,i);
              if(u && /sampler/i.test(u.type===gl.SAMPLER_2D?'sampler2D':(u.type===gl.SAMPLER_CUBE?'samplerCube':String(u.type))) || (u&&(u.type===gl.SAMPLER_2D||u.type===gl.SAMPLER_2D_SHADOW||u.type===(gl.SAMPLER_2D_SHADOW||0x8B62)))){
                samplers.push(u.name+'#'+u.type);
              }
              // also catch by name heuristic
              if(u && /Map|map|Color|Normal|Tracks|Det|Drops|Cover|Shadow|pack|pbr|sand|soil|rain|wet|altura|estrada/i.test(u.name) && u.size){
                if(!samplers.includes(u.name)) {/* checked below */}
              }
            }
            // re-scan properly
            samplers=[];
            for(let i=0;i<n;i++){
              const u=gl.getActiveUniform(prog.program,i);
              if(!u) continue;
              if(u.type===gl.SAMPLER_2D || u.type===0x8B5E || u.type===0x8B62 || u.type===0x8DC1) samplers.push(u.name);
            }
            used=samplers.length;
            const ext=gl.getExtension('WEBGL_debug_shaders');
            if(ext){ try{ fragSrc=ext.getTranslatedShaderSource(props.fragmentShader).slice(0,200);}catch(e){} }
          }
        }catch(e){ return {ok:true,err:String(e.message||e)}; }
        const color = mat && mat.color ? mat.color.getHexString() : null;
        const mapOk = !!(mat && mat.map && mat.map.image);
        const packU = props && props.uniforms;
        let packReady=null, packColorSz=null;
        try{
          // force compile by rendering
          tile.mesh.visible=true;
          renderer.compile(scene,camera);
          const p2=renderer.properties.get(mat);
          const pr=p2.currentProgram||p2.program;
          const gl=renderer.getContext();
          samplers=[];
          if(pr&&pr.program){
            const n=gl.getProgramParameter(pr.program, gl.ACTIVE_UNIFORMS);
            for(let i=0;i<n;i++){ const u=gl.getActiveUniform(pr.program,i); if(u&&(u.type===gl.SAMPLER_2D||u.type===0x8B62||u.type===0x8DC1||u.type===0x8B5E)) samplers.push(u.name); }
          }
        }catch(e){}
        return {
          ok:true, tiles: TERRAIN.tiles.length, color, mapOk,
          mapSize: mat&&mat.map&&mat.map.image?[mat.map.image.width||mat.map.image.naturalWidth, mat.map.image.height||mat.map.image.naturalHeight]:null,
          maxF, used: samplers.length, samplers,
          csm: typeof CSM!=='undefined'?!!CSM: (typeof window.__csm!=='undefined'),
          sunShadow: !!(sunLight&&sunLight.castShadow),
          dirLights: scene.children.filter(o=>o.isDirectionalLight).map(l=>({i:l.intensity,sh:!!l.castShadow,vis:l.visible})),
          hemi: hemi&&hemi.intensity,
          POST: {linear:POST.linear,hdr:POST.hdr,enabled:POST.enabled,gain:POST.gain,ssao:POST.ssao},
          libOn: TerrenoMateriais.uniformes.libOn.value,
          gramaLib: TerrenoMateriais.uniformes.gramaLib.value,
          programs: renderer.info.programs&&renderer.info.programs.length,
          mem: renderer.info.memory,
          errors: (window.__shaderErrors||[])
        };
      })()`);
      fs.writeFileSync(path.join(outDir,'diag-samplers.json'), JSON.stringify({...info, consoleErrors: errors.slice(0,30)}, null, 2));
      fs.writeFileSync(path.join(outDir,'diag-samplers.png'), (await win.webContents.capturePage()).toPNG());
      console.log(JSON.stringify(info,null,2));
      app.exit(0);
    } catch(e){ console.error(e); app.exit(4); }
  });
  win.loadURL('http://127.0.0.1:'+server.address().port+'/__ed/editor.html');
});
