// Единственный мост между окном и программой: эти команды и больше ничего.
const { contextBridge, ipcRenderer } = require('electron');

const call = async (name, arg) => {
  const r = await ipcRenderer.invoke(name, arg);
  if (r.error) throw new Error(r.error);
  return r.value;
};
contextBridge.exposeInMainWorld('app', {
  mac: process.platform === 'darwin',
  state: () => call('state'),
  chrome: () => call('chrome'),
  free: (check) => call('free', check),
  find: (sku) => call('find', sku),
  start: (mode, skus) => call('start', { mode, skus }),
  repeat: (sku, platform) => call('repeat', { sku, platform }),
  approve: (skus) => call('approve', skus),
  stop: () => call('stop'),
  on: (listener) => ipcRenderer.on('event', (_, name, data) => listener(name, data)),
});
