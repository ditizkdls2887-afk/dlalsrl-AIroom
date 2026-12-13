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
    'agy 설계', 'claude 만들기', 'codex 검토', 'claude 만들기', 'codex 검토', 'claude 팀장',
  ]);
  assert.ok(calls[0].includes('--mode plan'), 'design is read-only');
  assert.ok(calls[0].includes('--output-format stream-json'), 'agy stream-json');
  assert.ok(calls[0].includes(`--add-dir ${dir}`), 'agy works in the room folder');
  if (process.platform !== 'win32') assert.ok(calls[0].startsWith('agy 설계 -p <PROMPT>'), 'agy -p 방식');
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
  assert.deepStrictEqual(cu.limits.slice(1).map(x => [x.label, x.model, x.usedPercent]),
    [['주간', '', 43], ['주간', 'Opus', 64], ['주간', 'Sonnet', 19]]);
  const xu = us.find((u) => u.provider === 'codex').usage;
  assert.deepStrictEqual([xu.input, xu.cached, xu.output], [5000, 4000, 700]);
  assert.deepStrictEqual(xu.limits.map((l) => [l.label, l.usedPercent]), [['5시간', 18], ['주간', 41]]);
  const gu = us.find((u) => u.provider === 'gemini').usage;
  assert.deepStrictEqual([gu.input, gu.cached, gu.output], [3000, 1000, 500]);
  const q = await providers.agyQuota({ providers: {} });
  assert.ok(q.ok);
  assert.deepStrictEqual(q.limits.map((l) => [l.base, Math.round(l.usedPercent)]), [['5시간', 25], ['주간', 60]]);
  assert.ok(q.limits[0].resetsAt > Date.now());
  console.log('사용량 확인 통과');

  // 작업 종류 추천
  const price = recommendRoles(['claude', 'codex', 'gemini'], 'price');
  assert.deepStrictEqual([price.build.provider, price.review.provider], ['gemini', 'claude']);
  assert.ok(price.build.instruction.includes('results.md'));
  assert.strictEqual(price.design.enabled, false);
  const site1 = recommendRoles(['codex'], 'site');
  assert.deepStrictEqual([site1.build.provider, site1.review.provider], ['codex', 'codex']);
  assert.strictEqual(recommendRoles(['claude', 'codex']).build.instruction, '');
  const prompts = [];
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-preset-'));
    const room = { name: '사이트', folder: dir, mode: 'team', permission: 'edit', roles: recommendRoles(['claude', 'codex', 'gemini'], 'site'), messages: [] };
    const settings = { maxReviewRounds: 1, timeoutMinutes: 1, providers: {} };
    await handleRequest({ room, settings, signal: new AbortController().signal, messages: () => room.messages,
      post: (m) => { const id = String(room.messages.length); room.messages.push({ id, ...m }); return id; },
      update: (id, p) => Object.assign(room.messages.find((m) => m.id === id), p), setActivity: () => {},
      run: (role, provider, opts) => { prompts.push([role, opts.prompt]); return providers.runAgent(provider, opts, settings, {}); } }, '가게 페이지');
  }
  const bp = prompts.find((x) => x[0] === 'build')[1];
  assert.ok(bp.includes('## 이 방에서 이 역할에 주는 추가 지시') && bp.includes('반응형'));
  assert.ok(prompts.find((x) => x[0] === 'review')[1].includes('360px'));
  console.log('작업 종류 추천 통과');

  // 예전 Gemini CLI 경로는 무시하고, 예전 Gemini CLI가 실행되면 알아보기 쉬운 오류로 바꿉니다.
  for (const c of ['gemini', 'gemini.cmd', 'C:\\Users\\a\\AppData\\Roaming\\npm\\gemini.cmd', '/usr/bin/gemini', 'node_modules/@google/gemini-cli/bundle/gemini.js']) {
    assert.ok(providers.isOldGeminiCmd(c), c);
  }
  assert.ok(!providers.isOldGeminiCmd('C:\\Users\\a\\AppData\\Local\\agy\\bin\\agy.exe'));
  const detOld = await providers.detect("gemini", { providers: { gemini: { command: "gemini" } } });
  assert.strictEqual(detOld.path, "agy");
  assert.ok(detOld.installed);
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-oldg-'));
    const script = path.join(dir, process.platform === 'win32' ? 'oldg.cmd' : 'oldg');
    fs.writeFileSync(script, process.platform === 'win32'
      ? '@echo Ripgrep is not available. Falling back to GrepTool.\r\n@echo An unexpected critical error occurred: This client is no longer supported for Gemini Code Assist for individuals. 1>&2\r\n@exit /b 1\r\n'
      : '#!/bin/sh\necho "Ripgrep is not available. Falling back to GrepTool."\necho "An unexpected critical error occurred: This client is no longer supported for Gemini Code Assist for individuals." >&2\nexit 1\n');
    fs.chmodSync(script, 0o755);
    const r = await providers.runAgent('gemini', { prompt: 'hi', access: 'read', cwd: dir }, { timeoutMinutes: 1, providers: { gemini: { command: script } } });
    assert.ok(r.error && r.error.includes('예전 Gemini CLI'), r.error);
  }
  const { Store } = require('../src/store');
  {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-st-')), 'd.json');
    fs.writeFileSync(f, JSON.stringify({ rooms: [], settings: { providers: { gemini: { command: 'C:\\npm\\gemini.cmd', extraArgs: '' }, claude: { command: 'myclaude' } } } }));
    const st = new Store(f);
    assert.strictEqual(st.data.settings.providers.gemini.command, '');
    assert.strictEqual(st.data.settings.providers.claude.command, 'myclaude');
  }
  {
    // 기록 파일을 못 읽어도 원본을 덮어쓰지 않고, 읽으면 하루 한 번 백업을 남깁니다.
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-keep-'));
    const f = path.join(d, 'airoom-data.json');
    fs.writeFileSync(f, '{"rooms":[{"id":"a","name":"내 방","messages":[]}]');
    const st = new Store(f);
    assert.ok(st.loadProblem && st.existed && st.brokenCopy);
    assert.strictEqual(fs.readFileSync(st.brokenCopy, 'utf8'), '{"rooms":[{"id":"a","name":"내 방","messages":[]}]');
    fs.writeFileSync(f, '\uFEFF' + JSON.stringify({ rooms: [{ id: 'a', name: '내 방', messages: [] }] }));
    const ok = new Store(f);
    assert.strictEqual(ok.data.rooms.length, 1);
    assert.ok(!ok.loadProblem);
    assert.strictEqual(fs.readdirSync(path.join(d, 'backups')).length, 1);
    const fresh = new Store(path.join(d, 'none.json'));
    assert.ok(!fresh.existed && !fresh.loadProblem);
  }
  console.log('예전 Gemini 경로 처리 통과');
  console.log('기록 파일 보호 통과');

  {
    // 제미나이(agy): 이번 실행만의 거절 설정, 끊김 이어 하기, 글 조각 답, 예전 agy, 원본 출력 기록
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-agy-'));
    process.env.AIROOM_LOG_DIR = path.join(d, 'logs');
    const base = { timeoutMinutes: 1, providers: {} };
    const lines = [];
    const run = (env, access = 'read') => { process.env.FAKE_AGY = env; return providers.runAgent('gemini', { prompt: '## 너의 역할: 검토\n봐 주세요', access, cwd: d }, base, { onLine: (l) => lines.push(l) }); };
    let r = await run('');
    assert.ok(!r.error, r.error);
    let calls = fs.readFileSync(path.join(d, 'calls.log'), 'utf8').trim().split('\n');
    assert.ok(/--settings \S+ --print-timeout 120s/.test(calls[0]), calls[0]);
    const sf = path.join(os.tmpdir(), 'airoom-check-settings.json');
    providers.writeAgySessionSettings('read', sf);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(sf, 'utf8')).permissions.deny, ['command(*)', 'write_file(*)']);
    providers.writeAgySessionSettings('edit', sf);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(sf, 'utf8')).permissions.deny, ['command(*)']);
    r = await run('deny');
    assert.ok(!r.error && r.text === '안녕하세요, agy입니다.', JSON.stringify(r));
    calls = fs.readFileSync(path.join(d, 'calls.log'), 'utf8').trim().split('\n');
    assert.ok(calls[calls.length - 1].includes('--conversation c9'), '같은 대화를 이어서 다시 실행');
    r = await run('delta');
    assert.strictEqual(r.text, '조각으로 온 답');
    r = await run('old', 'edit');
    assert.ok(!r.error, r.error);
    calls = fs.readFileSync(path.join(d, 'calls.log'), 'utf8').trim().split('\n');
    assert.ok(!calls[calls.length - 1].includes('--settings') && calls[calls.length - 1].includes('--mode accept-edits'));
    const log = fs.readFileSync(path.join(d, 'logs', 'gemini-last.txt'), 'utf8');
    assert.ok(log.includes('종료 코드: 2') && log.includes('flag provided but not defined') && log.includes('===== 다시 실행 ====='));
    assert.ok(lines.some((l) => l.includes('원본 출력:')));
    process.env.FAKE_AGY = '';
    delete process.env.AIROOM_LOG_DIR;
  }
  console.log('제미나이 빈 답 처리 통과');

  {
    // 모델 고르기: 가벼운/보통/좋은 → 클로드는 모델 이름, 코덱스는 추론 수준, 제미나이는 기본 모델
    assert.deepStrictEqual(providers.resolveTier('claude', 'tier:light', ''), { model: 'haiku', effort: '' });
    assert.deepStrictEqual(providers.resolveTier('claude', 'tier:strong', ''), { model: 'opus', effort: '' });
    assert.deepStrictEqual(providers.resolveTier('codex', 'tier:light', 'high'), { model: '', effort: 'low' });
    assert.deepStrictEqual(providers.resolveTier('gemini', 'tier:strong', ''), { model: '', effort: '' });
    assert.deepStrictEqual(providers.resolveTier('claude', 'sonnet', ''), { model: 'sonnet', effort: '' });
    const none = recommendRoles(['claude', 'codex', 'gemini']);
    assert.ok(['lead', 'design', 'build', 'review'].every((k) => none[k].model === ''), '작업 종류 없으면 기본 모델');
    const site = recommendRoles(['claude', 'codex', 'gemini'], 'site');
    assert.deepStrictEqual([site.lead.model, site.design.model, site.build.model, site.review.model], ['tier:light', 'tier:strong', 'tier:normal', 'tier:strong']);
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-tier-'));
    const live = [];
    await providers.runAgent('claude', { prompt: '## 너의 역할: 만들기\nx', model: 'tier:light', access: 'edit', cwd: d },
      { timeoutMinutes: 1, providers: {} }, { onLimits: items => live.push(...items) });
    assert.deepStrictEqual(live.map(x => x.usedPercent), [32, 43, 64, 19]);
    await providers.runAgent('codex', { prompt: '## 너의 역할: 검토\nx', model: 'tier:strong', effort: 'low', access: 'read', cwd: d }, { timeoutMinutes: 1, providers: {} });
    const c = fs.readFileSync(path.join(d, 'calls.log'), 'utf8');
    assert.ok(c.includes('--model haiku'), c);
    assert.ok(c.includes('model_reasoning_effort=high') && !/codex .* -m /.test(c), c);
  }
  console.log('모델 고르기 통과');

  const solo = await runRoom('solo');
  assert.strictEqual(solo.room.messages[1].text, '안녕하세요, agy입니다.');
  console.log('\n모든 테스트 통과');
})().catch((e) => { console.error(e); process.exit(1); });
