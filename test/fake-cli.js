// 테스트용 가짜 AI CLI: 실제 계정 없이 팀 흐름을 확인합니다.
const fs = require('fs');
(function main() {
const path = require('path');
const name = process.argv[2];
const args = process.argv.slice(3);
if (process.env.FAKE_USAGE_LOG && args.includes('/usage')) fs.appendFileSync(process.env.FAKE_USAGE_LOG, name + '\n');
if (name === 'agy' && !args.length) return;
if (args.includes('--version')) { console.log(`${name} 9.9.9 (fake)`); process.exit(0); }
const os = require('os');
// 로그인 흉내
if (name === 'claude' && args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'test@example.invalid', orgId: 'test' }));
  return;
}
if (name === 'claude' && args[0] === '-p' && args[1] === '/usage') {
  console.log(JSON.stringify({ type: 'assistant', usage_report: { rate_limits: { limits: [
    { kind: 'session', percent: 32 }, { kind: 'weekly_all', percent: 43 },
    { kind: 'weekly_scoped', scope: { model: { display_name: 'Opus' } }, percent: 64 },
  ] } } }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success' }));
  return;
}
if (name === 'codex' && args[0] === 'login' && args[1] === 'status') { console.log('Logged in using ChatGPT'); process.exit(0); }
if (name === 'claude' && args[0] === 'auth' && args[1] === 'login') {
  // 취소 시험 중 Windows에서 부모 프로세스가 먼저 끝나도 입력을 무한정 기다리지 않습니다.
  setTimeout(() => process.exit(1), 5000).unref();
  process.stdout.write('Opening browser to sign in…\nIf the browser didn\'t open, visit:\nhttps://claude.ai/oauth/authorize?code=true&x=1\nPaste code here if prompted > ');
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { if (d.trim() === 'good-code') { console.log('\nLogin successful.'); process.exit(0); } else { console.log('\nInvalid code'); process.exit(1); } });
  return;
}
if (name === 'codex' && args[0] === 'login') {
  console.log('Starting local login server on http://localhost:1455.\nIf your browser did not open, navigate to this URL to authenticate:\n\nhttps://auth.openai.com/oauth/authorize?response_type=code');
  setTimeout(() => { console.log('Successfully logged in'); process.exit(0); }, 800);
  return;
}
if (name === 'agy' && args[0] === '-p' && args[1] === '/usage') {
  console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', command: { name: 'usage', data: { groups: [{ name: 'Gemini', buckets: [
    { id: 'gemini-5h', name: 'Gemini Pro', window: '5h', remaining_fraction: 0.75, reset_time: new Date(Date.now() + 4 * 3600e3).toISOString() },
    { id: 'gemini-weekly', name: 'Gemini Pro', window: 'weekly', remaining_fraction: 0.4, reset_time: new Date(Date.now() + 3 * 86400e3).toISOString() },
  ] }] } } } }));
  process.exit(0);
}
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const pi = args.indexOf('-p');
  if (!input.trim() && pi >= 0) input = args[pi + 1] || '';
  const role = (input.match(/## 너의 역할: (\S+)/) || [, 'solo'])[1];
  const log = path.join(process.cwd(), 'calls.log');
  fs.appendFileSync(log, `${name} ${role} ${args.map((a) => (a === input ? '<PROMPT>' : a)).join(' ')}${pi >= 0 ? '' : ' [stdin]'}\n`);
  let answer;
  if (role === '만들기') {
    if (input.includes('검토 결과')) answer = '휴무일을 넣었습니다.';
    else { fs.writeFileSync(path.join(process.cwd(), 'index.html'), '<h1>가게</h1>'); answer = 'index.html 을 만들었습니다.'; }
  } else if (role === '검토') {
    answer = input.includes('재검토') ? '모두 고쳐졌습니다.\n판정: 통과' : '1. 휴무일이 빠졌습니다.\n판정: 수정 필요';
  } else if (role === '설계') answer = '1. 소개\n2. 영업시간';
  else if (role === '팀장') answer = '완성했습니다. 검토가 휴무일 누락을 잡아 고쳤습니다.';
  else answer = `안녕하세요, ${name}입니다.`;
  if (name === 'claude') {
    console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'index.html' } }] } }));
    console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.32, resetsAt: Math.floor(Date.now() / 1000) + 3 * 3600 } }));
    for (const [rateLimitType, utilization] of [['seven_day', 0.43], ['seven_day_opus', 0.64], ['seven_day_sonnet', 0.19]]) {
      console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { rateLimitType, utilization, resetsAt: Math.floor(Date.now() / 1000) + 86400 } }));
    }
    console.log(JSON.stringify({ type: 'result', subtype: 'success', result: answer, total_cost_usd: 0.0421, usage: { input_tokens: 1200, cache_creation_input_tokens: 300, cache_read_input_tokens: 5000, output_tokens: 800 } }));
  } else if (name === 'codex') {
    const i = args.indexOf('--output-last-message');
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'ls' } }));
    console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 9000, cached_input_tokens: 4000, output_tokens: 700 } }));
    fs.writeFileSync(args[i + 1], answer);
    const day = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions', '2026', '12', '11');
    fs.mkdirSync(day, { recursive: true });
    fs.writeFileSync(path.join(day, `rollout-${Date.now()}.jsonl`), JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: 18, window_minutes: 300, resets_at: Math.floor(Date.now() / 1000) + 7200 }, secondary: { used_percent: 41, window_minutes: 10080, resets_at: Math.floor(Date.now() / 1000) + 86400 * 2 } } } }) + '\n');
  } else {
    const mode = process.env.FAKE_AGY || '';
    if (mode === 'old' && (args.includes('--settings') || args.includes('--print-timeout'))) {
      console.error('flag provided but not defined: -settings'); process.exit(2);
    }
    // 공백이 있는 설정 경로도 한 인자로 전달되어 실제로 열리는지 확인합니다.
    const settingsIndex = args.indexOf('--settings');
    if (settingsIndex >= 0) JSON.parse(fs.readFileSync(args[settingsIndex + 1], 'utf8'));
    if (mode === 'deny' && !args.includes('--conversation')) {
      // 허락이 필요한 도구에서 멈춘 실행: 답이 비고 denied_actions 만 있음
      console.log(JSON.stringify({ event: 'init', conversation_id: 'c9', init: { model: 'gemini-3-pro' } }));
      console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: '', conversation_id: 'c9', denied_actions: ['run_command'] } }));
      return;
    }
    if (mode === 'delta') {
      // 답이 result 가 아니라 글 조각으로만 온 경우
      console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: '조각으로 ' } }));
      console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'DONE', text_delta: '온 답' } }));
      console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: '' } }));
      return;
    }
    console.log(JSON.stringify({ event: 'init', conversation_id: 'c1', init: { model: 'gemini-3-pro' } }));
    console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'tool', state: 'ACTIVE', tool_info: { name: 'view_file', parameters: { AbsolutePath: 'index.html' } } } }));
    console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: answer.slice(0, 3) } }));
    console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: answer, usage: { input_tokens: 3000, output_tokens: 400, thinking_tokens: 100, cache_read_tokens: 1000, total_tokens: 4500 } } }));
  }

});
})();
