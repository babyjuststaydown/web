export type ConnectionGateState = 'NO_POLL_YET' | 'CONNECTED' | 'DROPPED';

export interface ConnectionGateStatus {
  state: ConnectionGateState;
  isLocked: boolean;
  label: string;
  tone: 'red' | 'green' | 'amber';
}

export const POLL_CONNECTED_WINDOW_MS = 10_000;

export function evaluateConnectionGate(
  lastPoll: number | null | undefined,
  nowMs: number,
  wasConnected = false
): ConnectionGateStatus {
  if (typeof lastPoll === 'number' && Number.isFinite(lastPoll) && lastPoll > 0) {
    const ageMs = nowMs - lastPoll;
    if (ageMs < POLL_CONNECTED_WINDOW_MS) {
      return {
        state: 'CONNECTED',
        isLocked: false,
        label: 'CONNECTED',
        tone: 'green',
      };
    }
    return {
      state: 'DROPPED',
      isLocked: true,
      label: 'DISCONNECTED — game closed?',
      tone: 'amber',
    };
  }

  if (wasConnected) {
    return {
      state: 'DROPPED',
      isLocked: true,
      label: 'DISCONNECTED — game closed?',
      tone: 'amber',
    };
  }

  return {
    state: 'NO_POLL_YET',
    isLocked: true,
    label: 'NOT CONNECTED — run your loader to start editing',
    tone: 'red',
  };
}
