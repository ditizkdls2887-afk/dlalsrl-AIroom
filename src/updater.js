// 자동 업데이트: 공개 저장소(dlalsrl-AIroom-releases)의 릴리스에서 새 버전을 확인하고 받아 둡니다.
// 받은 뒤에는 "다시 시작하면 업데이트"로 알리고, 그냥 앱을 꺼도 끌 때 설치됩니다.
const { app } = require('electron');

let autoUpdater = null;
let state = { status: 'idle' }; // idle | checking | downloading | ready | latest | error | dev
let notify = () => {};
let timer = null;

function set(patch) {
  state = { ...state, ...patch };
  notify(state);
}

function setupUpdater(onChange) {
  notify = onChange;
  if (!app.isPackaged) {
    set({ status: 'dev' });
    return;
  }
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (err) {
    set({ status: 'error', message: String(err.message || err) });
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.on('checking-for-update', () => set({ status: 'checking' }));
  autoUpdater.on('update-available', (info) => set({ status: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent || 0) }));
  autoUpdater.on('update-not-available', () => set({ status: 'latest' }));
  autoUpdater.on('update-downloaded', (info) => set({ status: 'ready', version: info.version }));
  autoUpdater.on('error', (err) => {
    // 이미 받아 둔 업데이트가 있으면 그 상태를 유지합니다.
    if (state.status !== 'ready') set({ status: 'error', message: String((err && err.message) || err).slice(0, 300) });
  });
  setTimeout(() => checkForUpdates(false), 5000);
  timer = setInterval(() => checkForUpdates(false), 4 * 60 * 60 * 1000);
}

async function checkForUpdates() {
  if (!autoUpdater) return state;
  if (state.status === 'ready' || state.status === 'downloading') return state;
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    set({ status: 'error', message: String((err && err.message) || err).slice(0, 300) });
  }
  return state;
}

function installUpdate() {
  if (autoUpdater && state.status === 'ready') {
    clearInterval(timer);
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
  }
}

const updateState = () => state;

module.exports = { setupUpdater, checkForUpdates, installUpdate, updateState };
