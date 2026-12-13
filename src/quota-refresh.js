// 각 회사의 응답을 받는 대로 게시합니다. 작업 중 겹친 요청은 끝난 뒤 한 번만 보충합니다.
function createQuotaRefresh(readers, publish, manualReaders = {}) {
  let stopped = false;
  const states = Object.create(null);
  const all = { ...readers, ...manualReaders };
  for (const id of Object.keys(all)) states[id] = { last: -Infinity, retryAt: 0 };

  function one(id, reason) {
    const state = states[id];
    if (stopped || !state) return;
    // 자동 타이머와 완료 후 재시도가 수동 전용 명령을 예약할 수 없게 합니다.
    if (Object.hasOwn(manualReaders, id) && reason !== 'manual') return;
    const trailing = reason === 'completed' || reason === 'reset';
    if (state.pending) {
      if (trailing) state.again = true;
      return state.pending;
    }
    const now = Date.now();
    if (now < state.retryAt) return;
    const cooldown = reason === 'focus' ? 45000 : reason === 'manual' ? 5000 : reason === 'login' ? 0 : 15000;
    const delay = state.last + cooldown - now;
    if (delay > 0) {
      if (trailing && !state.timer) {
        state.timer = setTimeout(() => {
          state.timer = null;
          one(id, reason);
        }, delay);
      }
      return state.result;
    }
    clearTimeout(state.timer);
    state.timer = null;
    state.last = now;
    state.pending = Promise.resolve().then(() => {
      if (!stopped && state === states[id]) return all[id]();
    }).then(result => {
      if (stopped || state !== states[id]) return;
      state.result = result;
      state.retryAt = result?.retryAt || 0;
      publish(id, result, now);
      return result;
    }).catch(() => { state.result = null; }).finally(() => {
      state.pending = null;
      if (state.again && state === states[id]) {
        state.again = false;
        one(id, 'completed');
      }
    });
    return state.pending;
  }
  function refresh(reason) {
    return Promise.all(Object.keys(reason === 'manual' ? all : readers).map(id => one(id, reason)));
  }
  const interval = setInterval(() => refresh('interval'), 90000);
  function stop() {
    stopped = true;
    clearInterval(interval);
    for (const state of Object.values(states)) clearTimeout(state.timer);
  }
  function invalidate(id) {
    if (!states[id]) return;
    clearTimeout(states[id].timer);
    states[id] = { last: -Infinity, retryAt: 0 };
  }
  return { one, refresh, stop, invalidate };
}

module.exports = { createQuotaRefresh };
