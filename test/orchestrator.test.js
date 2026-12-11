// 가짜 CLI 로 팀 흐름(설계→만들기→검토→고치기→재검토→팀장)을 확인합니다.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.PATH = path.join(__dirname, 'bin') + path.delimiter + process.env.PATH;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-uhome-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
const providers = require('../src/providers');
const { handleRequest, recommendRoles, parseVerdict } = require('../src/orchestrator');

assert.strictEqual(parseVerdict('좋아요\n판정: 통과'), 'pass');
assert.strictEqual(parseVerdict('1. 고칠 것\n판정: 수정 필요'), 'fix');
assert.strictEqual(parseVerdict('판정이 없음'), 'pass');
const r1 = recommendRoles(['claude', 'codex', 'gemini']);
assert.notStrictEqual(r1.build.provider, r1.review.provider);
assert.strictEqual(recommendRoles(['claude']).review.provider, 'claude');
assert.strictEqual(recommendRoles(['codex', 'gemini']).build.provider, 'codex');

let usages = [];
async function runRoom(mode) {
  usages = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-test-'));
  const room = { name: '테스트', folder: dir, mode, soloProvider: 'gemini', permission: 'edit', roles: recommendRoles(['claude', 'codex', 'gemini']), messages: [] };
  room.roles.design.enabled = true;
  const settings = { maxReviewRounds: 2, timeoutMinutes: 1, providers: {} };
  const ctx = {
    room, settings, signal: new AbortController().signal,
    messages: () => room.messages,
    post: (m) => { const id = String(room.messages.length); room.messages.push({ id, ...m }); return id; },
    update: (id, p) => Object.assign(room.messages.find((m) => m.id === id), p),
    setActivity: () => {},
    recordUsage: (u) => usages.push(u),
    run: (role, provider, opts) => providers.runAgent(provider, opts, settings, {}),
  };
  room.messages.push({ role: 'user', text: '가게 페이지를 만들어 주세요' });
  await handleRequest(ctx, '가게 페이지를 만들어 주세요');
  return { room, usages, calls: fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').trim().split('\n'), dir };
}

(async () => {
  const det = await providers.detect('codex', { providers: {} });
  assert.ok(det.installed, 'fake codex detected');

  const { room, calls, dir } = await runRoom('team');
  console.log(calls.join('\n'));
  console.log(room.messages.map((m) => `${m.role}/${m.provider || ''}: ${m.text.replace(/\n/g, ' | ')}`).join('\n'));
  assert.deepStrictEqual(calls.map((c) => c.split(' ').slice(0, 2).join(' ')), [
    'gemini 설계', 'claude 만들기', 'codex 검토', 'claude 만들기', 'codex 검토', 'claude 팀장',
  ]);
  assert.ok(calls[0].includes('--approval-mode default'), 'design is read-only');
  assert.ok(calls[1].includes('--permission-mode acceptEdits'), 'build may edit');
  assert.ok(calls[2].includes('--sandbox read-only'), 'review is read-only');
  assert.ok(fs.existsSync(path.join(dir, 'index.html')));
  assert.ok(room.messages.every((m) => !m.pending && !m.error));
  assert.strictEqual(room.messages[room.messages.length - 1].role, 'lead');

  // 사용량
  const { usages: us } = { usages };
  assert.strictEqual(us.length, 6);
  const cu = us.find((u) => u.provider === 'claude').usage;
  assert.deepStrictEqual([cu.input, cu.cached, cu.output, cu.costUsd], [1500, 5000, 800, 0.0421]);
  assert.strictEqual(cu.limits[0].label, '5시간');
  assert.strictEqual(Math.round(cu.limits[0].usedPercent), 32);
  const xu = us.find((u) => u.provider === 'codex').usage;
  assert.deepStrictEqual([xu.input, xu.cached, xu.output], [5000, 4000, 700]);
  assert.deepStrictEqual(xu.limits.map((l) => [l.label, l.usedPercent]), [['5시간', 18], ['주간', 41]]);
  const gu = us.find((u) => u.provider === 'gemini').usage;
  assert.deepStrictEqual([gu.input, gu.cached, gu.output, gu.limits.length], [2000, 1000, 500, 0]);
  console.log('사용량 확인 통과');

  const solo = await runRoom('solo');
  assert.strictEqual(solo.room.messages[1].text, '안녕하세요, gemini입니다.');
  console.log('\n모든 테스트 통과');
})().catch((e) => { console.error(e); process.exit(1); });
