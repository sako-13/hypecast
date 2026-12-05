import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, FlaskConical, Loader2, Mic2, Pause, Play, Sparkles, Volume1, Volume2, VolumeX, X,
} from 'lucide-react';
import { TopNav } from './components/TopNav';
import { VideoStage } from './components/VideoStage';
import { IntensityTimeline } from './components/IntensityTimeline';
import { Sidebar } from './components/Sidebar';
import { analyzeVideo, synthesizeSegments } from './lib/api';
import { getMockSegments } from './lib/mock';
import { fmtTime, toDisplay } from './lib/format';
import type { DataSource, LoadedVideo, Mode, Segment, Status, SynthesizedSegment } from './lib/types';

type SynthCache = Record<Mode, SynthesizedSegment[] | null>;
const EMPTY_SYNTH: SynthCache = { steered: null, neutral: null };

export default function App() {
  const [video, setVideo] = useState<LoadedVideo | null>(null);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [synth, setSynth] = useState<SynthCache>(EMPTY_SYNTH);
  const [source, setSource] = useState<DataSource>('none');
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('steered');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(0.35);
  const [muted, setMuted] = useState(false);
  const [commentaryVol, setCommentaryVol] = useState(1);

  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastSegRef = useRef<Segment['id'] | null>(null);

  // ---- derived ----
  const displaySegments = useMemo<Segment[]>(() => {
    const base: Segment[] = synth[mode]?.length ? synth[mode]! : segments;
    return base.map((x) => toDisplay(x, mode));
  }, [segments, synth, mode]);

  const current = useMemo(
    () => displaySegments.find((s) => currentTime >= s.start && currentTime < s.end) ?? null,
    [displaySegments, currentTime],
  );

  const audioMap = useMemo(() => {
    const m = new Map<Segment['id'], string>();
    synth[mode]?.forEach((s) => s.audioUrl && m.set(s.id, s.audioUrl));
    return m;
  }, [synth, mode]);
  const audioIds = useMemo(() => new Set(audioMap.keys()), [audioMap]);

  // ---- video lifecycle ----
  const loadFile = useCallback((file: File) => {
    abortRef.current?.abort();
    setVideo((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return { file, url: URL.createObjectURL(file), name: file.name, size: file.size };
    });
    setSegments([]);
    setSynth(EMPTY_SYNTH);
    setSource('none');
    setStatus('idle');
    setError(null);
    setCurrentTime(0);
    setDuration(0);
    setPlaying(false);
  }, []);

  useEffect(() => () => { if (video) URL.revokeObjectURL(video.url); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onMeta = () => setDuration(v.duration || 0);
    const onPlay = () => setPlaying(true);
    const onPause = () => { setPlaying(false); audioRef.current?.pause(); };
    const onSeeked = () => { lastSegRef.current = null; audioRef.current?.pause(); setCurrentTime(v.currentTime); };
    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('ended', onPause);
    v.addEventListener('seeked', onSeeked);
    return () => {
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('ended', onPause);
      v.removeEventListener('seeked', onSeeked);
    };
  }, [video]);

  // smooth playhead
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      if (videoRef.current) setCurrentTime(videoRef.current.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = volume;
    v.muted = muted;
  }, [volume, muted, video]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = commentaryVol;
  }, [commentaryVol]);

  // ---- commentary audio playback, synced to segments ----
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const id = current?.id ?? null;
    if (id === lastSegRef.current) return;
    lastSegRef.current = id;
    if (!current || !playing) return;
    const url = audioMap.get(current.id);
    if (!url) return;
    a.src = url;
    a.currentTime = Math.max(0, currentTime - current.start);
    a.play().catch(() => {});
  }, [current, playing, audioMap, currentTime]);

  useEffect(() => { audioRef.current?.pause(); lastSegRef.current = null; }, [mode]);

  // ---- actions ----
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  }, []);

  const seek = useCallback((t: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = t;
    setCurrentTime(t);
  }, []);

  const runSynthesis = useCallback(async (segs: Segment[], m: Mode, signal: AbortSignal) => {
    setStatus('synthesizing');
    const out = await synthesizeSegments(segs, m, signal);
    setSynth((prev) => ({ ...prev, [m]: out }));
    setStatus('ready');
  }, []);

  const generate = useCallback(async () => {
    if (!video) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError(null);
    setSynth(EMPTY_SYNTH);
    setSegments([]);
    setSource('none');
    setStatus('analyzing');
    try {
      const segs = await analyzeVideo(video.file, ctrl.signal);
      setSegments(segs);
      setSource('live');
      await runSynthesis(segs, mode, ctrl.signal);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setError((e as Error).message);
      setStatus('error');
    }
  }, [video, mode, runSynthesis]);

  const loadMock = useCallback(() => {
    abortRef.current?.abort();
    setSynth(EMPTY_SYNTH);
    setSegments(getMockSegments(videoRef.current?.duration || duration || 44));
    setSource('mock');
    setStatus('ready');
    setError(null);
  }, [duration]);

  const switchMode = useCallback(async (m: Mode) => {
    setMode(m);
    if (source !== 'live' || !segments.length || synth[m]) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      setError(null);
      await runSynthesis(segments, m, ctrl.signal);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setError((e as Error).message);
      setStatus('error');
    }
  }, [source, segments, synth, runSynthesis]);

  // keyboard: space = play/pause
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay]);

  const busy = status === 'analyzing' || status === 'synthesizing';
  const VolIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;

  return (
    <div className="app">
      <TopNav source={source} status={status} />
      <audio ref={audioRef} preload="auto" />

      <main className="layout">
        <div className="main-col">
          <VideoStage
            video={video}
            videoRef={videoRef}
            onFile={loadFile}
            onRejected={(m) => { setError(m); }}
            current={current}
            mode={mode}
            source={source}
            onTogglePlay={togglePlay}
          />

          {error && (
            <div className="alert">
              <AlertTriangle size={15} />
              <span className="alert-msg">{error}</span>
              {video && status === 'error' && (
                <button className="ghost-btn mock-btn" onClick={loadMock}>
                  <FlaskConical size={13} /> Preview UI with mock data
                </button>
              )}
              <button className="icon-btn" onClick={() => setError(null)} aria-label="Dismiss"><X size={14} /></button>
            </div>
          )}

          <div className="controls panel">
            <button className="play-btn" onClick={togglePlay} disabled={!video} aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button>
            <span className="time mono">{fmtTime(currentTime)} <span className="muted">/ {fmtTime(duration)}</span></span>

            <div className="vol" title="Original video audio">
              <button className="icon-btn" onClick={() => setMuted((m) => !m)} disabled={!video} aria-label="Mute original audio">
                <VolIcon size={16} />
              </button>
              <div className="vol-label">
                <span>Original audio</span>
                <input
                  type="range" min={0} max={1} step={0.01}
                  value={muted ? 0 : volume}
                  onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false); }}
                  style={{ ['--p' as string]: `${(muted ? 0 : volume) * 100}%` }}
                />
              </div>
            </div>

            <div className="vol" title="Synthesized commentary volume">
              <Mic2 size={15} className="muted" />
              <div className="vol-label">
                <span>Commentary</span>
                <input
                  type="range" min={0} max={1} step={0.01}
                  value={commentaryVol}
                  onChange={(e) => setCommentaryVol(Number(e.target.value))}
                  style={{ ['--p' as string]: `${commentaryVol * 100}%` }}
                />
              </div>
            </div>

            <div className="spacer" />

            <div className="seg-toggle" role="tablist" aria-label="Commentary mode">
              <span className="seg-toggle-thumb" data-mode={mode} />
              <button role="tab" aria-selected={mode === 'neutral'} className={mode === 'neutral' ? 'on' : ''} onClick={() => switchMode('neutral')} disabled={busy}>
                Neutral
              </button>
              <button role="tab" aria-selected={mode === 'steered'} className={mode === 'steered' ? 'on' : ''} onClick={() => switchMode('steered')} disabled={busy}>
                <Sparkles size={13} /> Emotionally Steered
              </button>
            </div>

            <button className="gen-btn" onClick={generate} disabled={!video || busy}>
              {busy ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
              {status === 'analyzing' ? 'Analyzing…' : status === 'synthesizing' ? 'Synthesizing voice…' : 'Generate Commentary'}
            </button>
          </div>

          <IntensityTimeline
            segments={displaySegments}
            duration={duration}
            currentTime={currentTime}
            mode={mode}
            onSeek={seek}
            disabled={!video}
          />
        </div>

        <Sidebar
          segments={displaySegments}
          activeId={current?.id ?? null}
          mode={mode}
          source={source}
          status={status}
          audioIds={audioIds}
          onSeek={seek}
        />
      </main>
    </div>
  );
}
