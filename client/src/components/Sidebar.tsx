import { useEffect, useRef } from 'react';
import { Compass, FlaskConical, Flag, ListOrdered, Volume2 } from 'lucide-react';
import type { DataSource, Mode, Segment, Status } from '../lib/types';
import { emotionColor, emotionDirection, fmtTime } from '../lib/format';

interface Props {
  segments: Segment[];
  activeId: Segment['id'] | null;
  speakingId: Segment['id'] | null;
  mode: Mode;
  source: DataSource;
  status: Status;
  audioIds: Set<Segment['id']>;
  onSeek: (t: number) => void;
}

export function Sidebar({ segments, activeId, speakingId, mode, source, status, audioIds, onSeek }: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const active = segments.find((s) => s.id === activeId) ?? null;
  const events = segments.filter((s) => s.event);

  useEffect(() => {
    const el = listRef.current?.querySelector('.seg.is-active');
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeId]);

  const color = active ? emotionColor(active.emotion) : 'var(--muted)';

  return (
    <aside className="sidebar">
      {source === 'mock' && (
        <div className="mock-banner">
          <FlaskConical size={14} />
          <div>
            <strong>Mock commentary + test tones</strong>
            <span>Hand-written placeholder text with synthetic beep audio for testing sync. Not produced by AI analysis.</span>
          </div>
        </div>
      )}

      <section className="panel direction" style={{ ['--emo' as string]: color }}>
        <div className="panel-head">
          <span className="panel-title"><Compass size={14} /> Emotional Direction</span>
          <span className="muted mono">{mode.toUpperCase()}</span>
        </div>
        {active ? (
          <div className="dir-body">
            <div className="dir-row">
              <span className="dir-emotion">{active.emotion}</span>
              <span className="dir-int mono">{Math.round(active.intensity * 100)}<small>%</small></span>
            </div>
            <div className="meter"><span style={{ width: `${active.intensity * 100}%` }} /></div>
            <p className="dir-note">{emotionDirection(active.emotion, mode)}</p>
          </div>
        ) : (
          <p className="empty-note">
            {segments.length ? 'Play the clip to see live delivery direction.' : 'No commentary yet.'}
          </p>
        )}
      </section>

      <section className="panel events">
        <div className="panel-head">
          <span className="panel-title"><Flag size={14} /> Detected Events</span>
          <span className="count mono">{events.length}</span>
        </div>
        {events.length ? (
          <div className="event-chips">
            {events.map((s) => (
              <button
                key={s.id}
                className={`event-chip ${s.id === activeId ? 'is-active' : ''}`}
                onClick={() => onSeek(s.start)}
              >
                <span className="mono">{fmtTime(s.start)}</span> {s.event}
              </button>
            ))}
          </div>
        ) : (
          <p className="empty-note">{status === 'analyzing' ? 'Detecting…' : 'No events detected yet.'}</p>
        )}
      </section>

      <section className="panel segments">
        <div className="panel-head">
          <span className="panel-title"><ListOrdered size={14} /> Commentary Segments</span>
          <span className="count mono">{segments.length}</span>
        </div>
        <div className="seg-list" ref={listRef}>
          {status === 'analyzing' && !segments.length &&
            Array.from({ length: 5 }).map((_, i) => <div key={i} className="seg skeleton" />)}
          {segments.map((s) => (
            <button
              key={s.id}
              className={`seg ${s.id === activeId ? 'is-active' : ''} ${s.id === speakingId ? 'is-speaking' : ''}`}
              style={{ ['--emo' as string]: emotionColor(s.emotion) }}
              onClick={() => onSeek(s.start)}
            >
              <div className="seg-meta">
                <span className="seg-time mono">{fmtTime(s.start)}–{fmtTime(s.end)}</span>
                <span className="seg-emo">{s.emotion}</span>
                {s.event && <span className="seg-event">{s.event}</span>}
                {s.id === speakingId ? (
                  <span className="seg-eq" aria-label="Playing"><i /><i /><i /></span>
                ) : audioIds.has(s.id) ? (
                  <Volume2 size={12} className="seg-audio" />
                ) : null}
              </div>
              <p className="seg-text">{s.text}</p>
              <div className="seg-bar"><span style={{ width: `${s.intensity * 100}%` }} /></div>
            </button>
          ))}
          {!segments.length && status !== 'analyzing' && (
            <p className="empty-note">Upload a clip and hit <b>Generate Commentary</b>.</p>
          )}
        </div>
      </section>
    </aside>
  );
}
