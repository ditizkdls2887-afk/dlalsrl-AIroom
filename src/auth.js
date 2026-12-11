// 창 없이 AI 설치·로그인을 진행합니다.
// - 공식 CLI 를 숨긴 채 실행하고, 출력에서 로그인 주소와 입력 요청을 찾아 앱 화면으로 넘깁니다.
// - 브라우저는 CLI 가 직접 엽니다. 안 열리면 앱에서 주소를 눌러 열 수 있습니다.
// - 코드 붙여넣기가 필요하면 앱 화면의 입력칸으로 받아 CLI 에 전달합니다.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PROVIDERS, quoteArg, killTree } = require('./providers');

const IS_WIN = process.platform === 'win32';
const sessions = new Map(); // id -> session

const stripAnsi = (s) => s.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1B\][^\x07]*\x07/g, '').replace(/\r/g, '');

function geminiDir() {
  return path.join(os.homedir(), '.gemini');
}

// 제미나이가 로그인 방식을 묻지 않도록 "Google 계정 로그인"을 미리 골라 둡니다 (이미 정해져 있으면 그대로 둡니다).
function ensureGeminiAuthType() {
  const dir = geminiDir();
  const file = path.join(dir, 'settings.json');
  let s = {};
  try {
    s = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { /* 없음 */ }
  if ((s.security && s.security.auth && s.security.auth.selectedType) || s.selectedAuthType) return;
  s.security = s.security || {};
  s.security.auth = { ...(s.security.auth || {}), selectedType: 'oauth-personal' };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(s, null, 2), 'utf8');
}

function geminiCredsMtime() {
  try {
    return fs.statSync(path.join(geminiDir(), 'oauth_creds.json')).mtimeMs;
  } catch {
    return 0;
  }
}

function spawnHidden(cmd, args, env) {
  return spawn(IS_WIN ? quoteArg(cmd) : cmd, IS_WIN ? args.map(quoteArg) : args, {
    cwd: os.homedir(),
    env: { ...process.env, ...env },
    shell: IS_WIN,
    windowsHide: true,
    detached: !IS_WIN,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function loginCommand(id, cmd) {
  if (id === 'claude') return { args: ['auth', 'login'], env: {} };
  if (id === 'codex') return { args: ['login'], env: {} };
  // 제미나이: 로그인만 하고 끝낼 수 있는 명령이 없어, 짧은 질문을 보내 로그인을 일으키고 인증 파일이 생기면 멈춥니다.
  return { args: ['-p', 'Reply with OK.'], env: { NO_BROWSER: '' } };
}

/**
 * kind: 'login' | 'install'
 * emit(state): { id, kind, status: 'running'|'success'|'error'|'cancelled', url, needsCode, message }
 */
function start(id, kind, settings, emit, opts = {}) {
  cancel(id);
  const info = PROVIDERS[id];
  const cmd = ((settings.providers || {})[id] || {}).command || info.defaultCmd;
  const st = { id, kind, status: 'running', url: '', needsCode: false, message: '' };
  const sess = { st, child: null, out: '', timer: null, poll: null, answeredConsent: false };
  sessions.set(id, sess);
  const push = (patch) => {
    Object.assign(st, patch);
    emit({ ...st });
  };

  let child;
  try {
    if (kind === 'install') {
      child = spawnHidden('npm', ['install', '-g', info.npmPackage], {});
    } else {
      if (id === 'gemini') ensureGeminiAuthType();
      const lc = loginCommand(id, cmd);
      child = spawnHidden(cmd, lc.args, lc.env);
    }
  } catch (err) {
    sessions.delete(id);
    push({ status: 'error', message: String(err.message || err) });
    return;
  }
  sess.child = child;
  push({});

  const finish = (patch) => {
    if (st.status !== 'running') return;
    clearTimeout(sess.timer);
    clearInterval(sess.poll);
    killTree(child);
    sessions.delete(id);
    push({ needsCode: false, ...patch });
  };

  const onData = (d) => {
    const text = stripAnsi(String(d));
    sess.out = (sess.out + text).slice(-20000);
    if (!st.url) {
      const m = sess.out.match(/https:\/\/[^\s"'<>]+/g);
      if (m) {
        const url = m.find((u) => /oauth|auth|login|accounts\.google/i.test(u)) || m[0];
        push({ url });
      }
    }
    // 제미나이의 "브라우저를 열까요? [Y/n]" 질문에는 앱이 대신 "예"라고 답합니다.
    if (id === 'gemini' && !sess.answeredConsent && /\[Y\/n\]/i.test(sess.out)) {
      sess.answeredConsent = true;
      child.stdin.write('y\n');
    }
    // 코드를 붙여넣으라는 요청
    if (kind === 'login' && !st.needsCode && /paste.*code|authorization code|enter.*code|코드/i.test(sess.out)) {
      push({ needsCode: true });
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.stdin.on('error', () => {});

  if (id === 'gemini' && kind === 'login') {
    const before = geminiCredsMtime();
    sess.poll = setInterval(() => {
      if (geminiCredsMtime() > before) finish({ status: 'success', message: '로그인했습니다.' });
    }, 1000);
  }

  child.on('error', (err) => {
    const notFound = err && err.code === 'ENOENT';
    finish({
      status: 'error',
      message: notFound
        ? kind === 'install' ? 'npm 을 찾지 못했습니다. Node.js 를 설치한 뒤 앱을 다시 켜세요.' : `${info.label} 프로그램을 찾지 못했습니다. 먼저 설치하세요.`
        : String(err.message || err),
    });
  });
  child.on('close', (code) => {
    if (st.status !== 'running') return;
    if (id === 'gemini' && kind === 'login' && geminiCredsMtime() > 0 && code === 0) {
      return finish({ status: 'success', message: '로그인했습니다.' });
    }
    if (code === 0) return finish({ status: 'success', message: kind === 'install' ? '설치했습니다.' : '로그인했습니다.' });
    const tail = sess.out.trim().split('\n').filter(Boolean).slice(-3).join(' / ');
    finish({ status: 'error', message: tail.slice(-400) || `실패했습니다 (종료 코드 ${code}).` });
  });

  const limit = (opts.timeoutMinutes || (kind === 'install' ? 15 : 10)) * 60 * 1000;
  sess.timer = setTimeout(() => finish({ status: 'error', message: '시간이 지나 멈췄습니다. 다시 시도하세요.' }), limit);
}

function input(id, text) {
  const sess = sessions.get(id);
  if (!sess || !sess.child) return false;
  sess.child.stdin.write(String(text).trim() + (IS_WIN ? '\r\n' : '\n'));
  Object.assign(sess.st, { needsCode: false, message: '코드를 보냈습니다. 확인 중…' });
  return true;
}

function cancel(id) {
  const sess = sessions.get(id);
  if (!sess) return false;
  clearTimeout(sess.timer);
  clearInterval(sess.poll);
  killTree(sess.child);
  sessions.delete(id);
  sess.st.status = 'cancelled';
  return true;
}

function cancelAll() {
  for (const id of [...sessions.keys()]) cancel(id);
}

const states = () => Object.fromEntries([...sessions.entries()].map(([id, s]) => [id, { ...s.st }]));

module.exports = { start, input, cancel, cancelAll, states, stripAnsi };
