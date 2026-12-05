import { AudioWaveform, Zap } from 'lucide-react';

interface Props {
  statusLabel: string;
  tone: 'idle' | 'busy' | 'ready' | 'error';
}

export function TopNav({ statusLabel, tone }: Props) {
  return (
    <header className="nav">
      <div className="brand">
        <div className="brand-mark"><Zap size={16} strokeWidth={2.6} /></div>
        <span className="brand-name">HYPE<span>CAST</span></span>
        <span className="brand-divider" />
        <span className="brand-sub">AI Commentary Studio</span>
      </div>
      <div className="nav-right">
        <span className={`pill pill-status t-${tone}`}><span className="dot" /> {statusLabel}</span>
        <span className="powered">
          <AudioWaveform size={14} /> Powered by <strong>Deepgram</strong>
        </span>
      </div>
    </header>
  );
}
