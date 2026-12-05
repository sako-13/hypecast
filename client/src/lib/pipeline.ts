export type StageId = 'analyze' | 'write' | 'steer' | 'prepare';
export type StageStatus = 'pending' | 'active' | 'done' | 'warn' | 'error';

export interface StageState { status: StageStatus; detail?: string }
export type PipelineStages = Record<StageId, StageState>;

export const STAGES: { id: StageId; label: string }[] = [
  { id: 'analyze', label: 'Analyzing gameplay' },
  { id: 'write', label: 'Writing commentary' },
  { id: 'steer', label: 'Steering vocal delivery' },
  { id: 'prepare', label: 'Preparing broadcast' },
];

export const IDLE_STAGES: PipelineStages = {
  analyze: { status: 'pending' },
  write: { status: 'pending' },
  steer: { status: 'pending' },
  prepare: { status: 'pending' },
};

export type Phase = 'idle' | 'running' | 'ready' | 'error';
