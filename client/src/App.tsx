import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, AudioLines, Flame, Loader2, Mic2, Pause, Play, RotateCcw, RotateCw, Sparkles, Volume1, Volume2, VolumeX, X,
} from 'lucide-react';
import { TopNav } from './components/TopNav';
import { VideoStage } from './components/VideoStage';
import { IntensityTimeline } from './components/IntensityTimeline';
import { Sidebar } from './components/Sidebar';
import { PipelineOverlay } from './components/PipelineOverlay';
import { analyzeVideo, fitScript, getHealth, loadDemoCache, synthesizeSegments, toWire, type BackendHealth } from './lib/api';
import { useCommentaryEngine } from './lib/useCommentaryEngine';
import { fmtTime } from './lib/format';
import { IDLE_STAGES, STAGES, type Phase, type PipelineStages, type StageId, type StageStatus } from './lib/pipeline';
import type { LoadedVideo, Mode, Segment, SynthesizedSegment } from './lib/types';

type SynthCache = Record<Mode, SynthesizedSegment[] | null>;
const EMPTY_SYNTH: SynthCache = { steered: null, neutral: null };
const OTHER: Record<Mode, Mode> = { steered: 'neutral', neutral: 'steered' };
const MODES: Mode[] = ['steered', 'neutral'];
// Backend limits (hypecast.py)
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_SECONDS = 60;

class StageError extends Error {
  stage: StageId;
  constructor(stage: StageId, message: string) { super(message); this.stage = stage; }
}

export default function App() {
  const [video, setVideo] = useState<LoadedVideo | null>(null);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [synth, setSynth] = useState<SynthCache>(EMPTY_SYNTH);
  const [phase, setPhase] = useState<Phase>('idle');
  const [stages, setStages] = useState<PipelineStages>(IDLE_STAGES);
  const [failedAt, setFailedAt] = useState<StageId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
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
  const segmentsRef = useRef<Segment[]>([]);
  const rawRef = useRef<unknown[]>([]); // server's exact segments, round-tripped to /api/synthesize
  const [health, setHealth] = useState<BackendHealth | null | undefined>(undefined);
  synthRef.current = synth;
  segmentsRef.current = segments;

  const { engine, state: engineState } = useCommentaryEngine();

  // ---- derived ----
  const displaySegments = useMemo<Segment[]>(() => synth[mode]?.length ? synth[mode]! : segments, [segments, synth, mode]);
  const current = useMemo(
    () => displaySegments.find((s) => currentTime >= s.start && currentTime < s.end) ?? null,
    [displaySegments, currentTime],
  );
  const audioIds = useMemo(() => new Set((synth[mode] ?? []).filter((s) => s.audioUrl).map((s) => s.id)), [synth, mode]);
  const speakingId = engineState.speaking ? engineState.activeId : null;
  const highlight = useMemo(() => {
    if (!displaySegments.length) return null;
    return [...displaySegments].sort((a, b) => b.intensity - a.intensity || (b.event ? 1 : 0) - (a.event ? 1 : 0))[0];
  }, [displaySegments]);
  const hasCommentary = !!(synth.steered || synth.neutral);

  // ---- engine wiring ----
  useEffect(() => { engine.attach(videoRef.current); }, [engine, video]);
  useEffect(() => { engine.setVolume(commentaryVol); }, [engine, commentaryVol]);
  useEffect(() => { engine.setMode(mode); }, [engine, mode]);

  const setStage = useCallback((id: StageId, status: StageStatus, detail?: string) => {
    setStages((prev) => ({ ...prev, [id]: { status, detail } }));
  }, []);

  const resetCommentary = useCallback(() => {
    abortRef.current?.abort();
    engine.clear();
    setSynth(EMPTY_SYNTH);
    setSegments([]);
    segmentsRef.current = [];
    rawRef.current = [];
    setStages(IDLE_STAGES);
    setPhase('idle');
    setFailedAt(null);
    setError(null);
    setNotice(null);
  }, [engine]);

  // ---- video lifecycle ----
  const loadFile = useCallback((file: File) => {
    resetCommentary();
    setVideo((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return { file, url: URL.createObjectURL(file), name: file.name, size: file.size };
    });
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
    const onTime = () => setCurrentTime(v.currentTime);
    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('durationchange', onMeta);
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('ended', onPause);
    v.addEventListener('seeked', onTime);
    v.addEventListener('timeupdate', onTime);
    return () => {
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('durationchange', onMeta);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('ended', onPause);
      v.removeEventListener('seeked', onTime);
      v.removeEventListener('timeupdate', onTime);
    };
  }, [video]);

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

  const seek = useCallback((t: number, play = false) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(t + 0.001, v.duration || t)); // +1ms lands inside the segment
    setCurrentTime(v.currentTime);
    if (play) v.play().catch(() => {});
  }, []);

  const restart = useCallback(() => seek(0, true), [seek]);
  const replayHighlight = useCallback(() => { if (highlight) seek(highlight.start, true); }, [highlight, seek]);

  // ---- generation pipeline ----
  const runPipeline = useCallback(async (from: StageId) => {
    if (!video) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const { signal } = ctrl;
    setPhase('running');
    setError(null);
    setFailedAt(null);
    setNotice(null);
    setOverlayDismissed(false);
    let stage: StageId = from;

    try {
      // Presentation cache: a previously recorded REAL backend run for this exact clip.
      if (from === 'analyze') {
        const cached = await loadDemoCache(video.file);
        if (signal.aborted) return;
        if (cached) {
          const when = new Date(cached.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          setSegments(cached.segments);
          segmentsRef.current = cached.segments;
          rawRef.current = cached.raw;
          setSynth(cached.synth);
          synthRef.current = cached.synth;
          setStages({
            analyze: { status: 'done', detail: `Cached backend run · ${when}` },
            write: { status: 'done', detail: `${cached.segments.length} commentary lines` },
            steer: { status: 'done', detail: 'Steered + Neutral tracks (cached)' },
            prepare: { status: 'active' },
          });
          stage = 'prepare';
          const loaded = await Promise.all(MODES.map((m) => engine.load(m, cached.synth[m])));
          if (signal.aborted) return;
          const failedClips = loaded.reduce((n, p) => n + p.failed, 0);
          setStage('prepare', failedClips ? 'warn' : 'done', failedClips ? `${failedClips} clip(s) failed to load` : 'On air');
          setPhase('ready');
          if (videoRef.current?.paused) seek(0);
          return;
        }
      }

      // 1+2. Analyze gameplay → commentary script (one server request: /api/analyze)
      let segs = segmentsRef.current;
      if (from === 'analyze' || from === 'write' || !segs.length || !rawRef.current.length) {
        engine.clear();
        setSynth(EMPTY_SYNTH);
        synthRef.current = EMPTY_SYNTH;
        setSegments([]);
        setStages(IDLE_STAGES);
        stage = 'analyze';
        setStage('analyze', 'active', 'Uploading clip · 0%');
        setStage('write', 'pending', 'Returned with the analysis');
        const result = await analyzeVideo(video.file, signal, (p) =>
          setStage('analyze', 'active', p.phase === 'uploading'
            ? `Uploading clip · ${Math.round(p.uploaded * 100)}%`
            : 'Model is watching the clip…'),
        );
        segs = result.segments;
        rawRef.current = result.raw;
        setStage('analyze', 'done', `${segs.filter((s) => s.event).length} events detected`);
        stage = 'write';
        setSegments(segs);
        segmentsRef.current = segs;
        setStage('write', 'done', `${segs.length} commentary lines written`);
      } else {
        setStages((prev) => ({ ...prev, steer: { status: 'pending' }, prepare: { status: 'pending' } }));
      }

      // 3. Steer vocal delivery — both modes in parallel so A/B is instant
      stage = 'steer';
      const need = MODES.filter((m) => !synthRef.current[m]);
      const label = (m: Mode) => (m === 'steered' ? 'Steered' : 'Neutral');
      setStage('steer', 'active', `Voicing ${need.map(label).join(' + ')} tracks…`);
      const results = await Promise.allSettled(need.map((m) => synthesizeSegments(rawRef.current, m, signal)));
      if (signal.aborted) return;
      const next: SynthCache = { ...synthRef.current };
      const failures: string[] = [];
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') next[need[i]] = r.value;
        else failures.push(`${label(need[i])}: ${(r.reason as Error).message}`);
      });
      if (need.length && next.steered && next.neutral) {
        const overruns: Record<string, number> = Object.create(null);
        for (const line of [...next.steered, ...next.neutral]) {
          if (line.duration > line.end - line.start + 0.0001) {
            overruns[line.id] = Math.max(overruns[line.id] ?? 0, line.duration);
          }
        }
        if (Object.keys(overruns).length) {
          setStage('steer', 'active', 'Shortening calls that ran over time…');
          const fitted = await fitScript(segs, overruns, signal);
          const takes = await Promise.all(MODES.map(m => synthesizeSegments(toWire(fitted), m, signal)));
          if (signal.aborted) return;
          const late = takes.flat().filter(s => s.duration > s.end - s.start + 0.0001);
          if (late.length) {
            setNotice('Playback stops at the window end for ' + [...new Set(late.map(s => s.id))].join(', '));
          }
          [next.steered, next.neutral] = takes;
          setSegments(fitted);
          segmentsRef.current = fitted;
          rawRef.current = toWire(fitted); // retries must reuse the fitted script
        }
      }
      setSynth(next);
      synthRef.current = next;
      if (!next.steered) throw new StageError('steer', failures.join(' · ') || 'Steered synthesis failed');
      if (!next.neutral) {
        setStage('steer', 'warn', 'Steered ready · Neutral failed');
        setNotice(`Neutral comparison track unavailable — ${failures.join(' · ')}`);
      } else {
        setStage('steer', 'done', 'Steered + Neutral voice tracks ready');
      }

      // 4. Prepare broadcast — preload every clip
      stage = 'prepare';
      setStage('prepare', 'active');
      const loaded = await Promise.all(
        MODES.filter((m) => next[m]).map(async (m) => [m, await engine.load(m, next[m]!)] as const),
      );
      if (signal.aborted) return;
      const steeredLoad = loaded.find(([m]) => m === 'steered')?.[1];
      if (steeredLoad && steeredLoad.total > 0 && steeredLoad.failed === steeredLoad.total) {
        throw new StageError('prepare', 'None of the commentary audio clips could be loaded. Check the audioUrl values from /api/synthesize.');
      }
      const failedClips = loaded.reduce((n, [, p]) => n + p.failed, 0);
      const pending = loaded.reduce((n, [, p]) => n + (p.total - p.ready - p.failed), 0);
      if (failedClips) {
        setStage('prepare', 'warn', `${failedClips} clip(s) failed to load`);
        setNotice((n) => n ?? `${failedClips} commentary clip(s) failed to load and will be skipped.`);
      } else {
        setStage('prepare', 'done', pending ? 'On air · finishing buffering' : 'On air');
      }
      setPhase('ready');
      if (videoRef.current?.paused) seek(0);
    } catch (e) {
      if ((e as Error).name === 'AbortError' || signal.aborted) return;
      const failed = e instanceof StageError ? e.stage : stage;
      setStage(failed, 'error', 'Failed');
      setFailedAt(failed);
      setError((e as Error).message);
      setPhase('error');
    }
  }, [video, engine, setStage, seek]);

  const generate = useCallback(() => { resetCommentary(); runPipeline('analyze'); }, [resetCommentary, runPipeline]);
  const retry = useCallback(() => runPipeline(failedAt ?? 'analyze'), [runPipeline, failedAt]);
  const cancel = useCallback(() => {
    abortRef.current?.abort();
    const active = STAGES.find((s) => stages[s.id].status === 'active')?.id ?? 'analyze';
    setStage(active, 'error', 'Cancelled');
    setFailedAt(active);
    setError('Generation was cancelled.');
    setPhase('error');
  }, [stages, setStage]);

  const retryNeutral = useCallback(() => runPipeline('steer'), [runPipeline]);

  const switchMode = useCallback((m: Mode) => { if (m !== mode) setMode(m); }, [mode]);

  // keyboard: space = play/pause, M = A/B toggle, H = replay highlight
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
      if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); togglePlay(); }
      if (e.code === 'KeyM') switchMode(OTHER[mode]);
      if (e.code === 'KeyH') replayHighlight();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, switchMode, replayHighlight, mode]);

  useEffect(() => () => { abortRef.current?.abort(); engine.clear(); }, [engine]);

  // backend health, polled
  useEffect(() => {
    let alive = true;
    const ctrl = new AbortController();
    const poll = async () => { const h = await getHealth(ctrl.signal); if (alive) setHealth(h); };
    poll();
    const id = setInterval(poll, 15000);
    return () => { alive = false; ctrl.abort(); clearInterval(id); };
  }, []);

  const limitError = !video ? null
    : video.size > MAX_BYTES ? `This clip is ${(video.size / 1048576).toFixed(1)} MB — the backend accepts up to 32 MB.`
    : duration > MAX_SECONDS + 0.05 ? `This clip is ${fmtTime(duration)} long — the backend accepts up to 60 seconds.`
    : null;

  const busy = phase === 'running';
  const activeStage = STAGES.find((s) => stages[s.id].status === 'active');
  const prepareDetail = (() => {
    const p = engineState.preload;
    const total = p.steered.total + p.neutral.total;
    return total ? `Buffering commentary audio · ${p.steered.ready + p.neutral.ready}/${total} clips` : 'Buffering commentary audio…';
  })();
  const stagesView: PipelineStages = stages.prepare.status === 'active'
    ? { ...stages, prepare: { status: 'active', detail: prepareDetail } }
    : stages;

  const navTone = phase === 'running' ? 'busy' : phase === 'error' ? 'error' : phase === 'ready' ? 'ready' : 'idle';
  const navLabel = phase === 'running' ? (activeStage?.label ?? 'Working') : phase === 'error' ? 'Error' : phase === 'ready' ? 'On air' : video ? 'Clip loaded' : 'Standby';
  const VolIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const pre = engineState.preload[mode];
  const neutralMissing = phase === 'ready' && !synth.neutral;

  return (
    <div className="app">
      <TopNav statusLabel={navLabel} tone={navTone} health={health} />

      <main className="layout">
        <div className="main-col">
          <VideoStage
            video={video}
            videoRef={videoRef}
            onFile={loadFile}
            onRejected={(m) => setNotice(m)}
            current={segments.length ? current : null}
            speaking={speakingId !== null && speakingId === current?.id}
            mode={mode}
            hasCommentary={hasCommentary}
            onTogglePlay={togglePlay}
            locked={busy}
          >
            {!overlayDismissed && (
              <PipelineOverlay
                phase={phase}
                stages={stagesView}
                failedAt={failedAt}
                error={error}
                onRetry={retry}
                onCancel={cancel}
                onDismiss={() => setOverlayDismissed(true)}
              />
            )}
          </VideoStage>

          {phase === 'error' && overlayDismissed && (
            <div className="alert">
              <AlertTriangle size={15} />
              <span className="alert-msg">{error}</span>
              <button className="ghost-btn" onClick={retry}><RotateCw size={13} /> Retry</button>
            </div>
          )}
          {limitError && (
            <div className="alert">
              <AlertTriangle size={15} />
              <span className="alert-msg">{limitError} Trim it and drop it in again.</span>
            </div>
          )}
          {notice && (
            <div className="alert alert-warn">
              <AlertTriangle size={15} />
              <span className="alert-msg">{notice}</span>
              {neutralMissing && <button className="ghost-btn" onClick={retryNeutral}><RotateCw size={13} /> Retry neutral</button>}
              <button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss"><X size={14} /></button>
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

            <button
              className="hl-btn" onClick={replayHighlight} disabled={!highlight || !video}
              title={highlight ? `Jump to ${fmtTime(highlight.start)} — ${highlight.event ?? highlight.emotion} (${Math.round(highlight.intensity * 100)}%) · H` : 'Generate commentary first'}
            >
              <Flame size={15} /> Replay Highlight
            </button>

            <button className="gen-btn" onClick={phase === 'error' ? retry : generate} disabled={!video || busy || !!limitError}>
              {busy ? <Loader2 size={16} className="spin" /> : phase === 'error' ? <RotateCw size={16} /> : <Sparkles size={16} />}
              {busy ? (activeStage?.label ?? 'Working') + '…' : phase === 'error' ? 'Retry' : phase === 'ready' ? 'Regenerate' : 'Generate Commentary'}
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
                  <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => switchMode(m)}>
                    <span className="ab-key">{m === 'neutral' ? 'A' : 'B'}</span>
                    {m === 'neutral' ? 'Neutral' : <><Sparkles size={13} /> Emotionally Steered</>}
                    <span className={`ab-dot ${ready ? 'ok' : p.total ? 'loading' : ''}`} title={p.total ? `${p.ready}/${p.total} clips cached` : 'Not generated'} />
                  </button>
                );
              })}
            </div>
          </div>

          <IntensityTimeline
            segments={hasCommentary ? displaySegments : []}
            duration={duration}
            currentTime={currentTime}
            mode={mode}
            highlightId={highlight?.id ?? null}
            onSeek={(t) => seek(t)}
            disabled={!video}
          />
        </div>

        <Sidebar
          segments={displaySegments}
          activeId={current?.id ?? null}
          speakingId={speakingId}
          highlightId={highlight?.id ?? null}
          currentTime={currentTime}
          mode={mode}
          busy={busy}
          audioIds={audioIds}
          onSeek={(t) => seek(t)}
        />
      </main>
    </div>
  );
}
