import crypto from 'node:crypto';
import { createLocalObjectStore, type ObjectStore } from './objectStore';

export interface StoredGalleryRecord {
  id: string;
  name: string;
  authorId: string;
  author: string;
  description: string;
  updated: number;
  uses: number;
}

export interface PublicGalleryEntry {
  id: string;
  name: string;
  author: string;
  description: string;
  updated: number;
  uses: number;
  mine: boolean;
}

export interface GalleryStore {
  listEntries: (viewerUserId: string) => Promise<PublicGalleryEntry[]>;
  getEntry: (id: string, viewerUserId: string) => Promise<(PublicGalleryEntry & { source: string }) | null>;
  publishEntry: (input: {
    name: string;
    authorId: string;
    author: string;
    description: string;
    source: string;
  }) => Promise<{ ok: true; entry: PublicGalleryEntry } | { ok: false; status: number; error: string }>;
  updateDescription: (
    id: string,
    actorUserId: string,
    description: string
  ) => Promise<{ ok: true; entry: PublicGalleryEntry } | { ok: false; status: number; error: string }>;
  deleteEntry: (
    id: string,
    actorUserId: string,
    isOwner: boolean
  ) => Promise<{ ok: true } | { ok: false; status: number; error: string }>;
  importEntry: (id: string) => Promise<{ source: string; uses: number; name: string } | null>;
}

const MAX_GALLERY_ENTRIES_PER_USER = 10;

function isObjectStore(arg: unknown): arg is ObjectStore {
  return Boolean(arg && typeof arg === 'object' && 'getText' in arg && 'putText' in arg);
}

export function createGalleryStore(storeOrBaseDir?: ObjectStore | string): GalleryStore {
  const store: ObjectStore = isObjectStore(storeOrBaseDir)
    ? storeOrBaseDir
    : createLocalObjectStore(
        storeOrBaseDir ?? process.env.CELINE_CONFIG_DIR ?? `${process.cwd()}/config`
      );
  const indexKey = 'gallery/index.json';

  function sourceKeyFor(id: string): string {
    return `gallery/${id}.lua`;
  }

  function toPublic(record: StoredGalleryRecord, viewerUserId: string): PublicGalleryEntry {
    return {
      id: record.id,
      name: record.name,
      author: record.author,
      description: record.description,
      updated: record.updated,
      uses: record.uses,
      mine: record.authorId === viewerUserId,
    };
  }

  async function readIndex(): Promise<StoredGalleryRecord[]> {
    const raw = await store.getText(indexKey);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as { entries?: unknown };
      if (!Array.isArray(parsed.entries)) return [];
      const sanitized: StoredGalleryRecord[] = [];
      for (const item of parsed.entries) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        if (
          typeof r.id === 'string' &&
          typeof r.name === 'string' &&
          typeof r.authorId === 'string' &&
          typeof r.author === 'string'
        ) {
          sanitized.push({
            id: r.id,
            name: r.name,
            authorId: r.authorId,
            author: r.author,
            description: typeof r.description === 'string' ? r.description : '',
            updated:
              typeof r.updated === 'number' && Number.isFinite(r.updated)
                ? Math.floor(r.updated)
                : Math.floor(Date.now() / 1000),
            uses:
              typeof r.uses === 'number' && Number.isFinite(r.uses) && r.uses >= 0
                ? Math.floor(r.uses)
                : 0,
          });
        }
      }
      return sanitized;
    } catch {
      return [];
    }
  }

  async function writeIndex(entries: StoredGalleryRecord[]): Promise<void> {
    await store.putText(indexKey, JSON.stringify({ entries }, null, 2));
  }

  async function listEntries(viewerUserId: string): Promise<PublicGalleryEntry[]> {
    const entries = await readIndex();
    return entries
      .slice()
      .sort((a, b) => b.updated - a.updated)
      .map((entry) => toPublic(entry, viewerUserId));
  }

  async function getEntry(
    id: string,
    viewerUserId: string
  ): Promise<(PublicGalleryEntry & { source: string }) | null> {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) return null;
    const entries = await readIndex();
    const found = entries.find((e) => e.id === id);
    if (!found) return null;
    const source = await store.getText(sourceKeyFor(found.id));
    if (source === null) return null;
    return {
      ...toPublic(found, viewerUserId),
      source,
    };
  }

  async function publishEntry(input: {
    name: string;
    authorId: string;
    author: string;
    description: string;
    source: string;
  }): Promise<{ ok: true; entry: PublicGalleryEntry } | { ok: false; status: number; error: string }> {
    const name = input.name.trim();
    if (!name || name.length > 40) {
      return { ok: false, status: 400, error: 'Gallery config name must be 1–40 characters.' };
    }
    const description = input.description.trim();
    if (description.length > 120) {
      return { ok: false, status: 400, error: 'Description must be 120 characters or fewer.' };
    }

    const entries = await readIndex();
    const mineCount = entries.filter((e) => e.authorId === input.authorId).length;
    if (mineCount >= MAX_GALLERY_ENTRIES_PER_USER) {
      return {
        ok: false,
        status: 400,
        error: `Publish limit reached (maximum ${MAX_GALLERY_ENTRIES_PER_USER} published configs per user).`,
      };
    }

    const id = crypto.randomUUID();
    const record: StoredGalleryRecord = {
      id,
      name,
      authorId: input.authorId,
      author: input.author,
      description,
      updated: Math.floor(Date.now() / 1000),
      uses: 0,
    };

    await store.putText(sourceKeyFor(id), input.source);
    entries.unshift(record);
    await writeIndex(entries);

    return { ok: true, entry: toPublic(record, input.authorId) };
  }

  async function updateDescription(
    id: string,
    actorUserId: string,
    descriptionRaw: string
  ): Promise<{ ok: true; entry: PublicGalleryEntry } | { ok: false; status: number; error: string }> {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) {
      return { ok: false, status: 404, error: 'Gallery entry not found.' };
    }
    const description = descriptionRaw.trim();
    if (description.length > 120) {
      return { ok: false, status: 400, error: 'Description must be 120 characters or fewer.' };
    }

    const entries = await readIndex();
    const index = entries.findIndex((e) => e.id === id);
    if (index === -1) {
      return { ok: false, status: 404, error: 'Gallery entry not found.' };
    }
    if (entries[index].authorId !== actorUserId) {
      return { ok: false, status: 403, error: 'Only the config author can edit its description.' };
    }

    entries[index] = {
      ...entries[index],
      description,
      updated: Math.floor(Date.now() / 1000),
    };
    await writeIndex(entries);
    return { ok: true, entry: toPublic(entries[index], actorUserId) };
  }

  async function deleteEntry(
    id: string,
    actorUserId: string,
    isOwner: boolean
  ): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) {
      return { ok: false, status: 404, error: 'Gallery entry not found.' };
    }
    const entries = await readIndex();
    const found = entries.find((e) => e.id === id);
    if (!found) {
      return { ok: false, status: 404, error: 'Gallery entry not found.' };
    }
    if (found.authorId !== actorUserId && !isOwner) {
      return { ok: false, status: 403, error: 'Only the author or owner can remove this gallery entry.' };
    }

    await store.deleteObject(sourceKeyFor(id));
    await writeIndex(entries.filter((e) => e.id !== id));
    return { ok: true };
  }

  async function importEntry(id: string): Promise<{ source: string; uses: number; name: string } | null> {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) return null;
    const entries = await readIndex();
    const index = entries.findIndex((e) => e.id === id);
    if (index === -1) return null;

    const source = await store.getText(sourceKeyFor(id));
    if (source === null) return null;

    const nextUses = entries[index].uses + 1;
    entries[index] = {
      ...entries[index],
      uses: nextUses,
    };
    await writeIndex(entries);

    return {
      source,
      uses: nextUses,
      name: entries[index].name,
    };
  }

  return {
    listEntries,
    getEntry,
    publishEntry,
    updateDescription,
    deleteEntry,
    importEntry,
  };
}
