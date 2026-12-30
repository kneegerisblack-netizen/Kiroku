import { db } from '../db';
import { getSubjectDetail, getSubjectPersons, type ApiConfig } from './bangumi';
import {
  isKnownAnimeStudio,
  resolveStudioFromInfobox,
  resolveStudioFromPersons,
  resolveStudioName,
} from './utils';

export interface StudioBackfillEntry {
  id: string;
  bangumiId: number;
  title: string;
  before: string;
  after: string;
}

export interface StudioBackfillResult {
  total: number;
  updated: number;
  failed: number;
  logs: StudioBackfillEntry[];
}

const TORADORA_RE = /龍與虎|龙与虎|とらドラ/i;

let activeBackfill: Promise<StudioBackfillResult> | null = null;
let autoBackfillDone = false;

function isToradora(title?: string, altTitle?: string, bangumiId?: number): boolean {
  if (bangumiId === 909) return true;
  return TORADORA_RE.test(`${title || ''} ${altTitle || ''}`);
}

/**
 * Re-fetch Bangumi `infobox` (with `/persons` fallback) for existing anime in `db.items`
 * whose `studioOrDev` is empty or does not resolve to a known studio, and update IndexedDB.
 */
export async function backfillAnimeStudios(
  config: ApiConfig,
  options?: {
    onProgress?: (done: number, total: number) => void;
    delayMs?: number;
  },
): Promise<StudioBackfillResult> {
  if (activeBackfill) return activeBackfill;

  activeBackfill = (async () => {
    const allItems = await db.items.toArray();
    const candidates = allItems.filter((item) => {
      if (item.mediaType !== 'anime' || !item.bangumiId) return false;
      const resolvedCurrent = resolveStudioName(item.studioOrDev);
      return !resolvedCurrent || !isKnownAnimeStudio(resolvedCurrent);
    });

    if (candidates.length === 0) {
      return { total: 0, updated: 0, failed: 0, logs: [] };
    }

    options?.onProgress?.(0, candidates.length);
    let updated = 0;
    let failed = 0;
    const logs: StudioBackfillEntry[] = [];
    const now = new Date().toISOString();
    const delayMs = options?.delayMs ?? 150;

    for (let idx = 0; idx < candidates.length; idx++) {
      const item = candidates[idx];
      const before = (item.studioOrDev || '').trim();
      try {
        const subject = await getSubjectDetail(config, item.bangumiId!);
        let resolved = resolveStudioFromInfobox(subject.infobox);
        if (!resolved) {
          const persons = await getSubjectPersons(config, item.bangumiId!).catch(() => []);
          resolved = resolveStudioFromPersons(persons);
        }

        const matchedToradora =
          isToradora(item.title, item.altTitle, item.bangumiId) ||
          isToradora(subject.name_cn, subject.name, subject.id);

        if (resolved && resolved !== before) {
          await db.items.update(item.id, { studioOrDev: resolved, updatedAt: now });
          updated++;
          const entry: StudioBackfillEntry = {
            id: item.id,
            bangumiId: item.bangumiId!,
            title: item.title || subject.name_cn || subject.name,
            before,
            after: resolved,
          };
          logs.push(entry);
          if (matchedToradora) {
            console.info('[Kiroku studio backfill] 龍與虎 (とらドラ！)', {
              before: before || '(empty)',
              after: resolved,
              bangumiId: item.bangumiId,
            });
          } else {
            console.info('[Kiroku studio backfill]', entry);
          }
        } else if (matchedToradora) {
          console.info('[Kiroku studio backfill] 龍與虎 (とらドラ！) unchanged', {
            before: before || '(empty)',
            after: resolved || '(empty)',
            bangumiId: item.bangumiId,
          });
        }
      } catch {
        failed++;
      }

      options?.onProgress?.(idx + 1, candidates.length);
      if (delayMs > 0 && idx < candidates.length - 1) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    return { total: candidates.length, updated, failed, logs };
  })();

  try {
    return await activeBackfill;
  } finally {
    activeBackfill = null;
  }
}

/**
 * Run studio backfill automatically once per session when unresolved anime exist.
 */
export async function autoBackfillAnimeStudiosOnce(config: ApiConfig): Promise<StudioBackfillResult | null> {
  if (autoBackfillDone) return null;
  autoBackfillDone = true;
  return backfillAnimeStudios(config);
}
