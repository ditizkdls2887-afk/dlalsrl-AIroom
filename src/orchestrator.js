// 팀 방의 일 흐름: (설계) → 만들기 → 검토 → (고치기 → 다시 검토)… → 팀장 정리
const { PROVIDERS, PROVIDER_IDS } = require('./providers');
const { getPreset } = require('./presets');

const ROLE_INFO = {
  lead: { label: '팀장', access: 'read' },
  design: { label: '설계', access: 'read' },
  build: { label: '만들기', access: 'edit' },
  review: { label: '검토', access: 'read' },
  solo: { label: '1:1', access: 'edit' },
};

function pLabel(id) {
  return (PROVIDERS[id] && PROVIDERS[id].label) || id;
}

/**
 * 연결된 AI 목록(과 작업 종류)으로 역할을 추천합니다. 만들기와 검토는 가능한 한 서로 다른 AI.
 * 작업 종류(presetKey)를 주면 그 종류의 추천 순서와 역할별 지시 문장을 씁니다.
 */
function recommendRoles(available, presetKey) {
  const avail = PROVIDER_IDS.filter((id) => available.includes(id));
  const preset = getPreset(presetKey);
  const order = (preset && preset.prefer) || {
    lead: ['claude', 'codex', 'gemini'],
    design: ['gemini', 'claude', 'codex'],
    build: ['claude', 'codex', 'gemini'],
    review: ['codex', 'gemini', 'claude'],
  };
  const pick = (list, not) => list.find((id) => avail.includes(id) && id !== not) || list.find((id) => avail.includes(id)) || list[0];
  const build = pick(order.build);
  const review = pick(order.review, build);
  const lead = pick(order.lead);
  const design = pick(order.design);
  const ins = (preset && preset.instructions) || {};
  const designOn = preset ? preset.design && avail.length >= 2 : avail.length >= 3;
  // 작업 종류를 고르면 역할별 추천 모델(가벼운/보통/좋은)을 넣고, 아니면 지금처럼 기본 모델(지정 안 함).
  const tier = (k) => (preset && preset.models && preset.models[k] ? `tier:${preset.models[k]}` : '');
  return {
    lead: { provider: lead, model: tier('lead'), effort: 'high', instruction: ins.lead || '' },
    design: { provider: design, model: tier('design'), effort: 'high', enabled: designOn, instruction: ins.design || '' },
    build: { provider: build, model: tier('build'), effort: 'medium', instruction: ins.build || '' },
    review: { provider: review, model: tier('review'), effort: 'high', instruction: ins.review || '' },
  };
}

function historyBlock(messages, limit = 12) {
  const recent = messages.filter((m) => m.role !== 'system' && !m.pending).slice(-limit);
  if (!recent.length) return '(이전 대화 없음)';
  return recent
    .map((m) => {
      const who = m.role === 'user' ? '사용자' : `${pLabel(m.provider)}(${(ROLE_INFO[m.role] || {}).label || m.role})`;
      const t = m.text.length > 1500 ? m.text.slice(0, 1500) + ' …(생략)' : m.text;
      return `[${who}] ${t}`;
    })
    .join('\n\n');
}

function baseContext(room, history) {
  return [
    `너는 "AIroom" 이라는 앱 안에서 여러 AI가 함께 일하는 팀의 일원이다.`,
    `방 이름: ${room.name}`,
    `작업 폴더: ${room.folder} (모든 파일은 이 폴더 안에서만 만들고 고친다)`,
    `답은 한국어로, 사용자가 메신저로 읽기 좋게 짧고 분명하게 쓴다.`,
    ``,
    `## 지금까지의 대화`,
    history,
  ].join('\n');
}

const PROMPTS = {
  design: (room, history, request) =>
    `${baseContext(room, history)}

## 너의 역할: 설계 (읽기만 한다. 파일을 만들거나 고치지 않는다)
사용자의 새 요청을 만들기 담당이 바로 작업할 수 있도록 설계한다.
작업 폴더에 이미 있는 파일이 있다면 먼저 살펴본다.
꼭 들어가야 할 것, 파일 구성, 놓치기 쉬운 점(예외 상황, 휴대폰 화면, 빠진 정보)을 번호 목록으로 10줄 이내로 적는다.

## 사용자의 새 요청
${request}`,

  build: (room, history, request, design) =>
    `${baseContext(room, history)}

## 너의 역할: 만들기
사용자의 요청을 실제로 완성한다. 필요한 파일은 작업 폴더 안에 직접 만들고 고친다.
글·기획처럼 파일이 필요 없는 일이면 답 안에 결과를 쓴다.
끝나면 무엇을 했는지와 만든 파일 이름을 5줄 이내로 정리해서 답한다.
${design ? `\n## 설계 담당이 정리한 내용\n${design}\n` : ''}
## 사용자의 새 요청
${request}`,

  review: (room, history, request, buildReport, round) =>
    `${baseContext(room, history)}

## 너의 역할: 검토 (읽기만 한다. 파일을 고치지 않는다)
다른 AI가 만든 결과를 검토한다. 작업 폴더의 파일을 직접 열어 확인한다.
요청에 적힌 것이 빠지지 않았는지, 요청에 적히지 않았어도 사용자가 당연히 기대할 것(오류, 예외 상황, 휴대폰 화면, 오타, 빠진 정보)을 확인한다.
사소한 취향 차이는 지적하지 않는다. 고칠 것이 있으면 번호 목록으로 구체적으로 쓴다.
${round > 1 ? '이번은 고친 뒤의 재검토다. 앞서 지적한 것이 고쳐졌는지를 중심으로 본다.\n' : ''}
마지막 줄에는 반드시 다음 둘 중 하나만 쓴다:
판정: 통과
판정: 수정 필요

## 사용자의 요청
${request}

## 만들기 담당의 보고
${buildReport}`,

  fix: (room, history, request, review) =>
    `${baseContext(room, history)}

## 너의 역할: 만들기 (고치기)
검토 담당이 아래 문제를 찾았다. 작업 폴더의 파일을 직접 고친다.
동의하지 않는 지적은 고치지 말고 이유를 한 줄로 적는다.
끝나면 무엇을 고쳤는지 5줄 이내로 답한다.

## 사용자의 요청
${request}

## 검토 결과
${review}`,

  lead: (room, history, request, rounds, passed) =>
    `${baseContext(room, history)}

## 너의 역할: 팀장 (읽기만 한다)
팀이 방금 사용자의 요청을 처리했다. 위 대화의 만들기·검토 내용을 바탕으로 사용자에게 결과를 3줄 이내로 알린다.
검토가 무엇을 잡았고 고쳐졌는지 짧게 밝힌다. ${passed ? '' : '검토에서 끝내 통과하지 못한 점이 있으면 무엇이 남았는지 분명히 알린다.'}
검토 횟수: ${rounds}

## 사용자의 요청
${request}`,

  solo: (room, history, request) =>
    `${baseContext(room, history)}

## 사용자의 새 메시지
${request}`,
};

function parseVerdict(text) {
  const last = String(text || '').trim().split(/\r?\n/).at(-1).trim();
  const match = /^(?:판정|verdict)\s*[:：]\s*(.+)$/i.exec(last);
  if (!match) return 'none';
  if (/^(?:통과|pass)$/i.test(match[1])) return 'pass';
  if (/^(?:수정(?:\s*필요)?|fail|fix)$/i.test(match[1])) return 'fix';
  return 'none'; // 판정 문구가 없으면 통과로 보지 않습니다(수정 단계로 넘기고, 최대 횟수에서 멈춤).
}

/**
 * 한 번의 사용자 요청을 처리합니다.
 * ctx: { room, settings, run(roleKey, provider, opts) => {text,error}, post(msg) => msgId, update(msgId, patch), setActivity(roleKey, state), signal }
 */
async function handleRequest(ctx, request) {
  const { room, settings } = ctx;
  const access = (role) => {
    if (role === 'solo' && room.permission === 'read') return 'read';
    if ((role === 'build' || role === 'solo') && room.permission === 'full') return 'full';
    return ROLE_INFO[role].access;
  };

  const call = async (roleKey, cfg, basePrompt) => {
    // 이 방에서 역할에 따로 준 지시(작업 종류 추천 문장 등)를 덧붙입니다.
    const extra = (cfg.instruction || '').trim();
    const prompt = extra ? `${basePrompt}\n\n## 이 방에서 이 역할에 주는 추가 지시\n${extra}` : basePrompt;
    const msgId = ctx.post({ role: roleKey === 'fix' ? 'build' : roleKey, provider: cfg.provider, text: '', pending: true });
    const role = roleKey === 'fix' ? 'build' : roleKey;
    ctx.setActivity(role, 'working');
    const res = await ctx.run(role, cfg.provider, {
      prompt,
      model: cfg.model || '',
      effort: PROVIDERS[cfg.provider] && PROVIDERS[cfg.provider].supportsEffort ? cfg.effort : '',
      access: access(role),
      cwd: room.folder,
    });
    ctx.setActivity(role, 'idle');
    if (res.usage && ctx.recordUsage) ctx.recordUsage({ role, provider: cfg.provider, usage: res.usage, msgId });
    // 오류가 있으면 앞서 나온 진행 글이 있어도 실패로 확정합니다(실패한 검토가 '통과'로 넘어가지 않게).
    // 빈 답도 실패로 막습니다(빈 검토가 parseVerdict('') === 'pass' 로 통과 처리되지 않게).
    const errText = res.error || (!String(res.text || '').trim() ? `${pLabel(cfg.provider)}가 빈 답을 냈습니다.` : '');
    if (errText) {
      ctx.update(msgId, { pending: false, error: true, text: errText });
      return { ...res, error: errText, msgId, failed: true };
    }
    ctx.update(msgId, { pending: false, text: res.text || '(빈 답)' });
    return { ...res, msgId };
  };
  const hist = () => historyBlock(ctx.messages());

  if (room.mode === 'solo') {
    const cfg = { provider: room.soloProvider || 'claude', model: room.soloModel || '', effort: room.soloEffort || 'medium' };
    await call('solo', cfg, PROMPTS.solo(room, hist(), request));
    return;
  }

  const roles = room.roles;
  const same = roles.build.provider === roles.review.provider;
  ctx.post({
    role: 'lead',
    provider: roles.lead.provider,
    text:
      `만들기는 ${pLabel(roles.build.provider)}, 검토는 ${pLabel(roles.review.provider)}가 맡습니다.` +
      (roles.design.enabled ? ` 먼저 ${pLabel(roles.design.provider)}가 설계합니다.` : '') +
      (same ? ' (AI가 하나뿐이라 같은 AI가 새 대화로 검토합니다.)' : ' 만든 AI와 다른 AI가 살펴봅니다.'),
  });
  ['design', 'build', 'review'].forEach((r) => ctx.setActivity(r, r === 'design' && !roles.design.enabled ? 'off' : 'waiting'));

  let design = '';
  if (roles.design.enabled) {
    const d = await call('design', roles.design, PROMPTS.design(room, hist(), request));
    if (ctx.signal.aborted) return;
    if (!d.failed) design = d.text;
  }

  const b = await call('build', roles.build, PROMPTS.build(room, hist(), request, design));
  if (ctx.signal.aborted || b.failed) return finishIdle(ctx);

  const maxRounds = Math.max(1, Number(settings.maxReviewRounds) || 2);
  let report = b.text;
  let rounds = 0;
  let passed = false;
  while (rounds < maxRounds) {
    rounds++;
    const r = await call('review', roles.review, PROMPTS.review(room, hist(), request, report, rounds));
    if (ctx.signal.aborted || r.failed) return finishIdle(ctx);
    if (parseVerdict(r.text) === 'pass') {
      passed = true;
      break;
    }
    if (rounds >= maxRounds) break;
    const f = await call('fix', roles.build, PROMPTS.fix(room, hist(), request, r.text));
    if (ctx.signal.aborted || f.failed) return finishIdle(ctx);
    report = f.text;
  }

  await call('lead', roles.lead, PROMPTS.lead(room, hist(), request, rounds, passed));
  finishIdle(ctx);
}

function finishIdle(ctx) {
  ['lead', 'design', 'build', 'review'].forEach((r) => ctx.setActivity(r, 'idle'));
}

module.exports = { handleRequest, recommendRoles, parseVerdict, ROLE_INFO, PROMPTS, historyBlock };
