/* Confere persistência nativa ao fechar a janela e reabrir em outra porta HTTP. */
'use strict';
const {app,BrowserWindow}=require('electron'),fs=require('fs'),path=require('path'),http=require('http'),os=require('os');
const root=path.resolve(__dirname,'..'),profile=fs.mkdtempSync(path.join(os.tmpdir(),'neon-native-career-'));
app.setPath('userData',profile);app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.on('window-all-closed',()=>{}); // O teste reabre outra janela antes de encerrar o processo.
app.whenReady().then(async()=>{
  const timeout=setTimeout(()=>{console.error('Tempo esgotado');app.exit(2);},150000);
  const open=async()=>{
    const server=http.createServer(require('../electron/static-server')(root));await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const origin='http://127.0.0.1:'+server.address().port;
    const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,preload:path.join(root,'electron/preload.js')}});
    require('../electron/career-storage')(win,origin);
    win.webContents.on('console-message',e=>{if(e.level==='error')console.error(e.message);});
    await win.loadURL(origin+'/index.html');await win.webContents.executeJavaScript('Promise.all([economyReady,menuReady])');
    return {win,origin};
  };
  try{
    const first=await open(),run=code=>first.win.webContents.executeJavaScript(code,true);
    const save=await run(`(async()=>{started=true;changeMoney(20000);const skin=await buyItem('skin','player_argentina'),car=await buyItem('vehicle','vw_fusca');if(!skin.ok||!car.ok)throw Error('Compra nativa falhou: '+JSON.stringify({skin,car,read:neonDesktop.loadCareer()}));await wearOutfit('player_argentina');return careerSnapshot();})()`);
    const file=path.join(profile,'career-v2.json');
    if(JSON.stringify(JSON.parse(fs.readFileSync(file,'utf8')))!==JSON.stringify(save))throw Error('Arquivo não corresponde à carreira');
    const rejected=await run(`neonDesktop.saveCareer({...careerSnapshot(),money:-1})`);if(rejected)throw Error('Aceitou saldo inválido');
    const originalWrite=fs.writeFileSync;
    try{
      fs.writeFileSync=function(filename,...args){if(String(filename)===file+'.tmp')throw Error('Falha de disco simulada');return originalWrite.call(fs,filename,...args);};
      const unchanged=await run(`(async()=>{const before=money,result=await buyItem('skin','player_bbthin');return !result.ok&&money===before&&!ownsOutfit('player_bbthin');})()`);
      if(!unchanged)throw Error('Falha de disco cobrou a compra');
    }finally{fs.writeFileSync=originalWrite;}
    first.win.destroy();
    const second=await open();if(first.origin===second.origin)throw Error('Portas deveriam ser diferentes');
    const result=await second.win.webContents.executeJavaScript(`({save:careerSnapshot(),actor:player.actor.type.id,browserSave:localStorage.getItem(ECONOMY_KEY)})`);
    if(JSON.stringify(result.save)!==JSON.stringify(save)||result.actor!==save.equipped||result.browserSave!==null)throw Error('Não restaurou o arquivo ao mudar de porta');
    console.log(JSON.stringify({ok:true,checks:['Compras gravadas no arquivo do perfil','Dados inválidos rejeitados','Falha de disco preserva dinheiro e propriedade','Janela nova em outra porta restaura saldo, compras e skin sem localStorage']},null,2));
    clearTimeout(timeout);app.exit(0);
  }catch(error){console.error(error);clearTimeout(timeout);app.exit(1);}
});
