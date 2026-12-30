import Dexie, { type Table } from 'dexie';
import type { LibraryItem, MetaCacheEntry, SessionLog } from '../types';
import { generateId, todayIso } from '../lib/utils';

export class KirokuDatabase extends Dexie {
  items!: Table<LibraryItem, string>;
  sessions!: Table<SessionLog, string>;
  metaCache!: Table<MetaCacheEntry, string>;

  constructor() {
    super('kiroku-db');
    this.version(1).stores({
      items: 'id, bangumiId, mediaType, status, format, releaseYear, rating, createdAt, updatedAt',
      sessions: 'id, itemId, date, isRewatchOrReplay',
      metaCache: 'key, expiresAt',
    });
  }
}

export const db = new KirokuDatabase();

export async function getCachedMeta<T>(key: string): Promise<{ data: T; fetchedAt: number } | null> {
  try {
    const entry = await db.metaCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) return null;
    return { data: entry.payload as T, fetchedAt: entry.fetchedAt };
  } catch {
    return null;
  }
}

export async function getStaleCachedMeta<T>(key: string): Promise<{ data: T; fetchedAt: number } | null> {
  try {
    const entry = await db.metaCache.get(key);
    if (!entry) return null;
    return { data: entry.payload as T, fetchedAt: entry.fetchedAt };
  } catch {
    return null;
  }
}

export async function setCachedMeta(key: string, payload: unknown, ttlMs: number): Promise<void> {
  try {
    const now = Date.now();
    await db.metaCache.put({
      key,
      payload,
      fetchedAt: now,
      expiresAt: now + ttlMs,
    });
  } catch {
    // Ignore storage quota issues silently
  }
}

export async function clearApiCache(): Promise<void> {
  await db.metaCache.clear();
}

export async function getLibraryItemByBangumiId(bangumiId: number): Promise<LibraryItem | undefined> {
  return db.items.where('bangumiId').equals(bangumiId).first();
}

export async function upsertLibraryItem(item: Partial<LibraryItem> & { id?: string }): Promise<LibraryItem> {
  const now = new Date().toISOString();
  const id = item.id || generateId();
  const existing = await db.items.get(id);
  const merged: LibraryItem = {
    mediaType: 'anime',
    format: 'TV',
    title: 'Untitled',
    altTitle: '',
    genres: [],
    source: [],
    audience: [],
    rawTags: [],
    status: 'plan',
    priority: 3,
    imageUrl: '',
    summary: '',
    notes: '',
    ...existing,
    ...item,
    id,
    createdAt: existing?.createdAt || item.createdAt || now,
    updatedAt: now,
  };
  await db.items.put(merged);
  return merged;
}

export async function logSession(session: Omit<SessionLog, 'id'>): Promise<SessionLog> {
  const record: SessionLog = {
    id: generateId(),
    ...session,
    date: session.date || todayIso(),
  };
  await db.sessions.put(record);
  return record;
}

export async function deleteLibraryItem(id: string): Promise<void> {
  await db.transaction('rw', db.items, db.sessions, async () => {
    await db.items.delete(id);
    await db.sessions.where('itemId').equals(id).delete();
  });
}

export async function exportDatabaseJson(): Promise<string> {
  const [items, sessions] = await Promise.all([db.items.toArray(), db.sessions.toArray()]);
  return JSON.stringify(
    {
      app: 'Kiroku',
      version: 1,
      exportedAt: new Date().toISOString(),
      items,
      sessions,
    },
    null,
    2,
  );
}

export async function importDatabaseJson(jsonText: string): Promise<{ items: number; sessions: number }> {
  const parsed = JSON.parse(jsonText);
  const items: LibraryItem[] = Array.isArray(parsed.items) ? parsed.items : [];
  const sessions: SessionLog[] = Array.isArray(parsed.sessions) ? parsed.sessions : [];
  await db.transaction('rw', db.items, db.sessions, async () => {
    if (items.length > 0) await db.items.bulkPut(items);
    if (sessions.length > 0) await db.sessions.bulkPut(sessions);
  });
  return { items: items.length, sessions: sessions.length };
}
