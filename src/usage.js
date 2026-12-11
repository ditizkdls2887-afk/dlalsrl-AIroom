// 구독 한도 읽기: 각 공식 CLI가 내 PC에 남긴 기록에서 사용량을 읽는다.
// - 코덱스: ~/.codex/sessions 의 기록에 남는 '5시간/주간 사용 %' (실제 값)
// - 클로드: ~/.claude/projects 의 기록에서 최근 5시간 토큰을 합산 (한도는 공개되지 않아 추정)
// - 제미나이: AIroom이 보낸 오늘 요청 수 ÷ 하루 무료 한도 (추정)
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const HOUR = 3600 * 1000;
const GEMINI_DAILY_FREE = 1000;

function listDirs(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch (_) { return []; }
}
function statSafe(p) { try { return fs.statSync(p); } catch (_) { return null; } }

function tailText(file, bytes = 3 * 1024 * 1024) {
  const st = statSafe(file);
  if (!st) return '';
  const fd = fs.openSync(file, 'r');
  try {
    const len = Math.min(bytes, st.size);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}

// ---------- 코덱스 ----------
function findWindows(obj, out = [], keyName = '') {
  if (!obj || typeof obj !== 'object') return out;
  if (typeof obj.used_percent === 'number') out.push({ key: keyName, ...obj });
  for (const [k, v] of Object.entries(obj)) if (v && typeof v === 'object') findWindows(v, out, k);
  return out;
}
function newestCodexFiles(root, max = 6) {
  const files = [];
  for (const y of listDirs(root).sort().reverse()) {
    for (const m of listDirs(path.join(root, y)).sort().reverse()) {
      for (const d of listDirs(path.join(root, y, m)).sort().reverse()) {
        const dir = path.join(root, y, m, d);
        let names = [];
        try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl')); } catch (_) {}
        names.map((n) => ({ p: path.join(dir, n), t: statSafe(path.join(dir, n))?.mtimeMs || 0 }))
          .sort((a, b) => b.t - a.t).forEach((f) => files.push(f));
        if (files.length >= max) return files.slice(0, max);
      }
    }
  }
  return files;
}
function codexLimits() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const files = newestCodexFiles(path.join(home, 'sessions'));
  for (const f of files) {
    const lines = tailText(f.p).split('\n').filter((l) => l.includes('used_percent'));
    for (let i = lines.length - 1; i >= 0; i--) {
      let obj;
      try { obj = JSON.parse(lines[i]); } catch (_) { continue; }
      const wins = findWindows(obj.payload?.rate_limits || obj.rate_limits || obj);
      if (!wins.length) continue;
      const at = Date.parse(obj.timestamp || '') || f.t;
      const windows = wins.map((w) => {
        let resetsAt = null;
        if (typeof w.resets_at === 'number') resetsAt = w.resets_at < 1e12 ? w.resets_at * 1000 : w.resets_at;
        else if (typeof w.resets_in_seconds === 'number') resetsAt = at + w.resets_in_seconds * 1000;
        const expired = resetsAt && resetsAt < Date.now();
        return {
          minutes: w.window_minutes || (/secondary/.test(w.key) ? 10080 : 300),
          percent: expired ? 0 : Math.max(0, Math.min(100, w.used_percent)),
          resetsAt: expired ? null : resetsAt,
        };
      }).sort((a, b) => a.minutes - b.minutes);
      return { available: true, exact: true, updatedAt: at, windows };
    }
  }
  return { available: false, reason: files.length ? '코덱스 기록에 한도 정보가 아직 없어요. 한 번 사용하면 나타납니다.' : '코덱스 사용 기록이 아직 없어요.' };
}

// ---------- 클로드 ----------
let claudeCache = { at: 0, value: null };
async function claudeLimits() {
  if (Date.now() - claudeCache.at < 60 * 1000 && claudeCache.value) return claudeCache.value;
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const root = path.join(base, 'projects');
  const since = Date.now() - 8 * 24 * HOUR;
  const seen = new Set();
  const entries = [];
  for (const proj of listDirs(root)) {
    let names = [];
    try { names = fs.readdirSync(path.join(root, proj)).filter((n) => n.endsWith('.jsonl')); } catch (_) {}
    for (const n of names) {
      const p = path.join(root, proj, n);
      const st = statSafe(p);
      if (!st || st.mtimeMs < since) continue;
      const rl = readline.createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity });
      for await (const line of rl) {
        if (!line.includes('"usage"') || !line.includes('"assistant"')) continue;
        let o;
        try { o = JSON.parse(line); } catch (_) { continue; }
        const u = o.message?.usage;
        const t = Date.parse(o.timestamp || '');
        if (!u || !t || t < since) continue;
        const key = `${o.message?.id || ''}:${o.requestId || ''}`;
        if (key !== ':' && seen.has(key)) continue;
        seen.add(key);
        entries.push({ t, tokens: (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0) });
      }
    }
  }
  entries.sort((a, b) => a.t - b.t);
  // 5시간 묶음: 첫 사용 시각(정각 내림)부터 5시간
  const blocks = [];
  for (const e of entries) {
    const last = blocks[blocks.length - 1];
    if (last && e.t < last.start + 5 * HOUR) { last.tokens += e.tokens; last.end = e.t; } else {
      const start = Math.floor(e.t / HOUR) * HOUR;
      blocks.push({ start, end: e.t, tokens: e.tokens });
    }
  }
  const now = Date.now();
  const cur = blocks.length && now < blocks[blocks.length - 1].start + 5 * HOUR ? blocks[blocks.length - 1] : null;
  const past = blocks.filter((b) => b !== cur).map((b) => b.tokens);
  const peak = Math.max(0, ...past);
  const week = entries.filter((e) => e.t > now - 7 * 24 * HOUR).reduce((s, e) => s + e.tokens, 0);
  const value = entries.length ? {
    available: true,
    exact: false,
    current: cur ? cur.tokens : 0,
    resetsAt: cur ? cur.start + 5 * HOUR : null,
    peak,
    percent: peak ? Math.min(100, Math.round(((cur ? cur.tokens : 0) / peak) * 100)) : null,
    week,
  } : { available: false, reason: '클로드 사용 기록이 아직 없어요.' };
  claudeCache = { at: Date.now(), value };
  return value;
}

// ---------- 제미나이 ----------
function geminiLimits(records) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const calls = records.filter((r) => r.agentId === 'gemini' && r.mode === 'cli' && r.t >= start.getTime()).length;
  return { available: true, exact: false, calls, limit: GEMINI_DAILY_FREE, percent: Math.min(100, Math.round((calls / GEMINI_DAILY_FREE) * 100)) };
}

async function limits(records) {
  const [claude] = await Promise.all([claudeLimits().catch((e) => ({ available: false, reason: e.message }))]);
  let codex;
  try { codex = codexLimits(); } catch (e) { codex = { available: false, reason: e.message }; }
  return { claude, codex, gemini: geminiLimits(records) };
}

module.exports = { limits, codexLimits, claudeLimits };
