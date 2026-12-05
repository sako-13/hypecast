import { AudioWaveform, Radio, Zap } from 'lucide-react';
import type { DataSource, Status } from '../lib/types';

interface Props {
  source: DataSource;
  status: Status;
}

const STATUS_LABEL: Record<Status, string> = {
  idle: 'Standby',
  analyzing: 'Analyzing',
  synthesizing: 'Synthesizing',
  preloading: 'Buffering',
  ready: 'Ready',
  error: 'Error',
};

export function TopNav({ source, status }: Props) {
  return (
    <header className="nav">
      <div className="brand">
        <div className="brand-mark"><Zap size={16} strokeWidth={2.6} /></div>
        <span className="brand-name">HYPE<span>CAST</span></span>
        <span className="brand-divider" />
        <span className="brand-sub">AI Commentary Studio</span>
      </div>

      <div className="nav-right">
        {source === 'mock' && (
          <span className="pill pill-mock" title="Hand-written placeholder data, not AI output">
            MOCK DATA + TEST TONES · NOT AI OUTPUT
          </span>
        )}
        {source === 'live' && (
          <span className="pill pill-live"><Radio size={12} /> LIVE BACKEND</span>
        )}
        <span className={`pill pill-status s-${status}`}>
          <span className="dot" /> {STATUS_LABEL[status]}
        </span>
        <span className="powered">
          <AudioWaveform size={14} /> Powered by <strong>Deepgram</strong>
        </span>
      </div>
    </header>
  );
}
