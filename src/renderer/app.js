/* global airoom */
const $ = (s) => document.querySelector(s);
const COLORS = { claude: 'var(--claude)', codex: 'var(--codex)', gemini: 'var(--gemini)' };
const INITIAL = { claude: 'C', codex: 'X', gemini: 'G' };

let info = null;
let settings = null;
let keyStatus = {};
let connStatus = null; // { claude: {installed, loggedIn}, ... }
const connecting = {};
const connLogs = {};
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
  ids.forEach((id) => {
    if (!isReady(id)) document.querySelectorAll(`.chip[data-id="${id}"]`).forEach((c) => { c.insertAdjacentHTML('beforeend', '<span class="off" title="아직 연결 안 됨"></span>'); });
  });
  if (!running && !viewingId) Room.setTeam(settings.maker, settings.reviewers);
}
function isReady(id) {
  const a = settings.agents[id];
  if (a.mode === 'api') return Boolean(keyStatus[id]);
  return !connStatus || Boolean(connStatus[id] && connStatus[id].loggedIn);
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
  stepEls[s.id] = { el, buf: s.text || '', role: s.role, round: s.round, agentId: s.agentId };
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
    if (rec) { viewingId = rec.id; renderRecord(rec); renderHistory(); Room.clearPapers(); Room.setTeam(rec.maker, rec.reviewers); }
  };
}
function newJob() {
  if (running) return;
  viewingId = null; clearFeed(); showEmpty(true); $('#task').value = ''; $('#task').focus(); renderHistory();
  Room.clearPapers(); Room.setTeam(settings.maker, settings.reviewers);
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
  const missing = need.filter((id) => !isReady(id));
  if (missing.length) { toast(`${missing.map(label).join(', ')}: 아직 연결이 안 됐어요. [계정 연결]을 눌러 주세요.`); return openSettings(); }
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
  if (ev.type === 'job-start') {
    liveJobId = ev.jobId; viewingId = ev.jobId; clearFeed(); showEmpty(false); lastRound = 0; addTaskCard(ev.record);
    Room.clearPapers(); Room.setTeam(ev.record.maker, ev.record.reviewers);
    return;
  }
  if (ev.jobId !== liveJobId) return;
  if (ev.type === 'step-start') { addStep(ev); scrollBottom(); Room.stepStart(ev.agentId, ev.role, ev.round); }
  if (ev.type === 'step-text') {
    const st = stepEls[ev.id]; if (!st) return;
    st.buf += ev.text;
    if (!st.roomT) st.roomT = setTimeout(() => { st.roomT = null; Room.stepText(st.agentId, st.buf.slice(-200)); }, 250);
    const body = st.el.querySelector('.step-body');
    if (!st.raf) st.raf = requestAnimationFrame(() => { st.raf = null; body.innerHTML = md(st.buf); body.scrollTop = body.scrollHeight; scrollBottom(); });
  }
  if (ev.type === 'step-end') {
    finishStep(ev.id, { text: ev.text, verdict: ev.verdict, ms: ev.ms, status: 'done' });
    const st = stepEls[ev.id]; if (st) Room.stepEnd(st.agentId, st.role, ev.verdict);
  }
  if (ev.type === 'step-error') {
    finishStep(ev.id, { error: ev.error, status: ev.stopped ? 'stopped' : 'error' });
    const st = stepEls[ev.id]; if (st) Room.stepError(st.agentId, ev.stopped);
  }
  if (ev.type === 'done') Room.done(ev.status);
  if (ev.type === 'job-saved') {
    setRunning(false);
    if (ev.record.status === 'stopped' || ev.record.status === 'error') Room.done(ev.record.status);
    addFinal(ev.record);
    $('#task').value = '';
    renderHistory();
  }
});

// ---------- 설정 · 계정 연결 ----------
function connLine(id) {
  const a = settings.agents[id];
  if (connecting[id]) return '<span class="conn-state wait">연결 진행 중…</span>';
  if (a.mode === 'api') return keyStatus[id] ? '<span class="conn-state ok">● API 키로 사용 중</span>' : '<span class="conn-state no">○ API 키 없음</span>';
  if (!connStatus) return '<span class="conn-state wait">상태 확인 중…</span>';
  const s = connStatus[id] || {};
  if (s.loggedIn) return '<span class="conn-state ok">● 연결됨 — 내 계정으로 사용 중</span>';
  if (s.installed) return '<span class="conn-state no">○ 프로그램은 설치됨 · 로그인 필요</span>';
  return '<span class="conn-state no">○ 연결 안 됨</span>';
}
function openSettings() {
  const ids = Object.keys(info.agents);
  const account = { claude: '클로드 계정 (Pro/Max 구독)', codex: 'ChatGPT 계정 (Plus/Pro 구독)', gemini: '구글 계정 (무료로도 사용 가능)' };
  $('#agentForms').innerHTML = ids.map((id) => {
    const a = settings.agents[id];
    const d = info.defaultCli[id];
    const keyLink = { claude: 'https://platform.claude.com/settings/keys', codex: 'https://platform.openai.com/api-keys', gemini: 'https://aistudio.google.com/apikey' }[id];
    return `
    <div class="agent-form" data-id="${id}" style="--c:${COLORS[id]}">
      <h3><span class="avatar" style="width:24px;height:24px;font-size:12px">${INITIAL[id]}</span>${label(id)}
        <span class="muted" style="font-size:12px;font-weight:400">${account[id]}</span></h3>
      <div class="conn">
        <span class="conn-line">${connLine(id)}</span>
        <div class="spacer"></div>
        <button class="btn small do-connect" ${connecting[id] ? 'disabled' : ''}>${connStatus && connStatus[id] && connStatus[id].loggedIn && a.mode === 'cli' ? '다시 연결' : '계정 연결'}</button>
        <button class="btn ghost small do-recheck">상태 확인</button>
      </div>
      <div class="conn-log ${connLogs[id] ? '' : 'hidden'}">${esc(connLogs[id] || '')}</div>
      <details class="adv">
        <summary>고급 설정 (API 키 · 명령어)</summary>
        <div class="field" style="margin-top:10px"><label>사용 방식</label>
          <div class="seg" style="margin-left:0;justify-self:start"><button data-mode="cli" class="${a.mode === 'cli' ? 'on' : ''}">계정 로그인 (CLI)</button><button data-mode="api" class="${a.mode === 'api' ? 'on' : ''}">API 키</button></div></div>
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
      </details>
    </div>`;
  }).join('');
  $('#agentForms').querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
    const f = b.closest('.agent-form');
    f.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b));
    f.querySelector('.api-part').classList.toggle('hidden', b.dataset.mode !== 'api');
    f.querySelector('.cli-part').classList.toggle('hidden', b.dataset.mode !== 'cli');
  }));
  $('#agentForms').querySelectorAll('.do-connect').forEach((b) => b.addEventListener('click', () => connectAgent(b.closest('.agent-form').dataset.id)));
  $('#agentForms').querySelectorAll('.do-recheck').forEach((b) => b.addEventListener('click', () => refreshConn(true)));
  $('#settings').classList.remove('hidden');
}
function rerenderSettingsKeepingOpen() {
  if ($('#settings').classList.contains('hidden')) return;
  const open = [...document.querySelectorAll('details.adv')].map((d) => d.open);
  openSettings();
  document.querySelectorAll('details.adv').forEach((d, i) => { d.open = open[i]; });
}
async function refreshConn(show) {
  if (show) { connStatus = null; rerenderSettingsKeepingOpen(); }
  connStatus = await airoom.connectStatus();
  settings = await airoom.getSettings();
  renderTeam();
  rerenderSettingsKeepingOpen();
}
async function connectAgent(id) {
  connecting[id] = true;
  connLogs[id] = '';
  rerenderSettingsKeepingOpen();
  try {
    const s = await airoom.connect(id);
    connStatus = { ...(connStatus || {}), [id]: s };
    settings = await airoom.getSettings();
    toast(s.loggedIn ? `${label(id)} 연결 완료!` : `${label(id)}: 로그인이 확인되지 않았어요. 다시 시도해 주세요.`);
  } catch (e) {
    connLogs[id] += `\n오류: ${String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`;
  } finally {
    connecting[id] = false;
    renderTeam();
    rerenderSettingsKeepingOpen();
  }
}
airoom.onConnectLog(({ id, line }) => {
  connLogs[id] = `${connLogs[id] ? `${connLogs[id]}\n` : ''}${line}`.split('\n').slice(-60).join('\n');
  const box = document.querySelector(`.agent-form[data-id="${id}"] .conn-log`);
  if (box) { box.classList.remove('hidden'); box.textContent = connLogs[id]; box.scrollTop = box.scrollHeight; }
});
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
  renderTeam();
  $('#settings').classList.add('hidden');
  toast('설정을 저장했어요');
});

// ---------- 작업실 보기 ----------
function applyRoomVisibility() {
  $('#roomWrap').classList.toggle('hidden-room', !settings.showRoom);
  $('#roomToggle').textContent = settings.showRoom ? '작업실 숨기기' : '작업실 보기';
}
$('#roomToggle').addEventListener('click', () => { settings.showRoom = !settings.showRoom; applyRoomVisibility(); persist(); });


// ---------- 사용량 ----------
const DAY = 24 * 3600 * 1000;
let usageRange = 'today';
let usageData = null;
function fmtTok(n) {
  n = Math.round(n || 0);
  if (n < 1000) return `${n}`;
  if (n < 10000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}천`;
  if (n < 1e8) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}만`;
  return `${(n / 1e8).toFixed(1)}억`;
}
function fmtDur(ms) {
  const m = Math.round(ms / 60000);
  if (ms < 60000) return `${Math.round(ms / 1000)}초`;
  if (m < 60) return `${m}분`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분`;
}
function fmtUntil(t) {
  const ms = t - Date.now();
  if (ms <= 0) return '곧';
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}분 뒤`;
  if (m < 60 * 24) return `${Math.floor(m / 60)}시간 ${m % 60}분 뒤`;
  return `${Math.round(m / 60 / 24)}일 뒤`;
}
function fmtAgo(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  if (m < 60 * 24) return `${Math.floor(m / 60)}시간 전`;
  return `${Math.round(m / 60 / 24)}일 전`;
}
const startOfDay = (t = Date.now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
function sumBy(records, from) {
  const out = {};
  for (const id of Object.keys(info.agents)) out[id] = { calls: 0, ms: 0, input: 0, output: 0, est: false };
  for (const r of records) {
    if (r.t < from || !out[r.agentId]) continue;
    const o = out[r.agentId];
    o.calls++; o.ms += r.ms; o.input += r.input; o.output += r.output;
    if (!r.exact) o.est = true;
  }
  return out;
}
// 막대가 0에서부터 채워지게: 먼저 0으로 그린 뒤 다음 프레임에 목표 너비 적용
function animateFills(root) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    root.querySelectorAll('[data-w]').forEach((el, i) => { el.style.transitionDelay = `${Math.min(i, 12) * 60}ms`; el.style.width = `${el.dataset.w}%`; });
  }));
}
function limitColor(id, pct) { return pct >= 90 ? 'var(--bad)' : pct >= 70 ? 'var(--warn)' : COLORS[id]; }

async function renderMiniUsage(liveAgent) {
  const records = await airoom.getLocalUsage();
  const today = sumBy(records, startOfDay());
  const ids = Object.keys(info.agents);
  const max = Math.max(1, ...ids.map((id) => today[id].input + today[id].output));
  const box = $('#miniBars');
  if (!box.children.length) {
    box.innerHTML = ids.map((id) => `
      <div class="mini-row" data-id="${id}"><span>${label(id)}</span>
        <div class="track"><div class="fill" style="background:${COLORS[id]}"></div></div><span class="num">0</span></div>`).join('');
  }
  requestAnimationFrame(() => ids.forEach((id) => {
    const row = box.querySelector(`[data-id="${id}"]`);
    const tot = today[id].input + today[id].output;
    row.querySelector('.fill').style.width = `${Math.max((tot / max) * 100, id === liveAgent ? 8 : 0)}%`;
    row.querySelector('.fill').classList.toggle('live', id === liveAgent);
    row.querySelector('.num').textContent = (today[id].est && tot ? '≈' : '') + fmtTok(tot);
    row.title = `오늘 ${today[id].calls}회 · ${fmtDur(today[id].ms)} · 약 ${fmtTok(tot)} 토큰`;
  }));
}

function renderLimits() {
  const L = usageData.limits;
  $('#limitCards').innerHTML = Object.keys(info.agents).map((id) => {
    const head = (tag) => `<h4><span class="avatar" style="width:20px;height:20px;font-size:11px;border-radius:6px">${INITIAL[id]}</span>${label(id)} ${tag}</h4>`;
    if (settings.agents[id].mode === 'api') {
      return `<div class="limit-card" style="--c:${COLORS[id]}">${head('')}<div class="empty-note">API 키 방식이라 구독 한도가 없어요. 쓴 만큼 요금이 나갑니다.</div></div>`;
    }
    const l = L[id] || {};
    if (!l.available) return `<div class="limit-card" style="--c:${COLORS[id]}">${head('')}<div class="empty-note">${esc(l.reason || '아직 정보가 없어요.')}</div></div>`;
    const bar = (title, pct, right, sub) => `
      <div class="lim-row"><div class="lim-top"><span>${title}</span><b>${right}</b></div>
        <div class="track"><div class="fill" data-w="${pct}" style="background:${limitColor(id, pct)}"></div></div>
        ${sub ? `<div class="lim-sub">${sub}</div>` : ''}</div>`;
    if (id === 'codex') {
      const name = (m) => (m === 300 ? '5시간 한도' : m >= 10000 && m <= 10100 ? '주간 한도' : m % 1440 === 0 ? `${m / 1440}일 한도` : `${Math.round(m / 60)}시간 한도`);
      return `<div class="limit-card" style="--c:${COLORS[id]}">${head('<span class="tag exact">실제 값</span>')}
        ${l.windows.map((w) => bar(name(w.minutes), w.percent, `${Math.round(w.percent)}%`, w.resetsAt ? `${fmtUntil(w.resetsAt)} 초기화` : '')).join('')}
        <div class="lim-sub">마지막 기록: ${fmtAgo(l.updatedAt)}</div></div>`;
    }
    if (id === 'claude') {
      const pct = l.percent == null ? 0 : l.percent;
      return `<div class="limit-card" style="--c:${COLORS[id]}">${head('<span class="tag est">추정</span>')}
        ${bar('최근 5시간', pct, l.percent == null ? fmtTok(l.current) : `${pct}%`,
          `${fmtTok(l.current)} 토큰${l.peak ? ` · 평소 최대(${fmtTok(l.peak)}) 대비` : ''}${l.resetsAt ? ` · ${fmtUntil(l.resetsAt)} 새로 시작` : ''}`)}
        <div class="lim-sub">최근 7일 합계 ${fmtTok(l.week)} 토큰 (AIroom 밖에서 쓴 클로드 코드 포함)</div></div>`;
    }
    return `<div class="limit-card" style="--c:${COLORS[id]}">${head('<span class="tag est">추정</span>')}
      ${bar('오늘 요청', l.percent, `${l.calls} / ${l.limit.toLocaleString()}회`, '무료 계정 하루 한도 기준 (AIroom에서 보낸 요청만 셈)')}</div>`;
  }).join('');
  animateFills($('#limitCards'));
}

function renderLocalUsage() {
  const recs = usageData.records;
  const from = usageRange === 'today' ? startOfDay() : startOfDay() - (Number(usageRange) - 1) * DAY;
  const sums = sumBy(recs, from);
  const ids = Object.keys(info.agents);
  const max = Math.max(1, ...ids.map((id) => sums[id].input + sums[id].output));
  $('#agentBars').innerHTML = ids.map((id) => {
    const s = sums[id];
    const tot = s.input + s.output;
    return `<div class="agent-row"><div class="who"><i style="background:${COLORS[id]}"></i>${label(id)}</div>
      <div><div class="stack" title="보낸 양 ${fmtTok(s.input)} · 받은 양 ${fmtTok(s.output)}">
        <div class="seg-in" data-w="${(s.input / max) * 100}" style="background:${COLORS[id]};opacity:.45"></div>
        <div class="seg-out" data-w="${(s.output / max) * 100}" style="background:${COLORS[id]}"></div></div>
      <div class="meta">${s.calls ? `${s.calls}회 사용 · 작업 시간 ${fmtDur(s.ms)} · ${s.est ? '약 ' : ''}${fmtTok(tot)} 토큰` : '사용 기록 없음'}</div></div></div>`;
  }).join('');
  // 최근 7일
  const days = Array.from({ length: 7 }, (_, i) => startOfDay() - (6 - i) * DAY);
  const per = days.map((d) => sumBy(recs.filter((r) => r.t < d + DAY), d));
  const dmax = Math.max(1, ...per.map((p) => ids.reduce((a, id) => a + p[id].input + p[id].output, 0)));
  const wd = ['일', '월', '화', '수', '목', '금', '토'];
  $('#dayBars').innerHTML = days.map((d, i) => {
    const p = per[i];
    const tot = ids.reduce((a, id) => a + p[id].input + p[id].output, 0);
    const dt = new Date(d);
    return `<div class="day-row ${i === 6 ? 'today' : ''}"><span class="d">${dt.getMonth() + 1}/${dt.getDate()} (${wd[dt.getDay()]})</span>
      <div class="stack" title="${ids.map((id) => `${label(id)} ${fmtTok(p[id].input + p[id].output)}`).join(' · ')}">
        ${ids.map((id) => `<div class="seg-out" data-w="${((p[id].input + p[id].output) / dmax) * 100}" style="background:${COLORS[id]}"></div>`).join('')}</div>
      <span class="num">${tot ? fmtTok(tot) : '-'}</span></div>`;
  }).join('');
  animateFills($('#agentBars'));
  animateFills($('#dayBars'));
}

async function openUsage() {
  $('#usage').classList.remove('hidden');
  $('#limitCards').innerHTML = Object.keys(info.agents).map((id) => `<div class="limit-card" style="--c:${COLORS[id]}"><div class="empty-note">불러오는 중…</div></div>`).join('');
  usageData = await airoom.getUsage();
  renderLimits();
  renderLocalUsage();
}
$('#miniUsage').addEventListener('click', openUsage);
$('#closeUsage').addEventListener('click', () => $('#usage').classList.add('hidden'));
$('#refreshUsage').addEventListener('click', openUsage);
$('#rangeSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  usageRange = b.dataset.range;
  $('#rangeSeg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  if (usageData) renderLocalUsage();
});
let liveUsageAgent = null;
airoom.onEvent((ev) => {
  if (ev.type === 'step-start') { liveUsageAgent = ev.agentId; renderMiniUsage(liveUsageAgent); }
  if (ev.type === 'usage-changed') {
    renderMiniUsage(null);
    if (!$('#usage').classList.contains('hidden')) airoom.getUsage().then((d) => { usageData = d; renderLimits(); renderLocalUsage(); });
  }
  if (ev.type === 'job-saved') renderMiniUsage(null);
});

// ---------- 시작 ----------
(async () => {
  info = await airoom.info();
  settings = await airoom.getSettings();
  keyStatus = await airoom.keyStatus();
  $('#version').textContent = `v${info.version}`;
  Room.init($('#room'), Object.fromEntries(Object.keys(info.agents).map((id) => [id, label(id)])));
  applyRoomVisibility();
  renderTeam(); renderFolder(); renderHistory(); renderMiniUsage(null);
  await refreshConn(false);
  const anyReady = Object.keys(info.agents).some((id) => isReady(id));
  if (!anyReady) setTimeout(() => { toast('먼저 쓰고 싶은 AI의 [계정 연결]을 눌러 주세요'); openSettings(); }, 300);
})();
