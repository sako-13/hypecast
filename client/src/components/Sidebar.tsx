import { useEffect, useRef } from 'react';
import { Flag, Flame, ListOrdered, Mic, Volume2 } from 'lucide-react';
import type { Mode, Segment } from '../lib/types';
import { fmtTime } from '../lib/format';
import { deliveryNote, emotionStyle, steeringDial } from '../lib/emotions';
import { EmotionTag } from './EmotionTag';

interface Props {
  segments: Segment[];
  activeId: Segment['id'] | null;
  speakingId: Segment['id'] | null;
  highlightId: Segment['id'] | null;
  currentTime: number;
  mode: Mode;
  busy: boolean;
  audioIds: Set<Segment['id']>;
  onSeek: (t: number) => void;
}

export function Sidebar({ segments, activeId, speakingId, highlightId, currentTime, mode, busy, audioIds, onSeek }: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const active = segments.find((s) => s.id === activeId) ?? null;
  const events = segments.filter((s) => s.event);

  useEffect(() => {
    const el = listRef.current?.querySelector('.seg.is-active');
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeId]);

  const style = active ? emotionStyle(active.emotion) : null;
  const progress = active ? Math.min(1, Math.max(0, (currentTime - active.start) / Math.max(0.01, active.end - active.start))) : 0;

  return (
    <aside className="sidebar">
      <section className="panel now" style={{ ['--emo' as string]: style?.color ?? 'var(--dim)' }}>
        <div className="panel-head">
          <span className="panel-title"><Mic size={14} /> Now Commentating</span>
          <span className={`now-mode m-${mode}`}>{mode === 'steered' ? 'B · Steered' : 'A · Neutral'}</span>
        </div>
        {active ? (
          <div key={`${active.id}-${mode}`} className="now-body">
            <div className="now-row">
              <EmotionTag emotion={active.emotion} size="md" />
              {active.event && <span className="seg-event">{active.event}</span>}
              <span className="now-int mono">{Math.round(active.intensity * 100)}<small>%</small></span>
            </div>
            <p className="now-text">“{active.text}”</p>
            <div className="meter"><span style={{ width: `${active.intensity * 100}%` }} /></div>
            {(() => {
              const d = steeringDial(active.emotion, active.intensity);
              return mode === 'steered' && d ? (
                <div className="steer-readout">
                  <span className="steer-k">Deepgram steering</span>
                  <span className="steer-dial mono">{d.dial}</span>
                  <span className="steer-gain"><span style={{ width: `${(d.gain / 1) * 100}%` }} /></span>
                  <span className="steer-v mono">{d.gain.toFixed(2)}</span>
                </div>
              ) : (
                <div className="steer-readout is-off">
                  <span className="steer-k">Deepgram steering</span>
                  <span className="steer-dial mono">off · plain voice</span>
                </div>
              );
            })()}
            <p className="dir-note"><b>Delivery:</b> {deliveryNote(active.emotion, mode === 'steered')}</p>
          </div>
        ) : (
          <p className="empty-note">
            {segments.length ? 'Waiting for the next commentary moment…' : busy ? 'Commentary is being generated…' : 'Upload a clip and generate commentary.'}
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
                style={{ ['--emo' as string]: emotionStyle(s.emotion).color }}
                onClick={() => onSeek(s.start)}
              >
                {s.id === highlightId && <Flame size={11} className="hl-icon" />}
                <span className="mono">{fmtTime(s.start)}</span> {s.event}
              </button>
            ))}
          </div>
        ) : (
          <p className="empty-note">{busy ? 'Detecting…' : 'No events detected yet.'}</p>
        )}
      </section>

      <section className="panel segments">
        <div className="panel-head">
          <span className="panel-title"><ListOrdered size={14} /> Commentary Segments</span>
          <span className="count mono">{segments.length}</span>
        </div>
        <div className="seg-list" ref={listRef}>
          {busy && !segments.length && Array.from({ length: 5 }).map((_, i) => <div key={i} className="seg skeleton" />)}
          {segments.map((s) => {
            const isActive = s.id === activeId;
            return (
              <button
                key={s.id}
                className={`seg ${isActive ? 'is-active' : ''} ${s.id === speakingId ? 'is-speaking' : ''}`}
                style={{ ['--emo' as string]: emotionStyle(s.emotion).color, ['--prog' as string]: isActive ? progress : 0 }}
                onClick={() => onSeek(s.start)}
              >
                <div className="seg-meta">
                  <span className="seg-time mono">{fmtTime(s.start)}–{fmtTime(s.end)}</span>
                  <EmotionTag emotion={s.emotion} />
                  {s.event && <span className="seg-event">{s.event}</span>}
                  {s.id === highlightId && <span className="seg-hl" title="Highest-intensity moment"><Flame size={10} /> Peak</span>}
                  {s.id === speakingId ? (
                    <span className="seg-eq" aria-label="Playing"><i /><i /><i /></span>
                  ) : audioIds.has(s.id) ? (
                    <Volume2 size={12} className="seg-audio" />
                  ) : null}
                </div>
                <p className="seg-text">{s.text}</p>
                <div className="seg-bar"><span style={{ width: `${s.intensity * 100}%` }} /></div>
              </button>
            );
          })}
          {!segments.length && !busy && (
            <p className="empty-note">Upload a clip and hit <b>Generate Commentary</b>.</p>
          )}
        </div>
      </section>
    </aside>
  );
}
