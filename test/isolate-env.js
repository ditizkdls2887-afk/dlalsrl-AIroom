// 시험이 이 PC에 깔린 진짜 프로그램(agy.exe 등)을 잡지 않도록 환경을 격리합니다.
// 홈·LOCALAPPDATA·APPDATA·CODEX_HOME·CLAUDE_CONFIG_DIR 을 임시 폴더로 바꾸고, PATH 에서 진짜 agy.exe 가 있는 폴더를 빼고, test/bin 을 맨 앞에 둡니다.
const fs = require('fs');
const os = require('os');
const path = require('path');

function isolateEnv(prefix = 'airoom-home-') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local');
  process.env.APPDATA = path.join(home, 'AppData', 'Roaming');
  // 계정 폴더를 따로 지정한 PC 에서도 가짜 사용량 기록·설정이 실제 계정 폴더에 쓰이지 않게 임시 홈 안으로 돌립니다.
  process.env.CODEX_HOME = path.join(home, '.codex');
  process.env.CLAUDE_CONFIG_DIR = home;
  process.env.AIROOM_LOG_DIR = path.join(home, 'logs');
  const keep = (process.env.PATH || '').split(path.delimiter).filter((d) => {
    if (!d) return false;
    try { return !fs.existsSync(path.join(d, 'agy.exe')); } catch { return true; }
  });
  process.env.PATH = [path.join(__dirname, 'bin'), ...keep].join(path.delimiter);
  return home;
}

module.exports = { isolateEnv };
