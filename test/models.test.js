// 코덱스 지정 모델(GPT 아스트라) 선택·정리·실행 인자·오류 안내를 확인합니다.
const test = require('node:test');
const assert = require('node:assert');
require('./isolate-env').isolateEnv('airoom-models-');
const p = require('../src/providers');
const { parseVerdict, handleRequest, recommendRoles } = require('../src/orchestrator');

test('코덱스 모델 목록에 GPT 아스트라가 있다', () => {
  const ids = p.PROVIDERS.codex.models.map((m) => m.id);
  assert.ok(ids.includes('gpt-6.3-astra'));
  assert.ok(ids.includes('gpt-6.2-astra'));
});

test('cleanModel: 올바른 값은 남기고 잘못된 값은 기본 모델로', () => {
  assert.strictEqual(p.cleanModel('codex', 'gpt-6.3-astra'), 'gpt-6.3-astra');
  assert.strictEqual(p.cleanModel('codex', '  gpt-6.2-astra '), 'gpt-6.2-astra');
  assert.strictEqual(p.cleanModel('codex', 'tier:strong'), 'tier:strong');
  assert.strictEqual(p.cleanModel('codex', ''), '');
  assert.strictEqual(p.cleanModel('codex', '   '), '');
  assert.strictEqual(p.cleanModel('codex', '--dangerously-bypass'), '');
  assert.strictEqual(p.cleanModel('codex', 'gpt 6 & calc'), '');
  assert.strictEqual(p.cleanModel('codex', 'tier:nope'), '');
  // 다른 AI 에 남은 GPT 모델은 버림
  assert.strictEqual(p.cleanModel('claude', 'gpt-6.3-astra'), '');
  assert.strictEqual(p.cleanModel('gemini', 'gpt-6.3-astra'), '');
  assert.strictEqual(p.cleanModel('claude', 'gpt-4o'), '');
  // 클로드 자체 모델은 그대로
  assert.strictEqual(p.cleanModel('claude', 'opus'), 'opus');
  assert.strictEqual(p.cleanModel('gemini', 'tier:light'), '');
});

test('buildInvocation: 아스트라 모델과 추론 수준을 함께 넘긴다', () => {
  const inv = p.buildInvocation('codex', { model: 'gpt-6.3-astra', effort: 'high', access: 'read', prompt: 'hi' }, { providers: {} }, 'out.txt');
  const a = inv.args;
  assert.strictEqual(a[a.indexOf('-m') + 1], 'gpt-6.3-astra');
  assert.ok(a.includes('model_reasoning_effort=high'));
  assert.strictEqual(a[a.length - 1], '-');
  const def = p.buildInvocation('codex', { model: '', effort: 'medium', access: 'read', prompt: 'hi' }, { providers: {} }, 'out.txt');
  assert.ok(!def.args.includes('-m'), '빈 모델이면 -m 없이 기본 모델');
});

test('codexModelHint: 모델 미지원 오류에만 한국어 안내', () => {
  const h = p.codexModelHint("error: The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account.", 'gpt-6.3-astra');
  assert.ok(h.includes('npm install -g @openai/codex@latest'));
  assert.ok(h.includes('/model'));
  assert.ok(h.includes('gpt-6.3-astra'));
  assert.strictEqual(p.codexModelHint('{"type":"error","message":"model_not_found"}'), p.codexModelHint('model_not_found'));
  assert.ok(p.codexModelHint('model_not_found'));
  assert.strictEqual(p.codexModelHint('network timeout'), '');
  assert.strictEqual(p.codexModelHint(''), '');
});

test('cleanModel: 코덱스는 목록에 없는 모델(오타·클로드 모델)을 버린다', () => {
  assert.strictEqual(p.cleanModel('codex', 'gpt-6.3-astraa'), '');
  assert.strictEqual(p.cleanModel('codex', 'opus'), '');
  assert.strictEqual(p.cleanModel('codex', 'sonnet'), '');
  const inv = p.buildInvocation('codex', { model: p.cleanModel('codex', 'gpt-6.3-astraa'), access: 'read', prompt: 'hi' }, { providers: {} }, 'out.txt');
  assert.ok(!inv.args.includes('-m'));
});

test('코덱스 JSON 오류 이벤트는 답이 아니라 오류로 처리', () => {
  const out = [
    JSON.stringify({ type: 'thread.started', thread_id: 't1' }),
    JSON.stringify({ type: 'error', message: "The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account." }),
    JSON.stringify({ type: 'turn.failed', error: { message: "The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account." } }),
  ].join('\n');
  assert.strictEqual(p.parseCodex(out, 'no-such-file.txt'), '');
  const e = p.codexError(out);
  assert.ok(e && e.includes('not supported'));
  assert.ok(p.codexModelHint(out, 'gpt-6.3-astra'));
  // 오류 없는 메시지도 파일 없이는 최종 답으로 확정할 수 없습니다.
  const ok = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '안녕' } });
  assert.strictEqual(p.parseCodex(ok, 'no-such-file.txt'), '');
  assert.strictEqual(p.codexError(ok), null);
});

// 가짜 CLI 로 실제 runAgent 오류 경로를 확인합니다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
function fakeCmd(name, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-m-'));
  const js = path.join(dir, name + '.js');
  fs.writeFileSync(js, body);
  const script = path.join(dir, process.platform === 'win32' ? name + '.cmd' : name);
  fs.writeFileSync(script, process.platform === 'win32'
    ? `@"${process.execPath}" "${js}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`);
  fs.chmodSync(script, 0o755);
  return { dir, script };
}

test('runAgent: 코덱스 모델 사용 불가(JSON 오류)는 한국어 안내 오류로', async () => {
  const { dir, script } = fakeCmd('codex', `
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 't' }));
    console.log(JSON.stringify({ type: 'error', message: "The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account." }));
    console.log(JSON.stringify({ type: 'turn.failed', error: { message: "The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account." } }));
    process.exit(1);`);
  const r = await p.runAgent('codex', { prompt: 'hi', access: 'read', cwd: dir, model: 'gpt-6.3-astra' }, { timeoutMinutes: 1, providers: { codex: { command: script } } });
  assert.strictEqual(r.text, '');
  assert.ok(r.error && r.error.includes('npm install -g @openai/codex@latest'), r.error);
  assert.ok(r.error.includes('not supported'));
});

test('runAgent: 제미나이 실패 안내가 빈 답으로 덮이지 않는다', async () => {
  const { dir, script } = fakeCmd('agy', `
    console.log(JSON.stringify({ type: 'result', status: 'FAILED', error: '로그인이 필요합니다' }));
    process.exit(1);`);
  const r = await p.runAgent('gemini', { prompt: 'hi', access: 'full', cwd: dir }, { timeoutMinutes: 1, providers: { gemini: { command: script } } });
  assert.ok(r.error && r.error.includes('로그인이 필요합니다'), r.error);
  assert.ok(!r.error.includes('빈 답'), r.error);
});

test('codexFailed: 최종 실패만 실패로, 재시도 뒤 성공은 성공으로', () => {
  const msg = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '살펴보는 중입니다' } });
  const failed = JSON.stringify({ type: 'turn.failed', error: { message: 'stream disconnected' } });
  const done = JSON.stringify({ type: 'turn.completed', usage: {} });
  const err = JSON.stringify({ type: 'error', message: 'Reconnecting... 1/5' });
  assert.strictEqual(p.codexFailed([msg, failed].join('\n'), 1), true);
  assert.strictEqual(p.codexFailed([msg, failed].join('\n'), 0), true);
  assert.strictEqual(p.codexFailed([msg, err, done].join('\n'), 0), false);
  assert.strictEqual(p.codexFailed(msg, 1), true, 'turn.completed 없이 비정상 종료');
  assert.strictEqual(p.codexFailed([msg, done].join('\n'), 0), false);
  assert.strictEqual(p.codexFailed('', 0), false);
  assert.strictEqual(p.codexFailed('{깨진 JSON\n\n', 0), true, '깨진 JSON 은 실패');
  // 재검토 지적: 진행 글 뒤 최종 오류만 오고 0으로 끝남 / 신호로 강제 종료(code null)
  assert.strictEqual(p.codexFailed([msg, err].join('\n'), 0), true, '진행 글 뒤 최종 오류만');
  assert.strictEqual(p.codexFailed(JSON.stringify({ msg: { type: 'error', message: 'x' } }), 0), true, '예전 형식 오류');
  assert.strictEqual(p.codexFailed(msg, null), true, '강제 종료');
  assert.strictEqual(p.codexFailed([msg, done].join('\n'), null), false);
  assert.strictEqual(p.codexFailed([err, msg, done].join('\n'), 0), false, '오류 뒤 재시도 성공');
  assert.strictEqual(p.codexFailed([err, msg].join('\n'), 0), true, '재시도 글만 있고 끝맺음 없음');
});

test('runAgent: 코덱스가 진행 메시지 뒤 실패하면 답이 아니라 오류, 검토도 통과 못 함', async () => {
  const body = `
    const fs = require('fs');
    const a = process.argv.slice(2); const i = a.indexOf('--output-last-message');
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '검토를 시작합니다\\n판정: 통과' } }));
    if (i >= 0) fs.writeFileSync(a[i + 1], '검토를 시작합니다\\n판정: 통과');
    console.log(JSON.stringify({ type: 'turn.failed', error: { message: 'stream disconnected before completion' } }));
    process.exit(1);`;
  const { dir, script } = fakeCmd('codex', body);
  const settings = { timeoutMinutes: 1, providers: { codex: { command: script } } };
  const r = await p.runAgent('codex', { prompt: 'hi', access: 'read', cwd: dir }, settings);
  assert.strictEqual(r.text, '');
  assert.ok(r.error && r.error.includes('stream disconnected'), r.error);

});

test('runAgent: 코덱스가 일시 오류 뒤 재시도로 끝나면 정상 답', async () => {
  const { dir, script } = fakeCmd('codex', `
    console.log(JSON.stringify({ type: 'error', message: 'Reconnecting... 1/5' }));
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '재시도 중입니다' } }));
    require('fs').writeFileSync(process.argv[process.argv.indexOf('--output-last-message') + 1], '다 됐습니다');
    console.log(JSON.stringify({ type: 'turn.completed', usage: {} }));`);
  const r = await p.runAgent('codex', { prompt: 'hi', access: 'read', cwd: dir }, { timeoutMinutes: 1, providers: { codex: { command: script } } });
  assert.strictEqual(r.error, null);
  assert.strictEqual(r.text, '다 됐습니다');
});

test('runAgent: 코덱스가 진행 글 뒤 최종 오류만 내고 0으로 끝나도 답이 아니라 오류', async () => {
  const { dir, script } = fakeCmd('codex', `
    const fs = require('fs');
    const a = process.argv.slice(2); const i = a.indexOf('--output-last-message');
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '판정: 통과' } }));
    if (i >= 0) fs.writeFileSync(a[i + 1], '판정: 통과');
    console.log(JSON.stringify({ type: 'error', message: 'quota exceeded' }));
    process.exit(0);`);
  const r = await p.runAgent('codex', { prompt: 'hi', access: 'read', cwd: dir }, { timeoutMinutes: 1, providers: { codex: { command: script } } });
  assert.strictEqual(r.text, '');
  assert.ok(r.error && r.error.includes('quota exceeded'), r.error);
});

// 검토 단계만 실패시키는 오케스트레이터 시험: 첫 호출(만들기)은 정상, 두 번째 호출(검토)은 시나리오대로 실패합니다.
async function runReviewFailure(reviewBody, reviewer = 'codex') {
  const { dir, script } = fakeCmd('codex', `
    const fs = require('fs'); const path = require('path');
    const a = process.argv.slice(2); const i = a.indexOf('--output-last-message');
    const out = i >= 0 ? a[i + 1] : '';
    const nf = path.join(__dirname, 'count.txt');
    const n = fs.existsSync(nf) ? Number(fs.readFileSync(nf, 'utf8')) : 0;
    fs.writeFileSync(nf, String(n + 1));
    if (n === 0) {
      console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '만들었습니다' } }));
      if (out) fs.writeFileSync(out, '만들었습니다');
      console.log(JSON.stringify({ type: 'turn.completed', usage: {} }));
      process.exit(0);
    }
    ${reviewBody}`);
  const cli = { command: script };
  const settings = { timeoutMinutes: 1, maxReviewRounds: 2, providers: { codex: cli, [reviewer]: cli } };
  const room = { name: 't', folder: dir, mode: 'team', permission: 'read', messages: [], roles: {
    design: { enabled: false, provider: 'codex' }, build: { provider: 'codex' }, review: { provider: reviewer }, lead: { provider: 'codex' } } };
  const msgs = room.messages;
  const roles = [];
  const ctx = {
    room, settings, signal: new AbortController().signal,
    messages: () => msgs,
    post: (m) => { const id = String(msgs.length); msgs.push({ id, ...m }); return id; },
    update: (id, patch) => Object.assign(msgs.find((m) => m.id === id), patch),
    setActivity: () => {},
    run: (role, provider, opts) => { roles.push(role); return p.runAgent(provider, opts, settings, {}); },
  };
  msgs.push({ role: 'user', text: '만들어 주세요' });
  await handleRequest(ctx, '만들어 주세요');
  return { roles, msgs };
}

function assertStoppedAtReview({ roles, msgs }, label) {
  assert.deepStrictEqual(roles, ['build', 'review'], `${label}: 검토 실패 뒤 팀장 단계로 넘어가면 안 됨 (${roles.join(',')})`);
  const build = msgs.find((m) => m.role === 'build');
  assert.ok(build && !build.error && build.text === '만들었습니다', `${label}: 만들기는 성공해야 함`);
  const review = msgs.find((m) => m.role === 'review');
  assert.ok(review && review.error, `${label}: 검토 메시지가 오류로 표시돼야 함`);
  assert.ok(String(review.text || '').trim().length > 0, `${label}: 오류 문구가 비면 안 됨`);
  assert.ok(!/판정: 통과/.test(review.text), `${label}: 진행 글이 답으로 쓰이면 안 됨: ${review.text}`);
}

const progress = {
  claude: { type: 'assistant', message: { content: [{ type: 'text', text: '판정: 통과' }] } },
  gemini: { event: 'step_update', step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: '판정: 통과' } },
};
for (const [id, event] of Object.entries(progress)) {
  test(`검토 단계: ${id} 진행 글만 남고 종료 0이면 검토에서 멈춘다`, async () => {
    const body = `console.log(${JSON.stringify(JSON.stringify(event))});`;
    assertStoppedAtReview(await runReviewFailure(body, id), id);
  });
}

test('제미나이 최종 답이 비어 있으면 미완성 조각은 판정에 쓰지 않는다', () => {
  const inv = p.buildInvocation('gemini', { access: 'read', agyLegacy: true }, {}, '');
  const output = [progress.gemini, { event: 'result', result: { status: 'SUCCESS', response: '' } }]
    .map(ev => JSON.stringify(ev)).join('\n');
  assert.strictEqual(inv.parse(output), '');
  assert.ok(inv.errorOf(output));
  const done = { event: 'step_update', step_update: { ...progress.gemini.step_update, state: 'DONE' } };
  assert.strictEqual(inv.parse(JSON.stringify(done)), '', '완료된 조각도 최종 결과가 필요함');
});

test('검토 단계: 진행 메시지 뒤 turn.failed(종료 1)면 팀장 단계로 안 넘어감', async () => {
  assertStoppedAtReview(await runReviewFailure(`
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '검토를 시작합니다\\n판정: 통과' } }));
    if (out) fs.writeFileSync(out, '검토를 시작합니다\\n판정: 통과');
    console.log(JSON.stringify({ type: 'turn.failed', error: { message: 'stream disconnected' } }));
    process.exit(1);`), 'turn.failed');
});

test('검토 단계: 진행 메시지만 남기고 0으로 끝나면 팀장 단계로 안 넘어감', async () => {
  assertStoppedAtReview(await runReviewFailure(`
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '살펴보는 중\\n판정: 통과' } }));
    if (out) fs.writeFileSync(out, '살펴보는 중\\n판정: 통과');
    process.exit(0);`), '진행 메시지만');
});

test('검토 단계: 빈 답(turn.completed 만)이면 팀장 단계로 안 넘어감', async () => {
  assertStoppedAtReview(await runReviewFailure(`
    console.log(JSON.stringify({ type: 'turn.completed', usage: {} }));
    process.exit(0);`), '빈 답');
});

test('검토 단계: 오류 출력이 공백뿐인 비정상 종료도 팀장 단계로 안 넘어감', async () => {
  const r = await runReviewFailure(`
    process.stderr.write('   \\n  ');
    process.exit(1);`);
  assertStoppedAtReview(r, '공백 stderr');
  const review = r.msgs.find((m) => m.role === 'review');
  assert.ok(/종료 코드 1/.test(review.text), review.text);
});

test('codexFailed·parseCodex: 진행 글만 / 빈 답은 실패, 이벤트 아닌 JSON 은 무시', () => {
  const msg = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '진행 중' } });
  const done = JSON.stringify({ type: 'turn.completed', usage: {} });
  assert.strictEqual(p.codexFailed(msg, 0), true, '진행 글만 남고 0으로 끝남');
  assert.strictEqual(p.codexFailed(JSON.stringify({ msg: { type: 'agent_message', message: 'x' } }) + '\n' + JSON.stringify({ msg: { type: 'task_complete' } }), 0), false, '예전 형식 완료');
  assert.strictEqual(p.codexFailed('{"model":"x"}', 0), false, '설정 요약 JSON 은 이벤트가 아님');
  assert.strictEqual(p.codexFailed('', 1), true);
  assert.strictEqual(p.codexFailed('', null), true);
  assert.strictEqual(p.parseCodex(done, 'no-such-file.txt'), '', '빈 답에 원문 JSON 을 쓰지 않음');
  assert.strictEqual(p.parseCodex('판정: 통과', 'no-such-file.txt'), '');
});

// ── 3차 검토 지적 회귀 시험 ──
test('검토 단계: 깨진 JSON 출력(종료 0)이면 팀장 단계로 안 넘어감', async () => {
  assertStoppedAtReview(await runReviewFailure(`
    console.log('{"type":"item.completed","item":{"type":"agent_message","text":"판정: 통과"');
    process.exit(0);`), '깨진 JSON');
});

test('검토 단계: 진행 메시지 뒤 빈 최종 답(turn.completed)이면 팀장 단계로 안 넘어감', async () => {
  assertStoppedAtReview(await runReviewFailure(`
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '살펴보는 중\\n판정: 통과' } }));
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '' } }));
    if (out) fs.writeFileSync(out, '');
    console.log(JSON.stringify({ type: 'turn.completed', usage: {} }));
    process.exit(0);`), '빈 최종 답');
});

test('판정 문구가 없는 검토는 통과로 보지 않는다', async () => {
  const { roles } = await runReviewFailure(`
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '살펴봤습니다' } }));
    if (out) fs.writeFileSync(out, '살펴봤습니다');
    console.log(JSON.stringify({ type: 'turn.completed', usage: {} }));
    process.exit(0);`);
  // 통과였다면 build, review, lead 로 바로 끝났을 것. 판정 없음 → 수정 단계를 거쳐 최대 횟수 뒤 팀장.
  assert.deepStrictEqual(roles, ['build', 'review', 'build', 'review', 'lead'], roles.join(','));
});

test('runAgent: 클로드 API 오류 결과(is_error)는 답이 아니라 오류', async () => {
  const { dir, script } = fakeCmd('claude', `
    console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '판정: 통과' }] } }));
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 529 overloaded' }));
    process.exit(0);`);
  const r = await p.runAgent('claude', { prompt: 'hi', access: 'read', cwd: dir }, { timeoutMinutes: 1, providers: { claude: { command: script } } });
  assert.strictEqual(r.text, '');
  assert.ok(r.error && r.error.includes('529'), r.error);
});

test('runAgent: 클로드 정상 결과는 그대로 답', async () => {
  const { dir, script } = fakeCmd('claude', `
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '좋습니다\\n판정: 통과' }));
    process.exit(0);`);
  const r = await p.runAgent('claude', { prompt: 'hi', access: 'read', cwd: dir }, { timeoutMinutes: 1, providers: { claude: { command: script } } });
  assert.strictEqual(r.error, null);
  assert.ok(r.text.includes('판정: 통과'));
});

test('runAgent: 제미나이가 진행 글 뒤 비정상 종료하면 답이 아니라 오류', async () => {
  const { dir, script } = fakeCmd('agy', `
    console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: '살펴보는 중\\n판정: 통과' } }));
    process.stderr.write('connection reset');
    process.exit(1);`);
  const r = await p.runAgent('gemini', { prompt: 'hi', access: 'read', cwd: dir }, { timeoutMinutes: 1, providers: { gemini: { command: script } } });
  assert.strictEqual(r.text, '');
  assert.ok(r.error && r.error.trim(), r.error);
});

test('isolateEnv: 기존 로그와 계정 경로를 임시 홈 안으로 돌린다', async () => {
  const keep = { ...process.env };
  try {
    process.env.CODEX_HOME = path.join(os.tmpdir(), 'real-codex-home');
    process.env.CLAUDE_CONFIG_DIR = path.join(os.tmpdir(), 'real-claude-dir');
    const existing = fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-existing-'));
    const previous = path.join(existing, 'gemini-last.txt');
    fs.writeFileSync(previous, '원래 로그');
    process.env.AIROOM_LOG_DIR = existing;
    const home = require('./isolate-env').isolateEnv();
    assert.strictEqual(process.env.AIROOM_LOG_DIR, path.join(home, 'logs'));
    assert.ok(process.env.CODEX_HOME.startsWith(home), process.env.CODEX_HOME);
    assert.ok(process.env.CLAUDE_CONFIG_DIR.startsWith(home), process.env.CLAUDE_CONFIG_DIR);
    const { dir, script } = fakeCmd('agy', "console.log(JSON.stringify({status:'OK',response:'시험 답'}))");
    const result = await p.runAgent('gemini', { prompt: 'hi', access: 'read', cwd: dir }, { providers: { gemini: { command: script } } });
    assert.ifError(result.error);
    assert.match(fs.readFileSync(path.join(home, 'logs', 'gemini-last.txt'), 'utf8'), /시험 답/);
    assert.strictEqual(fs.readFileSync(previous, 'utf8'), '원래 로그');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k];
    Object.assign(process.env, keep);
  }
});

test('검토는 마지막 줄의 명확한 통과 판정만 인정한다', () => {
  for (const text of ['판정: 미통과', '판정: 통과 불가', '판정: 통과\n추가 확인 필요', '예시 판정: 통과', 'verdict: bypass', '']) {
    assert.notStrictEqual(parseVerdict(text), 'pass', text);
  }
  assert.strictEqual(parseVerdict('점검 완료\r\n판정： 통과 \r\n '), 'pass');
  assert.strictEqual(parseVerdict('Verdict: PASS'), 'pass');
  assert.strictEqual(parseVerdict('판정: 수정 필요'), 'fix');
});

for (const result of [{ status: 'FAILED', error: '실패 사유' }, { status: 'SUCCESS', finished_reason: 'print_timeout' }]) {
  test('제미나이 진행 글 뒤 종료 0도 실패 처리 ' + (result.finished_reason || result.status), async () => {
    const { dir, script } = fakeCmd('agy', [
      "console.log(JSON.stringify({event:'step_update',step_update:{step_type:'agent_response',text_delta:'판정: 통과'}}));",
      "console.log(JSON.stringify({event:'result',result:" + JSON.stringify(result) + "}));",
    ].join('\n'));
    const r = await p.runAgent('gemini', { prompt: 'hi', access: 'read', cwd: dir }, { providers: { gemini: { command: script } } });
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.text, '');
    assert.match(r.error, result.error ? /실패 사유/ : /시간/);
  });
}

test('코덱스 최종 파일이 없으면 진행 글과 완료 이벤트가 있어도 검토에서 멈춘다', async () => {
  assertStoppedAtReview(await runReviewFailure(
    "console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'확인 중\\n판정: 통과'}}));\n" +
    "console.log(JSON.stringify({type:'turn.completed'}));"
  ), '최종 파일 누락');
});

test('코덱스 최종 파일이 비면 앞선 진행 글과 완료 이벤트만으로 통과하지 않는다', async () => {
  assertStoppedAtReview(await runReviewFailure([
    "console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'판정: 통과'}}));",
    "fs.writeFileSync(out, '  \\n');",
    "console.log(JSON.stringify({type:'turn.completed'}));",
  ].join('\n')), '공백 파일');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-empty-')), 'out');
  assert.strictEqual(p.parseCodex('답', file), '');
  fs.writeFileSync(file, '');
  assert.strictEqual(p.parseCodex('진행 중', file), '');
});

test('코덱스 공통 추가 인자에서 모델 지정만 제외하고 방의 선택을 유지한다', () => {
  for (const arg of [
    '-m gpt-6.3-astra', '--model "gpt-6.3-astra"', '-mgpt-6.3-astra',
    '-m=gpt-6.3-astra', '--model=gpt-6.3-astra', '-c model=gpt-6.3-astra',
    '--config=model="gpt-6.3-astra"', '-cmodel=gpt-6.3-astra', '--config \'model = "gpt-6.3-astra"\'',
    '--config="model=gpt-6.3-astra"', '-c=model=gpt-6.3-astra',
  ]) {
    const settings = { providers: { codex: { extraArgs: `--ephemeral ${arg} -c model_verbosity=low` } } };
    for (const model of ['', 'gpt-6.2-astra', 'gpt-6.3-astra']) {
      const opts = { model, access: 'read' };
      const expected = p.buildInvocation('codex', opts, {}, 'out').args;
      expected.splice(-1, 0, '--ephemeral', '-c', 'model_verbosity=low');
      assert.deepStrictEqual(p.buildInvocation('codex', opts, settings, 'out').args, expected, arg);
    }
  }
});

test('1:1 읽기 전용과 Astra는 선택한 방·역할에만 적용된다', async () => {
  const { dir, script } = fakeCmd('codex', [
    "const fs = require('fs'), args = process.argv.slice(2);",
    "fs.appendFileSync('args.log', JSON.stringify(args) + '\\n');",
    "fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], '판정: 통과');",
    "console.log(JSON.stringify({type:'turn.completed'}));",
  ].join('\n'));
  const settings = { providers: { codex: { command: script, extraArgs: '-m gpt-6.3-astra --ephemeral' } } };
  const run = async room => handleRequest({
    room: { name: '시험', folder: dir, mode: 'solo', soloProvider: 'codex', ...room },
    settings, signal: new AbortController().signal, messages: () => [],
    post() {}, update() {}, setActivity() {},
    run: async (_, id, opts) => {
      const result = await p.runAgent(id, opts, settings);
      assert.ifError(result.error);
      return result;
    },
  }, '확인');
  await run({ permission: 'read', soloModel: 'gpt-6.3-astra' });
  await run({ permission: 'edit', soloModel: 'tier:strong' });
  await run({ permission: 'invalid' });
  const roles = recommendRoles(['codex']);
  roles.design.enabled = false;
  roles.review.model = 'gpt-6.3-astra';
  await run({ mode: 'team', roles });
  const calls = fs.readFileSync(path.join(dir, 'args.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.ok(calls.every(a => a.includes('--ephemeral') && a.filter(v => v === '-m').length <= 1));
  assert.deepStrictEqual(calls.map(a => a.includes('-m') ? a[a.indexOf('-m') + 1] : ''),
    ['gpt-6.3-astra', '', '', '', 'gpt-6.3-astra', '']);
  assert.deepStrictEqual(calls.map(a => a[a.indexOf('--sandbox') + 1]),
    ['read-only', 'workspace-write', 'workspace-write', 'workspace-write', 'read-only', 'read-only']);
  assert.ok(calls[1].includes('model_reasoning_effort=high'));
});
