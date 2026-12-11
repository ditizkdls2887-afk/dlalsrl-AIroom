// 창 없는 로그인 흐름을 가짜 CLI 로 확인합니다.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'airoom-home-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.PATH = path.join(__dirname, 'bin') + path.delimiter + process.env.PATH;
const auth = require('../src/auth');
const providers = require('../src/providers');
const settings = { providers: {} };

function run(id, onState) {
  return new Promise((resolve) => {
    const seen = [];
    auth.start(id, 'login', settings, (st) => {
      seen.push(st);
      onState && onState(st);
      if (st.status !== 'running') resolve({ last: st, seen });
    }, { timeoutMinutes: 0.5 });
  });
}

(async () => {
  // 클로드: 주소를 찾고, 코드 입력칸을 띄우고, 붙여넣은 코드를 전달
  let sent = false;
  const c = await run('claude', (st) => {
    if (st.needsCode && !sent) { sent = true; auth.input('claude', 'good-code'); }
  });
  assert.strictEqual(c.last.status, 'success', JSON.stringify(c.last));
  assert.ok(c.seen.some((s) => s.url.startsWith('https://claude.ai/oauth')));
  assert.ok(c.seen.some((s) => s.needsCode));

  // 잘못된 코드는 실패로 알림
  let sent2 = false;
  const c2 = await run('claude', (st) => { if (st.needsCode && !sent2) { sent2 = true; auth.input('claude', 'bad'); } });
  assert.strictEqual(c2.last.status, 'error');

  // 코덱스: 브라우저가 알아서 끝냄
  const x = await run('codex');
  assert.strictEqual(x.last.status, 'success');
  assert.ok(x.seen.some((s) => s.url.startsWith('https://auth.openai.com/')));

  // 제미나이: [Y/n] 에 앱이 답하고, 인증 파일이 생기면 끝
  const g = await run('gemini');
  assert.strictEqual(g.last.status, 'success', JSON.stringify(g.last));
  const gs = JSON.parse(fs.readFileSync(path.join(home, '.gemini', 'settings.json'), 'utf8'));
  assert.strictEqual(gs.security.auth.selectedType, 'oauth-personal');

  // 로그인 확인
  for (const id of ['claude', 'codex', 'gemini']) {
    const d = await providers.detect(id, settings);
    assert.strictEqual(d.loggedIn, true, id);
  }

  // 취소
  auth.start('claude', 'login', settings, () => {});
  assert.ok(auth.cancel('claude'));
  assert.deepStrictEqual(auth.states(), {});
  console.log('로그인 테스트 통과');
})().catch((e) => { console.error(e); process.exit(1); });
