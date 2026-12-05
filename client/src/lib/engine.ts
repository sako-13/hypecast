/**
 * CommentaryEngine — keeps synthesized commentary audio locked to a <video>.
 *
 * Design: the VIDEO is the master clock. On every animation frame (and on every
 * media event) `tick()` derives what should be audible from video.currentTime alone:
 *
 *   - exactly one segment is "active" at a time → no overlap or duplicates
 *   - each segment owns a window [start, nextStart); audio is faded and stopped
 *     before the next segment begins, even if it runs long
 *   - audio offset = video.currentTime - segment.start, so seeks land mid-line
 *   - drift beyond DRIFT_TOLERANCE is corrected by re-seeking the audio
 *   - pause / seeking / stalled / ended video ⇒ audio paused
 *
 * Both modes (steered + neutral) are preloaded as separate HTMLAudioElements, so an
 * A/B switch just swaps which track list `tick()` reads from — the video never moves.
 */
import type { Mode } from './types';

export interface EngineSegment {
  id: string | number;
  start: number;
  end: number;
  audioUrl?: string;
  duration?: number;
}

interface Track {
  seg: EngineSegment;
  audio: HTMLAudioElement;
  windowEnd: number; // next segment's start (hard stop)
  ready: boolean;
  failed: boolean;
  retryAfter: number; // ms timestamp — backoff after a rejected play()
  blobUrl: string | null; // in-memory copy, revoked on dispose
}

export interface PreloadState {
  ready: number;
  failed: number;
  total: number;
}

export interface EngineState {
  mode: Mode;
  activeId: string | number | null; // segment whose audio is currently audible
  speaking: boolean;
  blocked: boolean; // browser refused autoplay
  preload: Record<Mode, PreloadState>;
}

const DRIFT_TOLERANCE = 0.3; // seconds
const FADE = 0.18; // seconds of fade-out before a hard window end
const END_EPSILON = 0.06;

export class CommentaryEngine {
  private video: HTMLVideoElement | null = null;
  private tracks: Record<Mode, Track[]> = { steered: [], neutral: [] };
  private mode: Mode = 'steered';
  private current: Track | null = null;
  private volume = 1;
  private raf = 0;
  private stalled = false;
  private blocked = false;
  private lastEmitted = '';
  private detachFns: (() => void)[] = [];
  private listeners = new Set<(s: EngineState) => void>();

  // ---------- public API ----------

  subscribe(fn: (s: EngineState) => void): () => void {
    this.listeners.add(fn);
    fn(this.getState());
    return () => this.listeners.delete(fn);
  }

  attach(video: HTMLVideoElement | null) {
    if (video === this.video) return;
    this.detach();
    this.video = video;
    if (!video) return;
    const on = (ev: string, fn: () => void) => {
      video.addEventListener(ev, fn);
      this.detachFns.push(() => video.removeEventListener(ev, fn));
    };
    const tick = () => this.tick();
    on('play', tick);
    on('pause', tick);
    on('ended', tick);
    on('seeking', () => { this.pauseCurrent(); this.tick(); });
    on('seeked', tick);
    on('timeupdate', tick); // keeps going when rAF is throttled (background tab)
    on('ratechange', () => {
      for (const m of ['steered', 'neutral'] as Mode[]) for (const t of this.tracks[m]) t.audio.playbackRate = video.playbackRate;
    });
    on('waiting', () => { this.stalled = true; this.tick(); });
    on('playing', () => { this.stalled = false; this.tick(); });
    on('emptied', () => this.stopCurrent());
    const loop = () => { this.tick(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  detach() {
    cancelAnimationFrame(this.raf);
    this.detachFns.forEach((f) => f());
    this.detachFns = [];
    this.stopCurrent();
    this.video = null;
    this.stalled = false;
  }

  /** Load (and preload) one mode's track. Resolves when every clip can play through, failed, or timed out. */
  load(mode: Mode, segments: EngineSegment[], timeoutMs = 15000): Promise<PreloadState> {
    this.disposeMode(mode);
    const sorted = [...segments].filter((s) => s.audioUrl).sort((a, b) => a.start - b.start);
    const all = [...segments].sort((a, b) => a.start - b.start);
    const tracks: Track[] = sorted.map((seg) => {
      const next = all.find((o) => o.start > seg.start + 1e-3);
      const audio = new Audio();
      audio.preload = 'auto';
      audio.volume = this.volume;
      if (this.video) audio.playbackRate = this.video.playbackRate;
      const track: Track = {
        seg,
        audio,
        windowEnd: next ? next.start : Number.POSITIVE_INFINITY,
        ready: false,
        failed: false,
        retryAfter: 0,
        blobUrl: null,
      };
      return track;
    });
    this.tracks[mode] = tracks;

    const promise = new Promise<PreloadState>((resolve) => {
      let settled = 0;
      const done = () => {
        settled++;
        this.emit();
        if (settled === tracks.length) resolve(this.preloadState(mode));
      };
      if (!tracks.length) resolve(this.preloadState(mode));
      tracks.forEach((t) => {
        t.audio.addEventListener('canplaythrough', () => { if (!t.ready) { t.ready = true; done(); } }, { once: true });
        t.audio.addEventListener('error', () => { if (!t.failed && !t.ready) { t.failed = true; done(); } }, { once: true });
        // Fetch each clip fully into memory first: a blob: URL is always seekable, even
        // when the server doesn't support HTTP Range requests (which breaks mid-clip seeks).
        // Falls back to streaming the URL directly if the fetch fails (e.g. CORS).
        fetch(t.seg.audioUrl!)
          .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.blob(); })
          .then((b) => {
            if (this.tracks[mode] !== tracks) return; // superseded by a newer load
            t.blobUrl = URL.createObjectURL(b);
            t.audio.src = t.blobUrl;
          })
          .catch(() => { if (this.tracks[mode] === tracks) t.audio.src = t.seg.audioUrl!; })
          .finally(() => { if (this.tracks[mode] === tracks) t.audio.load(); });
      });
      setTimeout(() => resolve(this.preloadState(mode)), timeoutMs);
    });
    this.emit();
    this.tick();
    return promise;
  }

  hasMode(mode: Mode) {
    return this.tracks[mode].length > 0;
  }

  setMode(mode: Mode) {
    if (mode === this.mode) return;
    this.stopCurrent();
    this.mode = mode;
    this.tick(); // re-acquires the equivalent segment at the same video position
  }

  setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    this.tick();
  }

  clear() {
    this.stopCurrent();
    this.disposeMode('steered');
    this.disposeMode('neutral');
    this.emit();
  }

  getState(): EngineState {
    return {
      mode: this.mode,
      activeId: this.current?.seg.id ?? null,
      speaking: !!this.current && !this.current.audio.paused,
      blocked: this.blocked,
      preload: { steered: this.preloadState('steered'), neutral: this.preloadState('neutral') },
    };
  }

  /** Debug snapshot for tests: which audio elements are actually playing. */
  debug() {
    const playing = (['steered', 'neutral'] as Mode[]).flatMap((m) =>
      this.tracks[m].filter((t) => !t.audio.paused).map((t) => ({ mode: m, id: t.seg.id, at: t.audio.currentTime, vol: t.audio.volume })),
    );
    return { videoTime: this.video?.currentTime ?? null, current: this.current?.seg.id ?? null, playing };
  }

  // ---------- core sync ----------

  private tick() {
    const v = this.video;
    if (!v) return;
    const t = v.currentTime;
    const track = this.findActive(t);

    if (track !== this.current) {
      this.stopCurrent();
      this.current = track;
    }

    if (track) {
      const a = track.audio;
      const offset = t - track.seg.start;
      const shouldPlay = !v.paused && !v.ended && !v.seeking && !this.stalled;

      // Graceful cutoff: fade out over FADE seconds before the next segment.
      const remaining = track.windowEnd - t;
      const gain = remaining < FADE ? Math.max(0, remaining / FADE) : 1;
      a.volume = this.volume * gain;

      if (shouldPlay) {
        if (a.paused) {
          if (Date.now() >= track.retryAfter) {
            if (Math.abs(a.currentTime - offset) > 0.04) a.currentTime = offset;
            const p = a.play();
            p?.then(() => {
              if (this.blocked) { this.blocked = false; this.emit(); }
            }).catch((err: DOMException) => {
              if (err?.name === 'AbortError') return; // superseded by a pause/seek — expected
              track.retryAfter = Date.now() + 1000;
              if (err?.name === 'NotAllowedError') this.blocked = true;
              this.emit();
            });
          }
        } else if (Math.abs(a.currentTime - offset) > DRIFT_TOLERANCE * a.playbackRate) {
          a.currentTime = offset;
        }
      } else if (!a.paused) {
        a.pause();
      }
    }
    this.emit();
  }

  /** The single segment that should be audible at video time t, if any. */
  private findActive(t: number): Track | null {
    const list = this.tracks[this.mode];
    // last track whose start <= t (tracks are sorted)
    let lo = 0;
    let hi = list.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].seg.start <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (idx < 0) return null;
    const tr = list[idx];
    if (tr.failed) return null;
    if (t >= tr.windowEnd) return null;
    const dur = this.audioDuration(tr);
    if (t - tr.seg.start >= dur - END_EPSILON) return null; // clip finished naturally
    return tr;
  }

  private audioDuration(tr: Track): number {
    const d = tr.audio.duration;
    if (Number.isFinite(d) && d > 0) return d;
    if (tr.seg.duration && tr.seg.duration > 0) return tr.seg.duration;
    return Math.max(0.1, tr.seg.end - tr.seg.start);
  }

  private pauseCurrent() {
    if (this.current && !this.current.audio.paused) this.current.audio.pause();
  }

  private stopCurrent() {
    if (!this.current) return;
    const a = this.current.audio;
    a.pause();
    a.volume = this.volume;
    this.current = null;
  }

  private disposeMode(mode: Mode) {
    for (const t of this.tracks[mode]) {
      if (t === this.current) this.stopCurrent();
      t.audio.pause();
      t.audio.removeAttribute('src');
      t.audio.load();
      if (t.blobUrl) URL.revokeObjectURL(t.blobUrl);
    }
    this.tracks[mode] = [];
  }

  private preloadState(mode: Mode): PreloadState {
    const list = this.tracks[mode];
    return {
      ready: list.filter((t) => t.ready).length,
      failed: list.filter((t) => t.failed).length,
      total: list.length,
    };
  }

  private emit() {
    const s = this.getState();
    const key = JSON.stringify(s);
    if (key === this.lastEmitted) return;
    this.lastEmitted = key;
    this.listeners.forEach((fn) => fn(s));
  }
}
