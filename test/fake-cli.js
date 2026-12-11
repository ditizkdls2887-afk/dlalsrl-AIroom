// 테스트용 가짜 AI CLI: 실제 계정 없이 팀 흐름을 확인합니다.
const fs = require('fs');
(function main() {
const path = require('path');
const name = process.argv[2];
const args = process.argv.slice(3);
if (args.includes('--version')) { console.log(`${name} 9.9.9 (fake)`); process.exit(0); }
const os = require('os');
// 로그인 흉내
if (name === 'claude' && args[0] === 'auth' && args[1] === 'status') { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }
if (name === 'codex' && args[0] === 'login' && args[1] === 'status') { console.log('Logged in using ChatGPT'); process.exit(0); }
if (name === 'claude' && args[0] === 'auth' && args[1] === 'login') {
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
if (name === 'gemini' && args[0] === '-p' && /Reply with OK/.test(args[1] || '')) {
  process.stdout.write('Opening authentication page in your browser. Do you want to continue? [Y/n]: ');
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    if (d.trim() !== 'y') process.exit(1);
    setTimeout(() => {
      fs.mkdirSync(path.join(os.homedir(), '.gemini'), { recursive: true });
      fs.writeFileSync(path.join(os.homedir(), '.gemini', 'oauth_creds.json'), '{}');
    }, 600);
    setTimeout(() => {}, 60000); // 실제처럼 계속 떠 있음
  });
  return;
}
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const role = (input.match(/## 너의 역할: (\S+)/) || [, 'solo'])[1];
  const log = path.join(process.cwd(), 'calls.log');
  fs.appendFileSync(log, `${name} ${role} ${args.join(' ')}\n`);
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
    console.log(JSON.stringify({ response: answer, stats: { models: { 'gemini-pro': { tokens: { prompt: 3000, candidates: 400, cached: 1000, thoughts: 100, total: 3500 } } } } }));
  }
});
})();
