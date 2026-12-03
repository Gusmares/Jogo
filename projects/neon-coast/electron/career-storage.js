/* Arquivo fixo do perfil: o servidor HTTP interno troca de porta a cada abertura. */
'use strict';
const {app,ipcMain}=require('electron');
const fs=require('fs'),path=require('path');
module.exports=function installCareerStorage(win,origin){
  const file=path.join(app.getPath('userData'),'career-v1.json');
  const allowed=event=>event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame.url.startsWith(origin+'/');
  const valid=data=>data&&data.version===1&&['money','deliveries','earned'].every(key=>Number.isSafeInteger(data[key])&&data[key]>=0)&&
    typeof data.equipped==='string'&&data.equipped.length<150&&['ownedSkins','ownedVehicles'].every(key=>Array.isArray(data[key])&&data[key].length<=1000&&data[key].every(id=>typeof id==='string'&&id.length<150));
  const read=event=>{
    if(!allowed(event)){event.returnValue={ok:false};return;}
    try{const data=JSON.parse(fs.readFileSync(file,'utf8'));event.returnValue=valid(data)?{ok:true,data}:{ok:false};}
    catch(error){event.returnValue=error.code==='ENOENT'?{ok:true,data:null}:{ok:false};}
  };
  const write=(event,data)=>{
    if(!allowed(event)||!valid(data)){event.returnValue=false;return;}
    try{
      const json=JSON.stringify(data);if(json.length>65536){event.returnValue=false;return;}
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file+'.tmp',json,'utf8');fs.renameSync(file+'.tmp',file);
      event.returnValue=true;
    }catch(error){console.warn('Não foi possível salvar a carreira:',error.message);event.returnValue=false;}
  };
  ipcMain.on('neon:career-read',read);ipcMain.on('neon:career-write',write);
  win.once('closed',()=>{ipcMain.removeListener('neon:career-read',read);ipcMain.removeListener('neon:career-write',write);});
};
