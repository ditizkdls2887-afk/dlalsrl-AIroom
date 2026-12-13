# AIroom 작업 설명서

이 파일 하나가 설명서입니다. 클로드·코덱스·제미나이(Antigravity) 누구든 이 저장소에서 작업하기 전에 끝까지 읽으세요. `AGENTS.md`, `GEMINI.md`는 이 파일을 가리키기만 합니다. 내용은 여기에만 씁니다.

## 앱 한 줄 요약

AIroom은 윈도우용 Electron 앱입니다. 사용자가 방에 할 일을 적으면 한 AI가 만들고 다른 AI가 검토합니다. 각 회사의 공식 CLI(Claude Code, Codex CLI, Antigravity CLI)를 사용자의 구독 로그인으로 실행합니다. API 키는 쓰지 않습니다.

## 구조

| 파일 | 하는 일 |
| --- | --- |
| `main.js` | 창, 방 저장, 작업 실행, 사용량 기록, IPC 처리 |
| `preload.js` | 화면에 열어 주는 `window.api` 목록 (IPC 이름과 1:1) |
| `src/providers.js` | AI별 CLI 실행 방식(인자·권한·출력 해석), 설치·로그인 확인 |
| `src/orchestrator.js` | 팀 흐름(설계 → 만들기 → 검토 → 고치기/재검토 → 팀장)과 역할별 지시문, 역할 추천 |
| `src/presets.js` | 작업 종류(사이트 만들기, 블로그 자동발행, 최저가 찾기 등)별 추천 AI 순서, 역할별 지시 문장, 역할별 추천 모델(가벼운·보통·좋은) |
| `src/usage.js` | CLI 출력에서 토큰·비용·한도(5시간/주간) 읽기 |
| `src/quota-refresh.js` | 회사별 한도 조회 주기, 중복 요청과 재시도 관리 |
| `src/claude-limits.js` | Claude Code 로그인 확인과 계정별 구독 한도 저장, 이전 작업 결과 차단 |
| `src/auth.js` | 창 없이 설치·로그인 진행 (Antigravity 로그인만 자체 창) |
| `src/updater.js` | 자동 업데이트 (공개 저장소 릴리스 확인) |
| `src/store.js` | 대화·설정 저장 (`%APPDATA%\AIroom\airoom-data.json`) |
| `renderer/` | 화면 (`app.js` 한 파일에 그리기·이벤트, `styles.css`, `icons.js`, `markdown.js`) |
| `test/` | 가짜 CLI(`test/bin`, `test/fake-cli.js`)로 하는 시험. 실제 계정이 필요 없습니다 |
| `.github/workflows/build-windows.yml` | main 에 올리면 시험 → 버전 0.2.N → 설치 파일 → 공개 저장소 릴리스 |

AI별 실행 방식 (바꿀 때는 `src/providers.js`의 `buildInvocation`):

모델 고르기: 방·역할의 모델 값이 `tier:light|normal|strong`이면 실행 직전에 `resolveTier`가 바꿉니다. 클로드는 `--model haiku|sonnet|opus`, 코덱스는 모델은 그대로 두고 추론 수준 `low|medium|high`, 제미나이는 지원 안 함(기본 모델). 빈 값은 각 AI의 기본 모델입니다.

- 클로드: `claude -p --output-format stream-json --verbose`, 지시는 stdin. 권한: 읽기 `--permission-mode default`(+편집 도구 막기), 수정 `acceptEdits`, 전체 `--dangerously-skip-permissions`.
- 코덱스: `codex exec --json --sandbox read-only|workspace-write ... -`, 지시는 stdin, 마지막 답은 `--output-last-message` 파일.
- 제미나이: Antigravity CLI `agy -p "<지시>" --output-format stream-json --add-dir <방 폴더> --mode plan|accept-edits`. 실행 파일은 `%LOCALAPPDATA%\agy\bin\agy.exe`를 먼저 찾고 cmd.exe 없이 바로 실행합니다. 지시가 2만 자를 넘거나 cmd.exe를 거쳐야 하면 `-p` 없이 stdin으로 넘깁니다. 내부 id는 설정 호환을 위해 `gemini` 그대로입니다. 남은 한도는 사용량 새로고침을 누를 때만 `agy -p /usage --output-format json`으로 읽습니다. 로그인 창은 사용자가 닫습니다. 창 없이 돌면 agy는 허락이 필요한 도구에서 답 없이 끝나므로(결과의 `denied_actions`), 읽기·수정 권한일 때 이번 실행용 `--settings` 파일로 명령 실행(읽기는 파일 쓰기도)을 거절로 정하고 `--print-timeout`을 앱 시간 제한에 맞춥니다. 그래도 거절로 끊기면 `--conversation <id>`로 한 번 이어서 답하게 합니다. 예전 agy가 이 옵션을 모르면 옵션 없이 다시 실행합니다. 원본 출력은 `%APPDATA%\AIroom\logs\gemini-last.txt`.

## 규칙

1. **작업 전에 최신본을 받으세요.** `git checkout main && git pull` 후 시작합니다.
2. **한 번에 AI 하나만 작업합니다.** 다른 AI가 작업 중이면 기다립니다. 끝나면 바로 커밋하고 올립니다.
3. **바꾼 내용은 아래 작업 일지에 한 줄씩 적습니다.** 형식: `- 날짜 · 누가 · 무엇을` (예: `- 2026-12-12 · 코덱스 · 최저가 찾기 지시 문장 다듬음`).
4. 올리기 전에 `npm test`가 통과해야 합니다. 시험은 가짜 CLI로 돌아서 계정이 필요 없습니다. CLI 출력 형식을 바꿨다면 `test/fake-cli.js`도 같이 바꿉니다.
5. main 에 올리면 자동으로 새 버전이 사용자에게 배포됩니다(자동 업데이트). 깨진 채로 올리지 마세요.
6. 클로드·코덱스 실행 방식(인자, 권한)은 사용자가 요청할 때만 바꿉니다.
7. 비밀값(토큰, 비밀번호, API 키)을 코드나 문서에 쓰지 않습니다. 릴리스용 토큰은 GitHub Actions 비밀값 `RELEASE_TOKEN`에만 있습니다.
8. 화면 글은 한국어로, 사용자가 개발자가 아니라는 전제로 씁니다(명령어·영어 용어 최소).

## 작업 방법

```bash
npm install
npm start      # 앱 실행
npm test       # 가짜 CLI로 팀 흐름·로그인·사용량·작업 종류 추천 시험
```

새 IPC를 추가할 때는 `main.js`(ipcMain.handle) → `preload.js`(api 이름) → `renderer/app.js`(api.이름 호출) 세 곳을 함께 바꿉니다.

## 작업 일지

- 2026-12-11 · 클로드 · 앱 첫 버전: 방, 팀 흐름, 역할, 오피스, 터미널 로그, 권한 확인 카드, 윈도우 설치 파일 자동 빌드
- 2026-12-11 · 클로드 · 자동 업데이트: 공개 저장소 dlalsrl-AIroom-releases 로 설치 파일 배포, 빌드마다 버전 0.2.N
- 2026-12-11 · 클로드 · 설치·로그인을 창 없이 진행, 앱 안에 로그인 상태와 코드 입력칸
- 2026-12-11 · 클로드 · AI별 사용량(토큰·API 환산 비용·한도) 표시
- 2026-12-12 · 클로드 · 제미나이 실행을 Antigravity CLI(agy -p)로 교체, /usage 로 한도 읽기
- 2026-12-12 · 클로드 · 사용량을 5시간·주간 두 줄과 초기화 시간으로 정리, 못 읽으면 "못 읽음"
- 2026-12-12 · 클로드 · 작업 종류별 추천(AI 조합 + 역할별 지시 문장), 역할 창에서 지시 편집
- 2026-12-12 · 클로드 · 설명서(CLAUDE.md, AGENTS.md, GEMINI.md) 추가, main 으로 합침
- 2026-12-12 · 클로드 · 예전 Gemini CLI 경로 무시(저장된 값 정리), agy 위치 더 찾기, AI 관리 창에 실행 프로그램 경로 표시, 예전 CLI 오류를 한국어 안내로
- 2026-12-12 · 클로드 · 기록 파일 보호: 못 읽으면 다시 시도·원본 복사·덮어쓰지 않음, 하루 한 번 backups 폴더에 복사, 예시 방은 처음 설치 때만
- 2026-12-12 · 클로드 · 화면을 0.2.10 그대로 되돌림(AI 관리 창 경로 줄·설정 칸 안내 글 뺌), 기록 보호와 agy 경로 고침은 유지
- 2026-12-12 · 클로드 · 제미나이 빈 답 고침: 이번 실행만 명령 거절 설정·시간 제한 옵션, 거절로 끊기면 이어서 답하기, 글 조각 답 읽기, 원본 출력 기록(logs\gemini-last.txt)
- 2026-12-12 · 제미나이 · 오피스 화면을 싸이월드 미니룸 스타일(풀블리드 2×2 탑다운 라이트·다크 배경, AI별 미니미 3종, 말풍선·이름표·작업 애니메이션)로 변경
- 2026-12-12 · 제미나이 · 오피스 미니미 작업 중 상태 말풍선 문구 추가(설계중… · 작업중… · 검토중… · 정리중…)
- 2026-12-13 · 클로드 · 모델 고르기: 역할·1:1 창 모델 칸을 기본/가벼운/보통/좋은 목록으로, 작업 종류별 역할 추천 모델, 제미나이는 '기본 모델만' 표시
- 2026-12-13 · 코덱스 · 개발용 복사본에서 클로드 주간·모델별 한도 병합, 세 AI 자동·수동 갱신, 코덱스 이전 기록 조회와 사용량 화면 시험 추가
- 2026-12-13 · 코덱스 · 클로드 한도 도달 경고 우선 표시, 계정별 한도 분리, 공식 CLI auth status와 /usage 보고서로 전환, 계정 전환 회귀 시험 추가
- 2026-12-13 · 코덱스 · 사용량 자동 갱신은 로컬 기록 전용으로 변경, 로그인 확인용 제미나이 자동 조회 제거, 버튼에서만 /usage 실행, 한도 경고 유지·조회 중 계정 전환·외부 로그인 표시 수정 및 시험
- 2026-12-13 · 코덱스 · 코덱스 작업 성공 시 로그인 표시 갱신, 제미나이 로그인 전환 시 이전 한도 제거 및 마지막 수동 조회 결과만 표시, 모의 화면 회귀 시험 추가
- 2026-12-13 · 클로드 · 코덱스 지정 모델 선택(GPT-6.3·6.2 아스트라, 추론 수준 함께 적용), 모델 값 정리(cleanModel: 잘못된 값·다른 AI 전용 모델은 기본 모델로), 모델 미지원 오류 한국어 안내, AI 전환 시 모델 초기화, test/models.test.js 추가
- 2026-12-13 · 클로드 · 검토 지적 3건 수정: 코덱스 JSON 오류 이벤트(error/turn.failed)를 답이 아닌 오류로 처리(codexError), 제미나이 오류 안내가 '빈 답'으로 덮이던 if/else 연결 오류 수정, 코덱스 모델은 목록에 있는 것만 허용(main·renderer 동일). orchestrator·auth 시험 실패는 PC에 설치된 실제 agy.exe(PATH)가 가짜 agy보다 먼저 잡혀서임

- 2026-12-13 · 클로드 · 재검토 지적 2건 수정: 코덱스가 진행 메시지 뒤 최종 실패(turn.failed, 또는 turn.completed 없이 code≠0)하면 진행 글을 답으로 쓰지 않고 오류 우선(codexFailed), 오케스트레이터는 res.error 가 있으면 무조건 실패로 확정. 시험 환경 격리(test/isolate-env.js: 홈·LOCALAPPDATA 임시 폴더, PATH 에서 진짜 agy.exe 폴더 제외)로 orchestrator·auth 시험 통과. 회귀 시험 3개 추가
- 2026-12-13 · 클로드 · 재검토 3차 수정: codexFailed 가 진행 글 뒤 최종 error 이벤트만 오고 0으로 끝난 경우·신호 강제 종료(code null)도 실패로 판정, runProcess 가 종료 신호(signal) 전달. README 안내 정정(아스트라 확인은 `node .\dev.cjs` — `--snapshot`은 예전 사본, Node.js 22.12+, 최소 창 너비 980px). 회귀 시험 추가(전체 24개 통과)

## 2026-12-13 3차 검토 수정
- 코덱스: 깨진 JSON 줄이 있으면 실패, 마지막 agent_message 가 비면 앞선 진행 글을 쓰지 않음(`codexFailed`, `parseCodex`).
- 모든 AI: 종료 코드 0 이 아니거나 강제 종료면 진행 글을 답으로 쓰지 않음. 클로드 result.is_error 는 `claudeError` 로 오류 처리.
- `parseVerdict` 는 판정 문구가 없으면 'none'(통과 아님) → 수정 단계로 넘어가고 최대 횟수 뒤 팀장(passed=false).
- `test/isolate-env.js` 가 CODEX_HOME·CLAUDE_CONFIG_DIR·APPDATA 도 임시 홈으로 돌림. 회귀 시험 7개는 `test/models.test.js` 끝.
- 2026-12-13 · 코덱스 · 검토 마지막 줄 엄격 비교, 제미나이 실패·시간 초과와 코덱스 빈 최종 파일 처리, 시험 로그 격리, 1:1 읽기 전용과 방·역할별 모델 전달 시험 추가. 개발용 1:1에서 GPT-6.3 Astra 응답 1회 확인.
- 2026-12-13 · 코덱스 · 클로드·제미나이 최종 결과가 없으면 검토 중단, 코덱스 공통 추가 인자의 모델 지정 제외. 회귀 시험 추가 및 Electron 1:1·팀 역할 모델 선택과 저장 확인.
- 2026-12-13 · 코덱스 · 코덱스 최종 답 파일 누락 시 진행 글로 검토가 통과되던 문제를 고치고 회귀 시험 추가. 공백 경로의 제미나이 설정 파일을 가짜 CLI에서 직접 열어 검증.
