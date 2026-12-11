// 각 AI 회사의 공식 CLI(Claude Code, Codex CLI, Gemini CLI)를 그대로 실행합니다.
// 구독 계정으로 로그인한 CLI를 쓰므로 API 키나 추가 요금이 필요 없습니다.
const { spawn, exec } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_WIN = process.platform === 'win32';

const PROVIDERS = {
  claude: {
    id: 'claude',
    label: '클로드',
    color: '#d9622f',
    defaultCmd: 'claude',
    npmPackage: '@anthropic-ai/claude-code',
    loginCommand: 'claude',
    loginHint: '창이 열리면 /login 을 입력하고 구독 계정으로 로그인한 뒤 창을 닫으세요.',
    modelSuggestions: ['opus', 'sonnet', 'haiku'],
    supportsEffort: false,
  },
  codex: {
    id: 'codex',
    label: '코덱스',
    color: '#346eea',
    defaultCmd: 'codex',
    npmPackage: '@openai/codex',
    loginCommand: 'codex login',
    loginHint: '인터넷 창이 열리면 ChatGPT 계정으로 로그인하세요.',
    modelSuggestions: [],
    supportsEffort: true,
  },
  gemini: {
    id: 'gemini',
    label: '제미나이',
    color: '#8250e6',
    defaultCmd: 'gemini',
    npmPackage: '@google/gemini-cli',
    loginCommand: 'gemini',
    loginHint: '창이 열리면 Google 계정으로 로그인을 고르고, 끝나면 창을 닫으세요.',
    modelSuggestions: [],
    supportsEffort: false,
  },
};

const PROVIDER_IDS = Object.keys(PROVIDERS);

// cmd.exe 로 넘길 때 공백·특수문자가 든 인자를 감쌉니다.
function quoteArg(a) {
  const s = String(a);
  if (!IS_WIN) return s;
  if (s === '') return '""';
  if (!/[\s"&|<>^()%!,;=]/.test(s)) return s;
  return '"' + s.replace(/"/g, '""') + '"';
}

function splitArgs(str) {
  if (!str || !str.trim()) return [];
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(str))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

// 실행 중인 프로세스와 그 자식까지 끕니다.
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (IS_WIN) {
      exec(`taskkill /pid ${child.pid} /T /F`);
    } else {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
    }
  } catch { /* 이미 끝남 */ }
}

/**
 * CLI 한 번 실행. stdin 으로 프롬프트를 넘기고 출력을 줄 단위로 onLine 에 전달합니다.
 */
function runProcess({ cmd, args, cwd, stdin, env, onLine, signal, timeoutMs }) {
  return new Promise((resolve) => {
    let child;
    const finalArgs = IS_WIN ? args.map(quoteArg) : args;
    try {
      child = spawn(IS_WIN ? quoteArg(cmd) : cmd, finalArgs, {
        cwd,
        env: { ...process.env, ...env },
        shell: IS_WIN,
        windowsHide: true,
        detached: !IS_WIN,
      });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: String(err), error: err });
      return;
    }
    let stdout = '';
    let stderr = '';
    let buf = '';
    let ebuf = '';
    let done = false;
    const finish = (res) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(res);
    };
    const onAbort = () => {
      killTree(child);
      finish({ code: -1, stdout, stderr, aborted: true });
    };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort);
    }
    const timer = timeoutMs
      ? setTimeout(() => {
          killTree(child);
          finish({ code: -1, stdout, stderr, timedOut: true });
        }, timeoutMs)
      : null;

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      stdout += d;
      buf += d;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      lines.forEach((l) => onLine && onLine(l, 'out'));
    });
    child.stderr.on('data', (d) => {
      stderr += d;
      ebuf += d;
      const lines = ebuf.split(/\r?\n/);
      ebuf = lines.pop();
      lines.forEach((l) => onLine && onLine(l, 'err'));
    });
    child.on('error', (err) => finish({ code: -1, stdout, stderr: stderr + String(err), error: err }));
    child.on('close', (code) => {
      if (buf && onLine) onLine(buf, 'out');
      if (ebuf && onLine) onLine(ebuf, 'err');
      finish({ code, stdout, stderr });
    });
    if (stdin != null) {
      child.stdin.on('error', () => {});
      child.stdin.end(stdin, 'utf8');
    }
  });
}

function providerCmd(id, settings) {
  const s = (settings.providers && settings.providers[id]) || {};
  return (s.command && s.command.trim()) || PROVIDERS[id].defaultCmd;
}

function extraArgs(id, settings) {
  const s = (settings.providers && settings.providers[id]) || {};
  return splitArgs(s.extraArgs);
}

/**
 * access: 'read'(읽기만) | 'edit'(폴더 안 파일 수정) | 'full'(명령 실행까지 제한 없이)
 */
function buildInvocation(id, { model, effort, access }, settings, tmpFile) {
  const cmd = providerCmd(id, settings);
  const args = [];
  let parse;
  if (id === 'claude') {
    args.push('-p', '--output-format', 'stream-json', '--verbose');
    if (access === 'full') args.push('--dangerously-skip-permissions');
    else if (access === 'edit') args.push('--permission-mode', 'acceptEdits');
    else args.push('--permission-mode', 'default', '--disallowedTools', 'Edit,Write,NotebookEdit,Bash');
    if (model) args.push('--model', model);
    parse = parseClaude;
  } else if (id === 'codex') {
    args.push('exec', '--skip-git-repo-check', '--json');
    if (access === 'full') args.push('--dangerously-bypass-approvals-and-sandbox');
    else args.push('--sandbox', access === 'edit' ? 'workspace-write' : 'read-only');
    if (model) args.push('-m', model);
    if (effort) args.push('-c', `model_reasoning_effort=${effort}`);
    args.push('--output-last-message', tmpFile);
    parse = (out) => parseCodex(out, tmpFile);
  } else if (id === 'gemini') {
    args.push('--output-format', 'json');
    if (access === 'full') args.push('--yolo');
    else args.push('--approval-mode', access === 'edit' ? 'auto_edit' : 'default');
    if (model) args.push('-m', model);
    args.push('-p', 'Follow the instructions given above.');
    parse = parseGemini;
  }
  args.push(...extraArgs(id, settings));
  if (id === 'codex') args.push('-'); // 프롬프트는 stdin 으로
  return { cmd, args, parse };
}

function parseClaude(stdout) {
  let result = null;
  const texts = [];
  for (const line of stdout.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const ev = JSON.parse(t);
      if (ev.type === 'result' && typeof ev.result === 'string') result = ev.result;
      if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
        for (const c of ev.message.content) if (c.type === 'text' && c.text) texts.push(c.text);
      }
    } catch { /* JSON 아님 */ }
  }
  if (result != null) return result.trim();
  if (texts.length) return texts[texts.length - 1].trim();
  return stdout.trim();
}

function parseCodex(stdout, tmpFile) {
  try {
    const t = fs.readFileSync(tmpFile, 'utf8').trim();
    if (t) return t;
  } catch { /* 파일 없음 */ }
  let last = '';
  for (const line of stdout.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const ev = JSON.parse(t);
      const item = ev.item || (ev.msg && ev.msg.type === 'agent_message' ? ev.msg : null);
      if (item && (item.type === 'agent_message' || item.item_type === 'agent_message')) last = item.text || item.message || last;
    } catch { /* JSON 아님 */ }
  }
  return (last || stdout).trim();
}

function parseGemini(stdout) {
  const s = stdout.indexOf('{');
  const e = stdout.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try {
      const j = JSON.parse(stdout.slice(s, e + 1));
      if (typeof j.response === 'string') return j.response.trim();
    } catch { /* JSON 아님 */ }
  }
  return stdout.trim();
}

// 로그 창에 보일 한 줄 요약
function describeLine(id, line) {
  const t = line.trim();
  if (!t) return null;
  if (!t.startsWith('{')) return t.length > 400 ? t.slice(0, 400) + '…' : t;
  try {
    const ev = JSON.parse(t);
    if (id === 'claude') {
      if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
        return ev.message.content
          .map((c) => (c.type === 'text' ? c.text : c.type === 'tool_use' ? `▶ ${c.name} ${summarizeInput(c.input)}` : ''))
          .filter(Boolean)
          .join(' ')
          .slice(0, 400);
      }
      if (ev.type === 'result') return `■ 끝 (${ev.subtype || 'done'})`;
      return null;
    }
    if (id === 'codex') {
      const item = ev.item;
      if (item) {
        if (item.type === 'command_execution') return `▶ ${item.command || ''}`.slice(0, 400);
        if (item.type === 'file_change') return `✎ 파일 수정 ${(item.changes || []).map((c) => c.path).join(', ')}`.slice(0, 400);
        if (item.type === 'agent_message' || item.type === 'reasoning') return (item.text || '').slice(0, 400);
      }
      if (ev.type === 'turn.completed') return '■ 끝';
      if (ev.type === 'error' || ev.type === 'turn.failed') return `오류: ${JSON.stringify(ev).slice(0, 300)}`;
      return null;
    }
    return t.slice(0, 400);
  } catch {
    return t.slice(0, 400);
  }
}

function summarizeInput(input) {
  if (!input) return '';
  const v = input.file_path || input.path || input.command || input.pattern || input.url || '';
  return String(v).slice(0, 200);
}

/** AI 한 번 부르기 */
async function runAgent(id, opts, settings, hooks = {}) {
  const tmpFile = path.join(os.tmpdir(), `airoom-${id}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
  const inv = buildInvocation(id, opts, settings, tmpFile);
  hooks.onLine && hooks.onLine(`$ ${inv.cmd} ${inv.args.join(' ')}`);
  const res = await runProcess({
    cmd: inv.cmd,
    args: inv.args,
    cwd: opts.cwd,
    stdin: opts.prompt,
    onLine: (l, kind) => {
      const d = kind === 'err' ? l.trim() : describeLine(id, l);
      if (d && hooks.onLine) hooks.onLine(d);
    },
    signal: hooks.signal,
    timeoutMs: (settings.timeoutMinutes || 30) * 60 * 1000,
  });
  const text = res.aborted ? '' : inv.parse(res.stdout);
  try { fs.unlinkSync(tmpFile); } catch { /* 없음 */ }
  let error = null;
  if (res.aborted) error = '중지했습니다.';
  else if (res.timedOut) error = `시간 제한(${settings.timeoutMinutes || 30}분)을 넘겨 멈췄습니다.`;
  else if (res.error && res.error.code === 'ENOENT') error = `${PROVIDERS[id].label} 프로그램을 찾지 못했습니다. 내 AI에서 설치하세요.`;
  else if (res.code !== 0 && !text) error = (res.stderr || res.stdout || `종료 코드 ${res.code}`).trim().slice(-800);
  return { text, error, code: res.code, aborted: !!res.aborted };
}

/** 설치·로그인 여부 확인: --version 이 되면 설치된 것으로 봅니다. */
async function detect(id, settings) {
  const cmd = providerCmd(id, settings);
  const res = await runProcess({ cmd, args: ['--version'], stdin: '', timeoutMs: 20000 });
  const out = (res.stdout || '').trim().split(/\r?\n/)[0];
  const installed = res.code === 0;
  let loggedIn = null;
  if (installed) loggedIn = checkLogin(id);
  return { id, installed, version: installed ? out.slice(0, 60) : '', loggedIn };
}

// 로그인 흔적(인증 파일)이 있는지 봅니다. 확실하지 않으면 null.
function checkLogin(id) {
  const home = os.homedir();
  const candidates = {
    claude: [path.join(home, '.claude', '.credentials.json'), path.join(home, '.claude.json')],
    codex: [path.join(home, '.codex', 'auth.json')],
    gemini: [path.join(home, '.gemini', 'oauth_creds.json'), path.join(home, '.gemini', 'google_accounts.json')],
  }[id];
  if (!candidates) return null;
  return candidates.some((p) => fs.existsSync(p)) ? true : null;
}

/** 새 콘솔 창에서 명령 실행 (설치·로그인용) */
function openConsole(command, cwd) {
  if (IS_WIN) {
    const child = spawn('cmd.exe', ['/c', 'start', '"AIroom"', 'cmd.exe', '/k', `"${command}"`], {
      cwd: cwd || os.homedir(),
      detached: true,
      windowsVerbatimArguments: true,
      stdio: 'ignore',
    });
    child.unref();
    return true;
  }
  if (process.platform === 'darwin') {
    const esc = command.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    exec(`osascript -e 'tell application "Terminal" to do script "${esc}"'`);
    return true;
  }
  const child = spawn('x-terminal-emulator', ['-e', `bash -lc "${command}; exec bash"`], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  return true;
}

async function hasNpm() {
  const res = await runProcess({ cmd: 'npm', args: ['--version'], stdin: '', timeoutMs: 20000 });
  return res.code === 0;
}

module.exports = { PROVIDERS, PROVIDER_IDS, runAgent, detect, openConsole, hasNpm, splitArgs, quoteArg, killTree };
