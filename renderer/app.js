/* global icon, renderMarkdown, escapeHtml */
// window.api 는 preload 가 넣어 줍니다 (전역 이름 api)
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => escapeHtml(s == null ? '' : s);

const ROLES = [
  { key: 'lead', label: '팀장', icon: 'flag' },
  { key: 'design', label: '설계', icon: 'layout' },
  { key: 'build', label: '만들기', icon: 'hammer' },
  { key: 'review', label: '검토', icon: 'search' },
];
const ROLE_LABEL = { lead: '팀장', design: '설계', build: '만들기', review: '검토', solo: '1:1', system: '알림' };
const ROLE_ICON = { lead: 'flag', design: 'layout', build: 'hammer', review: 'search', solo: 'chat', system: 'shield' };
const EFFORTS = [['low', '낮음'], ['medium', '중간'], ['high', '높음']];
const TIERS = [['light', '가벼운 모델', '짧은 일·사용량 적음'], ['normal', '보통 모델', ''], ['strong', '좋은 모델', '어려운 일']];
// 모델 칸: 기본 / 가벼운 / 보통 / 좋은. 지원 안 하는 AI는 그렇다고 보여 줍니다.
function modelSelect(provider, value, attrs) {
  const info = S.info[provider] || {};
  const v = value || '';
  if (!info.tiers) {
    return `<select class="select" ${attrs} disabled title="${pName(provider)}는 모델 고르기를 지원하지 않습니다"><option value="${esc(v)}">기본 모델만 (고르기 없음)</option></select>`;
  }
  const hint = (t) => (info.tiers[t] && info.tiers[t].model ? info.tiers[t].model : info.tiers[t] && info.tiers[t].effort ? '추론 ' + (EFFORTS.find((e) => e[0] === info.tiers[t].effort) || [, ''])[1] : '');
  const opts = [['', '기본 모델']].concat(TIERS.map(([t, l]) => [`tier:${t}`, `${l} (${hint(t)})`]));
  const named = (info.models || []).map((x) => [x.id, x.label]);
  if (v && !opts.some((o) => o[0] === v) && !named.some((o) => o[0] === v)) opts.push([v, v]);
  const o = ([k, l]) => `<option value="${esc(k)}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`;
  const group = named.length ? `<optgroup label="모델 직접 고르기 (추론 수준 함께 적용)">${named.map(o).join('')}</optgroup>` : '';
  return `<select class="select" ${attrs}>${opts.map(o).join('')}${group}</select>`;
}
function modelLabel(provider, value) {
  const v = value || '';
  if (!v) return '기본 모델';
  if (v.startsWith('tier:')) {
    if (!(S.info[provider] || {}).tiers) return '기본 모델';
    const t = TIERS.find((x) => 'tier:' + x[0] === v);
    const ti = t && S.info[provider].tiers[t[0]];
    const e = ti && ti.effort ? ` (추론 ${(EFFORTS.find((x) => x[0] === ti.effort) || [, ''])[1]})` : '';
    return t ? t[1] + e : '기본 모델';
  }
  const named = ((S.info[provider] || {}).models || []).find((x) => x.id === v);
  return named ? named.label : v;
}
// AI를 바꿀 때: 다른 AI 전용 모델(예: 코덱스의 gpt-6.3-astra)이 남아 있으면 기본 모델로 돌립니다.
function modelForProvider(provider, value) {
  const v = value || '';
  if (!v || v.startsWith('tier:')) return v;
  if (((S.info[provider] || {}).models || []).some((x) => x.id === v)) return v;
  if (provider === 'codex') return ''; // 코덱스는 목록에 있는 지정 모델만
  const foreign = Object.keys(S.info).some((id) => id !== provider && (S.info[id].models || []).some((x) => x.id === v));
  return foreign || (provider !== 'codex' && /^gpt-/i.test(v)) ? '' : v;
}

const S = {
  rooms: [],
  settings: {},
  providers: {},
  info: {},
  running: new Set(),
  activity: {},
  currentId: null,
  view: 'chat',
  sideCollapsed: false,
  panelCollapsed: false,
  aiOpen: true,
  officeOpen: true,
  rolesOpen: true,
  editingTitle: false,
  confirm: null, // { roomId, kind }
  liveLine: {},
  version: '',
};

const pName = (id) => (S.info[id] && S.info[id].label) || id || '';
const cur = () => S.rooms.find((r) => r.id === S.currentId);
const installed = (id) => S.providers[id] && S.providers[id].installed;

function toast(msg, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), ms);
}

function applyTheme() {
  document.documentElement.dataset.theme = S.settings.theme === 'dark' ? 'dark' : 'light';
  document.documentElement.style.setProperty('--fs', (S.settings.fontSize || 15) + 'px');
}

/* ---------------- sidebar ---------------- */
function renderSidebar() {
  const el = $('#sidebar');
  const scroll = $('.rooms', el)?.scrollTop || 0;
  el.classList.toggle('collapsed', S.sideCollapsed);
  const rooms = S.rooms
    .map((r) => {
      const last = [...r.messages].reverse().find((m) => m.text && m.role !== 'user') || r.messages[r.messages.length - 1];
      const prev = last ? last.text.replace(/\s+/g, ' ').slice(0, 60) : r.mode === 'solo' ? `${pName(r.soloProvider)}와 1:1` : '새 팀 방';
      return `<div class="room-item ${r.id === S.currentId ? 'on' : ''}" data-act="open-room" data-id="${r.id}">
        <div class="rname">${esc(r.name)} ${S.running.has(r.id) ? '<span class="running-dot"></span>' : ''}</div>
        <div class="rprev">${esc(prev)}</div></div>`;
    })
    .join('');
  const ai = Object.keys(S.info)
    .map((id) => {
      const p = S.providers[id];
      const a = S.auth[id];
      const st = a && a.status === 'running' ? (a.kind === 'install' ? '설치 중…' : '로그인 중…')
        : !p ? '찾는 중…' : !p.installed ? '설치 안 됨' : p.loggedIn === false ? '<span class="status-warn">로그인 필요</span>' : `<span class="ok-text">연결됨</span> ${esc(p.version)}`;
      const ready = p && p.installed && p.loggedIn !== false && !(a && a.status === 'running');
      const u = S.usage && S.usage.byProvider[id];
      const rows = limitRows(id);
      const known = rows.filter((r) => r.item && typeof r.item.usedPercent === 'number');
      const top = ready && known.length ? Math.max(...known.map((r) => r.item.usedPercent)) : null;
      let sub = st;
      if (ready) {
        const lines = rows.map((r) => `${r.label} ${r.item ? (typeof r.item.usedPercent === 'number' ? fmtPct(r.item.usedPercent) : esc(limitStatus(r.item.status))) + (r.item.resetsAt ? ` · ${fmtReset(r.item.resetsAt)}` : '') : '<span class="muted">못 읽음</span>'}`);
        lines.push(`오늘 ${fmtTok(u ? u.today.input + u.today.output : 0)} 토큰`);
        sub = lines.join('<br>');
      }
      return `<div class="ai-row" data-act="usage" title="사용량 자세히"><div class="t"><span class="dot ${id}"></span>${pName(id)}${top != null ? ` <span class="pct">${fmtPct(top)}</span>` : ''}</div><div class="s">${sub}</div></div>`;
    })
    .join('');
  el.innerHTML = `
    <div class="side-head">
      <button class="iconbtn" data-act="toggle-side" title="사이드바">${icon('sidebar', 20)}</button>
      <div class="brand hide-collapsed">AIroom</div>
      <button class="iconbtn hide-collapsed" data-act="settings" title="설정">${icon('gear', 20)}</button>
      <button class="iconbtn hide-collapsed" data-act="help" title="도움말">${icon('help', 20)}</button>
    </div>
    <div class="version hide-collapsed">v${esc(S.version)} <button class="iconbtn" style="width:24px;height:24px" data-act="check-update" title="업데이트 확인">${icon('refresh', 15)}</button><span class="upd-text">${updateText()}</span></div>
    ${S.update && S.update.status === 'ready' ? `<div class="update-card hide-collapsed"><div><b>새 버전 v${esc(S.update.version)}</b>을 받아 두었습니다.</div><button class="btn dark block" data-act="install-update">${icon('refresh', 16)} 다시 시작하면 업데이트</button><small>지금 누르지 않아도 앱을 끌 때 설치됩니다.</small></div>` : ''}
    <div class="side-new hide-collapsed"><button class="btn block" data-act="new-room">${icon('plus', 16)} 새 방</button></div>
    <div class="rooms hide-collapsed">${rooms}</div>
    <div class="side-divider hide-collapsed"><button data-act="toggle-ai">${icon(S.aiOpen ? 'chevDown' : 'chevUp', 16)}</button></div>
    ${S.aiOpen ? `<div class="myai hide-collapsed"><div class="myai-head"><span>내 AI</span><span style="display:flex;gap:6px"><button class="btn small" data-act="usage">사용량</button>${refreshButton(true)}<button class="btn small" data-act="ai-manage">${icon('plug', 15)} 관리</button></span></div>${ai}</div>` : ''}
  `;
  if (scroll && $('.rooms', el)) $('.rooms', el).scrollTop = scroll;
}

function updateText() {
  const u = S.update || {};
  if (u.status === 'checking') return '업데이트 확인 중…';
  if (u.status === 'downloading') return `새 버전 받는 중 ${u.percent || 0}%`;
  if (u.status === 'latest') return '최신 버전';
  if (u.status === 'error') return '업데이트 확인 실패';
  return '';
}

function fmtTok(n) {
  n = n || 0;
  if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, '') + '억';
  if (n >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, '') + '만';
  return n.toLocaleString('ko-KR');
}
const fmtPct = (v) => `${Math.round(v)}%`;
function fmtUsd(v) {
  return v < 0.01 ? '$0.01 미만' : '$' + v.toFixed(2);
}
function fmtReset(ms) {
  const d = ms - Date.now();
  if (d <= 0) return '초기화됨';
  if (d < 60000) return '1분 이내 초기화';
  const h = Math.floor(d / 3600000);
  const m = Math.floor((d % 3600000) / 60000);
  if (h >= 24) return `${Math.floor(h / 24)}일 ${h % 24}시간 후 초기화`;
  if (h > 0) return `${h}시간 ${m}분 후 초기화`;
  return `${m}분 후 초기화`;
}
function fmtAgo(ms) {
  const d = Date.now() - ms;
  if (d < 60000) return '방금';
  if (d < 3600000) return `${Math.floor(d / 60000)}분 전`;
  if (d < 86400000) return `${Math.floor(d / 3600000)}시간 전`;
  return `${Math.floor(d / 86400000)}일 전`;
}
function limitStatus(st) {
  return { allowed: '여유 있음', allowed_warning: '한도 가까움', rejected: '한도 도달' }[st] || st || '';
}
function activeLimits(lim) {
  if (!Array.isArray(lim?.items)) return [];
  return lim.items.filter(x => typeof x?.label === 'string' && x.label.trim() &&
    (x.resetsAt == null || (Number.isFinite(x.resetsAt) && x.resetsAt > Date.now())) &&
    (x.usedPercent == null ? typeof x.status === 'string' && x.status :
      Number.isFinite(x.usedPercent) && x.usedPercent >= 0 && x.usedPercent <= 100));
}

function limitBase(x) {
  const l = x.base || x.label || '';
  if (l.startsWith('5시간')) return '5시간';
  if (l.startsWith('주간')) return '주간';
  return null;
}
function limitRows(id) {
  const u = S.usage && S.usage.byProvider[id];
  const items = activeLimits(u?.limits);
  return ['5시간', '주간'].map((label) => {
    // 모델별 주간 수치를 전체 주간 수치로 표시하지 않습니다.
    const same = items.filter(x => limitBase(x) === label && (id !== 'claude' || !x.model));
    const item = same.sort((a, b) => (b.usedPercent ?? -1) - (a.usedPercent ?? -1))[0] || null;
    return { label, item };
  });
}

function usageLine(u) {
  const parts = [`입력 ${fmtTok(u.input)}`, `출력 ${fmtTok(u.output)}`];
  if (u.cached) parts.push(`캐시 ${fmtTok(u.cached)}`);
  let t = parts.join(' · ') + ' 토큰';
  if (typeof u.costUsd === 'number') t += ` · API 환산 ${fmtUsd(u.costUsd)}`;
  return t;
}

/* ---------------- main ---------------- */
function renderMain() {
  const el = $('#main');
  const room = cur();
  if (!room) {
    el.innerHTML = `<div class="empty">방이 없습니다.<br><button class="btn dark" data-act="new-room">${icon('plus', 16)} 새 방</button></div>`;
    return;
  }
  const running = S.running.has(room.id);
  const title = S.editingTitle
    ? `<input class="title-input" id="title-input" value="${esc(room.name)}">`
    : `<h1>${esc(room.name)}</h1>`;
  el.innerHTML = `
    <div class="main-head">
      ${title}
      <button class="iconbtn boxed" data-act="${S.editingTitle ? 'save-title' : 'edit-title'}" title="이름 바꾸기">${icon('pencil', 17)}</button>
      <div class="spacer"></div>
      ${room.sample ? '' : `<div class="seg">
        <button class="${S.view === 'chat' ? 'on' : ''}" data-act="view" data-v="chat">${icon('chat', 16)} 대화</button>
        <button class="${S.view === 'log' ? 'on' : ''}" data-act="view" data-v="log">${icon('terminal', 16)} 터미널</button>
        <button class="${S.view === 'split' ? 'on' : ''}" data-act="view" data-v="split">${icon('split', 16)} 분할</button>
      </div>
      <button class="btn" data-act="open-folder">${icon('folder', 16)} 폴더</button>`}
      <button class="btn" data-act="delete-room">${icon('trash', 16)} 삭제</button>
    </div>
    <div class="content ${S.view === 'split' && !room.sample ? 'split' : ''}">
      ${S.view !== 'log' || room.sample ? '<div class="messages" id="messages"></div>' : ''}
      ${(S.view === 'log' || S.view === 'split') && !room.sample ? '<div class="logview" id="logview"></div>' : ''}
    </div>
    ${room.sample
      ? `<div class="composer-wrap"><button class="btn dark" data-act="new-room" style="height:48px;padding:0 20px">${icon('plus', 18)} 새 방</button></div>`
      : `<div class="composer-wrap"><div class="composer">
          <textarea id="input" rows="2" placeholder="메시지"></textarea>
          <div class="composer-row">
            <div class="hint" id="hint"></div>
            <button class="sendbtn ${running ? 'stop' : ''}" id="sendbtn" data-act="${running ? 'stop' : 'send'}" title="${running ? '중지' : '보내기 (Enter)'}">${icon(running ? 'stop' : 'send', 20)}</button>
          </div></div></div>`}
  `;
  if (S.editingTitle) {
    const ti = $('#title-input');
    ti.focus();
    ti.select();
    ti.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveTitle();
      if (e.key === 'Escape') { S.editingTitle = false; renderMain(); }
    });
  }
  const input = $('#input');
  if (input) {
    input.value = S.drafts?.[room.id] || '';
    input.addEventListener('input', () => {
      S.drafts = S.drafts || {};
      S.drafts[room.id] = input.value;
      input.style.height = 'auto';
      input.style.height = Math.min(220, input.scrollHeight) + 'px';
      updateComposer();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendMessage();
      }
    });
  }
  renderMessages();
  renderLogs();
  updateComposer();
}

function updateComposer() {
  const room = cur();
  const btn = $('#sendbtn');
  if (!room || !btn) return;
  const running = S.running.has(room.id);
  btn.classList.toggle('stop', running);
  btn.dataset.act = running ? 'stop' : 'send';
  btn.innerHTML = icon(running ? 'stop' : 'send', 20);
  btn.disabled = !running && !($('#input').value || '').trim();
  const hint = $('#hint');
  if (running) hint.textContent = '일하는 중입니다. 사각형 버튼으로 멈출 수 있습니다.';
  else if (room.mode === 'solo') hint.textContent = `${pName(room.soloProvider)}와 1:1 · Enter 보내기, Shift+Enter 줄바꿈`;
  else hint.textContent = `만들기 ${pName(room.roles.build.provider)} · 검토 ${pName(room.roles.review.provider)} · Enter 보내기`;
}

function renderMessages() {
  const box = $('#messages');
  const room = cur();
  if (!box || !room) return;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  if (!room.messages.length) {
    box.innerHTML = `<div class="empty">${room.mode === 'solo'
      ? `${pName(room.soloProvider)}에게 하고 싶은 말을 적어 보세요.`
      : '할 일을 메신저처럼 적어 보세요.<br>팀장이 만들기와 검토를 나눠 맡깁니다.'}<br><span style="font-size:13px">AI가 만든 파일은 이 방의 폴더에 남습니다.</span></div>`;
    return;
  }
  box.innerHTML = room.messages
    .map((m) => {
      if (m.role === 'user') return `<div class="msg user"><div class="bubble">${renderMarkdown(m.text)}</div></div>`;
      const body = m.pending
        ? `<span class="typing"><i></i><i></i><i></i></span>`
        : renderMarkdown(m.text);
      const live = m.pending && S.liveLine[room.id] ? `<div class="live">${esc(S.liveLine[room.id])}</div>` : '';
      const who = m.role === 'system' ? '<b>AIroom</b>' : `<span class="dot ${m.provider}"></span><b>${pName(m.provider)}</b>`;
      return `<div class="msg">
        <div class="msg-meta">${who}<span class="role">${icon(ROLE_ICON[m.role] || 'chat', 15)} ${ROLE_LABEL[m.role] || ''}</span></div>
        <div class="bubble ${m.error ? 'error' : ''}">${body}</div>${live}${m.usage && !m.pending ? `<div class="msg-usage">${usageLine(m.usage)}</div>` : ''}</div>`;
    })
    .join('');
  if (atBottom || S.forceScroll) box.scrollTop = box.scrollHeight;
  S.forceScroll = false;
}

function fmtTime(ts) {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}

function renderLogs() {
  const box = $('#logview');
  const room = cur();
  if (!box || !room) return;
  const logs = room.logs || [];
  box.innerHTML = logs.length
    ? logs.map((l) => `<div class="logline"><span class="lt">${fmtTime(l.ts)}</span>${esc(l.line)}</div>`).join('')
    : '<div class="empty">AI가 일하면 실행 기록이 여기에 보입니다.</div>';
  box.scrollTop = box.scrollHeight;
}

function appendLog(roomId, entry) {
  const room = S.rooms.find((r) => r.id === roomId);
  if (!room) return;
  room.logs = room.logs || [];
  room.logs.push(entry);
  if (room.logs.length > 1500) room.logs.shift();
  const line = entry.line.replace(/^\[[^\]]+\]\s*/, '');
  if (!line.startsWith('$ ')) S.liveLine[roomId] = line;
  if (roomId !== S.currentId) return;
  const box = $('#logview');
  if (box) {
    if (box.querySelector('.empty')) box.innerHTML = '';
    const div = document.createElement('div');
    div.className = 'logline';
    div.innerHTML = `<span class="lt">${fmtTime(entry.ts)}</span>${esc(entry.line)}`;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    box.appendChild(div);
    if (atBottom) box.scrollTop = box.scrollHeight;
  }
  const live = document.querySelector('.msg .live');
  if (live) live.textContent = S.liveLine[roomId];
  else if (document.querySelector('.typing')) renderMessages();
}

/* ---------------- right panel ---------------- */
const MINIROOM_SLOTS = {
  lead: { x: 24, y: 86, flip: true, z: 3 },
  design: { x: 40, y: 58.5, flip: false, z: 1 },
  build: { x: 61, y: 58.5, flip: true, z: 2 },
  review: { x: 78, y: 86.5, flip: true, z: 4 },
  solo: { x: 50, y: 84, flip: false, z: 3, solo: true },
};
const STATE_LABEL = { working: '일하는 중', waiting: '기다리는 중', idle: '쉬는 중', off: '쓰지 않음' };
const WORKING_LABEL = { lead: '정리중…', design: '설계중…', build: '작업중…', review: '검토중…', solo: '작업중…' };

function officeSvg(room) {
  const act = S.activity[room.id] || {};
  const running = S.running.has(room.id);
  const desks = room.mode === 'solo'
    ? [{ key: 'solo', provider: room.soloProvider, off: false }]
    : ROLES.map((r) => ({
        key: r.key,
        provider: room.roles[r.key].provider,
        off: r.key === 'design' && !room.roles.design.enabled,
      }));
  const chars = desks
    .map((d) => {
      const slot = MINIROOM_SLOTS[d.key] || MINIROOM_SLOTS.solo;
      const st = d.off ? 'off' : act[d.key] || (running ? 'waiting' : 'idle');
      const prov = ['claude', 'codex', 'gemini'].includes(d.provider) ? d.provider : 'claude';
      const roleLabel = ROLE_LABEL[d.key] || '';
      const tip = `${roleLabel} · ${pName(d.provider)} (${STATE_LABEL[st] || ''})`;
      const bubText = st === 'working' ? `<span class="mr-bub-text">${WORKING_LABEL[d.key] || '작업중…'}</span>` : '';
      return `<div class="mr-char ${st} ${slot.solo ? 'is-solo' : ''}" data-prov="${prov}" style="left:${slot.x}%;top:${slot.y}%;z-index:${st === 'working' ? 10 : slot.z}" title="${esc(tip)}">
        <div class="mr-bub ${prov} ${st === 'working' ? 'working' : ''}">
          ${icon(ROLE_ICON[d.key] || 'chat', 12)}
          ${bubText}
          <span class="mr-dot ${st}"></span>
        </div>
        <div class="mr-sprite-wrap">
          <img class="mr-sprite ${slot.flip ? 'flip' : ''}" src="assets/office/minimi-${prov}.png" alt="${esc(pName(d.provider))}" draggable="false">
        </div>
        <div class="mr-tag"><span class="dot ${prov}"></span>${esc(pName(d.provider))}</div>
      </div>`;
    })
    .join('');
  return `<div class="miniroom" role="img" aria-label="오피스">
    <img class="mr-bg mr-bg-light" src="assets/office/room-light.png" alt="" draggable="false">
    <img class="mr-bg mr-bg-dark" src="assets/office/room-dark.png" alt="" draggable="false">
    ${chars}
  </div>`;
}

function renderPanel() {
  const el = $('#panel');
  el.classList.toggle('collapsed', S.panelCollapsed);
  const room = cur();
  if (S.panelCollapsed || !room) {
    el.innerHTML = `<button class="iconbtn" data-act="toggle-panel" title="오피스 열기">${icon('panel', 20)}</button>`;
    return;
  }
  const act = S.activity[room.id] || {};
  const running = S.running.has(room.id);
  const stateOf = (k) => (k === 'design' && !room.roles.design.enabled ? 'off' : act[k] || (running ? 'waiting' : 'idle'));
  const solo = room.mode === 'solo';
  const readOnly = solo && room.permission === 'read';
  const canEdit = !readOnly && room.permission !== 'full';
  const roleRows = solo
    ? `<div class="role-row"><div class="rt">${icon('chat', 20)} 1:1<span class="spacer"></span><span class="state ${running ? 'working' : ''}"></span></div>
        <div class="rs"><span class="dot ${room.soloProvider}"></span><b>${pName(room.soloProvider)}</b> ${esc(modelLabel(room.soloProvider, room.soloModel))}</div></div>`
    : ROLES.map((r) => {
        const cfg = room.roles[r.key];
        const off = r.key === 'design' && !cfg.enabled;
        const eff = S.info[cfg.provider] && S.info[cfg.provider].supportsEffort && !String(cfg.model || '').startsWith('tier:') ? ` (${(EFFORTS.find((e) => e[0] === cfg.effort) || [, ''])[1]})` : '';
        return `<div class="role-row ${off ? 'off' : ''}"><div class="rt">${icon(r.icon, 20)} ${r.label}<span class="spacer"></span><span class="state ${stateOf(r.key)}"></span></div>
          <div class="rs">${off ? '쓰지 않음' : `<span class="dot ${cfg.provider}"></span><b>${pName(cfg.provider)}</b> ${esc(modelLabel(cfg.provider, cfg.model))}${eff}`}</div></div>`;
      }).join('');

  const confirm = S.confirm && S.confirm.roomId === room.id
    ? `<div class="card"><h3>${icon('terminal', 18)} 명령 실행을 허용할까요?</h3>
        <p>이 방의 만들기 담당이 승인 없이 이 컴퓨터에서 명령(설치, 실행, 삭제 등)을 실행할 수 있게 됩니다. 제한 없이 실행되므로 믿을 수 있는 일에만 켜세요.</p>
        <div class="cmd">${esc(room.folder)}</div>
        <button class="btn dark block" data-act="confirm-full">허용</button>
        <div class="row"><button class="btn" data-act="confirm-cancel">나중에</button></div></div>`
    : '';

  el.innerHTML = `
    <div class="sec-head" data-act="toggle-office">${icon(S.officeOpen ? 'chevUp' : 'chevDown', 18)} 오피스<span class="spacer"></span>
      <button class="iconbtn" data-act="toggle-panel" title="닫기">${icon('panel', 20)}</button></div>
    ${S.officeOpen ? `<div class="office">${officeSvg(room)}</div>` : ''}
    <div class="sec-head"><span data-act="toggle-roles" style="display:flex;align-items:center;gap:6px">${icon(S.rolesOpen ? 'chevUp' : 'chevDown', 18)} 역할</span><span class="spacer"></span>
      ${room.sample ? '' : `<button class="btn small" data-act="edit-roles">바꾸기</button>`}</div>
    ${S.rolesOpen ? roleRows : ''}
    ${confirm}
    ${room.sample ? '' : `<div class="panel-sep"></div>
    <div class="sec-head" style="font-size:16px">${icon('shield', 18)} 권한</div>
    <div class="perm">
      ${solo ? `<label class="${readOnly ? 'on' : ''}" data-act="perm-read"><input name="permission" type="radio" ${readOnly ? 'checked' : ''}><div>읽기 전용<small>파일을 수정하지 않고 답합니다.</small></div></label>` : ''}
      <label class="${canEdit ? 'on' : ''}" data-act="perm-edit"><input name="permission" type="radio" ${canEdit ? 'checked' : ''}><div>폴더 안 파일만 수정<small>${solo ? '이 방의 작업 폴더에서 파일을 수정합니다.' : '설계·검토·팀장은 읽기만 합니다. 명령 실행은 막힙니다.'}</small></div></label>
      <label class="${room.permission === 'full' ? 'on' : ''}" data-act="perm-full"><input name="permission" type="radio" ${room.permission === 'full' ? 'checked' : ''}><div>명령 실행까지 허용<small>설치·실행이 필요한 일. 승인 카드를 거칩니다.</small></div></label>
    </div>
    <div class="panel-sep"></div>
    <div class="info-line">${icon('folder', 14)} ${esc(room.folder)}</div>`}
  `;
}

function renderStatus() {
  const n = S.confirm ? 1 : 0;
  const runningCount = S.running.size;
  $('#statusbar').innerHTML = `${n ? `<span><span class="warn-dot"></span>확인 대기 ${n}</span>` : ''}${runningCount ? `<span><span class="running-dot" style="display:inline-block;margin-right:6px"></span>일하는 방 ${runningCount}</span>` : ''}`;
}

function renderAll() {
  renderSidebar();
  renderMain();
  renderPanel();
  renderStatus();
}

/* ---------------- actions ---------------- */
async function sendMessage() {
  const room = cur();
  const input = $('#input');
  if (!room || !input || S.running.has(room.id)) return;
  const text = input.value.trim();
  if (!text) return;
  const needed = room.mode === 'solo' ? [room.soloProvider] : ['lead', 'build', 'review', ...(room.roles.design.enabled ? ['design'] : [])].map((k) => room.roles[k].provider);
  const missing = [...new Set(needed)].filter((p) => S.providers[p] && !S.providers[p].installed);
  if (missing.length) {
    toast(`${missing.map(pName).join(', ')}가 연결되지 않았습니다. 내 AI → 관리에서 설치하거나 역할을 바꾸세요.`, 5000);
    return;
  }
  input.value = '';
  S.drafts[room.id] = '';
  input.style.height = 'auto';
  S.forceScroll = true;
  S.running.add(room.id);
  updateComposer();
  await api.send(room.id, text);
}

async function saveTitle() {
  const room = cur();
  const v = ($('#title-input').value || '').trim();
  S.editingTitle = false;
  if (room && v && v !== room.name) await api.updateRoom(room.id, { name: v });
  renderMain();
  renderSidebar();
}

function openModal(html, onMount) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="overlay" data-act="overlay">${html}</div>`;
  if (onMount) onMount(root.firstElementChild);
}
function closeModal() {
  $('#modal-root').innerHTML = '';
}

function newRoomModal() {
  const avail = Object.keys(S.info).filter(installed);
  const solo0 = avail[0] || 'claude';
  const st = { mode: 'team', solo: solo0, folder: '', preset: '', reco: null };
  const draw = (m) => {
    m.innerHTML = `<div class="modal" data-stop style="width:780px">
      <div class="modal-head"><h2>새 방</h2><button class="iconbtn boxed" data-act="close">${icon('x', 18)}</button></div>
      <div class="field"><label>주제</label><input class="input" id="nr-name" placeholder="예: 가게 소개 페이지" value="${esc($('#nr-name')?.value || '')}"></div>
      <div class="field"><label>방식</label><div class="choice">
        <label class="${st.mode === 'team' ? 'on' : ''}" data-act="nr-mode" data-v="team">${icon('person', 17)} 팀 (만들기 + 다른 AI 검토)</label>
        <label class="${st.mode === 'solo' ? 'on' : ''}" data-act="nr-mode" data-v="solo">${icon('chat', 17)} 1:1 (AI 하나와 대화)</label></div>
        ${st.mode === 'team' ? `<div class="field" style="margin:16px 0 0"><label>작업 종류 <span class="muted" style="font-weight:400">고르면 AI 조합과 역할별 지시가 채워집니다</span></label>
          <div class="presets"><label class="${!st.preset ? 'on' : ''}" data-act="nr-preset" data-v=""><b>직접 정하기</b><small>기본 추천</small></label>${(S.presets || []).map((p) => `<label class="${st.preset === p.key ? 'on' : ''}" data-act="nr-preset" data-v="${p.key}"><b>${esc(p.label)}</b><small>${esc(p.desc)}</small></label>`).join('')}</div>
          ${st.reco ? `<div class="reco">${['design', 'build', 'review'].filter((k) => k !== 'design' || st.reco.design.enabled).map((k) => `<span>${ROLE_LABEL[k]} <span class="dot ${st.reco[k].provider}"></span> ${pName(st.reco[k].provider)}</span>`).join(' · ')}
            ${st.reco.build.instruction ? `<div class="reco-ins"><b>만들기 지시</b> ${esc(st.reco.build.instruction)}</div><div class="reco-ins"><b>검토 지시</b> ${esc(st.reco.review.instruction)}</div>` : ''}</div>` : ''}</div>` : ''}
        ${st.mode === 'team' ? `<small>${avail.length >= 2 ? '연결된 AI에 맞춰 역할을 추천합니다. 방을 만든 뒤 오른쪽 <b>역할 → 바꾸기</b>에서 바꿀 수 있습니다.' : 'AI가 하나뿐이면 같은 AI가 새 대화로 검토합니다. 다른 AI가 검토하게 하려면 내 AI에서 하나 더 연결하세요.'}</small>` : ''}
      </div>
      ${st.mode === 'solo' ? `<div class="field"><label>대화할 AI</label><div class="choice">${Object.keys(S.info).map((id) => `<label class="${st.solo === id ? 'on' : ''}" data-act="nr-solo" data-v="${id}"><span class="dot ${id}"></span>${pName(id)}${installed(id) ? '' : ' <span class="status-no">(미연결)</span>'}</label>`).join('')}</div></div>` : ''}
      <div class="field"><label>폴더</label>
        <div style="display:flex;gap:8px"><input class="input" id="nr-folder" readonly value="${esc(st.folder || '자동으로 만들기 (문서\\AIroom 아래)')}"><button class="btn" data-act="nr-pick">고르기</button></div>
        <small>AI가 만든 파일은 이 폴더에 남습니다. 비밀번호나 개인정보가 든 파일은 두지 마세요.</small></div>
      <div class="modal-foot"><div class="right"><button class="btn" data-act="close">취소</button><button class="btn dark" data-act="nr-create">만들기</button></div></div>
    </div>`;
    setTimeout(() => $('#nr-name') && $('#nr-name').focus(), 0);
  };
  openModal('', async (overlay) => {
    st.reco = await api.recommend();
    draw(overlay);
    overlay.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const a = t.dataset.act;
      if (a === 'nr-mode') { st.mode = t.dataset.v; draw(overlay); }
      if (a === 'nr-preset') {
        st.preset = t.dataset.v;
        st.reco = await api.recommend(st.preset || undefined);
        draw(overlay);
      }
      if (a === 'nr-solo') { st.solo = t.dataset.v; draw(overlay); }
      if (a === 'nr-pick') {
        const f = await api.pickFolder();
        if (f) { st.folder = f; $('#nr-folder').value = f; }
      }
      if (a === 'nr-create') {
        const name = ($('#nr-name').value || '').trim() || (st.mode === 'solo' ? `${pName(st.solo)}와 대화` : '새 방');
        try {
          const room = await api.createRoom({ name, mode: st.mode, soloProvider: st.solo, folder: st.folder, preset: st.mode === 'team' ? st.preset : '' });
          S.rooms.unshift(room);
          S.currentId = room.id;
          S.view = 'chat';
          closeModal();
          renderAll();
          setTimeout(() => $('#input') && $('#input').focus(), 0);
        } catch (err) {
          toast('방을 만들지 못했습니다: ' + err.message);
        }
      }
    });
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.id === 'nr-name') overlay.querySelector('[data-act="nr-create"]').click();
    });
  });
}

function rolesModal() {
  const room = cur();
  if (!room) return;
  if (room.mode === 'solo') return soloModal();
  const st = JSON.parse(JSON.stringify(room.roles));
  st.__preset = room.preset || '';
  const ids = Object.keys(S.info);
  const draw = (m) => {
    const head = ids.map((id) => `<th class="prov"><span class="dot ${id}"></span> ${pName(id)}${installed(id) ? '' : '<div style="font-size:12px;color:var(--sub);font-weight:400">미연결</div>'}</th>`).join('');
    const rows = ROLES.map((r) => {
      const cfg = st[r.key];
      const off = r.key === 'design' && !cfg.enabled;
      const radios = ids.map((id) => `<td><span class="radio ${id} ${cfg.provider === id ? 'on' : ''} ${off ? 'disabled' : ''}" data-act="rm-pick" data-role="${r.key}" data-v="${id}"></span></td>`).join('');
      const sup = S.info[cfg.provider] && S.info[cfg.provider].supportsEffort;
      const tierEff = cfg.provider === 'codex' && String(cfg.model || '').startsWith('tier:');
      return `<tr style="${off ? 'opacity:.5' : ''}">
        <td class="rname"><span>${icon(r.icon, 19)} ${r.label}</span>${r.key === 'design' ? `<label class="switch"><input type="checkbox" data-act="rm-design" ${cfg.enabled ? 'checked' : ''}> 쓰기</label>` : ''}</td>
        ${radios}
        <td><select class="select" data-role="${r.key}" data-field="effort" ${sup && !off && !tierEff ? '' : 'disabled'} style="width:100px">${EFFORTS.map(([v, l]) => `<option value="${v}" ${cfg.effort === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
        <td>${modelSelect(cfg.provider, cfg.model, `data-role="${r.key}" data-field="model" ${off ? 'disabled' : ''} style="width:220px"`)}</td>
      </tr>`;
    }).join('');
    const sameWarn = st.build.provider === st.review.provider ? `<div class="info-line" style="margin-top:12px">만들기와 검토가 같은 AI입니다. 다른 AI가 검토해야 놓친 것을 잘 잡습니다.</div>` : '';
    m.innerHTML = `<div class="modal wide" data-stop>
      <div class="modal-head"><h2>역할</h2><button class="iconbtn boxed" data-act="close">${icon('x', 18)}</button></div>
      <div class="field" style="display:flex;align-items:center;gap:10px"><label style="margin:0">작업 종류</label>
        <select class="select" id="rm-preset" style="width:240px"><option value="">직접 정하기</option>${(S.presets || []).map((p) => `<option value="${p.key}" ${st.__preset === p.key ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select>
        <span class="muted">바꾸면 AI 조합과 역할별 지시가 그 종류의 추천으로 채워집니다.</span></div>
      <table class="roles"><tr><th></th>${head}<th>추론 수준</th><th>모델</th></tr>${rows}</table>
      <div class="usec" style="margin-top:18px">역할별 지시 <span class="muted" style="font-weight:400">AI에게 매번 덧붙여 보내는 문장입니다. 비워 둬도 됩니다.</span></div>
      <div class="ins-grid">${ROLES.map((r) => `<label>${icon(r.icon, 16)} ${r.label}</label><textarea class="input ins" data-role="${r.key}" data-field="instruction" rows="2" placeholder="예: 휴대폰 화면도 꼭 확인하세요">${esc(st[r.key].instruction || '')}</textarea>`).join('')}</div>
      ${sameWarn}
      <div class="info-line" style="margin-top:8px">짧은 일은 가벼운 모델, 어려운 일은 좋은 모델로 두면 사용량을 아낄 수 있습니다. 클로드는 하이쿠·소넷·오퍼스로, 코덱스는 추론 수준(낮음·중간·높음)으로 바뀝니다. 코덱스는 GPT-6.3 아스트라 같은 모델을 직접 고를 수도 있습니다(Codex CLI 0.177.1 이상·지원 플랜 필요). 제미나이는 기본 모델만 씁니다. 기본 모델은 각 AI가 정한 모델입니다.</div>
      <div class="modal-foot"><button class="btn" data-act="rm-reco">추천으로</button>
        <div class="right"><button class="btn" data-act="close">취소</button><button class="btn dark" data-act="rm-save">저장</button></div></div>
    </div>`;
  };
  const collect = (m) => {
    m.querySelectorAll('[data-field]').forEach((el) => { st[el.dataset.role][el.dataset.field] = el.value; });
  };
  const changePreset = async (m, key) => {
    collect(m);
    const reco = await api.recommend(key || undefined);
    for (const k of ['lead', 'design', 'build', 'review']) st[k] = { ...st[k], ...reco[k] };
    st.__preset = key;
    draw(m);
  };
  openModal('', (overlay) => {
    draw(overlay);
    overlay.addEventListener('change', (e) => {
      if (e.target.id === 'rm-preset') changePreset(overlay, e.target.value);
      if (e.target.dataset && e.target.dataset.field === 'model') { collect(overlay); draw(overlay); }
    });
    overlay.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const a = t.dataset.act;
      if (a === 'rm-pick' && !t.classList.contains('disabled')) {
        collect(overlay);
        st[t.dataset.role].provider = t.dataset.v;
        st[t.dataset.role].model = modelForProvider(t.dataset.v, st[t.dataset.role].model);
        draw(overlay);
      }
      if (a === 'rm-design') { collect(overlay); st.design.enabled = t.checked; draw(overlay); }
      if (a === 'rm-reco') { await changePreset(overlay, st.__preset); }
      if (a === 'rm-save') {
        collect(overlay);
        const preset = st.__preset;
        delete st.__preset;
        await api.updateRoom(room.id, { roles: st, preset });
        closeModal();
      }
    });
  });
}

function soloModal() {
  const room = cur();
  const st = { p: room.soloProvider, model: room.soloModel || '', effort: room.soloEffort || 'medium' };
  const draw = (m) => {
    m.innerHTML = `<div class="modal" data-stop>
      <div class="modal-head"><h2>1:1 AI</h2><button class="iconbtn boxed" data-act="close">${icon('x', 18)}</button></div>
      <div class="field"><label>AI</label><div class="choice">${Object.keys(S.info).map((id) => `<label class="${st.p === id ? 'on' : ''}" data-act="so-p" data-v="${id}"><span class="dot ${id}"></span>${pName(id)}</label>`).join('')}</div></div>
      <div class="field"><label>모델</label>${modelSelect(st.p, st.model, 'id="so-model"')}<small style="color:var(--sub)">짧은 일은 가벼운 모델, 어려운 일은 좋은 모델로 두면 사용량을 아낄 수 있습니다.</small></div>
      ${S.info[st.p] && S.info[st.p].supportsEffort ? `<div class="field"><label>추론 수준</label><select class="select" id="so-effort" ${String(st.model).startsWith('tier:') ? 'disabled' : ''}>${EFFORTS.map(([v, l]) => `<option value="${v}" ${st.effort === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>` : ''}
      <div class="modal-foot"><button class="btn" data-act="so-team">팀으로 키우기</button><div class="right"><button class="btn" data-act="close">취소</button><button class="btn dark" data-act="so-save">저장</button></div></div></div>`;
  };
  openModal('', (overlay) => {
    draw(overlay);
    overlay.addEventListener('change', (e) => {
      if (e.target.id === 'so-model') { st.model = e.target.value; if ($('#so-effort')) st.effort = $('#so-effort').value; draw(overlay); }
    });
    overlay.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const a = t.dataset.act;
      const grab = () => { st.model = $('#so-model').disabled && !(S.info[st.p] || {}).tiers ? st.model : $('#so-model').value.trim(); if ($('#so-effort')) st.effort = $('#so-effort').value; };
      if (a === 'so-p') { grab(); st.p = t.dataset.v; st.model = modelForProvider(st.p, st.model); draw(overlay); }
      if (a === 'so-save') { grab(); await api.updateRoom(room.id, { soloProvider: st.p, soloModel: st.model, soloEffort: st.effort }); closeModal(); }
      if (a === 'so-team') { await api.updateRoom(room.id, { mode: 'team' }); closeModal(); toast('팀 방이 되었습니다. 역할을 확인하세요.'); }
    });
  });
}

function aiStatusHtml(id) {
  const p = S.providers[id];
  const a = S.auth[id];
  if (a && a.status === 'running') return `<span class="status-run"><span class="spin"></span>${a.kind === 'install' ? '설치 중…' : '로그인 중…'}</span>`;
  if (!p) return '<span class="status-no">찾는 중…</span>';
  if (!p.installed) return '<span class="status-no">설치 안 됨</span>';
  if (p.loggedIn === false) return '<span class="status-warn">로그인 필요</span>';
  if (p.loggedIn == null) return '<span class="status-no">로그인 미확인</span>';
  return '<span class="status-ok">연결됨</span>';
}

function aiModal() {
  const draw = (m) => {
    // 그리기 전에 입력 중인 코드를 보관합니다.
    m.querySelectorAll('[data-code-for]').forEach((el) => { S.codeDraft[el.dataset.codeFor] = el.value; });
    const rows = Object.keys(S.info).map((id) => {
      const p = S.providers[id];
      const a = S.auth[id];
      const running = a && a.status === 'running';
      let btns = '';
      if (running) btns = `<button class="btn" data-act="ai-cancel" data-v="${id}">취소</button>`;
      else if (p && p.installed) btns = `<button class="btn ${p.loggedIn === false ? 'dark' : ''}" data-act="ai-login" data-v="${id}">${p.loggedIn ? '다시 로그인' : '로그인'}</button>`;
      else if (p) btns = `<button class="btn dark" data-act="ai-install" data-v="${id}">${S.info[id].npmPackage ? '설치' : '설치 페이지 열기'}</button>`;
      let detail = '';
      if (running && a.kind === 'install') {
        detail = `<div class="ai-auth">공식 프로그램(${esc(S.info[id].npmPackage)})을 설치하고 있습니다. 몇 분 걸릴 수 있습니다.</div>`;
      } else if (running) {
        const showCode = a.needsCode || (a.url && id === 'claude');
        detail = `<div class="ai-auth">
          <div>${a.message ? esc(a.message) : a.url ? '열린 브라우저에서 구독 중인 계정으로 로그인하세요.' : '로그인 페이지를 여는 중…'}</div>
          ${a.url ? `<a href="#" data-act="ai-url" data-v="${id}">브라우저가 안 열렸나요? 로그인 페이지 열기</a>` : ''}
          ${showCode ? `<div class="code-row"><input class="input" data-code-for="${id}" placeholder="브라우저에 코드가 보이면 여기에 붙여넣기" value="${esc(S.codeDraft[id] || '')}"><button class="btn dark" data-act="ai-code" data-v="${id}">보내기</button></div>` : ''}
        </div>`;
      } else if (a && a.status === 'error') {
        detail = `<div class="ai-auth err-text">${esc(a.message || '실패했습니다.')}</div>`;
      }
      return `<div class="ai-block"><div class="ai-item"><div class="name"><span class="dot ${id}"></span>${pName(id)} <span class="ver">${S.info[id].engine ? esc(S.info[id].engine) + ' ' : ''}${esc(p && p.version ? p.version : '')}</span></div>${aiStatusHtml(id)}${btns}</div>${detail}</div>`;
    }).join('');
    m.innerHTML = `<div class="modal" data-stop style="width:620px">
      <div class="modal-head"><h2>AI 연결</h2><button class="iconbtn boxed" data-act="close">${icon('x', 18)}</button></div>
      <div class="ai-list">${rows}</div>
      <div class="info-line" style="margin-top:14px;line-height:1.7">
        · <b>설치</b>: 공식 프로그램을 뒤에서 설치합니다 (Node.js 필요, 없으면 받는 페이지가 열립니다).<br>
        · <b>로그인</b>: 브라우저가 열리면 구독 중인 계정으로 로그인하세요. 코덱스는 ChatGPT 계정을 씁니다. 제미나이는 내 AI에서 <b>사용량 새로고침</b>을 누르거나 작업을 마치면 연결을 확인합니다.</div>
      <div class="modal-foot"><div class="right"><button class="btn" data-act="ai-detect">${icon('refresh', 16)} 다시 찾기</button></div></div></div>`;
  };
  openModal('', (overlay) => {
    draw(overlay);
    S.redrawAi = () => draw(overlay);
    const sendCode = async (id) => {
      const el = overlay.querySelector(`[data-code-for="${id}"]`);
      const v = el && el.value.trim();
      if (!v) return;
      S.codeDraft[id] = '';
      await api.loginInput(id, v);
    };
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.dataset && e.target.dataset.codeFor) sendCode(e.target.dataset.codeFor);
    });
    overlay.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const a = t.dataset.act;
      const id = t.dataset.v;
      if (a === 'ai-detect') {
        S.providers = {};
        draw(overlay);
        S.providers = await api.detect();
        draw(overlay);
        renderSidebar();
      }
      if (a === 'ai-install') {
        S.auth[id] = { id, kind: 'install', status: 'running' };
        draw(overlay);
        const r = await api.install(id);
        if (!r.ok) {
          S.auth[id] = { id, status: 'error', message: r.reason === 'url' ? '열린 공식 페이지에서 Antigravity를 설치한 뒤 다시 찾기를 누르세요.' : 'Node.js가 필요합니다. 열린 페이지에서 받아 설치한 뒤 앱을 다시 켜세요.' };
          draw(overlay);
        }
      }
      if (a === 'ai-login') {
        S.auth[id] = { id, kind: 'login', status: 'running' };
        draw(overlay);
        await api.login(id);
      }
      if (a === 'ai-cancel') await api.cancelAuth(id);
      if (a === 'ai-code') sendCode(id);
      if (a === 'ai-url') {
        e.preventDefault();
        if (S.auth[id] && S.auth[id].url) api.openUrl(S.auth[id].url);
      }
    });
  });
}

const USAGE_LIMITS_NOTE = {
  claude: '작업 중 받은 한도와 현재 계정의 저장값을 표시합니다. 주간 한도가 비어 있으면 새로고침을 누르세요. 토큰은 모든 계정의 합계이며 비용은 API 기준 추정치입니다.',
  codex: '한도 %는 코덱스가 이 컴퓨터에 남긴 실행 기록의 마지막 값입니다(앱 밖에서 쓴 것 포함). 비용 정보는 주지 않습니다.',
  gemini: '마지막 조회에 나온 한도만 표시합니다. 앱 밖에서 계정을 바꿨다면 새로고침을 눌러 주세요.',
};

function refreshButton(compact = false) {
  const text = S.usageBusy ? '갱신 중…' : '새로고침';
  return `<button class="btn small usage-refresh" data-act="usage-refresh" title="사용량 새로고침 · 클로드와 제미나이에 한도 조회" aria-label="사용량 새로고침" aria-busy="${!!S.usageBusy}">${icon('refresh', 15)}${compact ? '' : text}</button>`;
}

function redrawUsage() {
  renderSidebar();
  if (S.redrawUsage && $('#modal-root .ucards')) S.redrawUsage();
}

let resetTimer;
function showUsage(u) {
  S.usage = u;
  clearTimeout(resetTimer);
  const now = Date.now();
  const times = Object.values(u.byProvider).flatMap(p => activeLimits(p.limits).map(x => x.resetsAt));
  const next = Math.min(...times.filter(t => t > now));
  if (Number.isFinite(next)) {
    resetTimer = setTimeout(() => {
      showUsage(S.usage);
      if (Date.now() >= next) refreshUsage('reset');
    }, Math.min(next - now + 25, 2147483647));
  }
  redrawUsage();
}

let usageRequest = 0;
async function refreshUsage(reason) {
  // 계정 전환 중에도 다시 누를 수 있습니다. 같은 계정의 중복 요청은 메인에서 합칩니다.
  const manual = reason === 'manual';
  const request = manual ? ++usageRequest : null;
  if (manual) {
    S.usageBusy = true;
    redrawUsage();
  }
  try {
    const u = manual ? await api.refreshUsage('manual') : await api.getUsage(reason);
    showUsage(u);
  } catch {
    toast('사용량을 갱신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  } finally {
    if (request === usageRequest) {
      S.usageBusy = false;
      redrawUsage();
    }
  }
}

function usageModal() {
  const draw = (m) => {
    const scroll = $('.modal', m)?.scrollTop || 0;
    const U = S.usage || { byProvider: {}, rooms: [], recent: [] };
    const cards = Object.keys(S.info).map((id) => {
      const u = U.byProvider[id] || { today: {}, week: {}, all: {} };
      const lim = u.limits;
      const limItem = (label, x) => `<div class="lim"><span>${esc(label)}</span>${!x
          ? '<div class="bar"></div><b class="muted">못 읽음</b>'
          : typeof x.usedPercent === 'number'
            ? `<div class="bar"><i style="width:${Math.min(100, x.usedPercent)}%"></i></div><b>${fmtPct(x.usedPercent)}</b>`
            : `<div class="bar"></div><b>${esc(limitStatus(x.status))}</b>`}<small>${x && x.model ? esc(x.model) + ' · ' : ''}${x && x.resetsAt ? fmtReset(x.resetsAt) : x ? '초기화 시간 못 읽음' : ''}${x?.at ? ' · ' + fmtAgo(x.at) + ' 기준' : ''}</small></div>`;
      const items = activeLimits(lim);
      const fixed = ['5시간', '주간'].map((b) => {
        const same = items.filter(x => limitBase(x) === b);
        if (id !== 'claude') return same.length ? same.map(x => limItem(b, x)).join('') : limItem(b, null);
        return limItem(b, same.find(x => !x.model)) + same.filter(x => x.model).map(x => limItem(b, x)).join('');
      }).join('');
      const extra = items.filter(x => !limitBase(x)).map(x => limItem(x.label, x)).join('');
      const limHtml = fixed + extra + (u.unavailable ? '<small class="status-warn">최신 한도를 확인하지 못했습니다. 표시된 값은 해당 계정의 마지막 기록입니다.</small>' : '')
        + (items.some(x => !x.at) && lim?.at ? `<small class="muted">${fmtAgo(lim.at)} 기준</small>` : '');
      const row = (label, t) => `<tr><td>${label}</td><td>${fmtTok(t.input || 0)}</td><td>${fmtTok(t.output || 0)}</td><td>${fmtTok(t.cached || 0)}</td><td>${t.runs || 0}</td>${id === 'claude' ? `<td>${t.hasCost ? fmtUsd(t.costUsd) : '-'}</td>` : ''}</tr>`;
      return `<div class="ucard"><div class="uhead"><span class="dot ${id}"></span>${pName(id)}</div>
        <div class="usec">구독 한도</div>${limHtml}
        <div class="usec">이 앱에서 쓴 토큰</div>
        <div class="usage-table"><table class="utab"><tr><th></th><th>입력</th><th>출력</th><th>캐시</th><th>작업</th>${id === 'claude' ? '<th>API 환산</th>' : ''}</tr>
        ${row('오늘', u.today)}${row('7일', u.week)}${row('전체', u.all)}</table></div>
        <div class="unote">${USAGE_LIMITS_NOTE[id]}</div></div>`;
    }).join('');
    const rooms = U.rooms.length
      ? `<table class="utab wide"><tr><th>방</th>${Object.keys(S.info).map((id) => `<th><span class="dot ${id}"></span> ${pName(id)}</th>`).join('')}</tr>
        ${U.rooms.map((r) => `<tr><td>${esc(r.roomName)}</td>${Object.keys(S.info).map((id) => { const b = r.byProvider[id]; return `<td>${b ? `${fmtTok(b.input + b.output)} 토큰 · ${b.runs}회${b.hasCost ? ` · ${fmtUsd(b.costUsd)}` : ''}` : '-'}</td>`; }).join('')}</tr>`).join('')}</table>`
      : '<div class="muted">아직 기록이 없습니다.</div>';
    const recent = U.recent.length
      ? `<table class="utab wide"><tr><th>때</th><th>방</th><th>AI</th><th>역할</th><th>입력</th><th>출력</th><th>시간</th></tr>
        ${U.recent.map((r) => `<tr><td>${fmtAgo(r.ts)}</td><td>${esc(r.roomName)}</td><td><span class="dot ${r.provider}"></span> ${pName(r.provider)}</td><td>${ROLE_LABEL[r.role] || r.role}</td><td>${fmtTok(r.input)}</td><td>${fmtTok(r.output)}</td><td>${Math.round((r.durationMs || 0) / 1000)}초</td></tr>`).join('')}</table>`
      : '<div class="muted">아직 기록이 없습니다.</div>';
    m.innerHTML = `<div class="modal wide usage-modal" data-stop>
      <div class="modal-head"><h2>사용량</h2>${refreshButton()}<button class="iconbtn boxed" data-act="close">${icon('x', 18)}</button></div>
      <div class="ucards">${cards}</div>
      <h3 class="uh3">방별</h3><div class="usage-table">${rooms}</div>
      <h3 class="uh3">최근 작업</h3><div class="usage-table">${recent}</div>
      <div class="unote" style="margin-top:16px">90초마다 이 컴퓨터의 기록만 읽습니다. 새로고침을 누를 때만 클로드와 제미나이에 한도를 조회합니다. ‘못 읽음’은 유효한 기록이 없다는 뜻입니다. 토큰은 이 앱에서 실행한 작업만 집계합니다.</div>
      <div class="modal-foot"><button class="btn" data-act="usage-reset">토큰 기록 지우기</button><div class="right"><button class="btn dark" data-act="close">닫기</button></div></div></div>`;
    $('.modal', m).scrollTop = scroll;
  };
  openModal('', (overlay) => {
    draw(overlay);
    S.redrawUsage = () => draw(overlay);
    refreshUsage('open');
    overlay.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-act="usage-reset"]');
      if (!t) return;
      if (!window.confirm('이 앱의 토큰 기록을 지울까요? 한도 정보는 남습니다.')) return;
      showUsage(await api.resetUsage());
    });
  });
}

function settingsModal() {
  const s = JSON.parse(JSON.stringify(S.settings));
  openModal(`<div class="modal" data-stop>
    <div class="modal-head"><h2>설정</h2><button class="iconbtn boxed" data-act="close">${icon('x', 18)}</button></div>
    <div class="field"><label>테마</label><div class="choice">
      <label class="${s.theme !== 'dark' ? 'on' : ''}" data-act="st-theme" data-v="light">라이트</label>
      <label class="${s.theme === 'dark' ? 'on' : ''}" data-act="st-theme" data-v="dark">다크</label></div></div>
    <div class="field"><label>글자 크기</label><select class="select" id="st-fs">${[13, 14, 15, 16, 17, 18].map((n) => `<option ${n == s.fontSize ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    <div class="field"><label>검토 횟수 (최대)</label><select class="select" id="st-rounds">${[1, 2, 3, 4].map((n) => `<option ${n == s.maxReviewRounds ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <small>검토에서 고칠 것이 나오면 만들기가 고치고 다시 검토합니다. 이 횟수까지 반복합니다.</small></div>
    <div class="field"><label>한 번 부를 때 시간 제한 (분)</label><input class="input" id="st-timeout" type="number" min="1" max="240" value="${s.timeoutMinutes}"></div>
    <div class="field"><label>새 방 폴더 위치</label><div style="display:flex;gap:8px"><input class="input" id="st-root" placeholder="문서\\AIroom" value="${esc(s.roomsRoot)}"><button class="btn" data-act="st-pick">고르기</button></div></div>
    <details><summary style="cursor:pointer;font-weight:600;margin-bottom:12px">고급: AI 프로그램 경로</summary>
      ${Object.keys(S.info).map((id) => `<div class="field"><label><span class="dot ${id}"></span> ${pName(id)}</label>
        <input class="input" data-prov="${id}" data-f="command" placeholder="${S.info[id].defaultCmd}" value="${esc(s.providers[id]?.command || '')}" style="margin-bottom:6px">
        <input class="input" data-prov="${id}" data-f="extraArgs" placeholder="추가 인자 (선택)" value="${esc(s.providers[id]?.extraArgs || '')}"></div>`).join('')}
      <small style="color:var(--sub)">프로그램 이름이 바뀌었거나 다른 곳에 설치했을 때만 바꾸세요.</small>
      <small style="color:var(--sub)">코덱스 모델은 각 방의 역할 → 바꾸기에서 고르세요. 공통 추가 인자에 넣은 모델 지정은 적용되지 않습니다.</small>
    </details>
    <div class="field" style="margin-top:18px"><label>개인정보</label><small>대화 기록과 설정은 이 컴퓨터에만 저장됩니다. 말을 보내면 입력한 글과 방 폴더에서 AI가 읽은 내용이 직접 연결한 AI 서비스(Anthropic, OpenAI, Google)로 전송되며, 각 서비스의 약관이 적용됩니다.</small></div>
    <div class="modal-foot"><div class="right"><button class="btn" data-act="close">취소</button><button class="btn dark" data-act="st-save">저장</button></div></div></div>`,
  (overlay) => {
    overlay.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const a = t.dataset.act;
      if (a === 'st-theme') {
        s.theme = t.dataset.v;
        overlay.querySelectorAll('[data-act="st-theme"]').forEach((x) => x.classList.toggle('on', x === t));
      }
      if (a === 'st-pick') {
        const f = await api.pickFolder();
        if (f) $('#st-root').value = f;
      }
      if (a === 'st-save') {
        s.fontSize = Number($('#st-fs').value);
        s.maxReviewRounds = Number($('#st-rounds').value);
        s.timeoutMinutes = Math.max(1, Number($('#st-timeout').value) || 30);
        s.roomsRoot = $('#st-root').value.trim();
        overlay.querySelectorAll('[data-prov]').forEach((el) => {
          s.providers[el.dataset.prov] = s.providers[el.dataset.prov] || {};
          s.providers[el.dataset.prov][el.dataset.f] = el.value.trim();
        });
        S.settings = await api.saveSettings(s);
        applyTheme();
        closeModal();
        renderAll();
        S.providers = await api.detect();
        renderSidebar();
      }
    });
  });
}

function helpModal(first) {
  openModal(`<div class="modal" data-stop style="width:640px">
    <div class="modal-head"><h2>${first ? 'AIroom에 오신 것을 환영합니다' : '도움말'}</h2><button class="iconbtn boxed" data-act="close">${icon('x', 18)}</button></div>
    <div class="help">
      <p><b>한 번 말하면, 한 AI가 만들고 다른 AI가 검토합니다.</b><br>구독 중인 클로드, ChatGPT(코덱스), 제미나이를 한 팀으로 묶습니다.</p>
      <h3>1. AI 연결</h3><p>왼쪽 아래 <b>내 AI → 관리</b>에서 설치하고 로그인합니다. API 키는 필요 없습니다.</p>
      <h3>2. 새 방 만들기</h3><p><b>+ 새 방</b>에서 주제를 적습니다. 팀 방은 팀장·설계·만들기·검토 역할이 있고, 1:1 방은 AI 하나와 대화합니다.</p>
      <h3>3. 메신저처럼 말하기</h3><p>할 일을 적으면 만들기 담당이 방 폴더에 결과를 만들고, 다른 AI가 검토합니다. 고칠 것이 나오면 만들기가 고치고 다시 검토합니다.</p>
      <h3>안전</h3><p>설계·검토·팀장은 읽기만 합니다. 만들기는 방 폴더 안의 파일만 고칩니다. 명령 실행은 오른쪽 <b>권한</b>에서 확인 카드를 거쳐야 켜집니다.</p>
      <h3>화면</h3><ul><li><b>터미널</b>: AI가 실제로 한 일(읽은 파일, 실행한 명령)을 봅니다.</li><li><b>오피스</b>: 어느 역할이 일하는지(초록), 기다리는지(노랑), 쉬는지(회색) 보입니다.</li><li><b>폴더</b>: 만든 파일을 탐색기로 엽니다.</li></ul>
    </div>
    <div class="modal-foot"><div class="right">${first ? '<button class="btn" data-act="close">나중에</button><button class="btn dark" data-act="go-ai">AI 연결하기</button>' : '<button class="btn dark" data-act="close">닫기</button>'}</div></div></div>`,
  (overlay) => {
    overlay.addEventListener('click', (e) => {
      const t = e.target.closest('[data-act="go-ai"]');
      if (t) { closeModal(); aiModal(); }
    });
  });
}

function deleteModal() {
  const room = cur();
  openModal(`<div class="modal" data-stop style="width:480px">
    <div class="modal-head"><h2>방을 지울까요?</h2></div>
    <p style="color:var(--sub);line-height:1.6">「${esc(room.name)}」의 대화 기록을 지웁니다. AI가 만든 파일이 든 폴더는 지우지 않고 그대로 둡니다.</p>
    <div class="info-line">${esc(room.folder)}</div>
    <div class="modal-foot"><div class="right"><button class="btn" data-act="close">취소</button><button class="btn dark" data-act="del-yes">지우기</button></div></div></div>`,
  (overlay) => {
    overlay.addEventListener('click', async (e) => {
      if (!e.target.closest('[data-act="del-yes"]')) return;
      await api.deleteRoom(room.id);
      S.rooms = S.rooms.filter((r) => r.id !== room.id);
      S.currentId = S.rooms[0] && S.rooms[0].id;
      closeModal();
      renderAll();
    });
  });
}

/* ---------------- events ---------------- */
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const a = t.dataset.act;
  const room = cur();
  if (a === 'overlay' && e.target === t) return closeModal();
  if (a === 'close') return closeModal();
  switch (a) {
    case 'toggle-side': S.sideCollapsed = !S.sideCollapsed; renderSidebar(); break;
    case 'toggle-panel': S.panelCollapsed = !S.panelCollapsed; renderPanel(); break;
    case 'toggle-ai': S.aiOpen = !S.aiOpen; renderSidebar(); break;
    case 'toggle-office': if (!e.target.closest('[data-act="toggle-panel"]')) { S.officeOpen = !S.officeOpen; renderPanel(); } break;
    case 'toggle-roles': S.rolesOpen = !S.rolesOpen; renderPanel(); break;
    case 'open-room': S.currentId = t.dataset.id; S.editingTitle = false; S.forceScroll = true; renderAll(); break;
    case 'new-room': newRoomModal(); break;
    case 'settings': settingsModal(); break;
    case 'help': helpModal(false); break;
    case 'ai-manage': aiModal(); break;
    case 'usage': usageModal(); break;
    case 'usage-refresh': refreshUsage('manual'); break;
    case 'check-update':
      if (S.update && S.update.status === 'dev') { toast('개발 모드에서는 업데이트를 확인하지 않습니다.'); break; }
      S.update = await api.checkUpdate();
      renderSidebar();
      if (S.update.status === 'error') toast('업데이트를 확인하지 못했습니다. 인터넷 연결을 확인하세요.');
      break;
    case 'install-update':
      if (S.running.size && !window.confirm('일하는 중인 방이 있습니다. 멈추고 다시 시작할까요?')) break;
      api.installUpdate();
      break;
    case 'detect': toast('AI를 다시 찾는 중…'); S.providers = await api.detect(); renderSidebar(); toast('다시 찾았습니다.'); break;
    case 'edit-title': S.editingTitle = true; renderMain(); break;
    case 'save-title': saveTitle(); break;
    case 'view': S.view = t.dataset.v; renderMain(); break;
    case 'open-folder': api.openFolder(room.id); break;
    case 'delete-room': deleteModal(); break;
    case 'send': sendMessage(); break;
    case 'stop': api.stop(room.id); toast('멈추는 중…'); break;
    case 'edit-roles': rolesModal(); break;
    case 'perm-read':
    case 'perm-edit': {
      e.preventDefault();
      const permission = a === 'perm-read' ? 'read' : 'edit';
      if (room.permission !== permission) await api.updateRoom(room.id, { permission });
      S.confirm = null;
      renderPanel();
      renderStatus();
      break;
    }
    case 'perm-full': if (room.permission !== 'full') { S.confirm = { roomId: room.id, kind: 'full' }; renderPanel(); renderStatus(); } break;
    case 'confirm-full': await api.updateRoom(S.confirm.roomId, { permission: 'full' }); S.confirm = null; renderPanel(); renderStatus(); toast('이 방에서 명령 실행을 허용했습니다.'); break;
    case 'confirm-cancel': S.confirm = null; renderPanel(); renderStatus(); break;
    default: break;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#modal-root').innerHTML) closeModal();
});

api.onRoom((room) => {
  const i = S.rooms.findIndex((r) => r.id === room.id);
  if (i >= 0) {
    room.logs = S.rooms[i].logs && S.rooms[i].logs.length > (room.logs || []).length ? S.rooms[i].logs : room.logs;
    S.rooms[i] = room;
  } else S.rooms.unshift(room);
  if (!room.messages.some((m) => m.pending)) delete S.liveLine[room.id];
  renderSidebar();
  if (room.id === S.currentId) {
    renderMessages();
    updateComposer();
    renderPanel();
    if (!$('#main .main-head h1') || $('#main .main-head h1').textContent !== room.name) if (!S.editingTitle) renderMain();
  }
});
api.onUpdate((u) => {
  const was = S.update && S.update.status;
  S.update = u;
  renderSidebar();
  if (u.status === 'ready' && was !== 'ready') toast(`새 버전 v${u.version}을 받았습니다. 다시 시작하면 업데이트됩니다.`, 6000);
});
api.onAuth((st) => {
  const prev = S.auth[st.id];
  if (st.status === 'cancelled') delete S.auth[st.id];
  else S.auth[st.id] = st;
  if (st.status === 'success' || st.status === 'closed') {
    delete S.auth[st.id];
    toast(`${pName(st.id)}: ${st.message || '끝났습니다.'}`);
  }
  if (st.status === 'error' && (!prev || prev.status !== 'error')) toast(`${pName(st.id)}: ${st.kind === 'install' ? '설치' : '로그인'}하지 못했습니다.`);
  renderSidebar();
  if (S.redrawAi && $('#modal-root .ai-list')) S.redrawAi();
});
api.onUsage(showUsage);
api.onLog((roomId, entry) => appendLog(roomId, entry));
api.onProviders((p) => {
  S.providers = p;
  renderSidebar();
  if (S.redrawAi && $('#modal-root .ai-list')) S.redrawAi();
});
api.onRunning((ids) => {
  S.running = new Set(ids);
  renderSidebar();
  updateComposer();
  renderPanel();
  renderStatus();
});
api.onActivity((roomId, a) => {
  S.activity[roomId] = a;
  if (roomId === S.currentId) renderPanel();
});

(async function init() {
  const st = await api.state();
  S.rooms = st.rooms;
  S.settings = st.settings;
  S.providers = st.providers;
  S.info = st.providerInfo;
  S.running = new Set(st.running);
  S.activity = st.activity;
  S.version = st.version;
  S.update = st.update;
  S.auth = {};
  S.presets = st.presets;
  S.drafts = {};
  S.auth = await api.authStates();
  S.codeDraft = {};
  S.currentId = S.rooms[0] && S.rooms[0].id;
  showUsage(S.usage || st.usage);
  setInterval(redrawUsage, 60000);
  applyTheme();
  renderAll();
  if (st.loadProblem) {
    toast(`저장된 기록 파일을 읽지 못했습니다. 원본은 지우지 않고 그대로 두었습니다. 앱을 다시 켜 보거나 이 폴더를 확인하세요: ${st.dataFolder}`, 15000);
  }
  if (st.firstRun) {
    api.firstRunDone();
    helpModal(true);
  }
})();
