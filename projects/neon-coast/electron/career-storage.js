/* Arquivo fixo do perfil: o servidor HTTP interno troca de porta a cada abertura.
   career-v2.json é a carreira atual. career-v1.json (formato antigo) só é lido na migração e nunca é alterado. */
'use strict';
const {app,ipcMain}=require('electron');
const fs=require('fs'),path=require('path');
const MAX_BYTES=4*1024*1024;                       // garagem com o dano de muitos carros
const valid=(data,version)=>!!data&&data.version===version&&['money','deliveries','earned'].every(key=>Number.isSafeInteger(data[key])&&data[key]>=0)&&
  typeof data.equipped==='string'&&data.equipped.length<150&&['ownedSkins','ownedVehicles'].every(key=>Array.isArray(data[key])&&data[key].length<=1000&&data[key].every(id=>typeof id==='string'&&id.length<150))&&
  (data.garage===undefined||(!!data.garage&&typeof data.garage==='object'&&!Array.isArray(data.garage)));
/* null = não existe; erro de leitura (permissão, disco) sobe para não ser tratado como carreira vazia */
function parse(file){
  let text;
  try{text=fs.readFileSync(file,'utf8');}catch(error){if(error.code==='ENOENT')return null;throw error;}
  try{return {data:JSON.parse(text)};}catch(error){return {data:null};}
}
function readCareerFiles(dir){
  try{
    const file=path.join(dir,'career-v2.json'),current=parse(file);
    if(current){
      if(valid(current.data,2))return {ok:true,data:current.data};
      if(current.data&&current.data.version>2)return {ok:false};          // de um jogo mais novo: não tocar
      fs.copyFileSync(file,file+'.corrompido-'+Date.now());               // guarda antes de qualquer regravação
    }
    const old=parse(path.join(dir,'career-v1.json'));
    return {ok:true,data:old&&valid(old.data,1)?old.data:null};
  }catch(error){console.warn('Não foi possível ler a carreira:',error.message);return {ok:false};}
}
function writeCareerFile(dir,data){
  if(!valid(data,2))return false;
  try{
    const json=JSON.stringify(data);if(Buffer.byteLength(json)>MAX_BYTES)return false;
    const file=path.join(dir,'career-v2.json'),current=parse(file);
    if(current&&current.data&&current.data.version>2)return false;
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(file+'.tmp',json,'utf8');fs.renameSync(file+'.tmp',file);
    return true;
  }catch(error){console.warn('Não foi possível salvar a carreira:',error.message);return false;}
}
module.exports=function installCareerStorage(win,origin){
  const dir=app.getPath('userData');
  const allowed=event=>event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame.url.startsWith(origin+'/');
  const read=event=>{event.returnValue=allowed(event)?readCareerFiles(dir):{ok:false};};
  const write=(event,data)=>{event.returnValue=allowed(event)&&writeCareerFile(dir,data);};
  ipcMain.on('neon:career-read',read);ipcMain.on('neon:career-write',write);
  win.once('closed',()=>{ipcMain.removeListener('neon:career-read',read);ipcMain.removeListener('neon:career-write',write);});
};
module.exports.readCareerFiles=readCareerFiles;module.exports.writeCareerFile=writeCareerFile;
