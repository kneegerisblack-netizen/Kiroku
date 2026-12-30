import { getCachedMeta, getStaleCachedMeta, setCachedMeta } from '../db';
import { toIsoDate } from './utils';

export interface AniListAiringEntry {
  key: string;
  id: number;
  airingAt: number; // unix seconds
  date: string; // YYYY-MM-DD local
  time: string; // HH:MM local
  episode: number;
  titleRomaji: string;
  titleEnglish: string;
  titleNative: string;
  cover: string;
  score?: number; // 0-10 scale
  siteUrl: string;
  countryOfOrigin?: string;
  status?: string;
  endDate?: string; // YYYY-MM-DD if complete
}

export interface AniListScheduleResult {
  entries: AniListAiringEntry[];
  fetchedAt: number;
  ok: boolean;
  fromCache?: boolean;
  rateLimited?: boolean;
}

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const TTL_ANILIST = 6 * 60 * 60 * 1000; // 6 hours
const CACHE_VERSION = 'v4'; // include FINISHED shows with aired episodes + full month pagination
const ANILIST_TIMEOUT_MS = 15000;

// Deduplicate overlapping in-flight requests per cacheKey (prevents 429 on rapid reloads / StrictMode)
const inFlightRequests = new Map<string, Promise<AniListScheduleResult>>();

const QUERY = `
query ($start: Int, $end: Int, $page: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo {
      hasNextPage
    }
    airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
      id
      airingAt
      episode
      media {
        id
        isAdult
        countryOfOrigin
        status
        endDate {
          year
          month
          day
        }
        averageScore
        siteUrl
        title {
          romaji
          english
          native
        }
        coverImage {
          large
          medium
        }
      }
    }
  }
}
`;

interface AniListResponse {
  data?: {
    Page?: {
      pageInfo?: { hasNextPage?: boolean };
      airingSchedules?: Array<{
        id: number;
        airingAt: number;
        episode: number;
        media?: {
          id: number;
          isAdult?: boolean;
          countryOfOrigin?: string | null;
          status?: string | null;
          endDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
          averageScore?: number | null;
          siteUrl?: string;
          title?: {
            romaji?: string | null;
            english?: string | null;
            native?: string | null;
          };
          coverImage?: {
            large?: string | null;
            medium?: string | null;
          };
        };
      }>;
    };
  };
}

function formatEndDate(ed?: { year?: number | null; month?: number | null; day?: number | null } | null): string | undefined {
  if (!ed?.year || !ed?.month || !ed?.day) return undefined;
  return `${ed.year}-${String(ed.month).padStart(2, '0')}-${String(ed.day).padStart(2, '0')}`;
}

function addDaysToIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days);
  return toIsoDate(dt);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchAniListPage(startSec: number, endSec: number, page: number): Promise<{ json: AniListResponse; rateLimited: boolean }> {
  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ANILIST_TIMEOUT_MS);
    try {
      const res = await fetch(ANILIST_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          query: QUERY,
          variables: { start: startSec, end: endSec, page },
        }),
        signal: controller.signal,
      });

      if (res.status === 429) {
        if (attempt < maxAttempts) {
          const retryAfter = Number(res.headers.get('Retry-After'));
          const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 4000)
            : 1500;
          await sleep(waitMs);
          continue;
        }
        const err = new Error('AniList HTTP 429 (Rate Limited)');
        (err as Error & { status?: number }).status = 429;
        throw err;
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const err = new Error(`AniList HTTP ${res.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`);
        (err as Error & { status?: number }).status = res.status;
        throw err;
      }

      const json = (await res.json()) as AniListResponse;
      return { json, rateLimited: false };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('AniList request exhausted retries');
}

export async function getAniListRangeSchedule(
  startDate: Date,
  endDate: Date,
  cacheKey: string,
  forceRefresh = false,
  maxPages = 8,
): Promise<AniListScheduleResult> {
  // 1) Serve fresh cache immediately when not force-refreshing
  if (!forceRefresh) {
    const cached = await getCachedMeta<AniListAiringEntry[]>(cacheKey);
    if (cached && Array.isArray(cached.data) && cached.data.length > 0) {
      return { entries: cached.data, fetchedAt: cached.fetchedAt, ok: true, fromCache: true };
    }
  }

  // 2) Reuse an already-running request for the same cacheKey
  const existingFlight = inFlightRequests.get(cacheKey);
  if (existingFlight) {
    return existingFlight;
  }

  const startSec = Math.floor(startDate.getTime() / 1000);
  const endSec = Math.floor(endDate.getTime() / 1000);

  const task = (async (): Promise<AniListScheduleResult> => {
    const entries: AniListAiringEntry[] = [];
    const seenKeys = new Set<string>();

    try {
      for (let page = 1; page <= maxPages; page++) {
        if (page > 1) {
          // Gentle pacing between pages to avoid hitting AniList rate limits
          await sleep(180);
        }
        const { json } = await fetchAniListPage(startSec, endSec, page);
        const list = json.data?.Page?.airingSchedules || [];

        for (const row of list) {
          const media = row.media;
          if (!media || media.isAdult) continue;

          // Strict Japanese-only filter: exclude CN, TW, HK, KR, or unknown non-JP origins
          if (media.countryOfOrigin !== 'JP') continue;

          // Require valid positive episode number and airing timestamp
          if (!row.episode || row.episode <= 0 || !row.airingAt || row.airingAt <= 0) continue;

          const dt = new Date(row.airingAt * 1000);
          const date = toIsoDate(dt);
          const mediaEndDate = formatEndDate(media.endDate);

          // Guard against stale future schedule entries while keeping a +1 day timezone grace for finales
          if (mediaEndDate && date > addDaysToIso(mediaEndDate, 1)) continue;

          const entryKey = `al-${row.id}`;
          if (seenKeys.has(entryKey)) continue;
          seenKeys.add(entryKey);

          const time = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
          entries.push({
            key: entryKey,
            id: media.id,
            airingAt: row.airingAt,
            date,
            time,
            episode: row.episode,
            titleRomaji: media.title?.romaji || '',
            titleEnglish: media.title?.english || '',
            titleNative: media.title?.native || '',
            cover: media.coverImage?.large || media.coverImage?.medium || '',
            score: media.averageScore ? Number((media.averageScore / 10).toFixed(1)) : undefined,
            siteUrl: media.siteUrl || `https://anilist.co/anime/${media.id}`,
            countryOfOrigin: media.countryOfOrigin,
            status: media.status || undefined,
            endDate: mediaEndDate,
          });
        }

        if (!json.data?.Page?.pageInfo?.hasNextPage) break;
      }

      // Never overwrite valid existing cache with an empty array
      if (entries.length > 0) {
        const fetchedAt = Date.now();
        await setCachedMeta(cacheKey, entries, TTL_ANILIST);
        return { entries, fetchedAt, ok: true, fromCache: false };
      }

      const stale = await getStaleCachedMeta<AniListAiringEntry[]>(cacheKey);
      if (stale && Array.isArray(stale.data) && stale.data.length > 0) {
        console.warn('[Kiroku AniList] Empty response for', cacheKey, '— keeping cached entries');
        return { entries: stale.data, fetchedAt: stale.fetchedAt, ok: false, fromCache: true };
      }
      return { entries: [], fetchedAt: Date.now(), ok: true, fromCache: false };
    } catch (err) {
      console.error('[Kiroku AniList] Failed to fetch schedule:', cacheKey, err);
      const rateLimited = (err as { status?: number })?.status === 429;
      // Fall back to previously cached data (even if stale) so reloads never wipe valid entries
      const stale = await getStaleCachedMeta<AniListAiringEntry[]>(cacheKey);
      if (stale && Array.isArray(stale.data) && stale.data.length > 0) {
        if (entries.length > stale.data.length) {
          return { entries, fetchedAt: Date.now(), ok: false, fromCache: false, rateLimited };
        }
        return {
          entries: stale.data,
          fetchedAt: stale.fetchedAt,
          ok: false,
          fromCache: true,
          rateLimited,
        };
      }
      if (entries.length > 0) {
        return { entries, fetchedAt: Date.now(), ok: false, fromCache: false, rateLimited };
      }
      return { entries: [], fetchedAt: 0, ok: false, rateLimited };
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  })();

  inFlightRequests.set(cacheKey, task);
  return task;
}

export async function getAniListMonthSchedule(
  year: number,
  monthZeroBased: number,
  forceRefresh = false,
): Promise<AniListScheduleResult> {
  const monthKey = `${year}-${String(monthZeroBased + 1).padStart(2, '0')}`;
  const cacheKey = `anilist:month:${CACHE_VERSION}:${monthKey}`;
  // Include 2 days padding before/after month to cover edge grid cells
  const startDate = new Date(year, monthZeroBased, -1, 0, 0, 0);
  const endDate = new Date(year, monthZeroBased + 1, 3, 23, 59, 59);
  return getAniListRangeSchedule(startDate, endDate, cacheKey, forceRefresh, 20);
}

/**
 * Independent Next 7 Days query (today 00:00 -> today+6 23:59), crossing month/year boundaries seamlessly.
 */
export async function getAniListNext7DaysSchedule(
  forceRefresh = false,
): Promise<AniListScheduleResult> {
  const startDate = new Date();
  startDate.setHours(0, 0, 0, 0);
  const endDate = new Date(startDate);
  endDate.setDate(startDate.getDate() + 6);
  endDate.setHours(23, 59, 59, 999);
  const cacheKey = `anilist:next7:${CACHE_VERSION}:${toIsoDate(startDate)}`;
  return getAniListRangeSchedule(startDate, endDate, cacheKey, forceRefresh, 8);
}
