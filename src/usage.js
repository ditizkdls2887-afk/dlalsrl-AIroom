// 각 CLI 가 알려주는 범위에서 사용량을 읽습니다.
// - 클로드: stream-json 의 result(토큰, API 환산 비용), rate_limit_event와 계정 사용량(한도)
// - 코덱스: --json 의 turn.completed(토큰), 코덱스 실행 기록 파일(~/.codex/sessions)의 rate_limits(5시간·주간 한도 %)
// - 제미나이: Antigravity result.usage와 /usage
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
    if (t.includes('opus')) return '주간(Opus)';
    if (t.includes('sonnet')) return '주간(Sonnet)';
    if (t.includes('seven') || t.includes('week') || t.includes('7d')) return '주간';
  }
  if (!minutes) return '한도';
  if (minutes <= 300) return `${Math.round(minutes / 60)}시간`;
  if (minutes >= 10000 && minutes <= 10200) return '주간';
  if (minutes >= 1440) return `${Math.round(minutes / 1440)}일`;
  return `${minutes}분`;
}

function toMs(t) {
  let d;
  if (typeof t === 'number') d = t < 1e12 ? t * 1000 : t;
  else if (typeof t === 'string' && /^\d{4}-\d\d-\d\d/.test(t)) d = Date.parse(t);
  return d > 0 && Number.isFinite(new Date(d).getTime()) ? d : null;
}

function percent(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
}

function claudeLimit(type, value, reset, status = null) {
  const name = windowLabel(null, type);
  const model = name.match(/\((Opus|Sonnet)\)/)?.[1] || '';
  const label = model ? '주간' : name;
  if (label === '한도' || (value == null && !status)) return null;
  return { label, model, usedPercent: percent(value), resetsAt: toMs(reset), status };
}

// Claude Code /usage의 SDKUsageReport. percent는 0~100, 작업 이벤트의 utilization은 0~1입니다.
function parseClaudeQuota(report) {
  const limits = [];
  const rows = report?.rate_limits?.limits;
  if (!Array.isArray(rows)) return limits;
  for (const row of rows) {
    if (!Number.isFinite(row?.percent) || row.percent < 0) continue;
    if (!['session', 'weekly_all', 'weekly_scoped'].includes(row.kind)) continue;
    const resetsAt = toMs(row.resets_at);
    if (row.resets_at != null && !resetsAt) continue;
    const model = [row.scope?.model?.display_name, row.scope?.surface?.display_name]
      .filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()).join(' · ');
    if (row.kind === 'weekly_scoped' && !model) continue;
    limits.push({ label: row.kind === 'session' ? '5시간' : '주간', model,
      usedPercent: percent(row.percent), resetsAt, status: null });
  }
  return limits;
}

// 한 종류의 이벤트가 다른 창이나 모델의 마지막 측정 시각을 갱신하지 않게 합니다.
function mergeLimits(previous, incoming, at = Date.now(), source = 'run') {
  if (!Array.isArray(incoming)) return previous;
  const items = (Array.isArray(previous?.items) ? previous.items : []).filter(Boolean)
    .map(x => ({ ...x, at: x.at ?? previous.at }));
  let changed = false;
  for (const x of incoming) {
    if (typeof x?.label !== 'string' || !x.label.trim()) continue;
    if (x.resetsAt != null && (!Number.isFinite(x.resetsAt) || x.resetsAt <= 0 ||
        (at && x.resetsAt <= Date.now()))) continue;
    if (x.status !== 'rejected' && (x.usedPercent == null ? !x.status :
        !Number.isFinite(x.usedPercent) || x.usedPercent < 0 || x.usedPercent > 100)) continue;
    const i = items.findIndex(old => old.label === x.label && (old.model || '') === (x.model || ''));
    const old = items[i];
    if (old?.at > at) continue;
    const active = old && (!old.resetsAt || old.resetsAt > Date.now());
    if (active && x.status !== 'rejected' && x.usedPercent == null && old.usedPercent != null) continue;
    // 같은 기간의 지연된 보고서로 한도 도달 경고를 지우지 않습니다.
    if (active && old.status === 'rejected' && source === 'quota' &&
        (!old.resetsAt || !x.resetsAt || Math.abs(old.resetsAt - x.resetsAt) <= 60000)) {
      if (!old.resetsAt && x.resetsAt) {
        items[i] = { ...old, usedPercent: null, resetsAt: x.resetsAt };
        changed = true;
      }
      continue;
    }
    const item = { ...x, resetsAt: x.resetsAt ?? (active ? old.resetsAt : null) };
    if (item.status === 'rejected') item.usedPercent = null;
    if (at) item.at = at;
    if (i < 0) items.push(item);
    else items[i] = item;
    changed = true;
  }
  return changed ? { items, source, at: Math.max(at, previous?.at || 0) } : previous;
}

function parseClaude(stdout) {
  const u = emptyUsage();
  for (const ev of jsonLines(stdout)) {
    if (ev.type === 'assistant' && ev.usage_report) {
      u.limits = mergeLimits({ items: u.limits }, parseClaudeQuota(ev.usage_report), 0, 'quota').items;
    }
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
      const v = r.utilization;
      const pct = Number.isFinite(v) && v >= 0 ? (v <= 1 ? v * 100 : v) : null;
      const item = claudeLimit(r.rateLimitType ?? r.rate_limit_type, pct, r.resetsAt ?? r.resets_at,
        typeof r.status === 'string' ? r.status : null);
      if (item) u.limits = mergeLimits({ items: u.limits }, [item], 0).items;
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
    if (rl) u.limits = mergeLimits({ items: u.limits }, codexLimits(rl), 0).items;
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
    if (!Number.isFinite(w?.used_percent) || w.used_percent < 0) continue;
    let resetsAt = toMs(w.resets_at);
    if (!resetsAt && typeof w.resets_in_seconds === 'number') resetsAt = Date.now() + w.resets_in_seconds * 1000;
    out.push({
      label: windowLabel(num(w.window_minutes), null),
      usedPercent: percent(w.used_percent),
      resetsAt,
      status: null,
    });
  }
  return out;
}

function codexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

// 파일 열거와 읽기는 화면을 처리하는 메인 스레드를 막지 않도록 비동기로 합니다.
async function readCodexRolloutLimits(sinceMs = 0) {
  const files = [];
  async function walk(dir, depth) {
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
    catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 4) await walk(p, depth + 1);
      else if (e.isFile() && e.name.endsWith('.jsonl')) {
        try {
          const { mtimeMs } = await fs.promises.stat(p);
          if (mtimeMs >= sinceMs) files.push({ p, at: mtimeMs });
        } catch { /* 이미 지운 파일 */ }
      }
    }
  }
  await walk(path.join(codexHome(), 'sessions'), 0);
  // 새 대화에는 아직 한도가 없을 수 있습니다. 최근 12개에서 끝 512 KiB씩만 확인합니다.
  for (const { p, at } of files.sort((a, b) => b.at - a.at).slice(0, 12)) {
    let fd;
    try {
      fd = await fs.promises.open(p, 'r');
      const { size } = await fd.stat();
      const len = Math.min(size, 512 * 1024);
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fd.read(buf, 0, len, size - len);
      for (const line of buf.toString('utf8', 0, bytesRead).split('\n').reverse()) {
        if (!line.includes('rate_limits')) continue;
        try {
          const event = JSON.parse(line);
          const rl = findRateLimits(event);
          if (!rl) continue;
          const limits = codexLimits(rl);
          const measured = toMs(event.timestamp) || at;
          if (limits.length && measured >= sinceMs) return { limits, at: measured };
        } catch { /* 잘린 줄 */ }
      }
    } catch { /* 이전 파일로 */ }
    finally { if (fd) await fd.close().catch(() => {}); }
  }
  return null;
}

// Antigravity(agy) stream-json 의 result.usage: input_tokens, output_tokens, thinking_tokens, cache_read_tokens
function parseGemini(stdout) {
  const u = emptyUsage();
  for (const ev of jsonLines(stdout)) {
    const r = ev.event === 'result' ? ev.result : !ev.event && ev.usage ? ev : null;
    if (ev.event === 'init' && ev.init && ev.init.model) u.models = [ev.init.model];
    if (!r || !r.usage) continue;
    const us = r.usage;
    u.cached = num(us.cache_read_tokens);
    u.input = num(us.input_tokens);
    u.output = num(us.output_tokens) + num(us.thinking_tokens);
  }
  return u;
}

// 한도 이름 정하기: 창(window)이나 이름에 든 단어로 5시간·주간을 가립니다.
function agyLabel(b, group) {
  const s = `${b.window || ''} ${b.id || ''} ${b.name || ''}`.toLowerCase();
  let base = null;
  if (/(^|\W)(5h|5 ?hours?|five)/.test(s) || /hour/.test(s)) base = '5시간';
  else if (/week|7d|7 ?days?|seven/.test(s)) base = '주간';
  else if (/day|24h/.test(s)) base = '하루';
  const extra = group && group.name ? group.name : b.name || b.id || '';
  const model = extra && !/^(default|all)$/i.test(extra) ? String(extra) : '';
  if (base) return { base, label: base, model };
  return { base: null, label: String(extra || '한도'), model: '' };
}

/** agy -p /usage --output-format json 결과 → 한도 목록 */
function parseAgyQuota(stdout) {
  const s = String(stdout || '');
  const a = s.indexOf('{');
  const z = s.lastIndexOf('}');
  if (a < 0 || z <= a) return { ok: false, limits: [] };
  let j;
  try {
    j = JSON.parse(s.slice(a, z + 1));
  } catch {
    return { ok: false, limits: [] };
  }
  const r = j.event === 'result' && j.result ? j.result : j;
  if (r.status && r.status !== 'SUCCESS' && r.status !== 'OK') {
    return { ok: false, limits: [], error: typeof r.error === 'string' ? r.error : r.status };
  }
  const data = (r.command && r.command.data) || r.data || {};
  const limits = [];
  for (const g of Array.isArray(data.groups) ? data.groups : []) {
    for (const b of Array.isArray(g?.buckets) ? g.buckets : []) {
      if (!b) continue;
      const rem = [b.remaining_fraction, b.remainingFraction, b.remaining].find(v => Number.isFinite(v) && v >= 0 && v <= 1);
      if (rem == null) continue;
      let resetsAt = toMs(b.reset_time || b.resetTime);
      if (resetsAt != null && resetsAt <= 86400000) resetsAt = null; // 아직 안 쓴 창은 0 으로 옵니다
      const { base, label, model } = agyLabel(b, Array.isArray(data.groups) && data.groups.length > 1 ? g : null);
      limits.push({ label, base, model, usedPercent: Math.max(0, Math.min(100, (1 - rem) * 100)), resetsAt, status: null });
    }
  }
  return { ok: limits.length > 0, limits, error: limits.length ? null : '한도 정보가 비어 있습니다.' };
}

function parseUsage(id, stdout) {
  if (id === 'claude') return parseClaude(stdout);
  if (id === 'codex') return parseCodex(stdout);
  if (id === 'gemini') return parseGemini(stdout);
  return emptyUsage();
}

module.exports = { parseUsage, readCodexRolloutLimits, windowLabel, parseAgyQuota, parseClaudeQuota, mergeLimits };
