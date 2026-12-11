// 창 없이 AI 설치·로그인을 진행합니다.
// - 공식 CLI 를 숨긴 채 실행하고, 출력에서 로그인 주소와 입력 요청을 찾아 앱 화면으로 넘깁니다.
// - 브라우저는 CLI 가 직접 엽니다. 안 열리면 앱에서 주소를 눌러 열 수 있습니다.
// - 코드 붙여넣기가 필요하면 앱 화면의 입력칸으로 받아 CLI 에 전달합니다.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PROVIDERS, quoteArg, killTree, providerCmd, isDirectExe, agyQuota } = require('./providers');

const IS_WIN = process.platform === 'win32';
const sessions = new Map(); // id -> session

const stripAnsi = (s) => s.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1B\][^\x07]*\x07/g, '').replace(/\r/g, '');

function spawnHidden(cmd, args, env) {
  const useShell = IS_WIN && !isDirectExe(cmd);
  return spawn(useShell ? quoteArg(cmd) : cmd, useShell ? args.map(quoteArg) : args, {
    cwd: os.homedir(),
    env: { ...process.env, ...env },
    shell: useShell,
    windowsHide: true,
    detached: !IS_WIN,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function loginCommand(id) {
  if (id === 'claude') return { args: ['auth', 'login'], env: {} };
  return { args: ['login'], env: {} }; // codex
}

/**
 * Antigravity(agy) 로그인은 터미널 화면이 있어야 해서 숨길 수 없습니다.
 * agy 를 자체 창으로 띄우고, /usage 확인이 되면(=로그인됨) 그 창을 앱이 닫습니다.
 */
function startAgyLogin(st, sess, settings, push) {
  const cmd = providerCmd('gemini', settings);
  let child;
  try {
    child = IS_WIN
      ? spawn(cmd, [], { cwd: os.homedir(), detached: true, windowsHide: false, stdio: 'ignore', shell: !isDirectExe(cmd) })
      : spawn(cmd, [], { cwd: os.homedir(), detached: true, stdio: 'ignore' });
  } catch (err) {
    sessions.delete(st.id);
    push({ status: 'error', message: String(err.message || err) });
    return;
  }
  sess.child = child;
  push({ message: 'Antigravity 창이 열렸습니다. 그 창의 안내대로 Google 계정으로 로그인하세요. 로그인되면 앱이 창을 닫습니다.' });
  const finish = (patch) => {
    if (st.status !== 'running') return;
    clearInterval(sess.poll);
    clearTimeout(sess.timer);
    killTree(child);
    sessions.delete(st.id);
    push(patch);
  };
  child.on('error', (err) => finish({ status: 'error', message: err.code === 'ENOENT' ? 'Antigravity CLI(agy)를 찾지 못했습니다. 먼저 설치하세요.' : String(err.message || err) }));
  let busy = false;
  sess.poll = setInterval(async () => {
    if (busy || st.status !== 'running') return;
    busy = true;
    try {
      const q = await agyQuota(cmd);
      if (q.ok) finish({ status: 'success', message: '로그인했습니다.' });
    } finally {
      busy = false;
    }
  }, 5000);
  sess.timer = setTimeout(() => finish({ status: 'error', message: '시간이 지나 멈췄습니다. 다시 시도하세요.' }), 10 * 60 * 1000);
}

/**
 * kind: 'login' | 'install'
 * emit(state): { id, kind, status: 'running'|'success'|'error'|'cancelled', url, needsCode, message }
 */
function start(id, kind, settings, emit, opts = {}) {
  cancel(id);
  const info = PROVIDERS[id];
  const cmd = providerCmd(id, settings);
  const st = { id, kind, status: 'running', url: '', needsCode: false, message: '' };
  const sess = { st, child: null, out: '', timer: null, poll: null };
  sessions.set(id, sess);
  const push = (patch) => {
    Object.assign(st, patch);
    emit({ ...st });
  };

  if (id === 'gemini' && kind === 'login') return startAgyLogin(st, sess, settings, push);
  let child;
  try {
    if (kind === 'install') {
      child = spawnHidden('npm', ['install', '-g', info.npmPackage], {});
    } else {
      const lc = loginCommand(id);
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
    // 코드를 붙여넣으라는 요청
    if (kind === 'login' && !st.needsCode && /paste.*code|authorization code|enter.*code|코드/i.test(sess.out)) {
      push({ needsCode: true });
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.stdin.on('error', () => {});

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
