'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ArjNative', {
  exitApp: () => ipcRenderer.send('arj:exit'),
  stayApp: () => ipcRenderer.send('arj:stay'),
  saveFile: (name, data) => ipcRenderer.invoke('arj:save-file', { name, data }),
  openFiles: (kind) => ipcRenderer.invoke('arj:open-files', { kind }),
});
