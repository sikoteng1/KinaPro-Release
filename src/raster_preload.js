// Jembatan sempit untuk jendela rasterisasi tersembunyi (kompres PDF mode maksimal)
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('rasterAPI', {
  start: () => ipcRenderer.invoke('raster:start'),
  page: (i, w, h, bytes, n, total) => ipcRenderer.invoke('raster:page', { i, w, h, bytes, n, total }),
  done: (err) => ipcRenderer.send('raster:done', err ? String(err).slice(0, 300) : null)
});
