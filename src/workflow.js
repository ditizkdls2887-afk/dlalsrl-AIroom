// 작성 → 검토 → 수정 반복 흐름.
const { AGENTS, runAgent, estimateTokens } = require('./providers');

const APPROVED = '[[APPROVED]]';
const CHANGES = '[[CHANGES]]';

function makerSystem(hasFolder) {
  return [
    '당신은 AIroom 팀의 "작성자"입니다. 요청받은 결과물을 직접 만들어 냅니다.',
    '결과물은 바로 쓸 수 있을 만큼 완성된 형태로 내놓으세요. 설명은 짧게, 결과물은 빠짐없이.',
    hasFolder
      ? '작업 폴더가 주어졌다면 필요한 파일을 직접 만들거나 고치고, 마지막에 무엇을 바꿨는지 목록으로 정리하세요.'
      : '',
    '사용자가 쓴 언어로 답하세요.',
  ].filter(Boolean).join('\n');
}

function reviewerSystem() {
  return [
    '당신은 AIroom 팀의 "검토자"입니다. 다른 AI가 만든 결과물을 꼼꼼히 검토합니다.',
    '요청을 제대로 채웠는지, 틀린 내용·버그·빠진 부분·더 좋게 할 점이 있는지 살펴보세요.',
    '고칠 점이 있으면 무엇을 어떻게 고칠지 구체적인 목록으로 적으세요. 사소한 취향 차이로 반려하지 마세요.',
    `답의 맨 마지막 줄에는 반드시 ${APPROVED} (그대로 써도 됨) 또는 ${CHANGES} (수정 필요) 중 하나만 쓰세요.`,
    '결과물을 직접 고치지 말고 의견만 주세요. 사용자가 쓴 언어로 답하세요.',
  ].join('\n');
}

function verdictOf(text) {
  const a = text.lastIndexOf(APPROVED);
  const c = text.lastIndexOf(CHANGES);
  if (a === -1 && c === -1) return 'unknown';
  return a > c ? 'approved' : 'changes';
}

/**
 * job: { task, cwd, maker, reviewers[], maxRounds }
 * emit(event): UI로 진행 상황을 보낸다.
 */
async function runJob(job, { settings, getKey, signal, emit }) {
  const { task, cwd, maker, reviewers, maxRounds } = job;
  const hasFolder = Boolean(cwd);
  let draft = '';
  let feedback = '';
  let stepNo = 0;

  const step = async (agentId, role, round, system, prompt) => {
    const id = `s${++stepNo}`;
    emit({ type: 'step-start', id, agentId, role, round, label: AGENTS[agentId].label });
    const started = Date.now();
    let usage = null;
    const mode = settings.agents[agentId].mode;
    try {
      const text = await runAgent({
        agentId, role, settings, getKey, system, prompt, cwd, signal,
        onText: (t) => emit({ type: 'step-text', id, text: t }),
        onUsage: (u) => { usage = u; },
      });
      const verdict = role === 'review' ? verdictOf(text) : undefined;
      emit({ type: 'step-end', id, text, verdict, ms: Date.now() - started, usage: { ...(usage || {}), mode } });
      return { text, verdict };
    } catch (e) {
      const est = { input: estimateTokens(system) + estimateTokens(prompt), output: 0, exact: false, mode };
      emit({ type: 'step-error', id, error: e.message, stopped: Boolean(e.stopped), ms: Date.now() - started, usage: est });
      throw e;
    }
  };

  for (let round = 1; round <= maxRounds; round++) {
    const prompt = round === 1
      ? `# 요청\n${task}${hasFolder ? `\n\n# 작업 폴더\n${cwd}` : ''}`
      : `# 원래 요청\n${task}\n\n# 지난 결과물\n${draft}\n\n# 검토 의견\n${feedback}\n\n` +
        '검토 의견을 반영해 결과물을 고쳐서, 고친 최종 결과물 전체를 다시 내놓으세요. ' +
        '동의하지 않는 의견이 있으면 이유를 짧게 적으세요.';
    const made = await step(maker, 'make', round, makerSystem(hasFolder), prompt);
    draft = made.text;

    const reviews = [];
    for (const r of reviewers) {
      const rp = `# 원래 요청\n${task}${hasFolder ? `\n\n# 작업 폴더(읽기만 하세요)\n${cwd}` : ''}` +
        `\n\n# ${AGENTS[maker].label}가 만든 결과물 (${round}번째)\n${draft}`;
      reviews.push({ agentId: r, ...(await step(r, 'review', round, reviewerSystem(), rp)) });
    }
    const allOk = reviews.every((r) => r.verdict === 'approved');
    if (allOk) {
      emit({ type: 'done', status: 'approved', rounds: round, final: draft });
      return { status: 'approved', rounds: round, final: draft };
    }
    feedback = reviews
      .map((r) => `## ${AGENTS[r.agentId].label}의 의견\n${r.text.replace(APPROVED, '').replace(CHANGES, '').trim()}`)
      .join('\n\n');
  }
  emit({ type: 'done', status: 'max-rounds', rounds: maxRounds, final: draft });
  return { status: 'max-rounds', rounds: maxRounds, final: draft };
}

module.exports = { runJob, verdictOf };
