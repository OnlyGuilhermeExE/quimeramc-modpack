const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('quimera', {
  jogar: () => ipcRenderer.invoke('jogar'),
  sair: () => ipcRenderer.invoke('sair'),
  aoStatus: (f) => ipcRenderer.on('status', (_e, d) => f(d)),
});
