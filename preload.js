const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);
const on = (ch) => (cb) => {
  const fn = (_e, ...args) => cb(...args);
  ipcRenderer.on(ch, fn);
  return () => ipcRenderer.removeListener(ch, fn);
};

contextBridge.exposeInMainWorld('api', {
  state: invoke('state'),
  detect: invoke('detect'),
  recommend: invoke('recommend'),
  createRoom: invoke('room:create'),
  updateRoom: invoke('room:update'),
  deleteRoom: invoke('room:delete'),
  clearRoom: invoke('room:clear'),
  send: invoke('room:send'),
  stop: invoke('room:stop'),
  openFolder: invoke('room:openFolder'),
  pickFolder: invoke('pickFolder'),
  install: invoke('provider:install'),
  login: invoke('provider:login'),
  loginInput: invoke('provider:loginInput'),
  cancelAuth: invoke('provider:cancel'),
  authStates: invoke('provider:authStates'),
  openUrl: invoke('openUrl'),
  onAuth: on('auth'),
  getUsage: invoke('usage:get'),
  refreshUsage: invoke('usage:refresh'),
  resetUsage: invoke('usage:reset'),
  onUsage: on('usage'),
  saveSettings: invoke('settings:save'),
  firstRunDone: invoke('firstRun:done'),
  openExternal: invoke('openExternal'),
  checkUpdate: invoke('update:check'),
  installUpdate: invoke('update:install'),
  onUpdate: on('update'),
  onRoom: on('room-updated'),
  onLog: on('log'),
  onProviders: on('providers'),
  onRunning: on('running'),
  onActivity: on('activity'),
});
