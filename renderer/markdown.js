// 아주 작은 마크다운 표시기: 코드 블록, 인라인 코드, 굵게, 제목, 목록, 링크
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function inlineMd(s) {
  return s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>');
}

function renderMarkdown(text) {
  const parts = String(text || '').split(/```/);
  let html = '';
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const body = part.replace(/^[\w+-]*\n/, '');
      html += `<pre><code>${escapeHtml(body.replace(/\n$/, ''))}</code></pre>`;
      return;
    }
    const lines = escapeHtml(part).split('\n');
    let list = null;
    const flush = () => {
      if (list) html += `</${list}>`;
      list = null;
    };
    for (const raw of lines) {
      const line = raw;
      let m;
      if ((m = line.match(/^\s*[-*]\s+(.*)/))) {
        if (list !== 'ul') { flush(); html += '<ul>'; list = 'ul'; }
        html += `<li>${inlineMd(m[1])}</li>`;
      } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) {
        if (list !== 'ol') { flush(); html += '<ol>'; list = 'ol'; }
        html += `<li>${inlineMd(m[1])}</li>`;
      } else if ((m = line.match(/^#{1,6}\s+(.*)/))) {
        flush();
        html += `<div class="md-h">${inlineMd(m[1])}</div>`;
      } else if (line.trim() === '') {
        flush();
        html += '<div class="md-gap"></div>';
      } else {
        flush();
        html += `<div>${inlineMd(line)}</div>`;
      }
    }
    flush();
  });
  return html.replace(/^(<div class="md-gap"><\/div>)+|(<div class="md-gap"><\/div>)+$/g, '');
}
