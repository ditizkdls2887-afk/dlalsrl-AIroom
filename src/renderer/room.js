/* AIroom 작업실: 세 캐릭터가 책상에서 일하고, 결과물을 들고 걸어가 건네고, 통과하면 함께 기뻐한다. */
(function () {
  const ORDER = ['claude', 'codex', 'gemini'];
  const COLOR = { claude: '#ffb347', codex: '#4fd1c5', gemini: '#a78bfa' };
  const DARK = { claude: '#d9822b', codex: '#2a9d93', gemini: '#7c5cd6' };
  const SEAT_BOTTOM = 58;
  const LANE_BOTTOM = 8;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- 캐릭터 그림 (모두 직접 그린 오리지널) ----------
  function body(id) {
    const c = COLOR[id];
    const d = DARK[id];
    if (id === 'claude') {
      // 솔: 동글동글한 몸에 새싹이 난 친구
      return `
        <path class="sprout" d="M40 14 C40 8 40 6 40 4" stroke="#6bd38f" stroke-width="3" fill="none" stroke-linecap="round"/>
        <ellipse class="sprout" cx="34" cy="6" rx="6" ry="3.5" fill="#6bd38f" transform="rotate(-25 34 6)"/>
        <ellipse class="sprout" cx="46" cy="6" rx="6" ry="3.5" fill="#8ee6a8" transform="rotate(25 46 6)"/>
        <ellipse cx="40" cy="48" rx="30" ry="34" fill="${c}"/>
        <ellipse cx="40" cy="58" rx="18" ry="16" fill="#ffd9a0" opacity=".55"/>`;
    }
    if (id === 'codex') {
      // 비트: 둥근 네모 로봇, 안테나와 화면 눈
      return `
        <line x1="40" y1="16" x2="40" y2="5" stroke="${d}" stroke-width="3" stroke-linecap="round"/>
        <circle class="antenna" cx="40" cy="5" r="4.5" fill="#ffe66d"/>
        <rect x="12" y="16" width="56" height="64" rx="18" fill="${c}"/>
        <rect x="19" y="26" width="42" height="26" rx="10" fill="#123c3a"/>
        <rect x="26" y="58" width="28" height="12" rx="6" fill="#bff3ee" opacity=".55"/>`;
    }
    // 노바: 물방울 모양 몸에 별 머리핀
    return `
      <path d="M40 10 C58 26 70 40 70 56 C70 72 57 82 40 82 C23 82 10 72 10 56 C10 40 22 26 40 10 Z" fill="${c}"/>
      <path class="star" d="M56 24 l3 6 6.5 1 -4.7 4.5 1.1 6.5 -5.9-3.1 -5.9 3.1 1.1-6.5 -4.7-4.5 6.5-1 z" fill="#ffe66d"/>
      <ellipse cx="40" cy="62" rx="16" ry="12" fill="#e3d7ff" opacity=".45"/>`;
  }
  function eyes(id) {
    const robot = id === 'codex';
    const fill = robot ? '#7ff5ea' : '#2b2140';
    const y = robot ? 39 : 42;
    return `
      <g class="eyes">
        <g class="eye-open">
          <ellipse cx="31" cy="${y}" rx="${robot ? 4 : 4.2}" ry="${robot ? 5 : 5.4}" fill="${fill}"/>
          <ellipse cx="49" cy="${y}" rx="${robot ? 4 : 4.2}" ry="${robot ? 5 : 5.4}" fill="${fill}"/>
          ${robot ? '' : `<circle cx="32.5" cy="${y - 2}" r="1.5" fill="#fff"/><circle cx="50.5" cy="${y - 2}" r="1.5" fill="#fff"/>`}
        </g>
        <g class="eye-closed"><path d="M26 ${y} q5 4 10 0 M44 ${y} q5 4 10 0" stroke="${fill}" stroke-width="2.6" fill="none" stroke-linecap="round"/></g>
        <g class="eye-happy"><path d="M26 ${y + 2} q5 -7 10 0 M44 ${y + 2} q5 -7 10 0" stroke="${fill}" stroke-width="2.8" fill="none" stroke-linecap="round"/></g>
      </g>
      ${robot ? '' : '<ellipse class="cheek" cx="22" cy="52" rx="5" ry="3" fill="#ff7b9c" opacity=".45"/><ellipse class="cheek" cx="58" cy="52" rx="5" ry="3" fill="#ff7b9c" opacity=".45"/>'}
      <path class="mouth" d="M35 ${robot ? 48 : 53} q5 4 10 0" stroke="${robot ? '#7ff5ea' : '#2b2140'}" stroke-width="2.4" fill="none" stroke-linecap="round"/>
      <path class="mouth-o" d="M37.5 ${robot ? 47 : 52} a2.5 3 0 1 0 5 0 a2.5 3 0 1 0 -5 0" fill="${robot ? '#7ff5ea' : '#2b2140'}"/>`;
  }
  function characterSvg(id) {
    const d = DARK[id];
    return `
    <svg viewBox="0 0 80 100" class="ch-svg">
      <g class="legs">
        <rect class="leg leg-l" x="26" y="78" width="9" height="16" rx="4.5" fill="${d}"/>
        <rect class="leg leg-r" x="45" y="78" width="9" height="16" rx="4.5" fill="${d}"/>
      </g>
      <g class="torso">
        ${body(id)}
        ${eyes(id)}
        <ellipse class="arm arm-l" cx="12" cy="62" rx="6" ry="9" fill="${d}"/>
        <ellipse class="arm arm-r" cx="68" cy="62" rx="6" ry="9" fill="${d}"/>
        <g class="magnifier"><circle cx="66" cy="50" r="9" fill="rgba(200,240,255,.35)" stroke="#e9e4ff" stroke-width="3"/><line x1="72" y1="57" x2="78" y2="66" stroke="#e9e4ff" stroke-width="4" stroke-linecap="round"/></g>
        <g class="carry"><rect x="24" y="60" width="32" height="22" rx="2" fill="#fffaf0" transform="rotate(-6 40 70)"/><path d="M29 66 h20 M29 71 h16 M29 76 h18" stroke="#b9b2d6" stroke-width="1.6" transform="rotate(-6 40 70)"/></g>
        <g class="sweat"><path d="M66 22 q4 7 0 10 q-4 -3 0 -10z" fill="#7cc8ff"/></g>
      </g>
    </svg>`;
  }

  // ---------- 방 꾸미기 ----------
  function sceneHtml() {
    const stars = Array.from({ length: 14 }, (_, i) =>
      `<span class="star-dot" style="left:${(i * 37) % 100}%;top:${(i * 53) % 80}%;animation-delay:${(i % 5) * 0.6}s"></span>`).join('');
    return `
      <div class="wall"></div>
      <div class="window"><div class="sky">${stars}<span class="moon"></span></div><div class="pane"></div></div>
      <div class="shelf"><span class="book b1"></span><span class="book b2"></span><span class="book b3"></span><span class="pot"></span></div>
      <div class="clock"><span class="hand h"></span><span class="hand m"></span></div>
      <div class="lamp"></div>
      <div class="floor"></div>
      <div class="rug"></div>
      <div class="plant"><span class="leaf l1"></span><span class="leaf l2"></span><span class="leaf l3"></span><span class="planter"></span></div>
      <div class="room-banner"></div>
      <div class="confetti-layer"></div>`;
  }

  const Room = {
    el: null, labels: {}, chars: {}, desks: {}, team: { maker: null, reviewers: [] },
    makerRound: 1,

    init(el, labels) {
      this.el = el;
      this.labels = labels;
      el.innerHTML = sceneHtml();
      for (const id of ORDER) {
        const desk = document.createElement('div');
        desk.className = `desk desk-${id}`;
        desk.innerHTML = `
          <div class="laptop" style="--c:${COLOR[id]}"><span class="glow"></span><span class="code"></span></div>
          <div class="paper-stack"></div>
          <div class="desk-top"></div><div class="desk-front"><span class="plate">${labels[id]}</span></div>`;
        el.appendChild(desk);
        const ch = document.createElement('div');
        ch.className = `ch ch-${id} idle sleep`;
        ch.innerHTML = `<div class="bubble"><span></span></div><div class="zz">z<b>z</b><i>z</i></div><div class="state-tag"></div>${characterSvg(id)}`;
        el.appendChild(ch);
        this.desks[id] = desk;
        this.chars[id] = { el: ch, id, busy: false, seat: 0 };
      }
      this.layout();
      window.addEventListener('resize', () => this.layout());
    },

    deskX(id) { const w = this.el.clientWidth || 900; return w * [0.2, 0.5, 0.8][ORDER.indexOf(id)]; },
    layout() {
      for (const id of ORDER) {
        const x = this.deskX(id);
        this.desks[id].style.left = `${x - 80}px`;
        const c = this.chars[id];
        c.seat = x - 36;
        if (!c.busy) { c.el.style.left = `${c.seat}px`; c.el.style.bottom = `${SEAT_BOTTOM}px`; }
      }
    },

    setState(id, state, tag, bubble) {
      const c = this.chars[id];
      if (c.busy) { c.pending = [state, tag, bubble]; return; }
      c.el.classList.remove('idle', 'sleep', 'typing', 'reviewing', 'waiting', 'happy', 'worried', 'error', 'cheer');
      c.el.classList.add(state);
      c.el.querySelector('.state-tag').textContent = tag || '';
      this.say(id, bubble || '');
      this.desks[id].classList.toggle('active', state === 'typing' || state === 'reviewing');
    },
    say(id, text) {
      const b = this.chars[id].el.querySelector('.bubble');
      b.querySelector('span').textContent = text;
      b.classList.toggle('show', Boolean(text));
    },
    lookAt(id, targetId) {
      const c = this.chars[id];
      const dx = targetId ? Math.sign(this.deskX(targetId) - this.deskX(id)) * 2.5 : 0;
      c.el.style.setProperty('--look', `${dx}px`);
    },

    setTeam(maker, reviewers) {
      this.team = { maker, reviewers: reviewers.filter((r) => r !== maker) };
      for (const id of ORDER) {
        if (this.chars[id].busy) continue;
        const inTeam = id === maker || this.team.reviewers.includes(id);
        if (!inTeam) this.setState(id, 'sleep', '쉬는 중');
        else this.setState(id, 'idle', id === maker ? '만드는 역할' : '검토 역할');
        this.lookAt(id, null);
      }
      this.el.querySelector('.room-banner').textContent = '';
    },

    // ---------- 작업 이벤트 ----------
    stepStart(agentId, role, round) {
      if (role === 'make') {
        this.makerRound = round;
        this.setState(agentId, 'typing', round > 1 ? `고치는 중 (${round}차)` : '만드는 중', round > 1 ? '검토 의견 반영 중…' : '좋아, 시작해 볼게요!');
        this.team.reviewers.forEach((r) => { if (!this.chars[r].busy) { this.setState(r, 'waiting', '기다리는 중'); this.lookAt(r, agentId); } });
      } else {
        this.setState(agentId, 'reviewing', '검토 중', '꼼꼼히 볼게요…');
        this.lookAt(agentId, null);
        if (this.team.maker) { this.setState(this.team.maker, 'waiting', '검토 기다리는 중'); this.lookAt(this.team.maker, agentId); }
      }
      this.banner(`${round}번째 라운드`);
    },
    stepText(agentId, text) {
      const c = this.chars[agentId];
      if (c.busy) return;
      const line = text.replace(/\[\[(APPROVED|CHANGES)\]\]/g, '').replace(/[#*`>\-]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (line) this.say(agentId, `…${line.slice(-34)}`);
      const code = this.desks[agentId].querySelector('.code');
      code.textContent = line.slice(-16);
    },
    async stepEnd(agentId, role, verdict) {
      if (role === 'make') {
        this.setState(agentId, 'idle', '완성!', '다 만들었어요. 검토 부탁해요!');
        const target = this.team.reviewers[0];
        if (target) await this.deliver(agentId, target);
        this.team.reviewers.slice(1).forEach((r) => this.flyPaper(agentId, r));
      } else if (verdict === 'approved') {
        this.setState(agentId, 'happy', '통과!', '좋아요, 통과! 👍');
      } else {
        this.setState(agentId, 'worried', '수정 요청', '여기 고쳐 주세요!');
        if (this.team.maker) this.flyPaper(agentId, this.team.maker, true);
        if (this.team.maker) this.setState(this.team.maker, 'worried', '의견 확인 중', '앗, 고쳐 볼게요!');
      }
    },
    stepError(agentId, stopped) {
      this.setState(agentId, stopped ? 'idle' : 'error', stopped ? '중지됨' : '문제 발생', stopped ? '' : '앗, 문제가 생겼어요…');
    },
    done(status) {
      const members = [this.team.maker, ...this.team.reviewers].filter(Boolean);
      if (status === 'approved') {
        this.banner('🎉 검토 통과! 완성했어요');
        members.forEach((id, i) => setTimeout(() => this.setState(id, 'cheer', '완성!', ['해냈다!', '수고했어요!', '최고예요!'][i % 3]), i * 180));
        this.confetti();
        setTimeout(() => members.forEach((id) => { if (this.chars[id].el.classList.contains('cheer')) this.setState(id, 'idle', '완성!'); }), 6000);
      } else if (status === 'max-rounds') {
        this.banner('반복 횟수를 다 썼어요 — 마지막 결과물을 확인해 주세요');
        members.forEach((id) => this.setState(id, 'worried', '여기까지', id === this.team.maker ? '여기까지 했어요!' : ''));
      } else if (status === 'stopped') {
        this.banner('중지했어요');
        members.forEach((id) => this.setState(id, 'idle', '중지됨'));
      } else {
        this.banner('문제가 생겨 멈췄어요');
      }
    },
    banner(text) {
      const b = this.el.querySelector('.room-banner');
      b.textContent = text;
      b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
    },

    // ---------- 움직임 ----------
    async move(id, props, ms) {
      const el = this.chars[id].el;
      const from = { left: el.style.left, bottom: el.style.bottom };
      const to = { left: props.left != null ? `${props.left}px` : from.left, bottom: props.bottom != null ? `${props.bottom}px` : from.bottom };
      const a = el.animate([from, to], { duration: ms, easing: 'ease-in-out', fill: 'forwards' });
      await a.finished.catch(() => {});
      el.style.left = to.left; el.style.bottom = to.bottom;
      a.cancel();
    },
    async walkTo(id, x) {
      const el = this.chars[id].el;
      const cur = parseFloat(el.style.left) || 0;
      el.classList.toggle('face-left', x < cur);
      el.classList.add('walking');
      await this.move(id, { left: x }, Math.max(500, Math.abs(x - cur) * 5.5));
      el.classList.remove('walking');
    },
    async deliver(from, to) {
      const c = this.chars[from];
      if (c.busy) return;
      c.busy = true;
      c.pending = null;
      try {
        c.el.classList.add('carrying', 'standing');
        this.say(from, '');
        await this.move(from, { bottom: LANE_BOTTOM }, 350);
        const dir = Math.sign(this.deskX(to) - this.deskX(from));
        await this.walkTo(from, this.deskX(to) - 36 - dir * 70);
        this.say(from, '여기 있어요!');
        c.el.classList.remove('carrying');
        this.flyPaper(from, to, false, true);
        this.say(to, '고마워요!');
        await wait(900);
        this.say(from, '');
        await this.walkTo(from, c.seat);
        c.el.classList.remove('face-left');
        await this.move(from, { bottom: SEAT_BOTTOM }, 350);
      } finally {
        c.el.classList.remove('standing', 'carrying', 'walking', 'face-left');
        c.busy = false;
        const next = c.pending || ['waiting', '검토 기다리는 중', ''];
        c.pending = null;
        this.setState(from, ...next);
      }
    },
    flyPaper(from, to, marked = false, short = false) {
      const p = document.createElement('div');
      p.className = `paper${marked ? ' marked' : ''}`;
      this.el.appendChild(p);
      const x1 = short ? this.deskX(to) - Math.sign(this.deskX(to) - this.deskX(from)) * 60 : this.deskX(from);
      const x2 = this.deskX(to) + 34;
      const y = 112;
      const a = p.animate([
        { transform: `translate(${x1}px, -${y}px) rotate(0deg)`, opacity: 1 },
        { transform: `translate(${(x1 + x2) / 2}px, -${y + (short ? 30 : 80)}px) rotate(${marked ? -200 : 200}deg)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${x2}px, -${y - 14}px) rotate(360deg)`, opacity: 1 },
      ], { duration: short ? 600 : 1100, easing: 'ease-in-out', fill: 'forwards' });
      a.finished.then(() => {
        const stack = this.desks[to].querySelector('.paper-stack');
        stack.classList.add('has', marked ? 'red' : 'white');
        stack.classList.toggle('red', marked);
        p.remove();
      }).catch(() => p.remove());
    },
    confetti() {
      const layer = this.el.querySelector('.confetti-layer');
      const colors = ['#ffb347', '#4fd1c5', '#a78bfa', '#ff7b9c', '#ffe66d', '#7cc8ff'];
      const w = this.el.clientWidth;
      for (let i = 0; i < 70; i++) {
        const s = document.createElement('span');
        s.style.background = colors[i % colors.length];
        s.style.left = `${Math.random() * w}px`;
        layer.appendChild(s);
        s.animate([
          { transform: 'translateY(-20px) rotate(0)', opacity: 1 },
          { transform: `translate(${(Math.random() - 0.5) * 120}px, ${260 + Math.random() * 60}px) rotate(${Math.random() * 720}deg)`, opacity: 0.9 },
        ], { duration: 1800 + Math.random() * 1400, delay: Math.random() * 500, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'forwards' })
          .finished.then(() => s.remove());
      }
    },
    clearPapers() {
      this.el.querySelectorAll('.paper-stack').forEach((s) => s.classList.remove('has', 'red', 'white'));
      this.el.querySelectorAll('.desk .code').forEach((c) => { c.textContent = ''; });
    },
  };

  window.Room = Room;
})();
