const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('consola', {
  historico: () => ipcRenderer.invoke('consola:historico'),
  aoLinha: (f) => ipcRenderer.on('consola:linha', (_e, t) => f(t)),
  limpar: () => ipcRenderer.invoke('consola:limpar'),
});
