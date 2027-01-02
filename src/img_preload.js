// Jembatan sempit untuk jendela olah gambar tersembunyi (kompres, ubah ukuran, putar, potong, ubah format)
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('imgAPI', {
  start: () => ipcRenderer.invoke('img:start'),
  next: () => ipcRenderer.invoke('img:next'),
  result: (m) => ipcRenderer.invoke('img:result', m),
  done: (err) => ipcRenderer.send('img:done', err ? String(err).slice(0, 300) : null)
});
