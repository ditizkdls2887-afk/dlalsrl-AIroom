const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const store = require('./store');
const { runJob } = require('./workflow');
const { AGENTS, DEFAULT_CLI } = require('./providers');
const connector = require('./connect');
const usage = require('./usage');

let win;
let current = null; // { controller, record }

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: 'AIroom',
    backgroundColor: '#14121f',
    show: false,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  app.setAppUserModelId('com.dlalsrl.airoom');
  createWindow();
  connector.refreshPath().catch(() => {});
});
app.on('window-all-closed', () => app.quit());

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  agents: AGENTS,
  defaultCli: DEFAULT_CLI,
}));
ipcMain.handle('settings:get', () => store.getSettings());
ipcMain.handle('settings:save', (_e, s) => store.saveSettings(s));
ipcMain.handle('key:set', (_e, id, key) => { store.setKey(id, (key || '').trim()); return store.keyStatus(); });
ipcMain.handle('key:status', () => store.keyStatus());
ipcMain.handle('jobs:list', () => store.listJobs());
ipcMain.handle('jobs:delete', (_e, id) => { store.deleteJob(id); return store.listJobs(); });
ipcMain.handle('folder:pick', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? '' : r.filePaths[0];
});
ipcMain.handle('folder:open', (_e, p) => p && shell.openPath(p));

ipcMain.handle('connect:status', () => connector.statusAll());
ipcMain.handle('connect:run', async (_e, id) => {
  const log = (line) => { if (win && !win.isDestroyed()) win.webContents.send('connect:log', { id, line }); };
  const s = await connector.connect(id, log);
  if (s.loggedIn) {
    const settings = store.getSettings();
    settings.agents[id].mode = 'cli';
    store.saveSettings(settings);
  }
  return s;
});

ipcMain.handle('usage:get', async () => {
  const records = store.listUsage();
  return { records, limits: await usage.limits(records) };
});
ipcMain.handle('usage:local', () => store.listUsage());

ipcMain.handle('job:stop', () => { if (current) current.controller.abort(); return true; });

ipcMain.handle('job:start', async (_e, input) => {
  if (current) throw new Error('이미 진행 중인 작업이 있습니다.');
  const settings = store.getSettings();
  const job = {
    task: String(input.task || '').trim(),
    cwd: input.cwd || '',
    maker: input.maker,
    reviewers: (input.reviewers || []).filter((r) => r !== input.maker),
    maxRounds: Math.min(Math.max(Number(input.maxRounds) || 3, 1), 8),
  };
  if (!job.task) throw new Error('요청 내용을 적어 주세요.');
  if (!AGENTS[job.maker]) throw new Error('작성자를 골라 주세요.');
  if (!job.reviewers.length) throw new Error('검토자를 한 명 이상 골라 주세요.');

  const record = {
    id: `job-${Date.now()}`,
    createdAt: new Date().toISOString(),
    ...job,
    steps: [],
    status: 'running',
    final: '',
  };
  const controller = new AbortController();
  current = { controller, record };
  const send = (ev) => { if (win && !win.isDestroyed()) win.webContents.send('job:event', { jobId: record.id, ...ev }); };

  const emit = (ev) => {
    if (ev.type === 'step-start') record.steps.push({ id: ev.id, agentId: ev.agentId, role: ev.role, round: ev.round, text: '', status: 'running' });
    const s = record.steps.find((x) => x.id === ev.id);
    if (ev.type === 'step-end' && s) Object.assign(s, { text: ev.text, verdict: ev.verdict, ms: ev.ms, status: 'done' });
    if (ev.type === 'step-error' && s) Object.assign(s, { error: ev.error, status: ev.stopped ? 'stopped' : 'error' });
    if ((ev.type === 'step-end' || ev.type === 'step-error') && s) {
      const u = ev.usage || {};
      store.addUsage({
        t: Date.now(), agentId: s.agentId, role: s.role, mode: u.mode || settings.agents[s.agentId].mode,
        ms: ev.ms || 0, input: u.input || 0, output: u.output || 0, exact: Boolean(u.exact), ok: ev.type === 'step-end',
      });
      send({ type: 'usage-changed' });
    }
    send(ev);
  };

  send({ type: 'job-start', record: { ...record } });
  runJob(job, { settings, getKey: store.getKey, signal: controller.signal, emit })
    .then((r) => Object.assign(record, { status: r.status, final: r.final, rounds: r.rounds }))
    .catch((e) => {
      record.status = controller.signal.aborted ? 'stopped' : 'error';
      record.error = e.message;
      send({ type: 'job-failed', status: record.status, error: e.message });
    })
    .finally(() => {
      record.finishedAt = new Date().toISOString();
      store.saveJob(record);
      current = null;
      send({ type: 'job-saved', record });
    });
  return { id: record.id };
});
