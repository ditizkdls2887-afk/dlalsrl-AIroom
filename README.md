# AIroom — 세 AI의 작업실

클로드 · 코덱스(ChatGPT) · 제미나이를 한 창에서 같이 쓰는 **나만의 윈도우 데스크톱 앱**입니다.
한 AI가 결과물을 **만들고**, 다른 AI가 **검토**하고, 통과할 때까지 **고치고 다시 검토**합니다.

<img src="build/icon.png" width="96" alt="AIroom 로고" />

## 설치 (받아서 깔기만 하면 됨)

1. 이 저장소의 **Releases**(오른쪽 메뉴) 또는 **Actions → 윈도우 설치 파일 만들기 → 최근 실행 → Artifacts** 에서
   `AIroom-Setup-x.y.z.exe` 를 받습니다.
2. 실행합니다. "Windows의 PC 보호" 창이 뜨면 **추가 정보 → 실행** (코드 서명이 없는 개인용 앱이라 나오는 안내).
3. 바탕화면의 **AIroom** 아이콘으로 실행합니다.

코드를 저장소에 올릴 때마다(main 브랜치·`claude/…` 브랜치·`v1.2.3` 같은 태그) GitHub가 자동으로 새 설치 파일을 만듭니다.
버전을 올리려면 `package.json`의 `version`을 바꾸세요.

## 처음 설정

앱 왼쪽 아래 **⚙ 설정**에서 AI마다 둘 중 하나를 고릅니다.

| 방식 | 이럴 때 | 준비할 것 |
|---|---|---|
| **API 키** | 가장 간단. 글·코드·문서 결과물을 받을 때 | 클로드: [platform.claude.com](https://platform.claude.com/settings/keys) · ChatGPT: [platform.openai.com](https://platform.openai.com/api-keys) · 제미나이: [aistudio.google.com](https://aistudio.google.com/apikey) 에서 키 발급 |
| **CLI** | 구독 요금제(Claude Pro/Max, ChatGPT Plus 등)로 쓰고 싶을 때, AI가 **작업 폴더의 파일을 직접 만들고 고치게** 할 때 | PC에 Node.js 설치 후 `npm i -g @anthropic-ai/claude-code` / `npm i -g @openai/codex` / `npm i -g @google/gemini-cli` 를 설치하고, 터미널에서 `claude` / `codex` / `gemini` 를 한 번 실행해 로그인 |

- API 키는 Windows 암호화(DPAPI)로 이 PC에만 저장됩니다.
- 모델 이름은 설정에서 바꿀 수 있습니다(기본: `claude-opus-5-5`, `gpt-5`, `gemini-2.5-pro`).
- CLI 명령도 설정에서 바꿀 수 있습니다. 요청 내용은 표준입력으로 전달됩니다.
  만드는 AI는 파일 수정 허용, 검토하는 AI는 읽기 전용으로 기본 설정돼 있습니다.

## 쓰는 법

1. 위쪽에서 **만드는 AI** 하나, **검토하는 AI** 하나 이상, **최대 반복** 횟수를 고릅니다.
2. (선택) 📁 **작업 폴더**를 고르면 CLI 방식 AI가 그 폴더 안에서 파일을 만들고 고칩니다.
3. 요청을 쓰고 **시작**(Ctrl+Enter).
4. 검토자가 모두 `통과`를 주면 끝나고, `수정 요청`이 나오면 그 의견을 반영해 다시 만듭니다.
5. 결과는 왼쪽 **작업 기록**에 저장됩니다.

## 개발

```bash
npm install
npm start        # 앱 실행
npm run dist     # 윈도우 설치 파일 만들기 (Windows에서)
```

구성: Electron · `src/main.js`(창·저장) · `src/workflow.js`(만들기→검토 반복) · `src/providers.js`(세 AI 연결) · `src/renderer/`(화면)
