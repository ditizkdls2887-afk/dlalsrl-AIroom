// 설정·API 키·작업 기록을 사용자 폴더에 저장한다. 키는 Windows 자격 증명으로 암호화.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const { AGENTS } = require('./providers');

const dir = () => app.getPath('userData');
const file = (n) => path.join(dir(), n);

function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch (_) { return fallback; }
}
function writeJson(name, data) {
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(file(name), JSON.stringify(data, null, 2), 'utf8');
}

function defaultSettings() {
  const agents = {};
  for (const id of Object.keys(AGENTS)) {
    agents[id] = { mode: 'cli', model: AGENTS[id].defaultModel, cliMake: '', cliReview: '' };
  }
  return { schema: 2, agents, maker: 'claude', reviewers: ['codex'], maxRounds: 3, showRoom: true };
}

function getSettings() {
  const base = defaultSettings();
  const saved = readJson('settings.json', {});
  const agents = { ...base.agents };
  for (const id of Object.keys(agents)) {
    agents[id] = { ...agents[id], ...(saved.agents?.[id] || {}) };
    // 1.0 버전 설정: 키를 넣지 않은 AI는 '계정 로그인(CLI)' 방식으로 옮긴다.
    if (!saved.schema && agents[id].mode === 'api' && !getKey(id)) agents[id].mode = 'cli';
  }
  return { ...base, ...saved, agents, schema: 2 };
}
function saveSettings(s) { writeJson('settings.json', s); return getSettings(); }

function getKey(agentId) {
  const keys = readJson('keys.json', {});
  const v = keys[agentId];
  if (!v) return '';
  try {
    return safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(Buffer.from(v, 'base64'))
      : Buffer.from(v, 'base64').toString('utf8');
  } catch (_) { return ''; }
}
function setKey(agentId, key) {
  const keys = readJson('keys.json', {});
  if (!key) delete keys[agentId];
  else {
    const buf = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(key) : Buffer.from(key, 'utf8');
    keys[agentId] = buf.toString('base64');
  }
  writeJson('keys.json', keys);
}
function keyStatus() {
  const out = {};
  for (const id of Object.keys(AGENTS)) out[id] = Boolean(getKey(id));
  return out;
}

function listJobs() { return readJson('jobs.json', []); }
function saveJob(job) {
  const jobs = listJobs().filter((j) => j.id !== job.id);
  jobs.unshift(job);
  writeJson('jobs.json', jobs.slice(0, 200));
}
function deleteJob(id) { writeJson('jobs.json', listJobs().filter((j) => j.id !== id)); }

function listUsage() { return readJson('usage.json', []); }
function addUsage(rec) {
  const cutoff = Date.now() - 60 * 24 * 3600 * 1000;
  const list = listUsage().filter((r) => r.t >= cutoff);
  list.push(rec);
  writeJson('usage.json', list);
}

module.exports = {
  listUsage, addUsage, getSettings, saveSettings, getKey, setKey, keyStatus, listJobs, saveJob, deleteJob };
