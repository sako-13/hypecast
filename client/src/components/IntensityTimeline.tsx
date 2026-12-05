import { useMemo, useRef } from 'react';
import { Activity } from 'lucide-react';
import type { Mode, Segment } from '../lib/types';
import { emotionColor, fmtTime } from '../lib/format';

interface Props {
  segments: Segment[];
  duration: number;
  currentTime: number;
  mode: Mode;
  onSeek: (t: number) => void;
  disabled: boolean;
}

const W = 1000;
const H = 84;

export function IntensityTimeline({ segments, duration, currentTime, mode, onSeek, disabled }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const dur = duration || Math.max(1, ...segments.map((s) => s.end));

  const path = useMemo(() => {
    if (!segments.length) return { line: '', area: '' };
    const pts: [number, number][] = [[0, H]];
    segments.forEach((s) => {
      const x0 = (s.start / dur) * W;
      const x1 = (s.end / dur) * W;
      const y = H - 6 - s.intensity * (H - 14);
      pts.push([x0 + (x1 - x0) * 0.15, y], [x0 + (x1 - x0) * 0.85, y]);
    });
    pts.push([W, H]);
    // smooth with quadratic midpoints
    let d = `M ${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [x, y] = pts[i];
      const [nx, ny] = pts[i + 1];
      d += ` Q ${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`;
    }
    d += ` L ${W} ${H}`;
    return { line: d, area: `${d} Z` };
  }, [segments, dur]);

  const seekFromEvent = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || disabled) return;
    onSeek(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * dur);
  };

  const pct = Math.min(100, (currentTime / dur) * 100);
  const ticks = Array.from({ length: 6 }, (_, i) => (dur * i) / 5);

  return (
    <section className="panel timeline">
      <div className="panel-head">
        <span className="panel-title"><Activity size={14} /> Commentary Intensity</span>
        <span className="muted mono">{mode === 'steered' ? 'Emotion-steered curve' : 'Neutral (flat) delivery'}</span>
      </div>

      <div
        ref={ref}
        className={`tl-track ${disabled ? 'is-disabled' : ''}`}
        onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); seekFromEvent(e.clientX); }}
        onPointerMove={(e) => { if (e.buttons === 1) seekFromEvent(e.clientX); }}
      >
        {segments.length ? (
          <>
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="tl-svg">
              <defs>
                <linearGradient id="tlFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--lime)" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="var(--lime)" stopOpacity="0" />
                </linearGradient>
              </defs>
              {[0.25, 0.5, 0.75].map((g) => (
                <line key={g} x1="0" x2={W} y1={H * g} y2={H * g} className="tl-grid" />
              ))}
              <path d={path.area} fill="url(#tlFill)" className="tl-area" />
              <path d={path.line} className="tl-line" vectorEffect="non-scaling-stroke" />
            </svg>
            <div className="tl-blocks">
              {segments.map((s) => (
                <span
                  key={s.id}
                  className={`tl-block ${currentTime >= s.start && currentTime < s.end ? 'is-active' : ''}`}
                  style={{
                    left: `${(s.start / dur) * 100}%`,
                    width: `${((s.end - s.start) / dur) * 100}%`,
                    background: emotionColor(s.emotion),
                  }}
                  title={`${fmtTime(s.start)} · ${s.emotion}${s.event ? ` · ${s.event}` : ''}`}
                />
              ))}
            </div>
            {segments.filter((s) => s.event).map((s) => (
              <span key={`ev-${s.id}`} className="tl-event" style={{ left: `${(s.start / dur) * 100}%` }}>
                {s.event}
              </span>
            ))}
          </>
        ) : (
          <div className="tl-empty">Generate commentary to see the intensity curve</div>
        )}
        <div className="tl-playhead" style={{ left: `${pct}%` }} />
      </div>
      <div className="tl-ticks mono">
        {ticks.map((t, i) => <span key={i}>{fmtTime(t)}</span>)}
      </div>
    </section>
  );
}
