const { app, BrowserWindow, ipcMain, shell, dialog, Notification, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { Store } = require('./src/store');
const providers = require('./src/providers');
const auth = require('./src/auth');
const { readCodexRolloutLimits } = require('./src/usage');
const { handleRequest, recommendRoles } = require('./src/orchestrator');
const { PRESETS } = require('./src/presets');
const { setupUpdater, checkForUpdates, installUpdate, updateState } = require('./src/updater');

let win;
let store;
const jobs = new Map(); // roomId -> AbortController
const activity = new Map(); // roomId -> { role: state }
let providerStatus = {};

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function roomsRoot() {
  const s = store.data.settings.roomsRoot;
  return s && s.trim() ? s : path.join(app.getPath('documents'), 'AIroom');
}

function safeName(name) {
  return (name || '방').replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || '방';
}

function availableProviders() {
  const ok = Object.values(providerStatus).filter((p) => p.installed).map((p) => p.id);
  return ok.length ? ok : ['claude'];
}

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

function pushRoom(room) {
  send('room-updated', room);
  store.save();
}

function publicState() {
  return {
    rooms: store.data.rooms,
    settings: store.data.settings,
    providers: providerStatus,
    providerInfo: providers.PROVIDERS,
    running: [...jobs.keys()],
    activity: Object.fromEntries(activity),
    version: app.getVersion(),
    firstRun: store.data.firstRun,
    dataFolder: path.dirname(store.file),
    loadProblem: !!store.loadProblem,
    update: updateState(),
    usage: usageSummary(),
    presets: PRESETS.map(({ key, label, desc }) => ({ key, label, desc })),
  };
}

function makeRoom({ name, mode, soloProvider, folder, roles, preset }) {
  const id = uid();
  const dir = folder && folder.trim() ? folder : path.join(roomsRoot(), `${safeName(name)}-${id.slice(-4)}`);
  fs.mkdirSync(dir, { recursive: true });
  return {
    id,
    name: name || '새 방',
    mode: mode || 'team',
    soloProvider: soloProvider || availableProviders()[0],
    soloModel: '',
    soloEffort: 'medium',
    folder: dir,
    permission: 'edit',
    preset: preset || '',
    roles: roles || recommendRoles(availableProviders(), preset),
    messages: [],
    logs: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

function sampleRoom() {
  const room = makeRoom({ name: '시작 가이드', mode: 'team', roles: recommendRoles(['claude', 'codex', 'gemini']) });
  room.sample = true;
  const m = (role, provider, text) => ({ id: uid(), role, provider, text, ts: Date.now() });
  room.messages = [
    m('user', null, '가게 소개 페이지를 만들어 주세요. 영업시간과 오시는 길도 넣어 주세요.'),
    m('lead', 'claude', '만들기는 클로드, 검토는 코덱스가 맡습니다. 만든 AI와 다른 AI가 살펴봅니다.'),
    m('build', 'claude', '소개, 영업시간, 오시는 길을 넣어 index.html 을 만들었습니다.'),
    m('review', 'codex', '두 곳을 고쳐야 합니다.\n1. 휴무일이 빠졌습니다.\n2. 휴대폰에서 지도가 화면 밖으로 넘칩니다.\n판정: 수정 필요'),
    m('build', 'claude', '휴무일을 넣고, 지도 너비를 화면에 맞췄습니다.'),
    m('review', 'codex', '두 곳 모두 고쳐졌습니다.\n판정: 통과'),
    m('lead', 'claude', '만들기가 두 곳을 고쳤고, 코덱스가 다시 확인했습니다. 완성했습니다.\n\n이 방은 예시입니다. 왼쪽 위 **+ 새 방**으로 내 방을 만들어 보세요.'),
  ];
  return room;
}

/* ---------- 사용량 ---------- */
function usageData() {
  store.data.usage = store.data.usage || [];
  store.data.limits = store.data.limits || {};
  return store.data;
}

function recordUsage(room, { role, provider, usage, msgId }) {
  const d = usageData();
  const rec = {
    ts: Date.now(),
    roomId: room.id,
    roomName: room.name,
    role,
    provider,
    input: usage.input || 0,
    output: usage.output || 0,
    cached: usage.cached || 0,
    costUsd: typeof usage.costUsd === 'number' ? usage.costUsd : null,
    durationMs: usage.durationMs || 0,
  };
  d.usage.push(rec);
  if (d.usage.length > 5000) d.usage.splice(0, d.usage.length - 5000);
  if (usage.limits && usage.limits.length) d.limits[provider] = { items: usage.limits, at: Date.now(), source: 'run' };
  if (provider === 'gemini') refreshAgyQuota();
  const msg = room.messages.find((m) => m.id === msgId);
  if (msg) msg.usage = { input: rec.input, output: rec.output, cached: rec.cached, costUsd: rec.costUsd };
  store.save();
  send('usage', usageSummary());
}

function sumRecs(recs) {
  const t = { input: 0, output: 0, cached: 0, costUsd: 0, hasCost: false, runs: 0 };
  for (const r of recs) {
    t.input += r.input;
    t.output += r.output;
    t.cached += r.cached;
    if (typeof r.costUsd === 'number') { t.costUsd += r.costUsd; t.hasCost = true; }
    t.runs++;
  }
  return t;
}

function usageSummary() {
  const d = usageData();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  const byProvider = {};
  for (const id of providers.PROVIDER_IDS) {
    const recs = d.usage.filter((r) => r.provider === id);
    byProvider[id] = {
      today: sumRecs(recs.filter((r) => r.ts >= startOfDay.getTime())),
      week: sumRecs(recs.filter((r) => r.ts >= weekAgo)),
      all: sumRecs(recs),
      limits: d.limits[id] || null,
    };
  }
  const rooms = {};
  for (const r of d.usage) {
    const k = r.roomId;
    rooms[k] = rooms[k] || { roomId: k, roomName: r.roomName, byProvider: {} };
    rooms[k].roomName = (store.room(k) || {}).name || r.roomName;
    const bp = (rooms[k].byProvider[r.provider] = rooms[k].byProvider[r.provider] || { input: 0, output: 0, cached: 0, costUsd: 0, hasCost: false, runs: 0 });
    bp.input += r.input; bp.output += r.output; bp.cached += r.cached; bp.runs++;
    if (typeof r.costUsd === 'number') { bp.costUsd += r.costUsd; bp.hasCost = true; }
  }
  return { byProvider, rooms: Object.values(rooms), recent: d.usage.slice(-40).reverse(), since: d.usage.length ? d.usage[0].ts : null };
}

// 앱 밖에서 쓴 코덱스 한도 %도 코덱스 실행 기록에서 읽어 둡니다.
function refreshCodexLimits() {
  try {
    const r = readCodexRolloutLimits(0);
    const d = usageData();
    if (r && (!d.limits.codex || r.at > d.limits.codex.at)) {
      d.limits.codex = { items: r.limits, at: r.at, source: 'rollout' };
      store.save();
    }
  } catch { /* 없음 */ }
}

function storeAgyQuota(q) {
  if (!q || !q.ok) return false;
  usageData().limits.gemini = { items: q.limits, at: q.at || Date.now(), source: 'quota' };
  store.save();
  return true;
}

async function refreshAgyQuota() {
  try {
    if (storeAgyQuota(await providers.agyQuota(store.data.settings))) send('usage', usageSummary());
  } catch { /* 못 읽음 */ }
}

async function refreshProviders() {
  refreshCodexLimits();
  const results = await Promise.all(providers.PROVIDER_IDS.map((id) => providers.detect(id, store.data.settings)));
  providerStatus = Object.fromEntries(results.map((r) => [r.id, r]));
  storeAgyQuota(providers.getLastAgyQuota());
  send('providers', providerStatus);
  send('usage', usageSummary());
  return providerStatus;
}

function appendLog(room, line) {
  const entry = { ts: Date.now(), line };
  room.logs = room.logs || [];
  room.logs.push(entry);
  if (room.logs.length > 1500) room.logs.splice(0, room.logs.length - 1500);
  send('log', room.id, entry);
}

async function runRoom(roomId, text) {
  const room = store.room(roomId);
  if (!room || jobs.has(roomId)) return false;
  const ctrl = new AbortController();
  jobs.set(roomId, ctrl);
  activity.set(roomId, {});
  room.sample = false;
  room.messages.push({ id: uid(), role: 'user', text, ts: Date.now() });
  room.updatedAt = Date.now();
  pushRoom(room);
  send('running', [...jobs.keys()]);

  const ctx = {
    room,
    settings: store.data.settings,
    signal: ctrl.signal,
    messages: () => room.messages,
    post: (msg) => {
      const id = uid();
      room.messages.push({ id, ts: Date.now(), ...msg });
      room.updatedAt = Date.now();
      pushRoom(room);
      return id;
    },
    update: (id, patch) => {
      const msg = room.messages.find((x) => x.id === id);
      if (msg) Object.assign(msg, patch);
      pushRoom(room);
    },
    setActivity: (role, state) => {
      const a = activity.get(roomId) || {};
      a[role] = state;
      activity.set(roomId, a);
      send('activity', roomId, a);
    },
    recordUsage: (info) => recordUsage(room, info),
    run: (role, provider, opts) =>
      providers.runAgent(provider, opts, store.data.settings, {
        signal: ctrl.signal,
        onLine: (l) => appendLog(room, `[${providers.PROVIDERS[provider]?.label || provider}·${role}] ${l}`),
      }),
  };

  try {
    await handleRequest(ctx, text);
  } catch (err) {
    ctx.post({ role: 'system', text: `오류가 났습니다: ${err.message}` });
  } finally {
    for (const msg of room.messages) {
      if (msg.pending) {
        msg.pending = false;
        msg.error = true;
        msg.text = msg.text || '중지했습니다.';
      }
    }
    jobs.delete(roomId);
    activity.delete(roomId);
    pushRoom(room);
    send('running', [...jobs.keys()]);
    send('activity', roomId, {});
    store.flush();
    if (!ctrl.signal.aborted && win && !win.isFocused() && Notification.isSupported()) {
      new Notification({ title: 'AIroom', body: `「${room.name}」 작업이 끝났습니다.` }).show();
    }
  }
  return true;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 980,
    minHeight: 640,
    title: 'AIroom',
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: store.data.settings.theme === 'dark' ? '#17181a' : '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function registerIpc() {
  ipcMain.handle('state', () => publicState());
  ipcMain.handle('detect', () => refreshProviders());
  ipcMain.handle('usage:get', () => {
    refreshCodexLimits();
    return usageSummary();
  });
  ipcMain.handle('usage:reset', () => {
    store.data.usage = [];
    store.save();
    const s = usageSummary();
    send('usage', s);
    return s;
  });
  ipcMain.handle('recommend', (_e, preset) => recommendRoles(availableProviders(), preset));

  ipcMain.handle('room:create', (_e, opts) => {
    const room = makeRoom(opts || {});
    store.data.rooms.unshift(room);
    store.save();
    return room;
  });
  ipcMain.handle('room:update', (_e, id, patch) => {
    const room = store.room(id);
    if (!room) return null;
    const allowed = ['name', 'mode', 'soloProvider', 'soloModel', 'soloEffort', 'roles', 'permission', 'folder', 'preset'];
    for (const k of allowed) if (k in patch) room[k] = patch[k];
    if (patch.folder) fs.mkdirSync(patch.folder, { recursive: true });
    room.updatedAt = Date.now();
    pushRoom(room);
    return room;
  });
  ipcMain.handle('room:delete', (_e, id) => {
    const ctrl = jobs.get(id);
    if (ctrl) ctrl.abort();
    store.data.rooms = store.data.rooms.filter((r) => r.id !== id);
    store.save();
    return true;
  });
  ipcMain.handle('room:clear', (_e, id) => {
    const room = store.room(id);
    if (!room || jobs.has(id)) return null;
    room.messages = [];
    room.logs = [];
    pushRoom(room);
    return room;
  });
  ipcMain.handle('room:send', (_e, id, text) => {
    runRoom(id, String(text || '').trim());
    return true;
  });
  ipcMain.handle('room:stop', (_e, id) => {
    const ctrl = jobs.get(id);
    if (ctrl) ctrl.abort();
    return true;
  });
  ipcMain.handle('room:openFolder', (_e, id) => {
    const room = store.room(id);
    if (room) {
      fs.mkdirSync(room.folder, { recursive: true });
      shell.openPath(room.folder);
    }
  });
  ipcMain.handle('pickFolder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });

  // 설치·로그인은 창 없이 뒤에서 진행하고, 상태는 'auth' 이벤트로 화면에 알립니다.
  const onAuth = (st) => {
    send('auth', st);
    if (st.status === 'success') refreshProviders();
  };
  ipcMain.handle('provider:install', async (_e, id) => {
    const info = providers.PROVIDERS[id];
    if (!info.npmPackage) {
      // Antigravity CLI 는 npm 이 아니라 공식 설치 프로그램으로 깝니다.
      shell.openExternal(info.installUrl);
      return { ok: false, reason: 'url' };
    }
    if (!(await providers.hasNpm())) {
      shell.openExternal('https://nodejs.org/ko/download');
      return { ok: false, reason: 'node' };
    }
    auth.start(id, 'install', store.data.settings, onAuth);
    return { ok: true };
  });
  ipcMain.handle('provider:login', (_e, id) => {
    auth.start(id, 'login', store.data.settings, onAuth);
    return { ok: true };
  });
  ipcMain.handle('provider:loginInput', (_e, id, text) => {
    const ok = auth.input(id, text);
    const st = auth.states()[id];
    if (st) send('auth', st);
    return ok;
  });
  ipcMain.handle('provider:cancel', (_e, id) => {
    auth.cancel(id);
    send('auth', { id, status: 'cancelled' });
    return true;
  });
  ipcMain.handle('provider:authStates', () => auth.states());
  ipcMain.handle('openUrl', (_e, url) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
  });

  ipcMain.handle('settings:save', (_e, s) => {
    store.data.settings = { ...store.data.settings, ...s };
    store.save();
    nativeTheme.themeSource = store.data.settings.theme === 'dark' ? 'dark' : 'light';
    return store.data.settings;
  });
  ipcMain.handle('firstRun:done', () => {
    store.data.firstRun = false;
    store.save();
  });
  ipcMain.handle('update:check', () => checkForUpdates(true));
  ipcMain.handle('update:install', () => {
    for (const c of jobs.values()) c.abort();
    if (store) store.flush();
    installUpdate();
  });
  ipcMain.handle('openExternal', (_e, url) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('com.dlalsrl.airoom');
    const dataFile = process.env.AIROOM_DATA || path.join(app.getPath('userData'), 'airoom-data.json');
    store = new Store(dataFile);
    if (!process.env.AIROOM_LOG_DIR) process.env.AIROOM_LOG_DIR = path.join(path.dirname(dataFile), 'logs');
    // 처음 설치했을 때만 예시 방을 넣습니다(기록 파일이 있는데 못 읽은 경우엔 넣지 않음).
    if (!store.existed && !store.data.rooms.length) {
      try {
        store.data.rooms.push(sampleRoom());
      } catch { /* 폴더를 못 만들어도 앱은 켜집니다 */ }
      store.save();
    }
    nativeTheme.themeSource = store.data.settings.theme === 'dark' ? 'dark' : 'light';
    registerIpc();
    createWindow();
    refreshProviders();
    setupUpdater((st) => send('update', st));
  });
  app.on('before-quit', () => {
    for (const c of jobs.values()) c.abort();
    auth.cancelAll();
    if (store) store.flush();
  });
  app.on('window-all-closed', () => app.quit());
}
