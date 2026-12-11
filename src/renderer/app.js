/* global airoom */
const $ = (s) => document.querySelector(s);
const COLORS = { claude: 'var(--claude)', codex: 'var(--codex)', gemini: 'var(--gemini)' };
const INITIAL = { claude: 'C', codex: 'X', gemini: 'G' };

let info = null;
let settings = null;
let keyStatus = {};
let cwd = '';
let running = false;
let viewingId = null;
let liveJobId = null;
const stepEls = {};

// ---------- 공통 ----------
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function md(text) {
  // 아주 단순한 마크다운: 코드 블록, 인라인 코드, 제목, 굵게
  const clean = String(text || '').replace(/\[\[(APPROVED|CHANGES)\]\]\s*$/, '').trimEnd();
  const parts = clean.split(/```/);
  return parts.map((p, i) => {
    if (i % 2 === 1) {
      const nl = p.indexOf('\n');
      const body = nl >= 0 ? p.slice(nl + 1) : p;
      return `<pre><code>${esc(body)}</code></pre>`;
    }
    return esc(p)
      .replace(/^### (.*)$/gm, '<h3>$1</h3>')
      .replace(/^## (.*)$/gm, '<h2>$1</h2>')
      .replace(/^# (.*)$/gm, '<h1>$1</h1>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .split(/\n{2,}/).map((b) => (/^<h\d>/.test(b) ? b : `<p>${b}</p>`)).join('');
  }).join('');
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.add('hidden'), 3200);
}
const label = (id) => info.agents[id].label;

// ---------- 팀 구성 ----------
function renderTeam() {
  const ids = Object.keys(info.agents);
  $('#makerChips').innerHTML = ids.map((id) => `
    <button class="chip ${settings.maker === id ? 'on' : ''}" data-id="${id}" style="color:${COLORS[id]}">
      <span class="sw" style="background:${COLORS[id]}"></span><span style="color:var(--text)">${label(id)}</span></button>`).join('');
  $('#reviewerChips').innerHTML = ids.map((id) => `
    <button class="chip ${settings.reviewers.includes(id) && id !== settings.maker ? 'on' : ''}" data-id="${id}" style="color:${COLORS[id]}" ${id === settings.maker ? 'disabled' : ''}>
      <span class="sw" style="background:${COLORS[id]}"></span><span style="color:var(--text)">${label(id)}</span></button>`).join('');
  $('#roundsVal').textContent = settings.maxRounds;
}
$('#makerChips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip'); if (!b || running) return;
  settings.maker = b.dataset.id;
  settings.reviewers = settings.reviewers.filter((r) => r !== settings.maker);
  if (!settings.reviewers.length) settings.reviewers = [Object.keys(info.agents).find((x) => x !== settings.maker)];
  persist(); renderTeam();
});
$('#reviewerChips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip'); if (!b || b.disabled || running) return;
  const id = b.dataset.id;
  settings.reviewers = settings.reviewers.includes(id) ? settings.reviewers.filter((r) => r !== id) : [...settings.reviewers, id];
  persist(); renderTeam();
});
document.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', () => {
  settings.maxRounds = Math.min(8, Math.max(1, settings.maxRounds + Number(b.dataset.r)));
  persist(); renderTeam();
}));
async function persist() { settings = await airoom.saveSettings(settings); }

// ---------- 작업 폴더 ----------
function renderFolder() {
  $('#folderLabel').textContent = cwd ? cwd.split(/[\\/]/).filter(Boolean).pop() : '작업 폴더 없음';
  $('#pickFolder').title = cwd || 'AI가 파일을 직접 만들고 고칠 폴더 (CLI 방식에서 사용)';
  $('#clearFolder').classList.toggle('hidden', !cwd);
}
$('#pickFolder').addEventListener('click', async () => { const p = await airoom.pickFolder(); if (p) { cwd = p; renderFolder(); } });
$('#clearFolder').addEventListener('click', () => { cwd = ''; renderFolder(); });

// ---------- 피드 ----------
function clearFeed() {
  $('#feed').querySelectorAll(':scope > :not(#empty)').forEach((n) => n.remove());
  for (const k of Object.keys(stepEls)) delete stepEls[k];
}
function showEmpty(on) { $('#empty').classList.toggle('hidden', !on); }
function scrollBottom() { const f = $('#feed'); if (f.scrollHeight - f.scrollTop - f.clientHeight < 240) f.scrollTop = f.scrollHeight; }

function addTaskCard(rec) {
  const d = document.createElement('div');
  d.className = 'task-card';
  d.innerHTML = `<div class="t-label">요청 · ${label(rec.maker)}가 만들고 ${rec.reviewers.map(label).join('·')}가 검토</div>
    <div class="t-body">${esc(rec.task)}</div>${rec.cwd ? `<div class="t-folder">📁 ${esc(rec.cwd)}</div>` : ''}`;
  const f = d.querySelector('.t-folder');
  if (f) f.addEventListener('click', () => airoom.openFolder(rec.cwd));
  $('#feed').appendChild(d);
}
let lastRound = 0;
function addStep(s) {
  if (s.round !== lastRound) {
    lastRound = s.round;
    const sep = document.createElement('div');
    sep.className = 'round-sep';
    sep.textContent = `${s.round}번째 라운드`;
    $('#feed').appendChild(sep);
  }
  const el = document.createElement('div');
  el.className = 'step';
  el.style.setProperty('--c', COLORS[s.agentId]);
  el.innerHTML = `
    <div class="step-head">
      <div class="avatar">${INITIAL[s.agentId]}</div>
      <div><div class="step-who">${label(s.agentId)}</div><div class="step-role">${s.role === 'make' ? (s.round > 1 ? '고쳐서 다시 만드는 중' : '만드는 중') : '검토'}</div></div>
      <div class="step-right"><span class="state"><span class="spinner"></span></span></div>
    </div>
    <div class="step-body md"></div>`;
  el.querySelector('.step-head').addEventListener('click', () => el.classList.toggle('collapsed'));
  $('#feed').appendChild(el);
  stepEls[s.id] = { el, buf: s.text || '', role: s.role, round: s.round };
  return stepEls[s.id];
}
function finishStep(id, s) {
  const st = stepEls[id]; if (!st) return;
  const state = st.el.querySelector('.state');
  const roleEl = st.el.querySelector('.step-role');
  if (st.role === 'make') roleEl.textContent = st.round > 1 ? `수정본 (${st.round}차)` : '작성';
  if (s.status === 'error' || s.status === 'stopped') {
    state.innerHTML = `<span class="badge err">${s.status === 'stopped' ? '중지됨' : '오류'}</span>`;
    st.el.querySelector('.step-body').innerHTML += `<div class="step-error">${esc(s.error || '')}</div>`;
    return;
  }
  st.el.querySelector('.step-body').innerHTML = md(s.text);
  const sec = s.ms ? `${Math.round(s.ms / 1000)}초` : '';
  if (st.role === 'review') {
    const v = s.verdict === 'approved' ? '<span class="badge ok">통과</span>'
      : s.verdict === 'changes' ? '<span class="badge chg">수정 요청</span>' : '<span class="badge chg">판정 없음</span>';
    state.innerHTML = `${sec} ${v}`;
  } else state.innerHTML = sec;
  if (st.role === 'make') st.el.classList.add('collapsed');
}
function addFinal(rec) {
  if (!rec.final && rec.status !== 'error' && rec.status !== 'stopped') return;
  const d = document.createElement('div');
  d.className = 'final';
  const title = rec.status === 'approved' ? `✅ 검토 통과 — 최종 결과물 (${rec.rounds}라운드)`
    : rec.status === 'max-rounds' ? `⚠ 최대 반복(${rec.rounds}회)까지 진행 — 마지막 결과물`
    : rec.status === 'stopped' ? '■ 중지됨' : '❌ 오류로 멈춤';
  d.innerHTML = `<div class="final-head"><h3>${title}</h3>${rec.final ? '<button class="btn small copy">복사</button>' : ''}</div>
    <div class="md">${rec.final ? md(rec.final) : `<div class="step-error">${esc(rec.error || '')}</div>`}</div>`;
  const c = d.querySelector('.copy');
  if (c) c.addEventListener('click', () => { navigator.clipboard.writeText(rec.final); toast('복사했어요'); });
  $('#feed').appendChild(d);
  d.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function renderRecord(rec) {
  clearFeed(); showEmpty(false); lastRound = 0;
  addTaskCard(rec);
  for (const s of rec.steps) { addStep(s); finishStep(s.id, s); }
  addFinal(rec);
}

// ---------- 기록 ----------
async function renderHistory() {
  const jobs = await airoom.listJobs();
  const icon = { approved: '✅', 'max-rounds': '⚠', stopped: '■', error: '❌', running: '⏳' };
  $('#history').innerHTML = jobs.map((j) => `
    <li data-id="${j.id}" class="${j.id === viewingId ? 'active' : ''}">
      <span>${icon[j.status] || '•'}</span>
      <div style="flex:1;min-width:0"><div class="h-title">${esc(j.task)}</div>
      <div class="h-meta">${new Date(j.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${label(j.maker)}→${j.reviewers.map(label).join('·')}</div></div>
      <button class="h-del" title="삭제">✕</button>
    </li>`).join('') || '<li class="muted" style="cursor:default">아직 기록이 없어요</li>';
  $('#history').onclick = async (e) => {
    const li = e.target.closest('li[data-id]'); if (!li) return;
    if (e.target.closest('.h-del')) {
      if (!confirm('이 기록을 삭제할까요?')) return;
      await airoom.deleteJob(li.dataset.id);
      if (viewingId === li.dataset.id) newJob();
      return renderHistory();
    }
    if (running) return toast('작업이 끝난 뒤에 볼 수 있어요');
    const rec = (await airoom.listJobs()).find((j) => j.id === li.dataset.id);
    if (rec) { viewingId = rec.id; renderRecord(rec); renderHistory(); }
  };
}
function newJob() {
  if (running) return;
  viewingId = null; clearFeed(); showEmpty(true); $('#task').value = ''; $('#task').focus(); renderHistory();
}
$('#newJob').addEventListener('click', newJob);

// ---------- 실행 ----------
function setRunning(on) {
  running = on;
  $('#start').classList.toggle('hidden', on);
  $('#stop').classList.toggle('hidden', !on);
  $('#task').disabled = on;
}
async function start() {
  if (running) return;
  const task = $('#task').value.trim();
  if (!task) return toast('요청을 적어 주세요');
  const need = [settings.maker, ...settings.reviewers];
  const missing = need.filter((id) => settings.agents[id].mode === 'api' && !keyStatus[id]);
  if (missing.length) { toast(`${missing.map(label).join(', ')}: API 키가 없어요. 설정에서 넣어 주세요.`); return openSettings(); }
  try {
    setRunning(true);
    const r = await airoom.start({ task, cwd, maker: settings.maker, reviewers: settings.reviewers, maxRounds: settings.maxRounds });
    liveJobId = r.id; viewingId = r.id;
  } catch (e) {
    setRunning(false);
    toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
  }
}
$('#start').addEventListener('click', start);
$('#stop').addEventListener('click', () => airoom.stop());
$('#task').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) start(); });

airoom.onEvent((ev) => {
  if (ev.type === 'job-start') { liveJobId = ev.jobId; viewingId = ev.jobId; clearFeed(); showEmpty(false); lastRound = 0; addTaskCard(ev.record); return; }
  if (ev.jobId !== liveJobId) return;
  if (ev.type === 'step-start') { addStep(ev); scrollBottom(); }
  if (ev.type === 'step-text') {
    const st = stepEls[ev.id]; if (!st) return;
    st.buf += ev.text;
    const body = st.el.querySelector('.step-body');
    if (!st.raf) st.raf = requestAnimationFrame(() => { st.raf = null; body.innerHTML = md(st.buf); body.scrollTop = body.scrollHeight; scrollBottom(); });
  }
  if (ev.type === 'step-end') finishStep(ev.id, { text: ev.text, verdict: ev.verdict, ms: ev.ms, status: 'done' });
  if (ev.type === 'step-error') finishStep(ev.id, { error: ev.error, status: ev.stopped ? 'stopped' : 'error' });
  if (ev.type === 'job-saved') {
    setRunning(false);
    addFinal(ev.record);
    $('#task').value = '';
    renderHistory();
  }
});

// ---------- 설정 ----------
function openSettings() {
  const ids = Object.keys(info.agents);
  $('#agentForms').innerHTML = ids.map((id) => {
    const a = settings.agents[id];
    const d = info.defaultCli[id];
    const keyLink = { claude: 'https://platform.claude.com/settings/keys', codex: 'https://platform.openai.com/api-keys', gemini: 'https://aistudio.google.com/apikey' }[id];
    return `
    <div class="agent-form" data-id="${id}" style="--c:${COLORS[id]}">
      <h3><span class="avatar" style="width:24px;height:24px;font-size:12px">${INITIAL[id]}</span>${label(id)}
        <div class="seg"><button data-mode="api" class="${a.mode === 'api' ? 'on' : ''}">API 키</button><button data-mode="cli" class="${a.mode === 'cli' ? 'on' : ''}">CLI</button></div></h3>
      <div class="api-part ${a.mode === 'api' ? '' : 'hidden'}">
        <div class="field"><label>API 키</label><input type="password" class="key" placeholder="${keyStatus[id] ? '저장됨 — 바꾸려면 새 키 입력' : '키를 붙여넣기'}" /></div>
        <div class="small-note">${keyStatus[id] ? '<span class="key-ok">● 키 저장됨</span> · ' : ''}<a href="${keyLink}" target="_blank" style="color:var(--c)">키 발급 페이지</a> · 키는 이 PC에 암호화되어 저장됩니다.</div>
        <div class="field"><label>모델</label><input class="model" value="${esc(a.model)}" placeholder="${info.agents[id].defaultModel}" /></div>
      </div>
      <div class="cli-part ${a.mode === 'cli' ? '' : 'hidden'}">
        <div class="field"><label>만들 때 명령</label><input class="cliMake" value="${esc(a.cliMake)}" placeholder="${esc(d.make)}" /></div>
        <div class="field"><label>검토할 때 명령</label><input class="cliReview" value="${esc(a.cliReview)}" placeholder="${esc(d.review)}" /></div>
        <div class="small-note">비워 두면 회색 기본 명령을 씁니다. 요청 내용은 표준입력으로 전달돼요.</div>
      </div>
    </div>`;
  }).join('');
  $('#agentForms').querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
    const f = b.closest('.agent-form');
    f.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b));
    f.querySelector('.api-part').classList.toggle('hidden', b.dataset.mode !== 'api');
    f.querySelector('.cli-part').classList.toggle('hidden', b.dataset.mode !== 'cli');
  }));
  $('#settings').classList.remove('hidden');
}
$('#openSettings').addEventListener('click', openSettings);
$('#closeSettings').addEventListener('click', () => $('#settings').classList.add('hidden'));
$('#saveSettings').addEventListener('click', async () => {
  for (const f of document.querySelectorAll('.agent-form')) {
    const id = f.dataset.id;
    const a = settings.agents[id];
    a.mode = f.querySelector('.seg .on').dataset.mode;
    a.model = f.querySelector('.model').value.trim() || info.agents[id].defaultModel;
    a.cliMake = f.querySelector('.cliMake').value.trim();
    a.cliReview = f.querySelector('.cliReview').value.trim();
    const k = f.querySelector('.key').value.trim();
    if (k) keyStatus = await airoom.setKey(id, k);
  }
  await persist();
  $('#settings').classList.add('hidden');
  toast('설정을 저장했어요');
});

// ---------- 시작 ----------
(async () => {
  info = await airoom.info();
  settings = await airoom.getSettings();
  keyStatus = await airoom.keyStatus();
  $('#version').textContent = `v${info.version}`;
  renderTeam(); renderFolder(); renderHistory();
  if (!Object.values(keyStatus).some(Boolean) && Object.values(settings.agents).every((a) => a.mode === 'api')) {
    setTimeout(() => { toast('먼저 설정에서 API 키를 넣거나 CLI 방식을 골라 주세요'); openSettings(); }, 400);
  }
})();
