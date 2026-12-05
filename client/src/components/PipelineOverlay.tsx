import { AlertTriangle, Check, Loader2, RotateCw, X } from 'lucide-react';
import { STAGES, type Phase, type PipelineStages, type StageId } from '../lib/pipeline';

interface Props {
  phase: Phase;
  stages: PipelineStages;
  failedAt: StageId | null;
  error: string | null;
  onRetry: () => void;
  onCancel: () => void;
  onDismiss: () => void;
}

export function PipelineOverlay({ phase, stages, failedAt, error, onRetry, onCancel, onDismiss }: Props) {
  if (phase !== 'running' && phase !== 'error') return null;
  const failedLabel = STAGES.find((s) => s.id === failedAt)?.label;

  return (
    <div className="pipe-overlay">
      <div className={`pipe-card ${phase === 'error' ? 'is-error' : ''}`}>
        <div className="pipe-head">
          <span className="pipe-kicker">{phase === 'error' ? 'Broadcast interrupted' : 'Building your broadcast'}</span>
          {phase === 'running' ? (
            <button className="icon-btn" onClick={onCancel} aria-label="Cancel generation" title="Cancel"><X size={15} /></button>
          ) : (
            <button className="icon-btn" onClick={onDismiss} aria-label="Dismiss" title="Dismiss"><X size={15} /></button>
          )}
        </div>

        <ol className="pipe-steps">
          {STAGES.map((s, i) => {
            const st = stages[s.id];
            return (
              <li key={s.id} className={`pipe-step st-${st.status}`}>
                <span className="pipe-icon">
                  {st.status === 'done' ? <Check size={13} strokeWidth={3} />
                    : st.status === 'active' ? <Loader2 size={14} className="spin" />
                    : st.status === 'error' ? <AlertTriangle size={13} />
                    : st.status === 'warn' ? <AlertTriangle size={13} />
                    : <span className="mono">{i + 1}</span>}
                </span>
                <div className="pipe-text">
                  <span className="pipe-label">{s.label}</span>
                  {st.detail && <span className="pipe-detail">{st.detail}</span>}
                </div>
              </li>
            );
          })}
        </ol>

        {phase === 'error' && (
          <div className="pipe-error">
            <p><strong>{failedLabel ?? 'Generation'} failed.</strong> {error}</p>
            <div className="pipe-actions">
              <button className="gen-btn sm" onClick={onRetry}><RotateCw size={14} /> Retry {failedLabel ? `from “${failedLabel}”` : ''}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
