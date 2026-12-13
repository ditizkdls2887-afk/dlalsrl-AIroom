const { mergeLimits } = require('./usage');

// 확인된 계정의 한도만 화면에 넘깁니다. 로그인 전의 작업은 같은 계정으로 돌아와도 무효입니다.
function createClaudeLimits(data, account, report, changed, onAccount = () => {}, profile = () => null) {
  delete data.limits.claude; // 계정 구분이 없던 버전의 기록
  const cache = data.claudeLimitsByAccount ||= {};
  let current = null;
  let checking = null;
  let unavailable = false;
  let loggedIn = null;

  function invalidate() {
    checking = current = null;
    unavailable = false;
    loggedIn = null;
    onAccount(null, true);
    changed();
  }

  function check(fresh = false) {
    // 버튼을 누르기 전에 시작한 인증 검사까지 끝난 뒤 현재 계정을 다시 확인합니다.
    if (checking) return fresh ? checking.then(() => check()) : checking;
    const request = Promise.all([Promise.resolve().then(account).catch(() => null),
      Promise.resolve().then(profile).catch(() => null)]).then(([info, marker]) => {
      if (request !== checking) return null;
      checking = null;
      loggedIn = info?.loggedIn ?? (info?.key ? true : null);
      const key = loggedIn ? info?.key || null : null;
      const switched = key !== (current?.key ?? null);
      if (switched) current = key ? { key, marker } : null;
      else if (current) current.marker = marker;
      onAccount(loggedIn, switched);
      if (switched || !current) {
        unavailable = !current;
        changed();
      }
      return current;
    });
    checking = request;
    return request;
  }

  function update(scope, limits, at, source = 'run') {
    if (!scope || current !== scope) return false;
    const next = mergeLimits(cache[scope.key], limits, at, source);
    if (next && next !== cache[scope.key]) {
      cache[scope.key] = next;
      changed(true);
      return true;
    }
    return false;
  }

  async function checkLocal() {
    const scope = current;
    if (!scope || checking) return;
    const marker = await profile();
    if (scope === current && !checking && scope.marker !== marker) invalidate();
  }

  async function read(scope) {
    if (scope === undefined) scope = await check();
    if (!scope || scope !== current) return null;
    const result = await Promise.resolve().then(report).catch(() => null);
    // 외부 터미널에서 /usage 실행 도중 계정이 바뀐 경우도 버립니다.
    if (scope !== current || await check() !== scope) return null;
    return { scope, result };
  }

  function publish(response, at) {
    if (!response || response.scope !== current) return;
    unavailable = !response.result?.ok;
    if (!update(current, response.result?.limits, at, 'quota')) changed();
  }

  return { invalidate, check, checkLocal, read, publish, update,
    get loggedIn() { return loggedIn; },
    get scope() { return current; },
    get limits() { return current ? cache[current.key] || null : null; },
    get unavailable() { return unavailable; } };
}

module.exports = { createClaudeLimits };
