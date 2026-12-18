const { contextBridge, ipcRenderer } = require('electron');
const chamar = (canal) => (...a) => ipcRenderer.invoke(canal, ...a);

contextBridge.exposeInMainWorld('quimera', {
  jogar: chamar('jogar'),
  sair: chamar('sair'),
  minimizar: chamar('minimizar'),
  aoStatus: (f) => ipcRenderer.on('status', (_e, d) => f(d)),
  ajustes: { ler: chamar('ajustes:ler'), salvar: chamar('ajustes:salvar') },
  servidor: chamar('servidor:status'),
  ranking: chamar('ranking'),
  console: chamar('consola:abrir'),
  conta: { salva: chamar('conta:salva'), entrar: chamar('conta:entrar'), sair: chamar('conta:sair') },
  skin: { escolher: chamar('skin:escolher'), aplicar: chamar('skin:aplicar') },
  chat: {
    iniciar: chamar('chat:iniciar'), enviar: chamar('chat:enviar'),
    aoMensagem: (f) => ipcRenderer.on('chat:msg', (_e, m) => f(m)),
    aoEstado: (f) => ipcRenderer.on('chat:estado', (_e, s) => f(s)),
  },
  pasta: chamar('pasta'),
  link: chamar('link'),
});
