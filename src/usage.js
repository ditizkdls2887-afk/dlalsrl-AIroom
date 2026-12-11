// 각 CLI 가 알려주는 범위에서 사용량을 읽습니다.
// - 클로드: stream-json 의 result(토큰, API 환산 비용), rate_limit_event(한도 상태)
// - 코덱스: --json 의 turn.completed(토큰), 코덱스 실행 기록 파일(~/.codex/sessions)의 rate_limits(5시간·주간 한도 %)
// - 제미나이: --output-format json 의 stats(모델별 토큰). 한도 정보는 주지 않습니다.
const fs = require('fs');
const os = require('os');
const path = require('path');

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);

function jsonLines(stdout) {
  const out = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      out.push(JSON.parse(t));
    } catch { /* JSON 아님 */ }
  }
  return out;
}

function emptyUsage() {
  return { input: 0, output: 0, cached: 0, costUsd: null, models: [], limits: [] };
}

// 한도 창 길이(분)로 이름 붙이기
function windowLabel(minutes, type) {
  if (type) {
    const t = String(type).toLowerCase();
    if (t.includes('five') || t.includes('5h')) return '5시간';
    if (t.includes('seven') || t.includes('week')) return '주간';
    if (t.includes('opus')) return '주간(Opus)';
    if (t.includes('sonnet')) return '주간(Sonnet)';
  }
  if (!minutes) return '한도';
  if (minutes <= 300) return `${Math.round(minutes / 60)}시간`;
  if (minutes >= 10000 && minutes <= 10200) return '주간';
  if (minutes >= 1440) return `${Math.round(minutes / 1440)}일`;
  return `${minutes}분`;
}

function toMs(t) {
  if (t == null) return null;
  if (typeof t === 'number') return t < 1e12 ? t * 1000 : t;
  const d = Date.parse(t);
  return isNaN(d) ? null : d;
}

function parseClaude(stdout) {
  const u = emptyUsage();
  for (const ev of jsonLines(stdout)) {
    if (ev.type === 'result') {
      const us = ev.usage || {};
      u.input = num(us.input_tokens) + num(us.cache_creation_input_tokens);
      u.cached = num(us.cache_read_input_tokens);
      u.output = num(us.output_tokens);
      if (typeof ev.total_cost_usd === 'number') u.costUsd = ev.total_cost_usd;
      if (ev.modelUsage && typeof ev.modelUsage === 'object') u.models = Object.keys(ev.modelUsage);
    }
    if (ev.type === 'system' && ev.model && !u.models.length) u.models = [ev.model];
    if (ev.type === 'rate_limit_event' && ev.rate_limit_info) {
      const r = ev.rate_limit_info;
      let pct = null;
      if (typeof r.utilization === 'number') pct = r.utilization <= 1 ? r.utilization * 100 : r.utilization;
      const label = windowLabel(null, r.rateLimitType);
      const item = { label, usedPercent: pct, resetsAt: toMs(r.resetsAt), status: r.status || null };
      const i = u.limits.findIndex((x) => x.label === label);
      if (i >= 0) u.limits[i] = item;
      else u.limits.push(item);
    }
  }
  return u;
}

function parseCodex(stdout) {
  const u = emptyUsage();
  for (const ev of jsonLines(stdout)) {
    if (ev.type === 'turn.completed' && ev.usage) {
      // turn 마다 오므로 더합니다.
      u.input += num(ev.usage.input_tokens);
      u.cached += num(ev.usage.cached_input_tokens);
      u.output += num(ev.usage.output_tokens);
    }
    const rl = findRateLimits(ev);
    if (rl) u.limits = codexLimits(rl);
  }
  // 코덱스의 input_tokens 는 캐시 읽기를 포함하므로 새로 읽은 양만 남깁니다.
  u.input = Math.max(0, u.input - u.cached);
  return u;
}

function findRateLimits(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return null;
  if (obj.rate_limits && typeof obj.rate_limits === 'object') return obj.rate_limits;
  for (const v of Object.values(obj)) {
    const r = findRateLimits(v, depth + 1);
    if (r) return r;
  }
  return null;
}

function codexLimits(rl) {
  const out = [];
  for (const key of ['primary', 'secondary']) {
    const w = rl[key];
    if (!w || typeof w !== 'object') continue;
    let resetsAt = toMs(w.resets_at);
    if (!resetsAt && typeof w.resets_in_seconds === 'number') resetsAt = Date.now() + w.resets_in_seconds * 1000;
    out.push({
      label: windowLabel(num(w.window_minutes), null),
      usedPercent: typeof w.used_percent === 'number' ? w.used_percent : null,
      resetsAt,
      status: null,
    });
  }
  return out;
}

function codexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

// 코덱스가 남긴 실행 기록 중 sinceMs 이후의 가장 최근 파일에서 마지막 한도 정보를 읽습니다.
function readCodexRolloutLimits(sinceMs = 0) {
  const root = path.join(codexHome(), 'sessions');
  let newest = null;
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 4) walk(p, depth + 1);
      else if (e.isFile() && e.name.endsWith('.jsonl')) {
        try {
          const m = fs.statSync(p).mtimeMs;
          if (m >= sinceMs && (!newest || m > newest.m)) newest = { p, m };
        } catch { /* 지나감 */ }
      }
    }
  };
  walk(root, 0);
  if (!newest) return null;
  let text;
  try {
    const fd = fs.openSync(newest.p, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    text = buf.toString('utf8');
  } catch {
    return null;
  }
  const lines = text.split('\n').reverse();
  for (const line of lines) {
    if (!line.includes('rate_limits')) continue;
    try {
      const rl = findRateLimits(JSON.parse(line));
      if (rl) {
        const limits = codexLimits(rl);
        if (limits.length) return { limits, at: newest.m };
      }
    } catch { /* 잘린 줄 */ }
  }
  return null;
}

function parseGemini(stdout) {
  const u = emptyUsage();
  const s = String(stdout || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return u;
  let j;
  try {
    j = JSON.parse(s.slice(a, b + 1));
  } catch {
    return u;
  }
  const models = (j.stats && j.stats.models) || {};
  for (const [name, m] of Object.entries(models)) {
    const t = m.tokens || {};
    const cached = num(t.cached);
    u.input += Math.max(0, num(t.prompt) - cached);
    u.cached += cached;
    u.output += num(t.candidates) + num(t.thoughts);
    u.models.push(name);
  }
  return u;
}

function parseUsage(id, stdout) {
  if (id === 'claude') return parseClaude(stdout);
  if (id === 'codex') return parseCodex(stdout);
  if (id === 'gemini') return parseGemini(stdout);
  return emptyUsage();
}

module.exports = { parseUsage, readCodexRolloutLimits, windowLabel };
