import { AudioWaveform, Server, Zap } from 'lucide-react';
import type { BackendHealth } from '../lib/api';

interface Props {
  statusLabel: string;
  tone: 'idle' | 'busy' | 'ready' | 'error';
  health: BackendHealth | null | undefined; // undefined = still checking, null = unreachable
}

function healthView(h: BackendHealth | null | undefined) {
  if (h === undefined) return { cls: 'idle', text: 'API…', title: 'Checking backend' };
  if (h === null) return { cls: 'error', text: 'API offline', title: 'GET /api/health failed — is the server running on :3001?' };
  const issues = [!h.geminiConfigured && 'Gemini not configured', !h.steering && 'steering unavailable'].filter(Boolean);
  return h.status === 'ok'
    ? { cls: 'ready', text: 'API online', title: `Model ${h.model ?? '?'} · voice ${h.voice ?? '?'} · steering on` }
    : { cls: 'busy', text: 'API degraded', title: issues.join(' · ') || 'degraded' };
}

export function TopNav({ statusLabel, tone, health }: Props) {
  const hv = healthView(health);
  return (
    <header className="nav">
      <div className="brand">
        <div className="brand-mark"><Zap size={16} strokeWidth={2.6} /></div>
        <span className="brand-name">HYPE<span>CAST</span></span>
        <span className="brand-divider" />
        <span className="brand-sub">AI Commentary Studio</span>
      </div>
      <div className="nav-right">
        <span className={`pill pill-status t-${hv.cls}`} title={hv.title}><Server size={11} /> {hv.text}</span>
        <span className={`pill pill-status t-${tone}`}><span className="dot" /> {statusLabel}</span>
        <span className="powered">
          <AudioWaveform size={14} /> Powered by <strong>Deepgram</strong>
        </span>
      </div>
    </header>
  );
}
