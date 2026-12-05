import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Film, Maximize2, Minimize2, RefreshCw, UploadCloud, Zap } from 'lucide-react';
import type { LoadedVideo, Mode, Segment } from '../lib/types';
import { fmtBytes } from '../lib/format';
import { emotionStyle, steeringDial } from '../lib/emotions';
import { EmotionTag } from './EmotionTag';

const ACCEPT = ['video/mp4', 'video/webm'];

interface Props {
  video: LoadedVideo | null;
  videoRef: RefObject<HTMLVideoElement>;
  onFile: (f: File) => void;
  onRejected: (msg: string) => void;
  current: Segment | null;
  speaking: boolean;
  mode: Mode;
  hasCommentary: boolean;
  onTogglePlay: () => void;
  locked: boolean;
  children?: ReactNode; // pipeline overlay
}

function accept(file: File) {
  return ACCEPT.includes(file.type) || /\.(mp4|webm)$/i.test(file.name);
}

export function VideoStage({
  video, videoRef, onFile, onRejected, current, speaking, mode, hasCommentary, onTogglePlay, locked, children,
}: Props) {
  const [drag, setDrag] = useState(false);
  const [portrait, setPortrait] = useState(false);
  const [zoom, setZoom] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    if (!accept(f)) return onRejected(`Unsupported file "${f.name}". Please use MP4 or WebM.`);
    onFile(f);
  };

  const emo = current ? emotionStyle(current.emotion) : null;
  const words = current?.text.split(/\s+/).filter(Boolean) ?? [];
  const stagger = Math.min(0.06, 1.1 / Math.max(1, words.length));

  return (
    <div
      className={`stage ${drag ? 'is-drag' : ''}`}
      onDragOver={(e) => { if (!locked) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); if (!locked) handleFiles(e.dataTransfer.files); }}
    >
      <input
        ref={inputRef}
        type="file"
        accept="video/mp4,video/webm,.mp4,.webm"
        hidden
        onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }}
      />

      {video ? (
        <>
          <video
            ref={videoRef} src={video.url} playsInline onClick={onTogglePlay}
            className={`video ${portrait && zoom ? 'is-zoomed' : ''}`}
            onLoadedMetadata={(e) => setPortrait(e.currentTarget.videoHeight > e.currentTarget.videoWidth)}
          />

          {/* broadcast bug */}
          <div className="bug">
            <span className="bug-brand"><Zap size={11} strokeWidth={3} /> HYPECAST</span>
            {hasCommentary && (
              <>
                <span className={`bug-air ${speaking ? 'on' : ''}`}><i /> {speaking ? 'ON AIR' : 'STANDBY'}</span>
                <span className={`bug-mode m-${mode}`}>{mode === 'steered' ? 'B · STEERED' : 'A · NEUTRAL'}</span>
              </>
            )}
          </div>

          <div className="stage-top-right">
            <span className="chip"><Film size={12} /> {video.name} · {fmtBytes(video.size)}</span>
            {portrait && (
              <button className="ghost-btn" onClick={() => setZoom((z) => !z)} title="Portrait clip: zoom into the action">
                {zoom ? <Minimize2 size={13} /> : <Maximize2 size={13} />} {zoom ? 'Fit' : 'Zoom'}
              </button>
            )}
            <button className="ghost-btn" onClick={() => inputRef.current?.click()} disabled={locked}>
              <RefreshCw size={13} /> Replace
            </button>
          </div>

          {/* vertical intensity meter */}
          {hasCommentary && (
            <div className="vmeter" style={{ ['--emo' as string]: emo?.color ?? 'var(--dim)' }}>
              <span className="vmeter-fill" style={{ height: `${(current?.intensity ?? 0) * 100}%` }} />
              <span className="vmeter-label mono">{current ? Math.round(current.intensity * 100) : '–'}</span>
            </div>
          )}

          {current && emo && (
            <div key={`${current.id}-${mode}`} className="lower-third" style={{ ['--emo' as string]: emo.color }}>
              <div className="lt-tag">
                <span className={`lt-eq ${speaking ? 'on' : ''}`} aria-label={speaking ? 'Commentary audio playing' : 'Caption only'}>
                  <i /><i /><i /><i />
                </span>
                {current.event && <span className="lt-event">{current.event}</span>}
                <EmotionTag emotion={current.emotion} />
                {(() => {
                  const d = steeringDial(current.emotion, current.intensity);
                  return mode === 'steered' && d
                    ? <span className="lt-steer mono">STEER · {d.dial} {d.gain.toFixed(2)}</span>
                    : <span className="lt-steer is-off mono">STEER · OFF</span>;
                })()}
              </div>
              <p className="lt-text">
                {words.map((w, i) => (
                  <span key={i} className="lt-word" style={{ animationDelay: `${i * stagger}s` }}>{w} </span>
                ))}
              </p>
              <span className="lt-bar"><span style={{ width: `${current.intensity * 100}%` }} /></span>
            </div>
          )}
        </>
      ) : (
        <button className="dropzone" onClick={() => inputRef.current?.click()}>
          <div className="dz-icon"><UploadCloud size={30} /></div>
          <h2>Drop match footage to begin</h2>
          <p>Drag &amp; drop an <b>MP4</b> or <b>WebM</b> clip, or click to browse.</p>
          <span className="dz-hint">Plays locally in your browser · uploaded only when you generate commentary</span>
        </button>
      )}

      {children}

      {drag && (
        <div className="drag-overlay">
          <UploadCloud size={36} />
          <span>Release to load clip</span>
        </div>
      )}
    </div>
  );
}
