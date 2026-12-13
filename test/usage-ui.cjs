// Electron에서 실제 main·preload·화면을 실행하되 외부 조회는 모의 응답으로 바꿉니다.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(__dirname, 'ui-'));
  try {
    const env = { ...process.env, HOME: dir, USERPROFILE: dir, TEMP: dir, TMP: dir,
      APPDATA: dir, LOCALAPPDATA: dir, CLAUDE_CONFIG_DIR: dir, CODEX_HOME: dir };
    delete env.ELECTRON_RUN_AS_NODE;
    const result = spawnSync(require('electron'), [__filename, dir], { env, windowsHide: true, stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
  return;
}
const { app } = require('electron');
const providers = require('../src/providers');
const auth = require('../src/auth');
const usage = require('../src/usage');
const root = process.argv[2];
assert.ok(root && path.dirname(root) === __dirname && /^ui-\w{6}$/.test(path.basename(root)),
  'node test/usage-ui.cjs 로 실행해 주세요.');
for (const key of ['userData', 'sessionData', 'documents', 'crashDumps']) app.setPath(key, root);
app.setAppLogsPath(root);
process.env.AIROOM_DATA = path.join(root, 'test.json');
process.env.AIROOM_LOG_DIR = root;
const now = Date.now();
fs.writeFileSync(process.env.AIROOM_DATA, JSON.stringify({ limits: { gemini: { at: now, items: [
  { label: '주간', usedPercent: 84, at: now - 60000 },
  { label: '5시간', usedPercent: 11, at: now },
] } } }));
app.disableHardwareAcceleration();
let requests = 0;
let geminiRequests = 0;
let checks = 0;
let key = null;
let finishOld;
let codexLoggedIn = true;
let codexResult = { code: 0, text: '테스트' };
let geminiReport = () => ({ ok: true, limits: [{ label: '주간', usedPercent: 31 }] });
let closeLogin;
auth.start = (id, kind, settings, emit) => {
  assert.equal(id, 'gemini');
  emit({ id, kind, status: 'running' });
  closeLogin = () => emit({ id, kind, status: 'closed' });
};
providers.detect = async (id, settings, checkClaude) => ({
  id, loggedIn: id === 'claude' ? await checkClaude() : id === 'codex' && codexLoggedIn, installed: true,
});
providers.agyQuota = async () => {
  geminiRequests++;
  return geminiReport();
};
providers.claudeAccount = async () => {
  checks++;
  return { loggedIn: !!key, key };
};
providers.runAgent = async (id, opts, settings, hooks) => {
  if (id === 'codex') return codexResult;
  const info = usage.parseUsage(id, JSON.stringify({ type: 'rate_limit_event',
    rate_limit_info: { rateLimitType: 'seven_day', status: 'rejected' } }));
  hooks.onLimits(info.limits);
  return { text: '테스트', usage: info };
};
usage.readCodexRolloutLimits = async () => null;
providers.claudeQuota = async () => {
  requests++;
  if (requests === 2) return null;
  const weekly = usedPercent => ({ ok: true, limits: [{ label: '주간', usedPercent }] });
  if (key === 'slow-account') return new Promise(resolve => { finishOld = () => resolve(weekly(89)); });
  if (key === 'another-account') return weekly(9);
  if (requests > 2) return weekly(42);
  return { ok: true, limits: usage.parseClaudeQuota({ rate_limits: { limits: [
    { kind: 'session', percent: 18, resets_at: Date.now() + 4000 },
    { kind: 'weekly_all', percent: 42, resets_at: Date.now() + 86400000 },
    { kind: 'weekly_scoped', percent: 100, scope: { model: { display_name: 'Opus' } } },
    { kind: 'weekly_scoped', percent: 11, scope: { model: { display_name: 'Sonnet' } } },
  ] } }) };
};
const fail = err => { console.error(err); app.exit(1); };
setTimeout(() => fail('화면 점검 시간 초과'), 20000).unref();
app.once('browser-window-created', (_, win) => {
  win.webContents.setBackgroundThrottling(false);
  win.hide();
  win.webContents.once('did-finish-load', () => verify(win).then(() => app.quit(), fail));
});
async function verify(win) {
  const js = code => win.webContents.executeJavaScript(code);
  const sleepUntil = async expr => {
    for (let i = 0; i < 80; i++) {
      if (await js(expr)) return;
      await wait(50);
    }
    throw Error(expr);
  };
  await sleepUntil('!!document.querySelector("#sidebar [data-act=usage-refresh]")');
  await js('document.querySelector("#modal-root [data-act=close]")?.click()');
  await js('window.api.detect()');
  const geminiValues = 'Array.from(document.querySelectorAll(".ucard:last-child .lim b"), b => b.innerText)';
  const before = checks;
  await js('document.querySelector("#sidebar [data-act=usage]").click()');
  await js('window.api.getUsage("reset")');
  await js('window.api.refreshUsage("unexpected")');
  win.emit('focus');
  await wait(100);
  assert.deepEqual([requests, geminiRequests, checks], [0, 0, before]);
  assert.deepEqual(await js(geminiValues), ['11%', '못 읽음']);
  await js('document.querySelector(".usage-modal [data-act=close]").click()');
  await js('document.querySelector("#sidebar [data-act=ai-manage]").click()');
  await sleepUntil('document.querySelectorAll(".ai-list .status-warn").length === 2');
  key = 'mock-account';
  await js('document.querySelector("#sidebar [data-act=usage-refresh]").click()');
  await sleepUntil('document.querySelectorAll(".ai-list .status-ok").length === 3');
  await sleepUntil('document.querySelector(".ai-row").innerText.includes("주간 42%")');
  assert.equal(geminiRequests, 1);
  assert.ok((await js('document.querySelectorAll(".ai-row")[2].innerText')).includes('주간 31%'));
  assert.deepEqual((await js('window.api.state()')).usage.byProvider.gemini.limits.items.map(x => x.usedPercent), [31]);
  await js('document.querySelector(".ai-list").closest(".modal").querySelector("[data-act=close]").click()');
  console.log('시작·열기·초기화·감지 자동 조회 0회, 외부 로그인 후 사이드바와 연결 창 동기화 통과');
  const sidebar = await js('document.querySelector(".ai-row").innerText');
  assert.ok(sidebar.includes('주간 42%') && !sidebar.includes('100%'), sidebar);
  await js('document.querySelector("#sidebar [data-act=usage]").click()');
  await sleepUntil('!!document.querySelector(".usage-modal [data-act=usage-refresh]:enabled")');
  const values = 'Array.from(document.querySelectorAll(".ucard:first-child .lim b"), b => b.innerText)';
  assert.deepEqual(await js(values), ['18%', '42%', '100%', '11%']);
  assert.equal(requests, 1);
  win.setMinimumSize(300, 500);
  for (const width of [1080, 390]) {
    win.webContents.enableDeviceEmulation({ screenPosition: 'desktop', viewSize: { width, height: 780 } });
    await sleepUntil(`innerWidth === ${width}`);
    const state = await js(`(() => {
      const m = document.querySelector('.usage-modal');
      const rows = [...m.querySelectorAll('.ucard:first-child .lim')];
      const btn = m.querySelector('.usage-refresh');
      return { width: innerWidth, fits: btn.getBoundingClientRect().right <= innerWidth &&
        btn.scrollWidth <= btn.clientWidth && [...m.querySelectorAll('.unote')].every(n => n.scrollWidth <= n.clientWidth) &&
        m.scrollWidth <= m.clientWidth && rows.every(r => {
        const b = r.querySelector('b');
        return b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().right <= innerWidth &&
          r.querySelector('.bar').clientWidth > 30 && r.scrollWidth <= r.clientWidth;
      }) };
    })()`);
    assert.equal(state.width, width);
    assert.equal(state.fits, true);
    console.log(width, '사용량 막대·퍼센트 표시 통과');
  }
  await sleepUntil(values + '[0] === "못 읽음"');
  await wait(1600);
  assert.deepEqual([requests, geminiRequests], [1, 1]);
  await js('document.querySelector(".usage-modal [data-act=usage-refresh]").click()');
  await sleepUntil('!!document.querySelector(".usage-modal .status-warn")');
  assert.equal(requests, 2);
  assert.deepEqual(await js(values), ['못 읽음', '42%', '100%', '11%']);
  console.log('초기화, 수동 새로고침, 조회 실패 시 주간 정보 보존 통과');
  win.webContents.disableDeviceEmulation();
  win.setContentSize(1080, 780);
  const run = (provider = 'claude') => js(`(async () => {
    const room = await window.api.createRoom({ name: '한도 시험', mode: 'solo', soloProvider: '${provider}' });
    await window.api.send(room.id, '테스트');
    while ((await window.api.state()).running.includes(room.id)) await new Promise(r => setTimeout(r, 10));
  })()`);
  await run();
  await sleepUntil(values + '[1] === "한도 도달"');
  assert.ok((await js('document.querySelector(".ai-row").innerText')).includes('주간 한도 도달'));
  assert.deepEqual([requests, geminiRequests], [2, 2]);
  const click = () => js('document.querySelector(".usage-modal [data-act=usage-refresh]").click()');
  key = 'slow-account';
  await click();
  await sleepUntil(values + '.length === 2 && ' + values + '[1] === "못 읽음"');
  assert.equal(requests, 3);
  assert.equal(await js('document.querySelector(".usage-modal .usage-refresh").ariaBusy'), 'true');
  key = 'another-account';
  await click();
  await sleepUntil(values + '[1] === "9%"');
  assert.equal(requests, 4);
  finishOld();
  await wait(100);
  assert.deepEqual(await js(values), ['못 읽음', '9%']);
  await run();
  await sleepUntil(values + '[1] === "한도 도달"');
  key = 'mock-account';
  await click();
  await sleepUntil(values + '.length === 4 && ' + values + '[1] === "한도 도달"');
  assert.equal(requests, 5);
  assert.equal(geminiRequests, 2);
  console.log('작업 완료 자동 조회 0회, 조회 중 계정 전환과 지연 응답 폐기, 재조회 후 한도 도달 유지 통과');

  const codexRow = 'document.querySelectorAll(".ai-row")[1].innerText';
  codexLoggedIn = false;
  await js('window.api.detect()');
  await sleepUntil(codexRow + '.includes("로그인 필요")');
  codexResult = { code: 1, error: '실패' };
  await run('codex');
  assert.ok((await js(codexRow)).includes('로그인 필요'));
  codexResult = { code: 0, text: '테스트' };
  await run('codex');
  assert.equal((await js('window.api.state()')).providers.codex.loggedIn, true);
  await sleepUntil(codexRow + '.includes("오늘")');
  await js('window.api.detect()');
  await sleepUntil(codexRow + '.includes("로그인 필요")');
  assert.deepEqual([requests, geminiRequests], [5, 2]);
  console.log('코덱스 작업 실패·성공과 이후 로그아웃 감지에 따른 사이드바 동기화 통과');

  const login = async () => {
    await js('window.api.login("gemini")');
    closeLogin();
  };
  geminiReport = () => ({ ok: true, limits: [{ label: '주간', usedPercent: 84 }] });
  await login();
  assert.deepEqual(await js(geminiValues), ['못 읽음', '못 읽음']);
  assert.equal(geminiRequests, 2);
  await click();
  await sleepUntil(geminiValues + '[1] === "84%"');
  await login();
  assert.deepEqual(await js(geminiValues), ['못 읽음', '못 읽음']);
  geminiReport = () => ({ ok: true, limits: [{ label: '5시간', usedPercent: 11 }] });
  await click();
  await sleepUntil(geminiValues + '[0] === "11%"');
  assert.deepEqual(await js(geminiValues), ['11%', '못 읽음']);
  assert.ok(!(await js('document.querySelectorAll(".ai-row")[2].innerText')).includes('84%'));
  console.log('제미나이 로그인 시 자동 조회 0회, 이전 주간 84%와 새 5시간 11% 분리 통과');

  await login();
  let finishGemini;
  const started = new Promise(start => {
    geminiReport = () => new Promise(resolve => {
      finishGemini = () => resolve({ ok: true, limits: [{ label: '주간', usedPercent: 84 }] });
      start();
    });
  });
  await click();
  await started;
  await login();
  geminiReport = () => ({ ok: true, limits: [{ label: '5시간', usedPercent: 7 }] });
  await click();
  await sleepUntil(geminiValues + '[0] === "7%"');
  finishGemini();
  await wait(100);
  assert.deepEqual(await js(geminiValues), ['7%', '못 읽음']);
  console.log('제미나이 기존 저장값 정리, 수동 조회 결과 교체와 이전 계정 지연 응답 폐기 통과');
}
require('../main.js');
