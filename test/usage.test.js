const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseClaudeQuota, parseUsage, mergeLimits, readCodexRolloutLimits } = require('../src/usage');
const { claudeQuota, claudeAccount, claudeProfile } = require('../src/providers');
const { createClaudeLimits } = require('../src/claude-limits');
const { createQuotaRefresh } = require('../src/quota-refresh');

function fixture(t, key) {
  const dir = fs.mkdtempSync(path.join(__dirname, 'usage-'));
  const old = process.env[key];
  process.env[key] = dir;
  t.after(() => {
    if (old == null) delete process.env[key];
    else process.env[key] = old;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

const report = (...limits) => ({ rate_limits: { limits } });
const weekly = (percent, resets_at) => ({ kind: 'weekly_all', percent, resets_at });

test('계정 응답의 1%와 작업의 100%를 구분하고 주간과 모델별 값을 보존', () => {
  const reset = new Date(Date.now() + 3600000).toISOString();
  const items = parseClaudeQuota(report(
    { kind: 'session', percent: 1, resets_at: reset }, weekly(23),
    { kind: 'weekly_scoped', percent: 44, scope: { model: { display_name: 'Opus' } } },
    { kind: 'weekly_scoped', percent: 5, scope: { model: { display_name: 'Sonnet' } } },
  ));
  assert.deepEqual(items.map(x => [x.label, x.model, x.usedPercent]),
    [['5시간', '', 1], ['주간', '', 23], ['주간', 'Opus', 44], ['주간', 'Sonnet', 5]]);
  const saved = mergeLimits(null, items, 100, 'quota');
  const stream = [1, null].map(utilization => JSON.stringify({
    type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'five_hour', status: 'allowed', utilization },
  })).join('\n');
  const merged = mergeLimits(saved, parseUsage('claude', stream).limits, 200);
  assert.deepEqual(merged.items.map(x => x.usedPercent), [100, 23, 44, 5]);
  assert.equal(merged.items[0].resetsAt, Date.parse(reset));
  assert.equal(merged.items[1].at, 100);
  assert.equal(mergeLimits(merged, [items[0]], 150), merged);
  assert.equal(mergeLimits(merged, [{ ...items[0], resetsAt: Date.now() - 1 }]), merged);
  assert.equal(mergeLimits(merged, []), merged);
});

test('손상된 보고서와 범위가 없는 모델 행은 무시하고 0%는 보존', () => {
  for (const data of [null, '', {}, [], { rate_limits: null }, report({ kind: 'weekly_scoped', percent: 31 })])
    assert.deepEqual(parseClaudeQuota(data), []);
  for (const value of [null, '', NaN, Infinity, -2, '21'])
    assert.deepEqual(parseClaudeQuota(report(weekly(value))), []);
  for (const reset of ['invalid', -1, Infinity])
    assert.deepEqual(parseClaudeQuota(report(weekly(40, reset))), []);
  assert.deepEqual(parseClaudeQuota(report(weekly(0, null), weekly(165))).map(x => x.usedPercent), [0, 100]);
  assert.deepEqual(parseUsage('claude', 'bad\n{').limits, []);
});

test('42% 뒤에 한도 도달이 오면 경고를 우선하고 초기화 시각은 유지', () => {
  const reset = Date.now() + 60000;
  const original = parseClaudeQuota(report(weekly(42, reset)));
  const before = mergeLimits(null, original, 100);
  const event = status => JSON.stringify({ type: 'rate_limit_event',
    rate_limit_info: { rateLimitType: 'seven_day', status } });
  const after = mergeLimits(before, parseUsage('claude', event('rejected')).limits, 200);
  assert.equal(after.items[0].status, 'rejected');
  assert.equal(after.items[0].usedPercent, null);
  assert.equal(after.items[0].resetsAt, reset);
  assert.equal(mergeLimits(after, original, 300, 'quota'), after);
  const cleared = mergeLimits(after, parseUsage('claude', event('allowed')).limits, 400);
  assert.equal(cleared.items[0].status, 'allowed');
  assert.equal(mergeLimits(cleared, original, 500).items[0].usedPercent, 42);
});

test('공식 CLI의 로그인 상태와 /usage만 사용하고 개인정보와 오류 출력은 버림', async () => {
  const settings = { providers: { claude: { command: 'custom-cli' } } };
  const email = 'user@example.invalid';
  const account = orgId => claudeAccount(settings, async ({ cmd, args }) => {
    assert.equal(cmd, 'custom-cli');
    assert.deepEqual(args, ['auth', 'status', '--json']);
    return { code: 0, stdout: JSON.stringify({ loggedIn: true, email, orgId }) };
  });
  const a = await account('org-a');
  assert.notEqual(a.key, (await account('org-b')).key);
  assert.ok(!JSON.stringify(a).includes(email));
  assert.equal((await claudeAccount({}, async () => ({ code: 0, stdout: '{"loggedIn":true}' }))).key, null);
  const result = await claudeQuota(settings, async ({ cmd, args }) => {
    assert.equal(cmd, 'custom-cli');
    assert.deepEqual(args.slice(0, 4), ['-p', '/usage', '--output-format', 'stream-json']);
    assert.ok(args.includes('--no-session-persistence'));
    return { code: 0, stdout: JSON.stringify({ type: 'assistant', usage_report: report(weekly(12)), extra: email }) };
  });
  assert.equal(result.limits[0].usedPercent, 12);
  assert.ok(!JSON.stringify(result).includes(email));
  for (const response of [{ code: -1 }, { code: 0, stdout: '{' }, { code: 0, stdout: '{"type":"result"}' }]) {
    assert.equal(await claudeQuota(settings, async () => response), null);
  }
});

test('계정별 저장, 로그아웃, 재시작, 늦은 작업과 조회 응답 격리', async () => {
  const data = { limits: { claude: { items: [{ usedPercent: 90 }] } } };
  let key = 'a';
  const account = async () => key ? { key } : null;
  const result = { ok: true, limits: parseClaudeQuota(report(weekly(42))) };
  const make = () => createClaudeLimits(data, account, async () => result, () => {});
  const state = make();
  assert.equal(state.limits, null);
  assert.equal(data.limits.claude, undefined);
  const a = await state.read();
  state.publish(a, 100);
  assert.equal(state.limits.items[0].usedPercent, 42);
  key = 'b';
  const b = await state.check();
  assert.equal(state.limits, null);
  state.update(b, parseClaudeQuota(report({ kind: 'session', percent: 5 })), 200);
  state.update(a.scope, result.limits, 300);
  state.publish(a, 400);
  assert.deepEqual(state.limits.items.map(x => x.usedPercent), [5]);
  key = null;
  await state.check();
  assert.equal(state.limits, null);
  key = 'a';
  const restarted = make();
  assert.equal(restarted.limits, null);
  await restarted.check();
  assert.equal(restarted.limits.items[0].usedPercent, 42);
  restarted.invalidate();
  assert.equal(restarted.limits, null);
});

test('조회 중 계정이 바뀌거나 로그인이 다시 시작되면 이전 결과를 폐기', async t => {
  let key = 'a';
  const state = createClaudeLimits({ limits: {} }, async () => ({ key }), async () => {
    key = 'b';
    return { ok: true, limits: parseClaudeQuota(report(weekly(42))) };
  }, () => {});
  assert.equal(await state.read(), null);
  assert.equal(state.limits, null);
  let finish;
  const published = [];
  const old = new Promise(resolve => { finish = resolve; });
  let calls = 0;
  const q = createQuotaRefresh({ claude: () => ++calls === 1 ? old : 'new' }, (_, r) => published.push(r));
  t.after(q.stop);
  const pending = q.refresh('start');
  await settle();
  q.invalidate('claude');
  await q.refresh('login');
  finish('old');
  await pending;
  assert.deepEqual(published, ['new']);
});

test('코덱스 기록이 없거나 최신 파일이 비었으면 이전 파일에서 찾음', async t => {
  const dir = path.join(fixture(t, 'CODEX_HOME'), 'sessions');
  assert.equal(await readCodexRolloutLimits(), null);
  fs.mkdirSync(dir);
  const file = path.join(dir, 'old.jsonl');
  fs.writeFileSync(file, JSON.stringify({ payload: { rate_limits: { secondary: { used_percent: 33, window_minutes: 10080 } } } }));
  const then = new Date(Date.now() - 60000);
  fs.utimesSync(file, then, then);
  fs.writeFileSync(path.join(dir, 'new.jsonl'), '{}\n{"rate_limits":');
  assert.equal((await readCodexRolloutLimits()).limits[0].usedPercent, 33);
  assert.equal(await readCodexRolloutLimits(Date.now() - 30000), null);
});

const settle = () => new Promise(resolve => setImmediate(resolve));

test('초기화 시각이 없거나 60초까지 달라도 한도 도달을 유지하고 새 기간에는 해제', () => {
  const reset = Date.now() + 3600000;
  const reject = mergeLimits(null, [{ label: '주간', status: 'rejected' }], 1);
  const read = (prev, resetsAt) => mergeLimits(prev, [{ label: '주간', resetsAt, usedPercent: 42 }], 2, 'quota');
  assert.equal(read(reject, null), reject);
  const filled = read(reject, reset);
  assert.equal(filled.items[0].status, 'rejected');
  assert.equal(filled.items[0].usedPercent, null);
  assert.equal(filled.items[0].resetsAt, reset);
  for (const delta of [-60000, -1, 1, 59999, 60000]) assert.equal(read(filled, reset + delta), filled);
  assert.equal(read(filled, reset + 86400000).items[0].usedPercent, 42);
  for (const resetsAt of [-1, NaN, Infinity, 'bad']) assert.equal(read(reject, resetsAt), reject);
  for (const usedPercent of [-1, NaN, Infinity, '40', null]) {
    assert.equal(mergeLimits(null, [{ label: '주간', usedPercent }]), null);
  }
});

test('자동 갱신과 로그인·초기화는 로컬만 읽고 수동 조회 대기 시간에 영향을 주지 않음', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100000 });
  const calls = [];
  const q = createQuotaRefresh({ codex: () => calls.push('file') }, () => {}, {
    claude: () => calls.push('claude'), gemini: () => calls.push('gemini'),
  });
  t.after(q.stop);
  for (const reason of ['detect', 'login', 'open', 'focus', 'completed', 'reset', 'unknown']) {
    await q.refresh(reason);
    await q.one('claude', reason);
    await q.one('gemini', reason);
  }
  t.mock.timers.tick(90000);
  await settle();
  assert.ok(calls.length >= 2 && calls.every(x => x === 'file'));
  calls.length = 0;
  await Promise.all([q.refresh('manual'), q.refresh('completed'), q.refresh('manual')]);
  t.mock.timers.tick(180000);
  await settle();
  assert.deepEqual(calls.filter(x => x !== 'file'), ['claude', 'gemini']);
});

test('로컬 프로필 변경 시 별도 명령 없이 이전 계정을 숨기며 파일 누락·손상도 처리', async t => {
  const file = path.join(fixture(t, 'CLAUDE_CONFIG_DIR'), '.claude.json');
  assert.equal(await claudeProfile(), null);
  fs.writeFileSync(file, '{');
  assert.equal(await claudeProfile(), null);
  const setProfile = id => fs.writeFileSync(file, JSON.stringify({ oauthAccount: { accountUuid: id } }));
  setProfile('a');
  const auth = t.mock.fn(async () => ({ loggedIn: true, key: 'a' }));
  const state = createClaudeLimits({ limits: {} }, auth, assert.fail, () => {}, () => {}, claudeProfile);
  state.update(await state.check(), parseClaudeQuota(report(weekly(42))));
  await state.checkLocal();
  assert.equal(state.limits.items[0].usedPercent, 42);
  setProfile('b');
  await state.checkLocal();
  assert.equal(state.limits, null);
  assert.equal(auth.mock.callCount(), 1);
});

test('중복 호출 병합, 완료 후 추가 조회, 포커스, 90초 주기, 종료 정리', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100000 });
  const read = t.mock.fn(() => ({ ok: true }));
  const q = createQuotaRefresh({ claude: read }, () => {});
  t.after(q.stop);
  await Promise.all([q.refresh('start'), q.refresh('open'), q.refresh('completed')]);
  await q.refresh('manual');
  assert.equal(read.mock.callCount(), 1);
  t.mock.timers.tick(15000);
  await settle();
  assert.equal(read.mock.callCount(), 2);
  await q.refresh('focus');
  assert.equal(read.mock.callCount(), 2);
  t.mock.timers.tick(45000);
  await q.refresh('focus');
  assert.equal(read.mock.callCount(), 3);
  t.mock.timers.tick(30000);
  await settle();
  assert.equal(read.mock.callCount(), 4);
  q.stop();
  t.mock.timers.tick(90000);
  await settle();
  assert.equal(read.mock.callCount(), 4);
});

test('느린 회사나 오류가 다른 회사 표시를 지연시키지 않고 재시도 대기 시간을 지킴', async t => {
  let finish;
  const published = [];
  const slow = new Promise(resolve => { finish = resolve; });
  const claude = t.mock.fn(() => ({ ok: false, retryAt: Date.now() + 120000 }));
  const q = createQuotaRefresh({ claude, gemini: () => slow, codex: () => { throw Error(); } },
    id => published.push(id));
  t.after(q.stop);
  const pending = q.refresh('start');
  await settle();
  assert.deepEqual(published, ['claude']);
  finish({ ok: true });
  await pending;
  await q.refresh('login');
  assert.equal(claude.mock.callCount(), 1);
  assert.ok(published.includes('gemini'));
});
