// 대화 기록과 설정은 내 컴퓨터의 JSON 파일에만 저장합니다.
const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  theme: 'light',
  fontSize: 15,
  maxReviewRounds: 2,
  timeoutMinutes: 30,
  roomsRoot: '',
  providers: {
    claude: { command: '', extraArgs: '' },
    codex: { command: '', extraArgs: '' },
    gemini: { command: '', extraArgs: '' },
  },
};

class Store {
  constructor(file) {
    this.file = file;
    this.data = { rooms: [], settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), firstRun: true };
    this.timer = null;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      this.data = {
        ...this.data,
        ...raw,
        settings: {
          ...DEFAULT_SETTINGS,
          ...(raw.settings || {}),
          providers: { ...DEFAULT_SETTINGS.providers, ...((raw.settings || {}).providers || {}) },
        },
      };
    } catch { /* 처음 실행 */ }
    // 예전 Gemini CLI 경로가 저장돼 있으면 지웁니다(제미나이는 이제 Antigravity CLI 로 실행).
    const g = this.data.settings.providers.gemini || {};
    if (g.command && /(^|[\\/])gemini(\.cmd|\.exe|\.ps1|\.bat)?"?$|gemini-cli/i.test(g.command.trim())) {
      this.data.settings.providers.gemini = { ...g, command: '' };
      this.migratedGemini = true;
    }
    // 앱이 꺼졌을 때 남은 '작업 중' 표시 정리
    for (const r of this.data.rooms) {
      for (const m of r.messages || []) {
        if (m.pending) {
          m.pending = false;
          m.error = true;
          m.text = m.text || '앱이 꺼져서 멈췄습니다.';
        }
      }
    }
  }
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
  }
  flush() {
    clearTimeout(this.timer);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1), 'utf8');
    fs.renameSync(tmp, this.file);
  }
  room(id) {
    return this.data.rooms.find((r) => r.id === id);
  }
}

module.exports = { Store, DEFAULT_SETTINGS };
