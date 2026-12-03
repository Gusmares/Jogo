'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('neonDesktop', {
  quit: () => ipcRenderer.send('neon:quit'),
  fullscreen: () => ipcRenderer.send('neon:fullscreen'),
  loadCareer: () => ipcRenderer.sendSync('neon:career-read'),
  saveCareer: data => ipcRenderer.sendSync('neon:career-write',data)
});
