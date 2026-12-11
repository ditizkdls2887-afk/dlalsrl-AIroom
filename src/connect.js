// 계정 연결: 공식 CLI가 없으면 설치하고, 브라우저 로그인 창을 띄운 뒤 연결 상태를 확인한다.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const isWin = process.platform === 'win32';

const CLIS = {
  claude: { bin: 'claude', npm: '@anthropic-ai/claude-code', name: '클로드(Claude Code)' },
  codex: { bin: 'codex', npm: '@openai/codex', name: '코덱스(Codex CLI)' },
  gemini: { bin: 'gemini', npm: '@google/gemini-cli', name: '제미나이(Gemini CLI)' },
};

function run(cmd, { timeout = 0, onLog, args, shell = true } = {}) {
  return new Promise((resolve) => {
    const child = args ? spawn(cmd, args, { windowsHide: true }) : spawn(cmd, { shell, windowsHide: true });
    let out = '';
    let timer = null;
    const add = (d) => {
      const s = d.toString('utf8');
      out += s;
      if (onLog) s.split(/\r?\n/).map((l) => l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim()).filter(Boolean).forEach((l) => onLog(l));
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: out + e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
    if (timeout) timer = setTimeout(() => { try { child.kill(); } catch (_) {} }, timeout);
    child.stdin.end();
  });
}

// 설치 직후에도 새 프로그램을 찾을 수 있도록 PATH를 레지스트리에서 다시 읽는다.
async function refreshPath() {
  if (!isWin) return;
  const extra = [
    path.join(os.homedir(), '.local', 'bin'),
    process.env.APPDATA && path.join(process.env.APPDATA, 'npm'),
    'C:\\Program Files\\nodejs',
    'C:\\Program Files\\Git\\cmd',
  ].filter(Boolean);
  const r = await run('powershell.exe', {
    args: ['-NoProfile', '-Command', "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"],
    timeout: 20000,
  });
  const parts = [...(r.code === 0 ? r.out.trim().split(';') : []), ...(process.env.PATH || '').split(';'), ...extra];
  const seen = new Set();
  process.env.PATH = parts.filter((p) => p && !seen.has(p.toLowerCase()) && seen.add(p.toLowerCase())).join(';');
}

async function has(bin) {
  const r = isWin ? await run(`where ${bin}`, { timeout: 15000 }) : await run(`command -v ${bin}`, { timeout: 15000 });
  return r.code === 0;
}

async function status(id) {
  const c = CLIS[id];
  if (!(await has(c.bin))) return { installed: false, loggedIn: false };
  let loggedIn = false;
  if (id === 'claude') {
    const r = await run('claude auth status --json', { timeout: 40000 });
    try { loggedIn = Boolean(JSON.parse(r.out.slice(r.out.indexOf('{'))).loggedIn); } catch (_) { loggedIn = false; }
  } else if (id === 'codex') {
    const r = await run('codex login status', { timeout: 40000 });
    loggedIn = r.code === 0 && !/not logged in/i.test(r.out);
  } else {
    loggedIn = fs.existsSync(path.join(os.homedir(), '.gemini', 'oauth_creds.json')) || Boolean(process.env.GEMINI_API_KEY);
  }
  return { installed: true, loggedIn };
}

async function statusAll() {
  await refreshPath();
  const ids = Object.keys(CLIS);
  const res = await Promise.all(ids.map((id) => status(id).catch(() => ({ installed: false, loggedIn: false }))));
  return Object.fromEntries(ids.map((id, i) => [id, res[i]]));
}

async function winget(pkg, label, log) {
  if (!(await has('winget'))) {
    throw new Error(`${label}을(를) 자동으로 설치할 수 없습니다(winget 없음). ${label}을(를) 직접 설치한 뒤 다시 [계정 연결]을 눌러 주세요.`);
  }
  log(`${label} 설치 중… (관리자 확인 창이 뜨면 '예'를 눌러 주세요)`);
  const r = await run(`winget install -e --id ${pkg} --accept-source-agreements --accept-package-agreements --silent`, { onLog: log });
  await refreshPath();
  if (r.code !== 0 && !/already installed|이미 설치/i.test(r.out)) log(`(winget 종료 코드 ${r.code})`);
}

async function ensureNode(log) {
  if (await has('npm')) return;
  if (!isWin) throw new Error('Node.js가 필요합니다. https://nodejs.org 에서 설치해 주세요.');
  await winget('OpenJS.NodeJS.LTS', 'Node.js', log);
  if (!(await has('npm'))) throw new Error('Node.js 설치를 확인하지 못했습니다. AIroom을 다시 실행한 뒤 [계정 연결]을 눌러 주세요.');
}

async function install(id, log) {
  const c = CLIS[id];
  log(`${c.name} 설치를 시작합니다.`);
  if (id === 'claude' && isWin) {
    // Claude Code는 윈도우에서 Git(Git Bash)이 필요하다.
    if (!(await has('git'))) await winget('Git.Git', 'Git', log);
    log('Claude Code 공식 설치 프로그램 실행 중…');
    await run('powershell.exe', {
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'],
      onLog: log,
    });
    await refreshPath();
    if (await has('claude')) return;
    log('공식 설치 프로그램으로 찾지 못해 npm으로 다시 설치합니다.');
  }
  await ensureNode(log);
  log(`npm install -g ${c.npm}`);
  const r = await run(`npm install -g ${c.npm}`, { onLog: log });
  await refreshPath();
  if (!(await has(c.bin))) throw new Error(`${c.name} 설치에 실패했습니다.\n${r.out.slice(-800)}`);
}

function prepareGemini() {
  // 처음 실행할 때 '구글 계정으로 로그인'이 바로 선택되도록 해 둔다.
  const dir = path.join(os.homedir(), '.gemini');
  const file = path.join(dir, 'settings.json');
  let s = {};
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) {}
  s.security = s.security || {};
  s.security.auth = s.security.auth || {};
  if (!s.security.auth.selectedType) {
    s.security.auth.selectedType = 'oauth-personal';
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(s, null, 2), 'utf8');
  }
}

function login(id, log) {
  const c = CLIS[id];
  const lines = {
    claude: ['브라우저가 열리면 클로드 계정으로 로그인하고 [승인]을 눌러 주세요.', 'call claude auth login'],
    codex: ['브라우저가 열리면 ChatGPT 계정으로 로그인해 주세요.', 'call codex login'],
    gemini: [
      '브라우저가 열리면 구글 계정으로 로그인해 주세요. 로그인이 끝나 Gemini 화면이 나오면 /quit 를 입력하거나 이 창을 닫으세요.',
      'call gemini --skip-trust',
    ],
  }[id];
  if (id === 'gemini') prepareGemini();
  if (!isWin) return Promise.reject(new Error(`터미널에서 직접 로그인해 주세요: ${lines[1].replace('call ', '')}`));
  const bat = path.join(os.tmpdir(), `airoom-login-${id}-${Date.now()}.cmd`);
  const body = [
    '@echo off',
    'chcp 65001 >nul',
    `title AIroom - ${c.name} 계정 연결`,
    `cd /d "%USERPROFILE%"`,
    'echo.',
    `echo  [AIroom] ${c.name} 계정 연결`,
    `echo  ${lines[0]}`,
    'echo.',
    lines[1],
    'echo.',
    'echo  끝났습니다. 아무 키나 누르면 이 창이 닫히고 AIroom이 연결을 확인합니다.',
    'pause >nul',
    'exit',
    '',
  ].join('\r\n');
  fs.writeFileSync(bat, body, 'utf8');
  log('로그인 창을 열었습니다. 창의 안내를 따라 주세요…');
  return new Promise((resolve) => {
    // detached: 윈도우에서 자식 프로세스가 자기 콘솔 창을 갖는다(로그인 창이 보이게).
    const child = spawn('cmd.exe', ['/c', bat], { detached: true, stdio: 'ignore', windowsHide: false });
    child.on('close', () => { try { fs.unlinkSync(bat); } catch (_) {} resolve(); });
    child.on('error', () => resolve());
  });
}

let busy = false;
async function connect(id, log) {
  if (busy) throw new Error('다른 계정 연결이 진행 중입니다.');
  busy = true;
  try {
    await refreshPath();
    log('설치 여부 확인 중…');
    let s = await status(id);
    if (!s.installed) {
      await install(id, log);
      s = await status(id);
    } else log('이미 설치돼 있습니다.');
    if (!s.loggedIn) {
      await login(id, log);
      log('연결 확인 중…');
      s = await status(id);
    }
    log(s.loggedIn ? '연결됐습니다!' : '아직 로그인이 확인되지 않았습니다. 다시 시도해 주세요.');
    return s;
  } finally {
    busy = false;
  }
}

module.exports = { connect, statusAll, refreshPath };
