import { useRef, useState, type RefObject } from 'react';
import { Film, RefreshCw, UploadCloud, FlaskConical } from 'lucide-react';
import type { DataSource, LoadedVideo, Mode, Segment } from '../lib/types';
import { emotionColor, fmtBytes } from '../lib/format';

const ACCEPT = ['video/mp4', 'video/webm'];

interface Props {
  video: LoadedVideo | null;
  videoRef: RefObject<HTMLVideoElement>;
  onFile: (f: File) => void;
  onRejected: (msg: string) => void;
  current: Segment | null;
  speaking: boolean;
  mode: Mode;
  source: DataSource;
  onTogglePlay: () => void;
}

function accept(file: File) {
  return ACCEPT.includes(file.type) || /\.(mp4|webm)$/i.test(file.name);
}

export function VideoStage({ video, videoRef, onFile, onRejected, current, speaking, mode, source, onTogglePlay }: Props) {
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    if (!accept(f)) return onRejected(`Unsupported file "${f.name}". Please use MP4 or WebM.`);
    onFile(f);
  };

  return (
    <div
      className={`stage ${drag ? 'is-drag' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); handleFiles(e.dataTransfer.files); }}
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
            ref={videoRef}
            src={video.url}
            className="video"
            playsInline
            onClick={onTogglePlay}
          />
          <div className="stage-top">
            <span className="chip"><Film size={12} /> {video.name} · {fmtBytes(video.size)}</span>
            <button className="ghost-btn" onClick={() => inputRef.current?.click()}>
              <RefreshCw size={13} /> Replace
            </button>
          </div>

          {current && (
            <div key={`${current.id}-${mode}`} className="lower-third" style={{ ['--emo' as string]: emotionColor(current.emotion) }}>
              <div className="lt-tag">
                <span className={`lt-eq ${speaking ? 'on' : ''}`} aria-label={speaking ? 'Commentary audio playing' : 'Caption only'}>
                  <i /><i /><i /><i />
                </span>
                <span className="lt-mode">{mode === 'steered' ? 'EMOTIONALLY STEERED' : 'NEUTRAL'}</span>
                {current.event && <span className="lt-event">{current.event}</span>}
                <span className="lt-emo">{current.emotion}</span>
                {source === 'mock' && <span className="lt-mock"><FlaskConical size={11} /> MOCK</span>}
              </div>
              <p className="lt-text">{current.text}</p>
            </div>
          )}
        </>
      ) : (
        <button className="dropzone" onClick={() => inputRef.current?.click()}>
          <div className="dz-icon"><UploadCloud size={30} /></div>
          <h2>Drop match footage to begin</h2>
          <p>Drag &amp; drop an <b>MP4</b> or <b>WebM</b> clip, or click to browse.</p>
          <span className="dz-hint">Video stays local in your browser until you generate commentary.</span>
        </button>
      )}

      {drag && (
        <div className="drag-overlay">
          <UploadCloud size={36} />
          <span>Release to load clip</span>
        </div>
      )}
    </div>
  );
}
