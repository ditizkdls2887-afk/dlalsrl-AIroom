// 테스트용 가짜 AI CLI: 실제 계정 없이 팀 흐름을 확인합니다.
const fs = require('fs');
const path = require('path');
const name = process.argv[2];
const args = process.argv.slice(3);
if (args.includes('--version')) { console.log(`${name} 9.9.9 (fake)`); process.exit(0); }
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
    console.log(JSON.stringify({ type: 'result', subtype: 'success', result: answer }));
  } else if (name === 'codex') {
    const i = args.indexOf('--output-last-message');
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'ls' } }));
    fs.writeFileSync(args[i + 1], answer);
  } else {
    console.log(JSON.stringify({ response: answer, stats: {} }));
  }
});
