<p align="center"><img src="build/icon.png" width="96" alt="AIroom"></p>

<h1 align="center">AIroom</h1>

<p align="center"><b>한 번 말하면, 한 AI가 만들고 다른 AI가 검토합니다.</b><br>
구독 중인 클로드, ChatGPT(코덱스), 제미나이를 한 팀으로 묶는 윈도우용 앱입니다.</p>

<p align="center"><a href="https://github.com/ditizkdls2887-afk/dlalsrl-AIroom-releases/releases/latest/download/AIroom-Setup.exe"><b>⬇ 윈도우용 받기 (AIroom-Setup.exe)</b></a></p>

<p align="center"><img src="docs/screenshot.png" alt="팀 방: 클로드가 만들고 코덱스가 검토한다"></p>

## 설치

1. 위의 **윈도우용 받기**를 누르거나, 공개 저장소 [dlalsrl-AIroom-releases](https://github.com/ditizkdls2887-afk/dlalsrl-AIroom-releases/releases/latest)에서 `AIroom-Setup.exe`를 받습니다.
2. 실행합니다. 서명이 없는 파일이라 "Windows의 PC 보호"가 뜰 수 있습니다. **추가 정보 → 실행**을 누르세요.
3. 설치가 끝나면 바탕화면의 **AIroom**을 엽니다.

main 브랜치에 코드를 올릴 때마다 GitHub Actions가 버전을 올려(0.2.N) 설치 파일을 만들고, 설치 파일과 업데이트 정보만 공개 저장소 릴리스에 올립니다(`.github/workflows/build-windows.yml`, 비밀값 `RELEASE_TOKEN` 사용). 코드는 공개 저장소에 올라가지 않습니다.

**자동 업데이트**: 앱이 켜질 때(그리고 4시간마다) 새 버전을 확인해 받아 둡니다. 다 받으면 왼쪽 위에 **다시 시작하면 업데이트** 버튼이 나옵니다. 누르지 않아도 앱을 끌 때 설치됩니다. 대화 기록은 그대로 남습니다.

## AI 연결

왼쪽 아래 **내 AI → 관리**를 엽니다.

| AI | 로그인 |
| --- | --- |
| 클로드 | 브라우저에서 구독 계정으로 로그인. 브라우저에 코드가 나오면 앱의 입력칸에 붙여넣기 |
| 코덱스 | 브라우저에서 ChatGPT 계정으로 로그인 |
| 제미나이 | [Antigravity CLI](https://antigravity.google/)(agy)로 실행합니다. Antigravity를 설치하고 Google 계정으로 로그인해 두면 앱이 찾아 씁니다. 로그인 버튼을 누르면 Antigravity 창이 열리고, 로그인되면 앱이 닫습니다 |

- **설치**와 **로그인**은 검은 창 없이 뒤에서 진행됩니다. 앱에 "설치 중…/로그인 중…"이 보이고, 필요한 브라우저만 열립니다. 끝나면 상태가 **연결됨**으로 바뀝니다.
- **설치** 버튼은 [Node.js](https://nodejs.org/ko/download)가 있어야 작동합니다. 없으면 받는 페이지가 열립니다(LTS 버전 설치 후 앱을 다시 켜세요).
- API 키는 필요 없고, 이미 내는 구독 한도 안에서 일합니다.
- 하나만 연결해도 쓸 수 있습니다. 다른 AI의 검토를 받으려면 둘 이상 연결하세요.

## 쓰는 법

- **+ 새 방**: 주제를 적고 **팀** 또는 **1:1**을 고릅니다. 팀이면 **작업 종류**(사이트 만들기, 블로그 자동발행, 최저가 찾기, 글·기획서, 엑셀·데이터 정리, 프로그램 만들기)를 고르면 AI 조합과 역할별 지시 문장이 채워집니다. 방마다 폴더가 하나씩 생기고(기본: `문서\AIroom\방이름`), AI가 만든 파일은 거기에 남습니다.
- **팀 방**의 흐름: (설계) → **만들기** → **검토**(다른 AI) → 고칠 것이 있으면 만들기가 고치고 다시 검토 → **팀장**이 정리.
- **역할 → 바꾸기**: 역할마다 AI와 모델(비워 두면 기본 모델), 코덱스의 추론 수준, **역할별 지시**(AI에게 매번 덧붙이는 문장)를 정합니다. 작업 종류를 바꾸면 추천으로 다시 채워집니다. 설계 역할은 켜고 끌 수 있습니다.
- **터미널 / 분할**: AI가 실제로 읽은 파일, 실행한 명령을 봅니다.
- **오피스**: 어느 역할이 일하는지(초록), 기다리는지(노랑), 쉬는지(회색) 보입니다.
- **권한**: 기본은 "폴더 안 파일만 수정"입니다. 설계·검토·팀장은 읽기만 합니다. 설치·실행이 필요한 일은 "명령 실행까지 허용"을 고르고 확인 카드에서 승인해야 켜집니다.
- **사용량**: 왼쪽 아래 **내 AI**에 AI별 **5시간·주간** 한도 %와 초기화 시간(못 읽으면 "못 읽음"), 오늘 쓴 토큰이 보이고, **사용량**을 누르면 AI별 오늘·7일·전체 토큰, 방별 사용량, 최근 작업이 나옵니다. 각 답 아래에도 그 작업의 토큰이 적힙니다.
  - 클로드: 토큰, API 요금 환산 비용(참고값, 구독에서 따로 청구되지 않음), 클로드가 알려 줄 때 한도 상태.
  - 코덱스: 토큰, 5시간·주간 한도 %(코덱스가 이 컴퓨터에 남긴 실행 기록 기준, 앱 밖 사용 포함). 비용은 없음.
  - 제미나이(Antigravity): 토큰, `/usage`로 읽은 남은 한도(토큰을 쓰지 않음). 비용은 없음.
  - 웹·앱에서 직접 쓴 사용량은 토큰 기록에 들어가지 않습니다.
- **설정**: 테마(라이트/다크), 글자 크기, 최대 검토 횟수, 시간 제한, 방 폴더 위치, AI 프로그램 경로.

<p align="center"><img src="docs/roles.png" width="760" alt="역할 편집"></p>

## 개인정보

대화 기록과 설정은 내 컴퓨터(`%APPDATA%\AIroom\airoom-data.json`)에만 저장됩니다. 말을 보내면 입력한 글과 방 폴더에서 AI가 읽은 내용이 직접 연결한 AI 서비스(Anthropic, OpenAI, Google)로 전송되며, 각 서비스의 약관이 적용됩니다.

## 개발

클로드·코덱스·제미나이 누구든 작업 전에 [CLAUDE.md](CLAUDE.md)(구조·규칙·작업 일지)를 읽으세요.

```bash
npm install
npm start          # 앱 실행
npm test           # 가짜 AI 프로그램(test/bin)으로 팀 흐름 시험
npm run dist:win   # 윈도우 설치 파일 만들기 (윈도우에서)
```

구조

- `main.js`: 창, 방 저장, 작업 실행
- `src/providers.js`: Claude Code·Codex CLI·Antigravity CLI 실행 (stdin으로 지시 전달, 역할별 읽기/쓰기 권한)
- `src/orchestrator.js`: 팀 흐름과 역할별 지시문
- `renderer/`: 화면 (HTML/CSS/JS)

AIroom은 각 회사의 공식 CLI를 수정하지 않고 그대로 실행합니다. Anthropic, OpenAI, Google과 제휴 관계가 없습니다.
