// A small single-series daily bar chart in plain SVG (no chart library).
// One measure per chart on purpose — records and logins have different
// scales, so they get a chart each rather than two y-axes. Hover a bar for its
// exact value (SVG <title>). No hooks: usable from server and client components.

export interface DailyBarPoint {
  day: string; // YYYY-MM-DD
  value: number;
}

const W = 600;
const H = 150;
const PAD_LEFT = 34;
const PAD_BOTTOM = 20;
const PAD_TOP = 8;

function shortDay(day: string): string {
  const [, m, d] = day.split('-');
  return `${Number(d)}/${Number(m)}`;
}

export default function DailyBarChart({ title, points, unit }: { title: string; points: DailyBarPoint[]; unit: string }) {
  const max = Math.max(1, ...points.map((p) => p.value));
  const plotW = W - PAD_LEFT;
  const plotH = H - PAD_BOTTOM - PAD_TOP;
  const slot = points.length ? plotW / points.length : plotW;
  const barW = Math.max(2, slot - 2); // 2px surface gap between bars
  const total = points.reduce((n, p) => n + p.value, 0);
  const labelEvery = Math.max(1, Math.ceil(points.length / 6));

  return (
    <figure style={{ margin: 0 }}>
      <figcaption style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
        <span>{title}</span>
        <span style={{ color: 'var(--mx-ink-muted)', fontWeight: 600 }}>{total.toLocaleString('en-IN')} {unit}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${title}: ${total} ${unit} over ${points.length} days`} style={{ display: 'block' }}>
        {[0, 0.5, 1].map((f) => {
          const y = PAD_TOP + plotH - f * plotH;
          return (
            <g key={f}>
              <line x1={PAD_LEFT} x2={W} y1={y} y2={y} stroke="var(--mx-border)" strokeWidth={1} />
              <text x={PAD_LEFT - 6} y={y + 4} textAnchor="end" fontSize={10} fill="var(--mx-ink-muted)">
                {Math.round(max * f).toLocaleString('en-IN')}
              </text>
            </g>
          );
        })}
        {points.map((p, i) => {
          const h = (p.value / max) * plotH;
          const x = PAD_LEFT + i * slot + 1;
          const y = PAD_TOP + plotH - h;
          return (
            <g key={p.day}>
              {/* Full-height hit target, larger than the bar. */}
              <rect x={x - 1} y={PAD_TOP} width={slot} height={plotH} fill="transparent">
                <title>{`${p.day}: ${p.value.toLocaleString('en-IN')} ${unit}`}</title>
              </rect>
              {h > 0 && (
                <path
                  d={`M${x},${y + h} V${y + Math.min(2, h)} Q${x},${y} ${x + Math.min(2, barW / 2)},${y} H${x + barW - Math.min(2, barW / 2)} Q${x + barW},${y} ${x + barW},${y + Math.min(2, h)} V${y + h} Z`}
                  fill="var(--mx-brand)"
                  pointerEvents="none"
                />
              )}
              {i % labelEvery === 0 && (
                <text x={x + barW / 2} y={H - 5} textAnchor="middle" fontSize={10} fill="var(--mx-ink-muted)">
                  {shortDay(p.day)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
