import { NextRequest, NextResponse } from 'next/server';
import { publicOrigin } from '@/lib/hiring/publicCareers';

// PUBLIC — the embeddable careers widget for a company website:
//
//   <div id="matrixiq-careers"></div>
//   <script src="https://<matrixiq>/api/public/careers/widget.js" data-connector="wc_…" async></script>
//
// It reads the public job feed and lists the open jobs, each linking to its
// MatrixIQ application page (the application itself is never framed: the
// app refuses to be shown in an iframe). Text is inserted with textContent,
// never as HTML, so job content cannot inject markup into the host page.
export function GET(request: NextRequest) {
  const origin = JSON.stringify(publicOrigin(request));
  const script = `(function () {
  var ORIGIN = ${origin};
  var me = document.currentScript;
  var connector = (me && me.getAttribute('data-connector')) || '';
  var targetId = (me && me.getAttribute('data-target')) || 'matrixiq-careers';
  var mount = document.getElementById(targetId);
  if (!mount) return;
  function el(tag, style, text) {
    var n = document.createElement(tag);
    if (style) n.setAttribute('style', style);
    if (text != null) n.textContent = text;
    return n;
  }
  var TYPE = { full_time: 'Full-time', part_time: 'Part-time', contract: 'Contract', internship: 'Internship', temporary: 'Temporary' };
  var MODE = { onsite: 'On-site', remote: 'Remote', hybrid: 'Hybrid' };
  mount.textContent = 'Loading open positions…';
  fetch(ORIGIN + '/api/public/careers/jobs' + (connector ? '?c=' + encodeURIComponent(connector) : ''), { credentials: 'omit' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (feed) {
      mount.textContent = '';
      var wrap = el('div', 'font-family:inherit;display:grid;gap:12px');
      if (!feed.jobs || !feed.jobs.length) {
        wrap.appendChild(el('p', 'margin:0;color:#64748b', 'There are no open positions right now. Please check back later.'));
      }
      (feed.jobs || []).forEach(function (job) {
        var card = el('a', 'display:block;padding:16px 18px;border:1px solid #e2e8f0;border-radius:10px;text-decoration:none;color:inherit;background:#fff');
        card.href = job.apply_url;
        card.target = '_blank';
        card.rel = 'noopener';
        card.appendChild(el('div', 'font-weight:600;font-size:16px;margin-bottom:4px;color:#0f172a', job.title));
        var meta = [job.department, TYPE[job.employment_type] || '', MODE[job.work_mode] || '', job.location].filter(Boolean).join(' · ');
        card.appendChild(el('div', 'font-size:13px;color:#64748b', meta));
        if (job.summary) card.appendChild(el('div', 'font-size:14px;color:#334155;margin-top:8px', job.summary));
        card.appendChild(el('div', 'font-size:13px;font-weight:600;margin-top:10px;color:' + (feed.primaryColor || '#111827'), 'View & apply →'));
        wrap.appendChild(card);
      });
      mount.appendChild(wrap);
    })
    .catch(function () { mount.textContent = 'Open positions could not be loaded right now.'; });
})();
`;
  return new NextResponse(script, {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin'
    }
  });
}
