import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, AudioLines, FlaskConical, Loader2, Mic2, Pause, Play, RotateCcw, Sparkles, Volume1, Volume2, VolumeX, X,
} from 'lucide-react';
import { TopNav } from './components/TopNav';
import { VideoStage } from './components/VideoStage';
import { IntensityTimeline } from './components/IntensityTimeline';
import { Sidebar } from './components/Sidebar';
import { analyzeVideo, synthesizeSegments } from './lib/api';
import { getMockSegments } from './lib/mock';
import { buildTestTracks, revokeTracks } from './lib/testAudio';
import { useCommentaryEngine } from './lib/useCommentaryEngine';
import { fmtTime } from './lib/format';
import type { DataSource, LoadedVideo, Mode, Segment, Status, SynthesizedSegment } from './lib/types';

type SynthCache = Record<Mode, SynthesizedSegment[] | null>;
const EMPTY_SYNTH: SynthCache = { steered: null, neutral: null };
const OTHER: Record<Mode, Mode> = { steered: 'neutral', neutral: 'steered' };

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
  const [volume, setVolume] = useState(0.3); // original sports audio, reduced by default
  const [muted, setMuted] = useState(false);
  const [commentaryVol, setCommentaryVol] = useState(1);

  const videoRef = useRef<HTMLVideoElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const synthRef = useRef<SynthCache>(EMPTY_SYNTH);
  synthRef.current = synth;

  const { engine, state: engineState } = useCommentaryEngine();

  // ---- derived ----
  const displaySegments = useMemo<Segment[]>(() => synth[mode]?.length ? synth[mode]! : segments, [segments, synth, mode]);
  const compareSegments = useMemo<Segment[]>(() => synth[OTHER[mode]] ?? [], [synth, mode]);

  const current = useMemo(
    () => displaySegments.find((s) => currentTime >= s.start && currentTime < s.end) ?? null,
    [displaySegments, currentTime],
  );
  const audioIds = useMemo(() => new Set((synth[mode] ?? []).filter((s) => s.audioUrl).map((s) => s.id)), [synth, mode]);
  const speakingId = engineState.speaking ? engineState.activeId : null;

  // ---- engine wiring ----
  useEffect(() => { engine.attach(videoRef.current); }, [engine, video]);
  useEffect(() => { engine.setVolume(commentaryVol); }, [engine, commentaryVol]);
  useEffect(() => { engine.setMode(mode); }, [engine, mode]);

  const resetCommentary = useCallback(() => {
    abortRef.current?.abort();
    engine.clear();
    revokeTracks(synthRef.current);
    setSynth(EMPTY_SYNTH);
    setSegments([]);
    setSource('none');
  }, [engine]);

  // ---- video lifecycle ----
  const loadFile = useCallback((file: File) => {
    resetCommentary();
    setVideo((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return { file, url: URL.createObjectURL(file), name: file.name, size: file.size };
    });
    setStatus('idle');
    setError(null);
    setCurrentTime(0);
    setDuration(0);
    setPlaying(false);
  }, [resetCommentary]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onMeta = () => setDuration(v.duration || 0);
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onSeek = () => setCurrentTime(v.currentTime);
    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('ended', onPause);
    v.addEventListener('seeked', onSeek);
    v.addEventListener('timeupdate', onSeek);
    return () => {
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('ended', onPause);
      v.removeEventListener('seeked', onSeek);
      v.removeEventListener('timeupdate', onSeek);
    };
  }, [video]);

  // smooth playhead while playing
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

  // ---- transport ----
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) v.play().catch(() => {}); else v.pause();
  }, []);

  const restart = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = 0;
    setCurrentTime(0);
    v.play().catch(() => {});
  }, []);

  const seek = useCallback((t: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(t + 0.001, v.duration || t)); // +1ms lands inside the segment
    setCurrentTime(v.currentTime);
  }, []);

  // ---- generation ----
  const loadIntoEngine = useCallback(async (tracks: Partial<SynthCache>) => {
    setStatus('preloading');
    await Promise.all(
      (Object.entries(tracks) as [Mode, SynthesizedSegment[] | null][])
        .filter(([, list]) => list)
        .map(([m, list]) => engine.load(m, list!)),
    );
    setStatus('ready');
  }, [engine]);

  const generate = useCallback(async () => {
    if (!video) return;
    resetCommentary();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError(null);
    setStatus('analyzing');
    try {
      const segs = await analyzeVideo(video.file, ctrl.signal);
      setSegments(segs);
      setSource('live');
      setStatus('synthesizing');
      // Synthesize BOTH modes up front so A/B switching is instant.
      const [a, b] = await Promise.allSettled([
        synthesizeSegments(segs, mode, ctrl.signal),
        synthesizeSegments(segs, OTHER[mode], ctrl.signal),
      ]);
      if (ctrl.signal.aborted) return;
      if (a.status === 'rejected') throw a.reason;
      const cache: SynthCache = { ...EMPTY_SYNTH, [mode]: a.value, [OTHER[mode]]: b.status === 'fulfilled' ? b.value : null };
      setSynth(cache);
      await loadIntoEngine(cache);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setError((e as Error).message);
      setStatus('error');
    }
  }, [video, mode, resetCommentary, loadIntoEngine]);

  const loadMock = useCallback(async () => {
    resetCommentary();
    setError(null);
    const segs = getMockSegments(videoRef.current?.duration || duration || 44);
    const tracks = buildTestTracks(segs);
    setSegments(segs);
    setSynth(tracks);
    setSource('mock');
    await loadIntoEngine(tracks);
  }, [duration, resetCommentary, loadIntoEngine]);

  const switchMode = useCallback(async (m: Mode) => {
    if (m === mode) return;
    setMode(m); // engine keeps the video position and re-aligns the new track
    if (source !== 'live' || !segments.length || synthRef.current[m]) return;
    // Lazily synthesize a mode that failed or was skipped earlier.
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      setError(null);
      setStatus('synthesizing');
      const out = await synthesizeSegments(segments, m, ctrl.signal);
      setSynth((prev) => ({ ...prev, [m]: out }));
      await loadIntoEngine({ [m]: out });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setError((e as Error).message);
      setStatus('error');
    }
  }, [mode, source, segments, loadIntoEngine]);

  // keyboard: space = play/pause, M = A/B toggle
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); togglePlay(); }
      if (e.code === 'KeyM' && !e.metaKey && !e.ctrlKey) switchMode(OTHER[mode]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, switchMode, mode]);

  useEffect(() => () => resetCommentary(), [resetCommentary]);

  const busy = status === 'analyzing' || status === 'synthesizing' || status === 'preloading';
  const VolIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const pre = engineState.preload[mode];

  return (
    <div className="app">
      <TopNav source={source} status={status} />

      <main className="layout">
        <div className="main-col">
          <VideoStage
            video={video}
            videoRef={videoRef}
            onFile={loadFile}
            onRejected={(m) => setError(m)}
            current={current}
            speaking={speakingId !== null && speakingId === current?.id}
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
                  <FlaskConical size={13} /> Preview with mock data + test tones
                </button>
              )}
              <button className="icon-btn" onClick={() => setError(null)} aria-label="Dismiss"><X size={14} /></button>
            </div>
          )}
          {engineState.blocked && (
            <div className="alert alert-warn">
              <AlertTriangle size={15} />
              <span className="alert-msg">The browser blocked commentary audio. Press play again to allow it.</span>
            </div>
          )}

          <div className="controls panel">
            <button className="play-btn" onClick={togglePlay} disabled={!video} aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button>
            <button className="icon-btn" onClick={restart} disabled={!video} aria-label="Restart" title="Restart">
              <RotateCcw size={15} />
            </button>
            <span className="time mono">{fmtTime(currentTime)} <span className="muted">/ {fmtTime(duration)}</span></span>

            <div className="vol" title="Original sports audio">
              <button className="icon-btn" onClick={() => setMuted((m) => !m)} disabled={!video} aria-label="Mute original audio">
                <VolIcon size={16} />
              </button>
              <div className="vol-label">
                <span>Original audio</span>
                <input
                  type="range" min={0} max={1} step={0.01} aria-label="Original audio volume"
                  value={muted ? 0 : volume}
                  onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false); }}
                  style={{ ['--p' as string]: `${(muted ? 0 : volume) * 100}%` }}
                />
              </div>
            </div>

            <div className="vol" title="Commentary volume">
              <Mic2 size={15} className="muted" />
              <div className="vol-label">
                <span>Commentary</span>
                <input
                  type="range" min={0} max={1} step={0.01} aria-label="Commentary volume"
                  value={commentaryVol}
                  onChange={(e) => setCommentaryVol(Number(e.target.value))}
                  style={{ ['--p' as string]: `${commentaryVol * 100}%` }}
                />
              </div>
            </div>

            {pre.total > 0 && (
              <span className={`preload mono ${pre.ready === pre.total ? 'is-ready' : ''}`} title="Commentary clips buffered for this mode">
                <AudioLines size={13} /> {pre.ready}/{pre.total} buffered
                {pre.failed > 0 && <span className="preload-fail"> · {pre.failed} failed</span>}
              </span>
            )}

            <div className="spacer" />

            <button className="gen-btn" onClick={generate} disabled={!video || busy}>
              {busy ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
              {status === 'analyzing' ? 'Analyzing…'
                : status === 'synthesizing' ? 'Synthesizing voices…'
                : status === 'preloading' ? 'Buffering audio…'
                : 'Generate Commentary'}
            </button>
          </div>

          <div className="ab panel">
            <div className="ab-label">
              <span className="ab-title">A/B Comparison</span>
              <span className="muted">Same moment, same script, different delivery · press <kbd>M</kbd></span>
            </div>
            <div className="ab-toggle" role="tablist" aria-label="Commentary mode">
              <span className="ab-thumb" data-mode={mode} />
              {(['neutral', 'steered'] as Mode[]).map((m) => {
                const p = engineState.preload[m];
                const ready = p.total > 0 && p.ready === p.total;
                return (
                  <button
                    key={m} role="tab" aria-selected={mode === m}
                    className={mode === m ? 'on' : ''}
                    onClick={() => switchMode(m)}
                  >
                    <span className="ab-key">{m === 'neutral' ? 'A' : 'B'}</span>
                    {m === 'neutral' ? 'Neutral' : <><Sparkles size={13} /> Emotionally Steered</>}
                    <span className={`ab-dot ${ready ? 'ok' : p.total ? 'loading' : ''}`} title={p.total ? `${p.ready}/${p.total} clips cached` : 'Not generated'} />
                  </button>
                );
              })}
            </div>
          </div>

          <IntensityTimeline
            segments={displaySegments}
            compare={compareSegments}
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
          speakingId={speakingId}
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
