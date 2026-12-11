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
    this.existed = fs.existsSync(file);
    const raw = this.existed ? readJsonWithRetry(file) : null;
    if (this.existed && !raw) {
      // 파일이 있는데 못 읽었으면(잠깐 잠김·깨짐) 덮어쓰기 전에 원본을 그대로 복사해 둡니다.
      this.brokenCopy = copySafe(file, path.join(path.dirname(file), `airoom-data.못읽음-${stamp()}.json`));
      // 복사도 못 했으면 원본은 절대 덮어쓰지 않고 다른 파일에 저장합니다.
      if (!this.brokenCopy) this.file = path.join(path.dirname(file), `airoom-data.임시-${stamp()}.json`);
      this.loadProblem = true;
    }
    if (raw) {
      this.data = {
        ...this.data,
        ...raw,
        settings: {
          ...DEFAULT_SETTINGS,
          ...(raw.settings || {}),
          providers: { ...DEFAULT_SETTINGS.providers, ...((raw.settings || {}).providers || {}) },
        },
      };
      if (!Array.isArray(this.data.rooms)) this.data.rooms = [];
      // 하루에 한 번, 읽어 온 그대로를 backups 폴더에 복사해 둡니다(지우지 않음).
      const day = stamp().slice(0, 8);
      copySafe(file, path.join(path.dirname(file), 'backups', `airoom-data-${day}.json`));
    }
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

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// 백신 검사 등으로 잠깐 잠겨 있을 수 있어 몇 번 다시 읽어 봅니다.
function readJsonWithRetry(file) {
  for (let i = 0; i < 6; i++) {
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      if (v && typeof v === 'object') return v;
    } catch { /* 다시 시도 */ }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
  }
  return null;
}

// 이미 같은 이름이 있으면 건드리지 않습니다.
function copySafe(from, to) {
  try {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    return to;
  } catch {
    return fs.existsSync(to) ? to : null;
  }
}

module.exports = { Store, DEFAULT_SETTINGS };
