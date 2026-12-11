const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('airoom', {
  info: () => ipcRenderer.invoke('app:info'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),
  setKey: (agentId, key) => ipcRenderer.invoke('key:set', agentId, key),
  keyStatus: () => ipcRenderer.invoke('key:status'),
  pickFolder: () => ipcRenderer.invoke('folder:pick'),
  openFolder: (p) => ipcRenderer.invoke('folder:open', p),
  listJobs: () => ipcRenderer.invoke('jobs:list'),
  deleteJob: (id) => ipcRenderer.invoke('jobs:delete', id),
  start: (job) => ipcRenderer.invoke('job:start', job),
  stop: () => ipcRenderer.invoke('job:stop'),
  connectStatus: () => ipcRenderer.invoke('connect:status'),
  connect: (id) => ipcRenderer.invoke('connect:run', id),
  onConnectLog: (fn) => ipcRenderer.on('connect:log', (_e, ev) => fn(ev)),
  getUsage: () => ipcRenderer.invoke('usage:get'),
  getLocalUsage: () => ipcRenderer.invoke('usage:local'),
  onEvent: (fn) => ipcRenderer.on('job:event', (_e, ev) => fn(ev)),
});
