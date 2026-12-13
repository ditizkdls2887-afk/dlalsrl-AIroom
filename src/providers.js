// 각 AI 회사의 공식 CLI(Claude Code, Codex CLI, Gemini CLI)를 그대로 실행합니다.
// 구독 계정으로 로그인한 CLI를 쓰므로 API 키나 추가 요금이 필요 없습니다.
const { spawn, exec } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('node:crypto');

const IS_WIN = process.platform === 'win32';
const { parseUsage, readCodexRolloutLimits, parseAgyQuota } = require('./usage');

const PROVIDERS = {
  claude: {
    id: 'claude',
    label: '클로드',
    color: '#d9622f',
    defaultCmd: 'claude',
    npmPackage: '@anthropic-ai/claude-code',
    modelSuggestions: ['opus', 'sonnet', 'haiku'],
    // 가벼운/보통/좋은 모델 → CLI 에 넘기는 모델 이름
    tiers: { light: { model: 'haiku' }, normal: { model: 'sonnet' }, strong: { model: 'opus' } },
    supportsEffort: false,
  },
  codex: {
    id: 'codex',
    label: '코덱스',
    color: '#346eea',
    defaultCmd: 'codex',
    npmPackage: '@openai/codex',
    modelSuggestions: [],
    // 직접 고를 수 있는 지정 모델(구독 계정 그대로 -m 으로 넘김). 추론 수준도 함께 넘깁니다.
    models: [
      { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
      { id: 'gpt-6.2-astra', label: 'GPT-6.2 아스트라' },
    ],
    // 코덱스는 모델 이름 대신 추론 수준으로 가볍게/세게 돌립니다(로그인한 계정의 기본 모델 그대로).
    tiers: { light: { effort: 'low' }, normal: { effort: 'medium' }, strong: { effort: 'high' } },
    supportsEffort: true,
  },
  // 제미나이는 Google 의 Antigravity CLI(agy)로 실행합니다. 방·역할 설정 호환을 위해 id 는 gemini 그대로 둡니다.
  gemini: {
    id: 'gemini',
    label: '제미나이',
    engine: 'Antigravity CLI',
    color: '#8250e6',
    defaultCmd: 'agy',
    npmPackage: null,
    installUrl: 'https://antigravity.google/',
    modelSuggestions: [],
    tiers: null, // 모델 고르기 지원 안 함(기본 모델)
    supportsEffort: false,
  },
};

// 방·역할에 저장된 모델 값이 'tier:light|normal|strong' 이면 AI별 실제 값으로 바꿉니다.
function resolveTier(id, model, effort) {
  const m = String(model || '');
  if (!m.startsWith('tier:')) return { model: m, effort };
  const t = PROVIDERS[id] && PROVIDERS[id].tiers && PROVIDERS[id].tiers[m.slice(5)];
  if (!t) return { model: '', effort };
  return { model: t.model || '', effort: t.effort || effort };
}

const PROVIDER_IDS = Object.keys(PROVIDERS);

// 저장·실행 전에 모델 값을 정리합니다. 잘못된 값은 ''(기본 모델)로 돌립니다.
// - 공백·특수문자·'-'로 시작하는 값(옵션으로 오인될 수 있음)은 버림
// - 다른 AI 전용 모델(예: 클로드에 남은 gpt-6.3-astra)은 버림
const SAFE_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/\[\]-]{0,79}$/;
function cleanModel(id, model) {
  const m = String(model == null ? '' : model).trim();
  if (!m || !PROVIDERS[id]) return '';
  if (m.startsWith('tier:')) return PROVIDERS[id].tiers && PROVIDERS[id].tiers[m.slice(5)] ? m : '';
  if (!SAFE_MODEL_RE.test(m)) return '';
  const own = (PROVIDERS[id].models || []).some((x) => x.id === m);
  if (own) return m;
  // 코덱스는 목록에 있는 지정 모델만 받습니다(오타·클로드의 opus 등은 기본 모델로).
  if (id === 'codex') return '';
  const other = PROVIDER_IDS.some((o) => o !== id && (PROVIDERS[o].models || []).some((x) => x.id === m));
  if (other || (id !== 'codex' && /^gpt-/i.test(m))) return '';
  return m;
}

// 코덱스가 모델을 못 쓴다고 하면 원인과 해결 방법을 한국어로 덧붙입니다.
const CODEX_MODEL_ERR_RE = /model[^\n]{0,120}(not supported|not found|does not exist|unknown|unavailable|not available|missing)|(unsupported|unknown|invalid) model|model_not_found/i;
function codexModelHint(text, model) {
  if (!CODEX_MODEL_ERR_RE.test(String(text || ''))) return '';
  return `코덱스가 이 모델${model ? `(${model})` : ''}을 쓰지 못했습니다.\n` +
    '- Codex CLI 가 오래됐으면 업데이트하세요: npm install -g @openai/codex@latest (GPT-6.3 아스트라는 0.177.1 이상)\n' +
    '- 구독 플랜에서 이 모델이 열려 있는지 터미널에서 codex 실행 후 /model 로 확인하세요.\n' +
    '- 안 되면 역할(또는 1:1 AI) 창에서 모델을 "기본 모델"로 바꾸세요.';
}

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
    if (signal?.aborted) return resolve({ code: -1, stdout: '', stderr: '', aborted: true });
    let child;
    const useShell = IS_WIN && !isDirectExe(cmd);
    const finalArgs = useShell ? args.map(quoteArg) : args;
    try {
      child = spawn(useShell ? quoteArg(cmd) : cmd, finalArgs, {
        cwd,
        env: { ...process.env, ...env },
        shell: useShell,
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
    if (signal) signal.addEventListener('abort', onAbort);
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
    child.on('close', (code, sig) => {
      if (buf && onLine) onLine(buf, 'out');
      if (ebuf && onLine) onLine(ebuf, 'err');
      finish({ code, signal: sig || null, stdout, stderr });
    });
    if (stdin != null) {
      child.stdin.on('error', () => {});
      child.stdin.end(stdin, 'utf8');
    }
  });
}

function providerCmd(id, settings) {
  const s = (settings.providers && settings.providers[id]) || {};
  const custom = s.command && s.command.trim();
  // 예전 Gemini CLI 경로가 저장돼 있으면 무시합니다(구글이 개인용 Gemini CLI 를 막아 Antigravity 로 바뀜).
  if (custom && !(id === 'gemini' && isOldGeminiCmd(custom))) return custom;
  if (id === 'gemini') return resolveAgy();
  return PROVIDERS[id].defaultCmd;
}

// Antigravity CLI 는 진짜 실행 파일(agy.exe)이라 cmd.exe 를 거치지 않고 바로 실행합니다.
// 기본 설치 위치(%LOCALAPPDATA%\agy\bin\agy.exe)를 먼저 보고, 없으면 PATH 에서 찾습니다.
function isOldGeminiCmd(cmd) {
  const c = String(cmd || '').trim().replace(/^"|"$/g, '');
  return /(^|[\\/])gemini(\.cmd|\.exe|\.ps1|\.bat)?$/i.test(c) || /gemini-cli/i.test(c);
}

function agyCandidates() {
  const out = [];
  const la = process.env.LOCALAPPDATA || (process.env.USERPROFILE && path.join(process.env.USERPROFILE, 'AppData', 'Local'));
  if (la) {
    out.push(path.join(la, 'agy', 'bin', 'agy.exe'));
    out.push(path.join(la, 'Programs', 'agy', 'bin', 'agy.exe'));
    out.push(path.join(la, 'Programs', 'Antigravity', 'bin', 'agy.exe'));
  }
  if (process.env.USERPROFILE) out.push(path.join(process.env.USERPROFILE, '.agy', 'bin', 'agy.exe'));
  return out;
}

function resolveAgy() {
  if (IS_WIN) {
    for (const p of agyCandidates()) if (fs.existsSync(p)) return p;
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
      if (!dir) continue;
      const p = path.join(dir, 'agy.exe');
      if (fs.existsSync(p)) return p;
    }
  }
  return 'agy';
}

const OLD_GEMINI_RE = /no longer supported for Gemini Code Assist|geminicli\.com|Ripgrep is not available/i;
function oldGeminiMessage(cmd) {
  return `Antigravity(agy)가 아니라 예전 Gemini CLI가 실행됐습니다. 실행한 프로그램: ${cmd}\n` +
    (cmd === 'agy'
      ? 'agy.exe 를 찾지 못해 이름(agy)으로 실행했는데, 그 이름으로 다른 프로그램이 잡혔습니다. 설정 → 고급 → 제미나이 경로에 agy.exe 의 전체 경로(예: C:\\Users\\이름\\AppData\\Local\\agy\\bin\\agy.exe)를 넣어 주세요.'
      : '설정 → 고급 → 제미나이 경로를 비우거나 agy.exe 의 전체 경로를 넣어 주세요.');
}

const isDirectExe = (cmd) => IS_WIN && /\.(exe|com)$/i.test(cmd) && path.isAbsolute(cmd);

function extraArgs(id, settings) {
  const s = (settings.providers && settings.providers[id]) || {};
  const args = splitArgs(s.extraArgs);
  if (id !== 'codex') return args;

  // 공통 설정에 남아 있는 모델 지정은 방·역할의 선택(기본 모델 포함)을 덮어쓸 수 없습니다.
  const kept = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '-m' || arg === '--model') {
      if (i + 1 < args.length && !args[i + 1].startsWith('-')) i++;
      continue;
    }
    if (arg.startsWith('-m') || arg.startsWith('--model=')) continue;
    const separate = arg === '-c' || arg === '--config';
    const config = separate ? args[i + 1] : arg.match(/^(?:-c=?|--config=)(.+)$/)?.[1];
    if (/^\s*["']?model["']?\s*=/.test(config || '')) {
      if (separate) i++;
      continue;
    }
    kept.push(arg);
  }
  return kept;
}

/**
 * access: 'read'(읽기만) | 'edit'(폴더 안 파일 수정) | 'full'(명령 실행까지 제한 없이)
 */
function buildInvocation(id, opts, settings, tmpFile) {
  const { model, effort, access, prompt, cwd } = opts;
  const cmd = providerCmd(id, settings);
  const args = [];
  let parse;
  let errorOf = null;
  let stdin = prompt;
  if (id === 'claude') {
    args.push('-p', '--output-format', 'stream-json', '--verbose');
    if (access === 'full') args.push('--dangerously-skip-permissions');
    else if (access === 'edit') args.push('--permission-mode', 'acceptEdits');
    else args.push('--permission-mode', 'default', '--disallowedTools', 'Edit,Write,NotebookEdit,Bash');
    if (model) args.push('--model', model);
    parse = parseClaude;
    errorOf = claudeError;
  } else if (id === 'codex') {
    args.push('exec', '--skip-git-repo-check', '--json');
    if (access === 'full') args.push('--dangerously-bypass-approvals-and-sandbox');
    else args.push('--sandbox', access === 'edit' ? 'workspace-write' : 'read-only');
    if (model) args.push('-m', model);
    if (effort) args.push('-c', `model_reasoning_effort=${effort}`);
    args.push('--output-last-message', tmpFile);
    parse = (out) => parseCodex(out, tmpFile);
    errorOf = codexError;
  } else if (id === 'gemini') {
    // Antigravity CLI: agy -p "<지시>" --output-format stream-json
    // 지시가 너무 길거나 cmd.exe 를 거쳐야 하면 -p 없이 stdin 으로 넘깁니다(이때도 같은 출력 모드).
    if (canArgPrompt(cmd, prompt)) {
      args.push('-p', prompt);
      stdin = '';
    }
    args.push('--output-format', 'stream-json');
    if (cwd) args.push('--add-dir', cwd);
    if (access === 'full') args.push('--dangerously-skip-permissions');
    else args.push('--mode', access === 'edit' ? 'accept-edits' : 'plan');
    if (!opts.agyLegacy) {
      // 창 없이 돌 때 agy 는 허락이 필요한 도구를 만나면 답 없이 끝납니다.
      // 이 실행에서만 명령 실행(읽기면 파일 쓰기도)을 '거절'로 정해 두면 그 도구만 실패하고 답은 끝까지 냅니다.
      const sf = access === 'full' ? null : writeAgySessionSettings(access, tmpFile + '.agy-settings.json');
      if (sf) args.push('--settings', sf);
      // 예전 agy 는 기본 5분에 답을 잘랐습니다. 앱의 시간 제한까지 기다리게 합니다.
      args.push('--print-timeout', `${(settings.timeoutMinutes || 30) * 60 + 60}s`);
    }
    if (opts.conversation) args.push('--conversation', opts.conversation);
    if (model) args.push('--model', model);
    parse = parseAgy;
    errorOf = agyError;
  }
  args.push(...extraArgs(id, settings));
  if (id === 'codex') args.push('-'); // 프롬프트는 stdin 으로
  return { cmd, args, parse, errorOf, stdin };
}

function parseClaude(stdout) {
  // stream-json의 assistant는 진행 중에도 여러 번 옵니다. 마지막 result만 답으로 씁니다.
  let result = '';
  for (const line of stdout.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const ev = JSON.parse(t);
      if (ev.type === 'result') {
        result = !ev.is_error && !/^error/.test(ev.subtype) && typeof ev.result === 'string' ? ev.result : '';
      }
    } catch { /* JSON 아님 */ }
  }
  return result.trim();
}

// 클로드 stream-json 의 최종 결과가 오류(is_error / subtype: error_*)이면 한 줄 오류로 꺼냅니다.
function claudeError(stdout) {
  let msg = null;
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const ev = JSON.parse(t);
      if (ev.type !== 'result') continue;
      if (ev.is_error || /^error/.test(String(ev.subtype || ''))) {
        const e = (typeof ev.result === 'string' && ev.result.trim()) || (ev.error && (ev.error.message || String(ev.error))) || ev.subtype || 'API 오류';
        msg = `클로드 실행 실패: ${e}`.slice(0, 800);
      } else msg = null; // 오류 뒤 다시 정상 결과로 끝나면 정상
    } catch { /* JSON 아님 */ }
  }
  return msg;
}

function parseCodex(_stdout, tmpFile) {
  // turn.completed가 있어도 표준 출력의 agent_message는 진행 글일 수 있습니다.
  // --output-last-message 파일에서만 최종 답을 읽습니다.
  try {
    return fs.readFileSync(tmpFile, 'utf8').trim();
  } catch {
    return '';
  }
}

// 코덱스 --json 출력의 오류 이벤트(type: error / turn.failed)를 한 줄 오류로 꺼냅니다.
function codexError(stdout) {
  let msg = '';
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const ev = JSON.parse(t);
      const m = ev.msg && ev.msg.type === 'error' ? ev.msg : null;
      if (ev.type === 'error' || ev.type === 'turn.failed' || m) {
        const e = (m && m.message) || ev.message || (ev.error && (ev.error.message || (typeof ev.error === 'string' ? ev.error : JSON.stringify(ev.error)))) || '';
        if (e) msg = String(e);
        else if (!msg) msg = JSON.stringify(ev);
      }
    } catch { /* JSON 아님 */ }
  }
  return msg ? `코덱스 실행 실패: ${msg}`.slice(0, 800) : null;
}

// 코덱스 실행이 최종적으로 실패했는지 봅니다.
// - 마지막 결과 이벤트가 turn.failed / error 이면 실패(진행 글 뒤 최종 오류만 오고 끝난 경우 포함)
// - JSON 이벤트가 있는데 끝맺음(turn.completed / 예전 task_complete)이 없으면 종료 코드와 상관없이 실패
//   (진행 글만 남기고 끝난 경우, 0 으로 끝났어도 답이 끝나지 않은 것으로 봅니다)
// - 이벤트가 하나도 없으면 비정상 종료(code !== 0)나 강제 종료(code == null)일 때만 실패
// 오류 뒤 재시도해 agent_message·turn.completed 로 끝나면 성공으로 봅니다.
function codexFailed(stdout, code) {
  let last = '';
  let completed = false;
  let events = 0;
  let broken = false;
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    let ev;
    try { ev = JSON.parse(t); } catch { broken = true; continue; } // 깨진 JSON 줄
    {
      const mtype = ev.msg && ev.msg.type;
      if (!ev.type && !mtype) continue; // 이벤트가 아닌 JSON(설정 요약 등)
      events++;
      const item = ev.item || (mtype === 'agent_message' ? ev.msg : null);
      if (ev.type === 'turn.completed' || mtype === 'task_complete') { last = 'ok'; completed = true; }
      else if (ev.type === 'turn.failed' || ev.type === 'error' || mtype === 'error') last = 'fail';
      else if (item && (item.type === 'agent_message' || item.item_type === 'agent_message')) last = 'ok';
    }
  }
  if (last === 'fail') return true;
  if (broken) return true; // --json 출력이 깨졌으면 답을 믿을 수 없어 실패로 봅니다
  if (events) return !completed;
  if (code === null || code === undefined) return true;
  return code !== 0;
}

// 인자로 지시를 넘겨도 되는지: cmd.exe 를 거치지 않고, 윈도우 명령줄 한도(32767자) 안일 때만
function canArgPrompt(cmd, prompt) {
  if (!prompt) return false;
  if (IS_WIN && !isDirectExe(cmd)) return false;
  return prompt.length < 20000;
}

function agyEvents(stdout) {
  const out = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      out.push(JSON.parse(t));
    } catch { /* JSON 아님 */ }
  }
  return out;
}

function agyResult(stdout) {
  const evs = agyEvents(stdout);
  for (let i = evs.length - 1; i >= 0; i--) {
    const ev = evs[i];
    if (ev.event === 'result' && ev.result) return ev.result;
    if ((!ev.event || ev.event === 'result') && (ev.status || ev.finished_reason || ev.response != null)) return ev;
  }
  return null;
}

function agyFailure(r) {
  if (!r) return null;
  if (r.status && r.status !== 'SUCCESS' && r.status !== 'OK') {
    const e = typeof r.error === 'string' ? r.error : r.error ? JSON.stringify(r.error) : '';
    return `제미나이(Antigravity) 실패: ${e || r.status}`.slice(0, 800);
  }
  if (r.finished_reason === 'print_timeout') return '제미나이(Antigravity)가 시간이 다 돼서 답을 끝내지 못했습니다. 설정에서 시간 제한을 늘려 보세요.';
  return null;
}

function parseAgy(stdout) {
  const r = agyResult(stdout);
  if (!r || agyFailure(r)) return '';
  if (r.structured_output && typeof r.structured_output === 'object') return JSON.stringify(r.structured_output, null, 2);
  if (typeof r.response === 'string' && r.response.trim()) return r.response.trim();
  // 일부 버전은 성공 결과와 함께 답을 조각으로만 보냅니다. 완료된 답만 복원합니다.
  return (r.status === 'SUCCESS' || r.status === 'OK') && !r.denied_actions?.length ? agyDeltaText(stdout) : '';
}

function agyDeltaText(stdout) {
  let text = '';
  let done = false;
  for (const ev of agyEvents(stdout)) {
    const step = ev.step_update;
    if (ev.event !== 'step_update' || step?.step_type !== 'agent_response') continue;
    if (done) text = '';
    if (typeof step.text_delta === 'string') text += step.text_delta;
    done = step.state === 'DONE';
  }
  return done ? text.trim() : '';
}

// agy 가 이 실행에서 거절한 작업 이름들(result.denied_actions)
function agyDenied(stdout) {
  const r = agyResult(stdout);
  const d = r && r.denied_actions;
  if (!Array.isArray(d)) return [];
  return [...new Set(d.map((x) => (typeof x === 'string' ? x : x && (x.name || x.action || x.tool)) || '').filter(Boolean))];
}

function agyConversation(stdout) {
  const evs = agyEvents(stdout);
  for (let i = evs.length - 1; i >= 0; i--) {
    const ev = evs[i];
    const id = (ev.result && ev.result.conversation_id) || ev.conversation_id || (ev.init && ev.init.conversation_id);
    if (id) return String(id);
  }
  return null;
}

// 이번 실행에만 쓰는 agy 설정 파일. 사용자 설정의 허용/거절/물어보기 목록은 그대로 옮기고 거절만 더합니다.
function agyProfileSettingsPath() {
  return path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json');
}
function writeAgySessionSettings(access, file) {
  let lists = { allow: [], deny: [], ask: [] };
  const prof = agyProfileSettingsPath();
  if (fs.existsSync(prof)) {
    try {
      const j = JSON.parse(fs.readFileSync(prof, 'utf8').replace(/^\uFEFF/, ''));
      const p = (j && j.permissions) || {};
      for (const k of ['allow', 'deny', 'ask']) {
        if (p[k] == null) continue;
        if (!Array.isArray(p[k])) return null; // 모양이 낯설면 사용자 설정을 건드리지 않습니다.
        lists[k] = p[k].slice();
      }
    } catch {
      return null;
    }
  }
  const add = access === 'edit' ? ['command(*)'] : ['command(*)', 'write_file(*)'];
  for (const a of add) if (!lists.deny.includes(a)) lists.deny.push(a);
  try {
    fs.writeFileSync(file, JSON.stringify({ permissions: lists }), 'utf8');
    return file;
  } catch {
    return null;
  }
}

const AGY_DENY_NAMES = { run_command: '명령 실행', command: '명령 실행', write_to_file: '파일 쓰기', write_file: '파일 쓰기', replace_file_content: '파일 고치기', read_url_content: '인터넷 읽기', read_url: '인터넷 읽기', execute_url: '인터넷 열기', browser: '브라우저', mcp: '외부 도구' };
function agyDeniedLabel(list) {
  return list.map((d) => AGY_DENY_NAMES[d] || AGY_DENY_NAMES[String(d).replace(/\(.*$/, '')] || d).filter((v, i, a) => a.indexOf(v) === i).join(', ');
}

function agyError(stdout) {
  const r = agyResult(stdout);
  if (!r) return null;
  const failure = agyFailure(r);
  if (failure) return failure;
  if (!parseAgy(stdout)) {
    const denied = agyDenied(stdout);
    if (denied.length) return `제미나이(Antigravity)가 허락이 필요한 작업(${agyDeniedLabel(denied)})을 하려다 멈춰서 답이 비었습니다. 이 방의 권한을 '전체'로 바꾸면 할 수 있습니다.`;
    return '제미나이(Antigravity)가 빈 답을 냈습니다.';
  }
  return null;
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
    if (id === 'gemini') {
      if (ev.event === 'init') return `■ 시작 ${(ev.init && ev.init.model) || ''}`.trim();
      if (ev.event === 'step_update' && ev.step_update) {
        const st = ev.step_update;
        if (st.step_type === 'tool' && st.state === 'ACTIVE') {
          const info = st.tool_info || {};
          const p = info.parameters || {};
          const target = p.TargetFile || p.AbsolutePath || p.DirectoryPath || p.CommandLine || p.Query || p.Url || '';
          return `▶ ${info.name || st.tool_name || 'tool'} ${String(target).slice(0, 200)}`;
        }
        return null; // 글 조각은 로그에 하나하나 찍지 않습니다.
      }
      if (ev.event === 'result') return `■ 끝 (${(ev.result && ev.result.status) || 'done'})`;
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

// 제미나이 원본 출력(표준 출력·오류 출력·종료 코드)을 파일에 남겨 문제를 볼 수 있게 합니다.
function redactSecrets(t) {
  return String(t || '')
    .replace(/\bya29\.[A-Za-z0-9._-]+/g, 'ya29.<가림>')
    .replace(/\bAIza[A-Za-z0-9_-]{16,}/g, 'AIza<가림>')
    .replace(/\b(access_token|refresh_token|api_key|apikey)(\s*["']?\s*[:=]\s*["']?)([^\s"',;&]+)/gi, '$1$2<가림>')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1<가림>');
}
function rawBlock(inv, shown, res) {
  return [
    `$ ${inv.cmd} ${shown.join(' ')}`,
    `종료 코드: ${res.code}${res.timedOut ? ' (시간 초과)' : ''}${res.aborted ? ' (중지)' : ''}${res.error ? ' (' + res.error.message + ')' : ''}`,
    '----- 표준 출력 -----',
    redactSecrets(res.stdout).slice(-200000),
    '----- 오류 출력 -----',
    redactSecrets(res.stderr).slice(-50000),
  ].join('\n');
}
function writeAgyLog(parts) {
  try {
    const dir = process.env.AIROOM_LOG_DIR || path.join(os.tmpdir(), 'airoom-logs');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'gemini-last.txt');
    fs.writeFileSync(file, `${new Date().toLocaleString()}\n\n${parts.join('\n\n===== 다시 실행 =====\n\n')}\n`, 'utf8');
    return file;
  } catch {
    return null;
  }
}

/** AI 한 번 부르기 */
async function runAgent(id, opts, settings, hooks = {}) {
  const startedAt = Date.now();
  let streamedLimits = false;
  opts = { ...opts, ...resolveTier(id, cleanModel(id, opts.model), opts.effort) };
  const tmpFile = path.join(os.tmpdir(), `airoom-${id}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
  const once = async (o) => {
    const inv = buildInvocation(id, o, settings, tmpFile);
    const shown = inv.args.map((a) => (a === o.prompt ? '"<지시문>"' : a));
    hooks.onLine && hooks.onLine(`$ ${inv.cmd} ${shown.join(' ')}`);
    const res = await runProcess({
      cmd: inv.cmd,
      args: inv.args,
      cwd: o.cwd,
      stdin: inv.stdin,
      onLine: (l, kind) => {
        if (hooks.onLimits && kind === 'out' && id === 'claude' && l.includes('rate_limit_event')) {
          const { limits } = parseUsage(id, l);
          if (limits.length) {
            hooks.onLimits(limits);
            streamedLimits = true;
          }
        }
        const d = kind === 'err' ? l.trim() : describeLine(id, l);
        if (d && hooks.onLine) hooks.onLine(d);
      },
      signal: hooks.signal,
      timeoutMs: (settings.timeoutMinutes || 30) * 60 * 1000,
    });
    try { fs.unlinkSync(tmpFile + '.agy-settings.json'); } catch { /* 없음 */ }
    return { inv, res, shown };
  };
  let { inv, res, shown } = await once(opts);
  let logParts = [];
  if (id === 'gemini') {
    logParts.push(rawBlock(inv, shown, res));
    // 예전 agy 가 새 옵션(--settings, --print-timeout)을 모르면 옵션 없이 한 번 더
    if (!res.aborted && !res.timedOut && /flag provided but not defined|unknown (flag|option)/i.test(res.stderr + res.stdout) && /settings|print-timeout/i.test(res.stderr + res.stdout)) {
      hooks.onLine && hooks.onLine('이 agy 는 새 옵션을 몰라서 예전 방식으로 다시 실행합니다.');
      opts = { ...opts, agyLegacy: true };
      ({ inv, res, shown } = await once(opts));
      logParts.push(rawBlock(inv, shown, res));
    }
    // 허락이 필요한 작업에서 멈춰 답이 비었으면, 같은 대화를 이어서 그 작업 없이 마무리하게 한 번 더
    const denied = agyDenied(res.stdout);
    const conv = agyConversation(res.stdout);
    if (!res.aborted && !res.timedOut && denied.length && conv && !agyFailure(agyResult(res.stdout)) && !inv.parse(res.stdout)) {
      hooks.onLine && hooks.onLine(`허락이 필요한 작업(${agyDeniedLabel(denied)})이 막혀서, 그 작업 없이 이어서 답하게 합니다.`);
      const note = `방금 작업은 허락이 필요한 도구(${denied.join(', ')})가 이 실행에서 거절되어 중간에 끝났습니다. 그 도구는 실행되지 않았고 다시 시도해도 거절됩니다. 다른 방법으로 우회하지 말고, 그 도구 없이 할 수 있는 일을 마저 한 뒤 원래 요청에 대한 최종 답을 완전하게 써 주세요. 하지 못한 일이 있으면 무엇을 왜 못 했는지도 적어 주세요.`;
      ({ inv, res, shown } = await once({ ...opts, prompt: note, conversation: conv }));
      logParts.push(rawBlock(inv, shown, res));
    }
    const logFile = writeAgyLog(logParts);
    hooks.onLine && hooks.onLine(`■ 종료 코드 ${res.code}${logFile ? ` · 원본 출력: ${logFile}` : ''}`);
    res.logFile = logFile;
  }
  // 코덱스가 진행 메시지를 낸 뒤 최종 실패하면, 앞선 진행 글을 답으로 쓰지 않고 오류를 우선합니다.
  const codexFail = id === 'codex' && !res.aborted && !res.timedOut && !(res.error && res.error.code === 'ENOENT') && codexFailed(res.stdout, res.code);
  // 모든 AI: 비정상 종료(종료 코드 0 이 아님·강제 종료)나 클로드 API 오류면 앞선 진행 글을 답으로 쓰지 않습니다.
  const ranOk = !res.aborted && !res.timedOut && !(res.error && res.error.code === 'ENOENT');
  const exitFail = ranOk && res.code !== 0;
  const claudeFail = ranOk && id === 'claude' && !!claudeError(res.stdout);
  const text = !ranOk || codexFail || exitFail || claudeFail ? '' : inv.parse(res.stdout);
  try { fs.unlinkSync(tmpFile); } catch { /* 없음 */ }
  const errOut = String(res.stderr || '').trim();
  const outText = String(res.stdout || '').trim();
  let error = null;
  if (res.aborted) error = '중지했습니다.';
  else if (res.timedOut) error = `시간 제한(${settings.timeoutMinutes || 30}분)을 넘겨 멈췄습니다.`;
  else if (res.error && res.error.code === 'ENOENT') error = `${PROVIDERS[id].label} 프로그램을 찾지 못했습니다. 내 AI에서 설치하세요.`;
  else if (id === 'gemini' && OLD_GEMINI_RE.test(res.stdout + res.stderr)) error = oldGeminiMessage(inv.cmd);
  else if (!text && inv.errorOf && inv.errorOf(res.stdout)) error = inv.errorOf(res.stdout);
  else if (res.signal && !text) error = `${PROVIDERS[id].label}가 중간에 강제 종료됐습니다(${res.signal}).${errOut ? ' 오류 출력: ' + errOut.slice(-300) : ''}`;
  else if (codexFail) error = `코덱스가 답을 끝맺지 못하고 멈췄습니다(종료 코드 ${res.code}). 진행 중 메시지는 답으로 쓰지 않았습니다.${errOut ? ' 오류 출력: ' + errOut.slice(-300) : ''}`;
  else if (res.code !== 0 && !text) error = (errOut || outText || `${PROVIDERS[id].label}가 종료 코드 ${res.code}로 끝났습니다.`).slice(-800);
  else if (!text && id === 'codex') error = `코덱스 최종 답 파일이 비었거나 읽을 수 없습니다. 진행 글은 답으로 쓰지 않았습니다.${errOut ? ' 오류 출력: ' + errOut.slice(-300) : ''}`;
  else if (!text && id === 'gemini') error = `제미나이(Antigravity)가 빈 답을 냈습니다(종료 코드 ${res.code}).${errOut ? ' 오류 출력: ' + errOut.slice(-300) : ''}`;
  else if (!text) error = `${PROVIDERS[id].label}가 빈 답을 냈습니다(종료 코드 ${res.code}).${errOut ? ' 오류 출력: ' + errOut.slice(-300) : ''}`;
  if (error && id === 'codex' && !res.aborted && !res.timedOut) {
    const hint = codexModelHint(res.stderr + '\n' + res.stdout, opts.model);
    if (hint) error = `${hint}\n\n원래 오류: ${error.slice(-400)}`;
  }
  if (error && id === 'gemini' && res.logFile) error += `\n(원본 출력: ${res.logFile})`;
  let usage = null;
  try {
    usage = parseUsage(id, res.stdout);
    if (streamedLimits) usage.streamedLimits = true;
    if (id === 'codex' && !usage.limits.length) {
      const r = await readCodexRolloutLimits(startedAt - 5000);
      if (r) {
        usage.limits = r.limits;
        usage.limitsAt = r.at;
      }
    }
    usage.durationMs = Date.now() - startedAt;
  } catch { /* 사용량은 못 읽어도 됩니다 */ }
  return { text, error, code: res.code, aborted: !!res.aborted, usage };
}

/** 설치·로그인 여부 확인: --version 이 되면 설치된 것으로 봅니다. */
async function detect(id, settings, checkClaude) {
  const cmd = providerCmd(id, settings);
  const res = await runProcess({ cmd, args: ['--version'], stdin: '', timeoutMs: 20000 });
  const out = (res.stdout || '').trim().split(/\r?\n/)[0];
  const installed = res.code === 0;
  let loggedIn = null;
  if (installed) loggedIn = await checkLogin(id, cmd, checkClaude);
  const info = { id, installed, version: installed ? out.slice(0, 60) : '', loggedIn, path: cmd };
  if (id === 'gemini') {
    info.resolved = cmd !== 'agy';
    // --version 이 예전 Gemini CLI 처럼 보이면 알립니다.
    if (installed && /gemini/i.test(res.stdout + res.stderr) && !/antigravity|agy/i.test(res.stdout + res.stderr)) info.warning = 'old-gemini';
  }
  return info;
}

// 로그인했는지 확인합니다: true / false / null(알 수 없음)
async function checkLogin(id, cmd, checkClaude) {
  const home = os.homedir();
  if (id === 'claude') {
    if (checkClaude) return checkClaude();
    return (await claudeAccount(cmd))?.loggedIn ?? null;
  }
  if (id === 'codex') {
    const r = await runProcess({ cmd, args: ['login', 'status'], stdin: '', timeoutMs: 20000 });
    if (r.code === 0) return true;
    if (/not logged in/i.test(r.stdout + r.stderr)) return false;
    return fs.existsSync(path.join(home, '.codex', 'auth.json')) ? true : null;
  }
  // agy에는 설치 확인 중 /usage를 보내지 않습니다.
  return null;
}

// 로컬 설정에서 계정 변경만 감지합니다. 이 값으로 로그인이나 한도를 확정하지 않습니다.
async function claudeProfile() {
  const dir = process.env.CLAUDE_CONFIG_DIR || os.homedir();
  try {
    const config = await fs.promises.readFile(path.join(dir, '.claude.json'), 'utf8');
    const a = JSON.parse(config.replace(/^\uFEFF/, '')).oauthAccount;
    if (!a?.accountUuid && !a?.emailAddress) return null;
    return createHash('sha256').update(JSON.stringify([a.accountUuid, a.emailAddress, a.organizationUuid])).digest('hex');
  } catch { return null; }
}

// 로그인과 사용량 요청은 공식 CLI에 맡깁니다. 이메일·조직명과 원본 출력은 저장하지 않습니다.
async function claudeAccount(settings = {}, run = runProcess) {
  const cmd = typeof settings === 'string' ? settings : providerCmd('claude', settings);
  try {
    const r = await run({ cmd, args: ['auth', 'status', '--json'], stdin: '', timeoutMs: 5000 });
    const j = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'), r.stdout.lastIndexOf('}') + 1));
    if (j.loggedIn === false) return { loggedIn: false, key: null };
    if (r.code !== 0 || j.loggedIn !== true) return null;
    const id = [j.accountId, j.accountUuid, j.email].find(x => typeof x === 'string' && x.trim());
    const identity = [j.authMethod, id?.trim().toLowerCase(), j.orgId || j.orgName];
    const key = id ? createHash('sha256').update(JSON.stringify(identity)).digest('hex') : null;
    return { loggedIn: true, key };
  } catch { return null; }
}

async function claudeQuota(settings = {}, run = runProcess) {
  try {
    const cmd = providerCmd('claude', settings);
    const r = await run({ cmd, args: ['-p', '/usage', '--output-format', 'stream-json', '--verbose',
      '--safe-mode', '--no-session-persistence', '--tools', ''], stdin: '', timeoutMs: 15000 });
    if (r.code !== 0) return null;
    const { limits } = parseUsage('claude', r.stdout);
    return limits.length ? { ok: true, limits } : null;
  } catch { return null; }
}

// Antigravity 의 남은 한도: agy -p /usage --output-format json
async function agyQuota(cmdOrSettings) {
  const cmd = typeof cmdOrSettings === 'string' ? cmdOrSettings : providerCmd('gemini', cmdOrSettings || {});
  const res = await runProcess({ cmd, args: ['-p', '/usage', '--output-format', 'json'], stdin: '', timeoutMs: 30000 });
  const q = parseAgyQuota(res.stdout);
  if (!q.ok && !q.error) q.error = (res.stderr || res.stdout || '').trim().slice(-300) || `종료 코드 ${res.code}`;
  q.at = Date.now();
  return q;
}

async function hasNpm() {
  const res = await runProcess({ cmd: 'npm', args: ['--version'], stdin: '', timeoutMs: 20000 });
  return res.code === 0;
}

module.exports = {
  claudeProfile,
  resolveTier, cleanModel, codexModelHint, codexError, claudeError, parseClaude, codexFailed, parseCodex, buildInvocation, agyDenied, agyDeltaText, writeAgySessionSettings, isOldGeminiCmd, OLD_GEMINI_RE, oldGeminiMessage, agyQuota, claudeQuota, claudeAccount, resolveAgy, providerCmd, isDirectExe, PROVIDERS, PROVIDER_IDS, runAgent, detect, hasNpm, splitArgs, quoteArg, killTree };
