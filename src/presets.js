// 작업 종류별 추천: 역할마다 어떤 AI를 먼저 고를지(연결된 것 중에서)와 역할별 추천 지시 문장.
// prefer 의 순서대로 연결된 AI를 고르고, 만들기와 검토는 가능하면 서로 다르게 합니다.
const PRESETS = [
  {
    key: 'site',
    label: '사이트 만들기',
    desc: '가게·소개·랜딩 페이지 같은 웹사이트',
    design: true,
    // 역할별 추천 모델: light 가벼운(짧은 일·사용량 적음) · normal 보통 · strong 좋은(어려운 일)
    models: { lead: 'light', design: 'strong', build: 'normal', review: 'strong' },
    prefer: { lead: ['claude', 'codex', 'gemini'], design: ['gemini', 'claude', 'codex'], build: ['claude', 'codex', 'gemini'], review: ['codex', 'gemini', 'claude'] },
    instructions: {
      lead: '끝나면 만든 파일 이름과 여는 방법(index.html 을 두 번 눌러 열기 등)을 알려 주세요.',
      design: '페이지 구성(섹션 순서), 꼭 들어갈 정보(연락처·영업시간·휴무일·위치), 휴대폰 화면 배치를 정리하세요. 빠지기 쉬운 정보를 꼭 짚어 주세요.',
      build: '브라우저에서 바로 열리는 반응형 사이트를 만드세요(index.html, 필요하면 style.css·script.js). 외부 서비스 키가 필요한 기능은 넣지 말고 자리만 표시하세요. 이미지가 없으면 자리 표시로 두세요.',
      review: '파일을 직접 열어 확인하세요: 요청한 정보 누락, 휴대폰 폭(360px)에서 넘치는 요소, 깨진 링크, 오타, 이미지 대체 텍스트와 글자 대비.',
    },
  },
  {
    key: 'blog',
    label: '블로그 자동발행',
    desc: '글 쓰기 + 블로그에 올리는 스크립트',
    design: true,
    // 역할별 추천 모델: light 가벼운(짧은 일·사용량 적음) · normal 보통 · strong 좋은(어려운 일)
    models: { lead: 'light', design: 'normal', build: 'normal', review: 'strong' },
    prefer: { lead: ['claude', 'codex', 'gemini'], design: ['gemini', 'claude', 'codex'], build: ['claude', 'codex', 'gemini'], review: ['gemini', 'codex', 'claude'] },
    instructions: {
      lead: '발행 전 확인할 것(글 내용, 발행 시각, 필요한 키 이름)을 정리해 알려 주세요. 실제 발행은 사용자가 승인한 뒤에만 한다고 밝혀 주세요.',
      design: '글 주제, 독자, 제목 후보 3개, 목차, 검색 키워드, 발행 일정을 정하세요.',
      build: 'posts 폴더에 마크다운 글을 쓰고, publish 폴더에 발행 스크립트를 만드세요. 블로그 API 키나 비밀번호는 .env 파일에서 읽게 하고 값은 절대 파일에 쓰지 마세요(.env.example 에 이름만). 실제 발행은 하지 말고, 미리보기(dry-run)만 되게 하세요.',
      review: '사실 오류, 출처 없는 주장, 과장된 제목, 맞춤법, 저작권 문제가 될 인용을 확인하세요. 스크립트에 키 값이 들어 있지 않은지, dry-run 이 기본인지 확인하세요.',
    },
  },
  {
    key: 'price',
    label: '최저가 찾기',
    desc: '여러 판매처 가격 비교표',
    design: false,
    // 역할별 추천 모델: light 가벼운(짧은 일·사용량 적음) · normal 보통 · strong 좋은(어려운 일)
    models: { lead: 'light', design: 'light', build: 'normal', review: 'normal' },
    prefer: { lead: ['claude', 'codex', 'gemini'], design: ['gemini', 'claude', 'codex'], build: ['gemini', 'claude', 'codex'], review: ['claude', 'codex', 'gemini'] },
    instructions: {
      lead: '가장 싼 곳 한 곳과 그 이유(배송비 포함 합계)를 한 줄로 알려 주고, 가격은 바뀔 수 있다고 밝혀 주세요.',
      design: '비교할 상품의 정확한 조건(모델명, 용량, 옵션)과 찾아볼 판매처 목록을 정하세요.',
      build: '웹에서 여러 판매처의 가격을 찾아 results.md 에 표로 정리하세요: 판매처, 상품명(옵션 포함), 가격, 배송비, 합계, 링크, 확인 시각. 실제 페이지에서 확인한 가격만 적고, 확인 못 한 곳은 "확인 못 함"으로 적으세요.',
      review: '같은 상품인지(모델명·용량·옵션), 배송비를 더한 합계가 맞는지, 링크가 그 상품 페이지인지, 확인 시각이 적혔는지 검토하세요. 지어낸 것 같은 가격은 꼭 지적하세요.',
    },
  },
  {
    key: 'writing',
    label: '글·기획서 쓰기',
    desc: '보고서, 제안서, 소개글, 기획안',
    design: false,
    // 역할별 추천 모델: light 가벼운(짧은 일·사용량 적음) · normal 보통 · strong 좋은(어려운 일)
    models: { lead: 'light', design: 'normal', build: 'strong', review: 'normal' },
    prefer: { lead: ['claude', 'codex', 'gemini'], design: ['gemini', 'claude', 'codex'], build: ['claude', 'gemini', 'codex'], review: ['gemini', 'codex', 'claude'] },
    instructions: {
      lead: '완성된 문서 파일 이름과 핵심 내용 한 줄을 알려 주세요.',
      design: '독자, 목적, 분량, 목차를 정하세요.',
      build: '결과를 마크다운 파일(문서이름.md)로 작업 폴더에 쓰세요. 숫자나 사실은 출처를 함께 적고, 모르는 것은 지어내지 말고 빈칸으로 표시하세요.',
      review: '요청한 목적에 맞는지, 논리 흐름, 근거 없는 숫자, 맞춤법, 너무 긴 문장을 확인하세요.',
    },
  },
  {
    key: 'data',
    label: '엑셀·데이터 정리',
    desc: 'CSV·엑셀 정리, 집계, 표 만들기',
    design: false,
    // 역할별 추천 모델: light 가벼운(짧은 일·사용량 적음) · normal 보통 · strong 좋은(어려운 일)
    models: { lead: 'light', design: 'normal', build: 'normal', review: 'normal' },
    prefer: { lead: ['claude', 'codex', 'gemini'], design: ['gemini', 'claude', 'codex'], build: ['codex', 'claude', 'gemini'], review: ['claude', 'gemini', 'codex'] },
    instructions: {
      lead: '결과 파일 이름과 숫자 요약(행 수, 합계 등)을 알려 주세요.',
      design: '입력 파일의 열 구성과 원하는 결과 형태를 정리하세요.',
      build: '원본 파일은 고치지 말고 결과를 새 파일(결과_원본이름.csv 등)로 만드세요. 처리 과정은 스크립트로 남겨 다시 돌릴 수 있게 하세요.',
      review: '행 수가 맞는지, 빈 값·중복·형식 오류 처리, 합계를 원본과 대조해 확인하세요.',
    },
  },
  {
    key: 'app',
    label: '프로그램 만들기',
    desc: '작은 도구, 자동화 스크립트, 앱',
    design: true,
    // 역할별 추천 모델: light 가벼운(짧은 일·사용량 적음) · normal 보통 · strong 좋은(어려운 일)
    models: { lead: 'light', design: 'strong', build: 'strong', review: 'strong' },
    prefer: { lead: ['claude', 'codex', 'gemini'], design: ['gemini', 'claude', 'codex'], build: ['claude', 'codex', 'gemini'], review: ['codex', 'gemini', 'claude'] },
    instructions: {
      lead: '실행 방법(명령 한 줄)과 남은 한계를 알려 주세요.',
      design: '기능 목록, 파일 구성, 예외 상황(빈 입력, 잘못된 값, 파일 없음)을 정리하세요.',
      build: '실행 방법을 README.md 에 적고, 가능하면 간단한 테스트도 함께 만드세요. 설치가 필요한 패키지는 목록으로 남기세요.',
      review: '코드를 읽고 예외 상황, 잘못된 입력 처리, 보안 문제(비밀값 하드코딩), 실행 방법이 맞는지 확인하세요.',
    },
  },
];

function getPreset(key) {
  return PRESETS.find((p) => p.key === key) || null;
}

module.exports = { PRESETS, getPreset };
