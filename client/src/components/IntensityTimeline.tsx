import { useMemo, useRef } from 'react';
import { Activity, Flag, Flame } from 'lucide-react';
import type { Mode, Segment } from '../lib/types';
import { emotionColor, fmtTime } from '../lib/format';

interface Props {
  segments: Segment[]; // active mode — plotted exactly as returned by the backend
  compare: Segment[]; // other mode, drawn as a faint ghost for A/B
  duration: number;
  currentTime: number;
  mode: Mode;
  highlightId: Segment['id'] | null;
  onSeek: (t: number) => void;
  disabled: boolean;
}

const W = 1000;
const H = 100;
const PAD_T = 22; // room for event flags
const PAD_B = 12; // room for emotion band

/** One plotted point per segment, at the segment's midpoint, y = its real intensity. */
function points(segs: Segment[], dur: number) {
  return [...segs]
    .sort((a, b) => a.start - b.start)
    .map((s) => ({
      seg: s,
      x: (((s.start + s.end) / 2) / dur) * W,
      y: H - PAD_B - s.intensity * (H - PAD_T - PAD_B),
    }));
}

/** Smooth path with horizontal tangents — passes exactly through each point, never overshoots. */
function linePath(pts: { x: number; y: number }[]) {
  if (!pts.length) return '';
  let d = `M 0 ${pts[0].y} L ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1];
    const c = pts[i];
    const mx = (p.x + c.x) / 2;
    d += ` C ${mx} ${p.y} ${mx} ${c.y} ${c.x} ${c.y}`;
  }
  return `${d} L ${W} ${pts[pts.length - 1].y}`;
}

export function IntensityTimeline({ segments, compare, duration, currentTime, mode, highlightId, onSeek, disabled }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const dur = duration || Math.max(1, ...segments.map((s) => s.end), ...compare.map((s) => s.end));

  const main = useMemo(() => points(segments, dur), [segments, dur]);
  const ghost = useMemo(() => points(compare, dur), [compare, dur]);
  const line = useMemo(() => linePath(main), [main]);
  const ghostLine = useMemo(() => linePath(ghost), [ghost]);
  const area = line ? `${line} L ${W} ${H - PAD_B} L 0 ${H - PAD_B} Z` : '';

  const seekFromEvent = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || disabled) return;
    onSeek(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * dur);
  };

  const pct = Math.min(100, (currentTime / dur) * 100);
  const ticks = Array.from({ length: 6 }, (_, i) => (dur * i) / 5);
  const accent = mode === 'steered' ? 'var(--lime)' : 'var(--neutral-line)';

  return (
    <section className="panel timeline" style={{ ['--tl' as string]: accent }}>
      <div className="panel-head">
        <span className="panel-title"><Activity size={14} /> Commentary Intensity</span>
        <span className="tl-legend mono">
          <span className="lg lg-main">{mode === 'steered' ? 'Steered' : 'Neutral'}</span>
          {ghost.length > 0 && <span className="lg lg-ghost">{mode === 'steered' ? 'Neutral' : 'Steered'}</span>}
        </span>
      </div>

      <div
        ref={ref}
        className={`tl-track ${disabled ? 'is-disabled' : ''}`}
        onPointerDown={(e) => {
          if ((e.target as Element).closest('.tl-hit')) return;
          (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
          seekFromEvent(e.clientX);
        }}
        onPointerMove={(e) => { if (e.buttons === 1 && !(e.target as Element).closest('.tl-hit')) seekFromEvent(e.clientX); }}
      >
        {main.length ? (
          <>
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="tl-svg">
              <defs>
                <linearGradient id="tlFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={accent} stopOpacity="0.4" />
                  <stop offset="100%" stopColor={accent} stopOpacity="0" />
                </linearGradient>
                <clipPath id="tlPlayed"><rect x="0" y="0" width={(pct / 100) * W} height={H} /></clipPath>
              </defs>
              {[0.25, 0.5, 0.75].map((g) => {
                const y = H - PAD_B - g * (H - PAD_T - PAD_B);
                return <line key={g} x1="0" x2={W} y1={y} y2={y} className="tl-grid" />;
              })}
              {ghostLine && <path d={ghostLine} className="tl-ghost" vectorEffect="non-scaling-stroke" />}
              <path d={area} fill="url(#tlFill)" opacity={0.35} />
              <path d={area} fill="url(#tlFill)" clipPath="url(#tlPlayed)" />
              <path d={line} className="tl-line" vectorEffect="non-scaling-stroke" />
            </svg>

            {/* emotion band */}
            <div className="tl-blocks">
              {segments.map((s) => (
                <span
                  key={s.id}
                  className={`tl-block ${currentTime >= s.start && currentTime < s.end ? 'is-active' : ''}`}
                  style={{ left: `${(s.start / dur) * 100}%`, width: `${((s.end - s.start) / dur) * 100}%`, background: emotionColor(s.emotion) }}
                />
              ))}
            </div>

            {/* data points — one per segment, real intensity */}
            {main.map(({ seg, x, y }) => {
              const active = currentTime >= seg.start && currentTime < seg.end;
              return (
                <button
                  key={`pt-${seg.id}`}
                  className={`tl-hit tl-point ${active ? 'is-active' : ''}`}
                  style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, ['--emo' as string]: emotionColor(seg.emotion) }}
                  onClick={() => onSeek(seg.start)}
                  disabled={disabled}
                  aria-label={`Seek to ${fmtTime(seg.start)}, ${seg.emotion}, intensity ${Math.round(seg.intensity * 100)}%`}
                >
                  {seg.id === highlightId && <span className="tl-peak"><Flame size={10} /></span>}
                  <span className="tl-tip mono">
                    {fmtTime(seg.start)} · <b>{seg.emotion}</b> · {Math.round(seg.intensity * 100)}%
                  </span>
                </button>
              );
            })}

            {/* event flags — click to seek */}
            {segments.filter((s) => s.event).map((s) => (
              <button
                key={`ev-${s.id}`}
                className="tl-hit tl-event"
                style={{ left: `${(s.start / dur) * 100}%`, maxWidth: `calc(${((s.end - s.start) / dur) * 100}% - 4px)` }}
                onClick={() => onSeek(s.start)}
                disabled={disabled}
                title={`${s.event} · ${fmtTime(s.start)}`}
              >
                <Flag size={9} /> {s.event}
              </button>
            ))}
          </>
        ) : (
          <div className="tl-empty">Intensity curve appears once commentary is generated</div>
        )}
        <div className="tl-playhead" style={{ left: `${pct}%` }} />
      </div>
      <div className="tl-ticks mono">
        {ticks.map((t, i) => <span key={i}>{fmtTime(t)}</span>)}
      </div>
    </section>
  );
}
