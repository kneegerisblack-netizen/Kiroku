import { getCachedMeta, setCachedMeta } from '../db';
import type { ApiConfig } from './bangumi';
import { toIsoDate } from './utils';

export interface LiveChartScheduleEntry {
  key: string;
  title: string;
  date: string; // YYYY-MM-DD (local timezone)
  time?: string; // HH:MM
  episodeLabel?: string; // e.g. "EP 12"
  note?: string; // e.g. "Hiatus / Delayed / Special / No episode"
  isSpecialOrDelay?: boolean;
  url?: string;
}

const TTL_LIVECHART = 3 * 60 * 60 * 1000; // 3 hours
const TTL_LIVECHART_FAIL = 30 * 60 * 1000; // 30 minutes backoff when blocked/offline
const CACHE_KEY = 'livechart:schedule';

const NOTE_KEYWORDS_RE =
  /\b(hiatus|delay(?:ed)?|break|skip(?:ped)?|no\s+episode|special|recap|return(?:s|ing)?|postponed|preempted|finale|final\s+ep)\b/i;

function getLiveChartBase(config: ApiConfig): string {
  const base = (config.proxyBaseUrl || '/bgm-api').trim().replace(/\/+$/, '');
  if (!base || base === '/bgm-api') return '/livechart-api';
  return `${base}/livechart`;
}

function parseLiveChartHtml(html: string): LiveChartScheduleEntry[] {
  if (typeof DOMParser === 'undefined') return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const results: LiveChartScheduleEntry[] = [];
  const seen = new Set<string>();

  // Strategy 1: cards / rows carrying data-timestamp or <time datetime>
  const cards = Array.from(
    doc.querySelectorAll(
      '[data-anime-card], article, .lc-timetable-anime-block, [data-schedule-anime], li',
    ),
  );

  for (const el of cards) {
    const timeEl = el.querySelector('time[datetime], [data-timestamp]');
    if (!timeEl) continue;

    const rawDt = timeEl.getAttribute('datetime') || '';
    const rawTs =
      timeEl.getAttribute('data-timestamp') ||
      el.getAttribute('data-timestamp') ||
      '';

    let dt: Date | null = null;
    if (rawTs && /^\d+$/.test(rawTs)) {
      const n = Number(rawTs);
      dt = new Date(n > 1e12 ? n : n * 1000);
    } else if (rawDt) {
      const parsed = new Date(rawDt);
      if (!Number.isNaN(parsed.getTime())) dt = parsed;
    }
    if (!dt) continue;

    const linkEl = el.querySelector('a[href*="/anime/"], a[href*="/streams/"]');
    const titleEl =
      el.querySelector('[data-title], .lc-tt-anime-title, .main-title, h3, h4') ||
      linkEl;
    const title = (titleEl?.textContent || '').trim().replace(/\s+/g, ' ');
    if (!title || title.length < 2 || title.length > 140) continue;

    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    const epMatch = text.match(/\b(?:EP|Ep\.?|Episode)\s*(\d+(?:\.\d+)?)\b/);
    const episodeLabel = epMatch ? `EP ${epMatch[1]}` : undefined;

    let note: string | undefined;
    const noteMatch = text.match(NOTE_KEYWORDS_RE);
    if (noteMatch) {
      // Grab short surrounding phrase for context
      const badgeEl = Array.from(el.querySelectorAll('span, div, p, small')).find((n) =>
        NOTE_KEYWORDS_RE.test(n.textContent || '') && (n.textContent || '').trim().length <= 64,
      );
      note = (badgeEl?.textContent || noteMatch[0]).trim().replace(/\s+/g, ' ');
    }

    const isoDate = toIsoDate(dt);
    const hh = String(dt.getHours()).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');
    const time = `${hh}:${mm}`;
    const href = linkEl?.getAttribute('href') || '';
    const url = href
      ? href.startsWith('http')
        ? href
        : `https://www.livechart.me${href.startsWith('/') ? '' : '/'}${href}`
      : 'https://www.livechart.me/schedule';

    const dedupeKey = `${isoDate}|${title.toLowerCase()}|${episodeLabel || ''}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    results.push({
      key: dedupeKey,
      title,
      date: isoDate,
      time,
      episodeLabel,
      note,
      isSpecialOrDelay: Boolean(note),
      url,
    });
  }

  return results;
}

export async function getLiveChartSchedule(
  config: ApiConfig,
  forceRefresh = false,
): Promise<{ entries: LiveChartScheduleEntry[]; fetchedAt: number; available: boolean }> {
  if (!forceRefresh) {
    const cached = await getCachedMeta<{ entries: LiveChartScheduleEntry[]; available: boolean }>(
      CACHE_KEY,
    );
    if (cached) {
      return {
        entries: cached.data.entries || [],
        fetchedAt: cached.fetchedAt,
        available: Boolean(cached.data.available),
      };
    }
  }

  const endpoint = `${getLiveChartBase(config)}/schedule`;
  try {
    const res = await fetch(endpoint, {
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const entries = parseLiveChartHtml(html);
    const available = entries.length > 0;
    await setCachedMeta(
      CACHE_KEY,
      { entries, available },
      available ? TTL_LIVECHART : TTL_LIVECHART_FAIL,
    );
    return { entries, fetchedAt: Date.now(), available };
  } catch {
    // Graceful fallback to Bangumi data when blocked (e.g. Cloudflare/CORS) or offline
    await setCachedMeta(CACHE_KEY, { entries: [], available: false }, TTL_LIVECHART_FAIL);
    return { entries: [], fetchedAt: Date.now(), available: false };
  }
}
