// 세 AI(클로드·코덱스/ChatGPT·제미나이)를 같은 방식으로 부르는 연결부.
// 각 AI는 "API 키" 방식 또는 "CLI(구독 로그인)" 방식으로 쓸 수 있다.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const AGENTS = {
  claude: { label: '클로드', defaultModel: 'claude-opus-5-5' },
  codex: { label: '코덱스', defaultModel: 'gpt-5' },
  gemini: { label: '제미나이', defaultModel: 'gemini-2.5-pro' },
};

// CLI 기본 명령. 프롬프트는 항상 표준입력(stdin)으로 넘긴다.
// {OUT} 은 마지막 답을 받아 둘 임시 파일 경로로 바뀐다.
const DEFAULT_CLI = {
  claude: { make: 'claude -p --permission-mode acceptEdits', review: 'claude -p --permission-mode plan' },
  codex: {
    make: 'codex exec --skip-git-repo-check --sandbox workspace-write -o "{OUT}" -',
    review: 'codex exec --skip-git-repo-check --sandbox read-only -o "{OUT}" -',
  },
  gemini: { make: 'gemini --skip-trust --approval-mode auto_edit', review: 'gemini --skip-trust --approval-mode plan' },
};

// 토큰 수 추정: 한글은 글자당 약 1토큰, 그 밖의 글자는 4글자당 약 1토큰.
function estimateTokens(text) {
  const t = String(text || '');
  const hangul = (t.match(/[\uac00-\ud7a3]/g) || []).length;
  return Math.ceil(hangul + (t.length - hangul) / 4);
}

class StopError extends Error {
  constructor() { super('사용자가 중지했습니다.'); this.stopped = true; }
}

// ---------- API 방식 ----------
async function callClaudeApi({ key, model, system, prompt, onText, onUsage, signal }) {
  const Anthropic = require('@anthropic-ai/sdk');
  const Client = Anthropic.default || Anthropic.Anthropic || Anthropic;
  const client = new Client({ apiKey: key });
  const params = {
    model: model || AGENTS.claude.defaultModel,
    max_tokens: 64000,
    system,
    messages: [{ role: 'user', content: prompt }],
  };
  // 최신 상위 모델에는 안전 거절 시 자동 대체 모델을 켠다(서버 측 fallback).
  if (/^claude-(opus-5|fable-5|sonnet-5-5)/.test(params.model)) {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }
  const stream = client.beta.messages.stream(params, { signal });
  stream.on('text', (t) => onText(t));
  const msg = await stream.finalMessage();
  if (msg.usage) {
    const u = msg.usage;
    onUsage({ input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), output: u.output_tokens || 0, exact: true });
  }
  if (msg.stop_reason === 'refusal') throw new Error('클로드가 이 요청을 거절했습니다.');
  return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

async function callOpenAiApi({ key, model, system, prompt, onText, onUsage, signal }) {
  const OpenAI = require('openai');
  const Client = OpenAI.default || OpenAI.OpenAI || OpenAI;
  const client = new Client({ apiKey: key });
  const stream = await client.chat.completions.create(
    {
      model: model || AGENTS.codex.defaultModel,
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
    },
    { signal }
  );
  let out = '';
  for await (const chunk of stream) {
    const t = chunk.choices?.[0]?.delta?.content || '';
    if (t) { out += t; onText(t); }
    if (chunk.usage) onUsage({ input: chunk.usage.prompt_tokens || 0, output: chunk.usage.completion_tokens || 0, exact: true });
  }
  return out;
}

async function callGeminiApi({ key, model, system, prompt, onText, onUsage, signal }) {
  const { GoogleGenAI } = require('@google/genai');
  const ai = new GoogleGenAI({ apiKey: key });
  const stream = await ai.models.generateContentStream({
    model: model || AGENTS.gemini.defaultModel,
    contents: prompt,
    config: { systemInstruction: system, abortSignal: signal },
  });
  let out = '';
  let meta = null;
  for await (const chunk of stream) {
    const t = chunk.text || '';
    if (t) { out += t; onText(t); }
    if (chunk.usageMetadata) meta = chunk.usageMetadata;
  }
  if (meta) onUsage({ input: meta.promptTokenCount || 0, output: (meta.candidatesTokenCount || 0) + (meta.thoughtsTokenCount || 0), exact: true });
  return out;
}

// ---------- CLI 방식 ----------
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  } else {
    try { child.kill('SIGTERM'); } catch (_) {}
  }
}

function callCli({ command, system, prompt, cwd, onText, signal }) {
  return new Promise((resolve, reject) => {
    const outFile = path.join(os.tmpdir(), `airoom-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
    const cmd = command.replace(/\{OUT\}/g, outFile);
    const child = spawn(cmd, {
      cwd: cwd && fs.existsSync(cwd) ? cwd : os.homedir(),
      shell: true,
      windowsHide: true,
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    });
    let stdout = '';
    let stderr = '';
    const onAbort = () => { killTree(child); reject(new StopError()); };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; onText(d); });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => reject(new Error(`명령을 실행할 수 없습니다: ${e.message}`)));
    child.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal && signal.aborted) return;
      let result = stdout;
      if (command.includes('{OUT}') && fs.existsSync(outFile)) {
        try { result = fs.readFileSync(outFile, 'utf8'); fs.unlinkSync(outFile); } catch (_) {}
      }
      if (code !== 0 && !result.trim()) {
        const hint = /not recognized|not found|찾을 수 없|ENOENT/i.test(stderr)
          ? '\n(이 CLI가 설치돼 있는지, 터미널에서 한 번 로그인했는지 확인하세요.)'
          : '';
        return reject(new Error(`CLI가 오류로 끝났습니다(코드 ${code}).\n${stderr.trim().slice(-1500)}${hint}`));
      }
      resolve(result.trim());
    });
    child.stdin.on('error', () => {});
    child.stdin.end(`${system}\n\n---\n\n${prompt}`, 'utf8');
  });
}

// ---------- 공통 진입점 ----------
async function runAgent({ agentId, role, settings, getKey, system, prompt, cwd, onText, onUsage = () => {}, signal }) {
  const conf = settings.agents[agentId];
  if (!conf) throw new Error(`알 수 없는 AI: ${agentId}`);
  if (conf.mode === 'cli') {
    const command = (role === 'make' ? conf.cliMake : conf.cliReview) || DEFAULT_CLI[agentId][role];
    const text = await callCli({ command, system, prompt, cwd, onText, signal });
    onUsage({ input: estimateTokens(system) + estimateTokens(prompt), output: estimateTokens(text), exact: false });
    return text;
  }
  const key = getKey(agentId);
  if (!key) throw new Error(`${AGENTS[agentId].label} API 키가 없습니다. 설정에서 키를 넣거나 CLI 방식으로 바꾸세요.`);
  let got = false;
  const args = { key, model: conf.model, system, prompt, onText, signal, onUsage: (u) => { got = true; onUsage(u); } };
  try {
    let text;
    if (agentId === 'claude') text = await callClaudeApi(args);
    else if (agentId === 'codex') text = await callOpenAiApi(args);
    else text = await callGeminiApi(args);
    if (!got) onUsage({ input: estimateTokens(system) + estimateTokens(prompt), output: estimateTokens(text), exact: false });
    return text;
  } catch (e) {
    if (signal && signal.aborted) throw new StopError();
    throw new Error(`${AGENTS[agentId].label} API 오류: ${e.message || e}`);
  }
}

module.exports = { AGENTS, DEFAULT_CLI, runAgent, StopError, estimateTokens };
