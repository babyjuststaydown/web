export type GameStatusKey = 'purple' | 'green' | 'yellow' | 'red';

export interface GameStatusMeta {
  key: GameStatusKey;
  emoji: string;
  label: string;
}

export interface GameStatusEntry {
  id: string;
  name: string;
  status: GameStatusKey;
  note: string;
  updated: number;
}

export const GAME_STATUS_ORDER: GameStatusKey[] = ['purple', 'green', 'yellow', 'red'];

export const GAME_STATUS_META: Record<GameStatusKey, GameStatusMeta> = {
  purple: {
    key: 'purple',
    emoji: '🟣',
    label: 'Working flawlessly + Every feature works in this game.',
  },
  green: {
    key: 'green',
    emoji: '🟢',
    label: 'Working flawlessly',
  },
  yellow: {
    key: 'yellow',
    emoji: '🟡',
    label: 'Works but some features being worked on',
  },
  red: {
    key: 'red',
    emoji: '🔴',
    label: 'Un-supported',
  },
};

export function isValidGameStatusKey(value: unknown): value is GameStatusKey {
  return value === 'purple' || value === 'green' || value === 'yellow' || value === 'red';
}

export function formatGameStatusText(status: GameStatusKey): string {
  const meta = GAME_STATUS_META[status];
  return `${meta.emoji} ${meta.label}`;
}

export function validateGameInput(input: {
  name?: unknown;
  status?: unknown;
  note?: unknown;
}):
  | { valid: true; value: { name: string; status: GameStatusKey; note: string } }
  | { valid: false; error: string } {
  const rawName = typeof input.name === 'string' ? input.name.trim() : '';
  if (!rawName || rawName.length > 80) {
    return { valid: false, error: 'Game name must be between 1 and 80 characters.' };
  }

  if (!isValidGameStatusKey(input.status)) {
    return { valid: false, error: 'Status must be one of: purple, green, yellow, red.' };
  }

  const rawNote = typeof input.note === 'string' ? input.note.trim() : '';
  if (rawNote.length > 160) {
    return { valid: false, error: 'Note must be 160 characters or fewer.' };
  }

  return {
    valid: true,
    value: {
      name: rawName,
      status: input.status,
      note: rawNote,
    },
  };
}
