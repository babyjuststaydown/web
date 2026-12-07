import crypto from 'node:crypto';
import { isValidGameStatusKey, type GameStatusEntry, type GameStatusKey } from '../src/lib/gameStatus';
import { createLocalObjectStore, type ObjectStore } from './objectStore';

export interface GameStatusStore {
  listGames: () => Promise<GameStatusEntry[]>;
  addGame: (input: { name: string; status: GameStatusKey; note?: string }) => Promise<GameStatusEntry>;
  updateGame: (
    id: string,
    patch: { name?: string; status?: GameStatusKey; note?: string }
  ) => Promise<GameStatusEntry | null>;
  deleteGame: (id: string) => Promise<boolean>;
}

function isObjectStore(arg: unknown): arg is ObjectStore {
  return Boolean(arg && typeof arg === 'object' && 'getText' in arg && 'putText' in arg);
}

export function createGameStatusStore(storeOrBaseDir?: ObjectStore | string): GameStatusStore {
  const store: ObjectStore = isObjectStore(storeOrBaseDir)
    ? storeOrBaseDir
    : createLocalObjectStore(
        storeOrBaseDir ?? process.env.CELINE_CONFIG_DIR ?? `${process.cwd()}/config`
      );
  const gamesKey = 'games.json';

  async function readGames(): Promise<GameStatusEntry[]> {
    const raw = await store.getText(gamesKey);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as { games?: unknown };
      if (!Array.isArray(parsed.games)) return [];
      const sanitized: GameStatusEntry[] = [];
      for (const item of parsed.games) {
        if (!item || typeof item !== 'object') continue;
        const record = item as Record<string, unknown>;
        if (
          typeof record.id === 'string' &&
          typeof record.name === 'string' &&
          isValidGameStatusKey(record.status)
        ) {
          sanitized.push({
            id: record.id,
            name: record.name,
            status: record.status,
            note: typeof record.note === 'string' ? record.note : '',
            updated:
              typeof record.updated === 'number' && Number.isFinite(record.updated)
                ? Math.floor(record.updated)
                : Math.floor(Date.now() / 1000),
          });
        }
      }
      return sanitized;
    } catch {
      return [];
    }
  }

  async function writeGames(games: GameStatusEntry[]): Promise<void> {
    await store.putText(gamesKey, JSON.stringify({ games }, null, 2));
  }

  async function listGames(): Promise<GameStatusEntry[]> {
    return readGames();
  }

  async function addGame(input: {
    name: string;
    status: GameStatusKey;
    note?: string;
  }): Promise<GameStatusEntry> {
    const games = await readGames();
    const entry: GameStatusEntry = {
      id: crypto.randomUUID(),
      name: input.name.trim(),
      status: input.status,
      note: (input.note ?? '').trim(),
      updated: Math.floor(Date.now() / 1000),
    };
    games.push(entry);
    await writeGames(games);
    return entry;
  }

  async function updateGame(
    id: string,
    patch: { name?: string; status?: GameStatusKey; note?: string }
  ): Promise<GameStatusEntry | null> {
    const games = await readGames();
    const index = games.findIndex((g) => g.id === id);
    if (index === -1) {
      return null;
    }
    const existing = games[index];
    const updatedEntry: GameStatusEntry = {
      ...existing,
      name: patch.name !== undefined ? patch.name.trim() : existing.name,
      status: patch.status !== undefined ? patch.status : existing.status,
      note: patch.note !== undefined ? patch.note.trim() : existing.note,
      updated: Math.floor(Date.now() / 1000),
    };
    games[index] = updatedEntry;
    await writeGames(games);
    return updatedEntry;
  }

  async function deleteGame(id: string): Promise<boolean> {
    const games = await readGames();
    const next = games.filter((g) => g.id !== id);
    if (next.length === games.length) {
      return false;
    }
    await writeGames(next);
    return true;
  }

  return {
    listGames,
    addGame,
    updateGame,
    deleteGame,
  };
}
