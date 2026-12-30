import { getCachedMeta, setCachedMeta } from '../db';
import { isKnownAnimeStudio } from './utils';
import type {
  AnitabiLite,
  BgmBlogDetail,
  BgmCalendarItem,
  BgmCharacterDetail,
  BgmCharacterPerson,
  BgmCharacterSubject,
  BgmEpisode,
  BgmEpisodeComment,
  BgmPersonCharacter,
  BgmPersonDetail,
  BgmPersonSubject,
  BgmRelatedCharacter,
  BgmRelatedPerson,
  BgmRelatedSubject,
  BgmSearchResponse,
  BgmSubject,
  BgmSubjectComment,
  BgmSubjectReview,
  BgmSubjectStaffEntry,
  BgmSubjectTopic,
} from '../types';

const TTL_SEARCH = 8 * 60 * 1000; // 8 minutes
const TTL_DETAIL = 7 * 24 * 60 * 60 * 1000; // 7 days
const TTL_CALENDAR = 6 * 60 * 60 * 1000; // 6 hours
const TTL_ANITABI = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface ApiConfig {
  proxyBaseUrl: string;
  anitabiProxyUrl?: string;
  token?: string;
}

function getBase(proxyBaseUrl: string): string {
  const cleaned = (proxyBaseUrl || '/bgm-api').trim().replace(/\/+$/, '');
  return cleaned || '/bgm-api';
}

function getAnitabiBase(config: ApiConfig): string {
  if (config.anitabiProxyUrl?.trim()) {
    return config.anitabiProxyUrl.trim().replace(/\/+$/, '');
  }
  const base = getBase(config.proxyBaseUrl);
  if (base === '/bgm-api') return '/anitabi-api';
  return `${base}/anitabi`;
}

function getWebBase(config: ApiConfig): string {
  const base = getBase(config.proxyBaseUrl);
  if (base === '/bgm-api') return '/bgm-web';
  return `${base}/bgm-web`;
}

function getNextBase(config: ApiConfig): string {
  const base = getBase(config.proxyBaseUrl);
  if (base === '/bgm-api') return '/bgm-next';
  return `${base}/bgm-next`;
}

const FETCH_TIMEOUT_MS = 20000;

async function fetchJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token?.trim()) {
    headers.set('Authorization', `Bearer ${token.trim()}`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...options, headers, signal: controller.signal });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = new Error(`HTTP ${res.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`);
      console.error(`[Kiroku API] Request failed (${url}):`, err.message);
      throw err;
    }
    if (res.status === 204) return undefined as T;
    const contentType = res.headers.get('content-type') || '';
    const text = await res.text();
    if (!text) return undefined as T;
    if (contentType.includes('text/html') || text.trimStart().startsWith('<')) {
      const err = new Error(`Unexpected HTML response from ${url} (proxy rewrite or SW fallback misconfigured)`);
      console.error(`[Kiroku API] ${err.message}`);
      throw err;
    }
    try {
      return JSON.parse(text) as T;
    } catch (parseErr) {
      console.error(`[Kiroku API] Invalid JSON from ${url}:`, parseErr, text.slice(0, 140));
      throw parseErr;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      const timeoutErr = new Error(`Request timeout (${FETCH_TIMEOUT_MS}ms): ${url}`);
      console.error(`[Kiroku API] ${timeoutErr.message}`);
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export interface SubjectSearchParams {
  keyword: string;
  sort?: 'match' | 'heat' | 'rank' | 'score';
  limit?: number;
  offset?: number;
  filter?: {
    type?: number[];
    tag?: string[];
    meta_tags?: string[];
    air_date?: string[];
    rating?: string[];
    rating_count?: string[];
    rank?: string[];
    nsfw?: boolean;
  };
}

export async function searchSubjects(
  config: ApiConfig,
  params: SubjectSearchParams,
  skipCache = false,
): Promise<BgmSearchResponse<BgmSubject>> {
  const limit = params.limit ?? 20;
  const offset = params.offset ?? 0;
  const body = {
    keyword: params.keyword,
    sort: params.sort || 'match',
    filter: params.filter || {},
  };
  const cacheKey = `search:subjects:${JSON.stringify({ limit, offset, body })}`;
  if (!skipCache) {
    const cached = await getCachedMeta<BgmSearchResponse<BgmSubject>>(cacheKey);
    if (cached) return cached.data;
  }
  const data = await fetchJson<BgmSearchResponse<BgmSubject>>(
    `${getBase(config.proxyBaseUrl)}/v0/search/subjects?limit=${limit}&offset=${offset}`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
    config.token,
  );
  await setCachedMeta(cacheKey, data, TTL_SEARCH);
  return data;
}

/**
 * Client-side sort by collection.collect or total collections across up to 3 fetched pages (~60 results)
 */
export async function searchSubjectsByCollect(
  config: ApiConfig,
  params: SubjectSearchParams,
  mode: 'collect' | 'total' = 'collect',
): Promise<{ data: BgmSubject[]; total: number; fetched: number }> {
  const baseParams: SubjectSearchParams = { ...params, sort: 'heat', limit: 20 };
  const results: BgmSubject[] = [];
  let total = 0;
  const maxPages = 3;

  for (let page = 0; page < maxPages; page++) {
    const res = await searchSubjects(config, { ...baseParams, offset: page * 20 });
    total = res.total;
    if (!res.data?.length) break;
    results.push(...res.data);
    if (results.length >= total || res.data.length < 20) break;
  }

  const deduped = Array.from(new Map(results.map((r) => [r.id, r])).values());
  deduped.sort((a, b) => {
    const scoreOf = (s: BgmSubject) => {
      const c = s.collection;
      if (!c) return 0;
      if (mode === 'total') return (c.wish || 0) + (c.collect || 0) + (c.doing || 0) + (c.on_hold || 0) + (c.dropped || 0);
      return c.collect || 0;
    };
    return scoreOf(b) - scoreOf(a);
  });

  return { data: deduped, total, fetched: deduped.length };
}

export async function browseSubjects(
  config: ApiConfig,
  params: { type?: number; year?: number; month?: number; sort?: 'date' | 'rank'; limit?: number; offset?: number },
): Promise<BgmSearchResponse<BgmSubject>> {
  const qs = new URLSearchParams();
  if (params.type) qs.set('type', String(params.type));
  if (params.year) qs.set('year', String(params.year));
  if (params.month) qs.set('month', String(params.month));
  if (params.sort) qs.set('sort', params.sort);
  qs.set('limit', String(params.limit ?? 20));
  qs.set('offset', String(params.offset ?? 0));
  const cacheKey = `browse:${qs.toString()}`;
  const cached = await getCachedMeta<BgmSearchResponse<BgmSubject>>(cacheKey);
  if (cached) return cached.data;
  const data = await fetchJson<BgmSearchResponse<BgmSubject>>(
    `${getBase(config.proxyBaseUrl)}/v0/subjects?${qs.toString()}`,
    {},
    config.token,
  );
  await setCachedMeta(cacheKey, data, TTL_SEARCH);
  return data;
}

export function isStudioEntity(person: BgmPersonDetail): boolean {
  if (!person.career?.includes('producer')) return false;
  return person.type === 2 || isKnownAnimeStudio(person.name);
}

export async function searchPersons(
  config: ApiConfig,
  keyword: string,
  limit = 20,
  offset = 0,
  filter?: { career?: string[] },
): Promise<BgmSearchResponse<BgmPersonDetail>> {
  const filterKey = filter ? JSON.stringify(filter) : '';
  const cacheKey = `search:persons:v2:${keyword}:${limit}:${offset}:${filterKey}`;
  const cached = await getCachedMeta<BgmSearchResponse<BgmPersonDetail>>(cacheKey);
  if (cached) return cached.data;
  const body: { keyword: string; filter?: { career?: string[] } } = { keyword };
  if (filter && Object.keys(filter).length > 0) body.filter = filter;
  const data = await fetchJson<BgmSearchResponse<BgmPersonDetail>>(
    `${getBase(config.proxyBaseUrl)}/v0/search/persons?limit=${limit}&offset=${offset}`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
    config.token,
  );
  await setCachedMeta(cacheKey, data, TTL_SEARCH);
  return data;
}

/**
 * Fetch multiple pages of persons/studios and sort strictly descending by collection count (stat.collects).
 */
export async function searchPersonsSorted(
  config: ApiConfig,
  keyword: string,
  options?: { studiosOnly?: boolean; maxPages?: number },
): Promise<{ data: BgmPersonDetail[]; total: number }> {
  const studiosOnly = Boolean(options?.studiosOnly);
  const maxPages = options?.maxPages ?? 5;
  const cacheKey = `search:persons:sorted:v2:${keyword}:${studiosOnly}:${maxPages}`;
  const cached = await getCachedMeta<{ data: BgmPersonDetail[]; total: number }>(cacheKey);
  if (cached) return cached.data;

  const limit = 20;
  const filter = studiosOnly ? { career: ['producer'] } : undefined;
  const collected: BgmPersonDetail[] = [];
  let total = 0;

  for (let p = 0; p < maxPages; p++) {
    const res = await searchPersons(config, keyword, limit, p * limit, filter);
    total = res.total || total;
    if (!res.data?.length) break;
    collected.push(...res.data);
    if (collected.length >= total || res.data.length < limit) break;
  }

  let deduped = Array.from(new Map(collected.map((item) => [item.id, item])).values());
  if (studiosOnly) {
    deduped = deduped.filter(isStudioEntity);
  }
  deduped.sort((a, b) => {
    const ca = a.stat?.collects ?? 0;
    const cb = b.stat?.collects ?? 0;
    if (cb !== ca) return cb - ca;
    return (b.stat?.comments ?? 0) - (a.stat?.comments ?? 0);
  });

  const payload = { data: deduped, total: deduped.length };
  await setCachedMeta(cacheKey, payload, TTL_SEARCH);
  return payload;
}

function parseBgmBrowseIds(
  html: string,
  kind: 'person' | 'character',
  options?: { skipIndividuals?: boolean },
): { ids: number[]; totalPages: number } {
  const ids: number[] = [];
  const seen = new Set<number>();
  const prefix = kind === 'person' ? 'item_person' : 'item_character';

  if (options?.skipIndividuals) {
    const blocks = html.split(new RegExp(`<div id="${prefix}(\\d+)"`));
    for (let i = 1; i < blocks.length; i += 2) {
      const id = Number(blocks[i]);
      const snippet = (blocks[i + 1] || '').slice(0, 1400);
      // Individual persons carry `性别 男/女` or `出生年月日` in bgm.tv browse rows; companies do not
      if (/性别\s*[男女]|出生年月日/.test(snippet)) continue;
      if (id > 0 && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
  } else {
    const re = new RegExp(`id="${prefix}(\\d+)"`, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const id = Number(m[1]);
      if (id > 0 && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
  }

  const edgeMatch = html.match(/class="p_edge"[^>]*>\(\s*&\w+;\s*\d+\s*\/\s*(\d+)\s*\)/);
  const totalPages = edgeMatch ? Math.max(1, Number(edgeMatch[1])) : 1;
  return { ids, totalPages };
}

/**
 * Global popular persons sorted by real Bangumi collects descending (`orderby=collects`).
 * Falls back to API empty-keyword search if `/bgm-web` is unavailable.
 */
export async function browsePersonsByCollects(
  config: ApiConfig,
  page = 1,
): Promise<{ data: BgmPersonDetail[]; total: number }> {
  const cacheKey = `browse:persons:collects:v1:${page}`;
  const cached = await getCachedMeta<{ data: BgmPersonDetail[]; total: number }>(cacheKey);
  if (cached) return cached.data;

  try {
    const res = await fetch(`${getWebBase(config)}/person?orderby=collects&page=${page}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const { ids, totalPages } = parseBgmBrowseIds(html, 'person');
    if (ids.length === 0) throw new Error('No person IDs parsed');

    const details = await Promise.all(
      ids.map((id) => getPersonDetail(config, id).catch(() => null)),
    );
    const list = details
      .filter((p): p is BgmPersonDetail => Boolean(p) && p!.type !== 2)
      .sort((a, b) => (b.stat?.collects ?? 0) - (a.stat?.collects ?? 0));

    const payload = { data: list, total: totalPages * 20 };
    await setCachedMeta(cacheKey, payload, TTL_CALENDAR);
    return payload;
  } catch {
    const fallback = await searchPersonsSorted(config, '', { maxPages: 5 });
    const start = (page - 1) * 20;
    return {
      data: fallback.data.filter((p) => p.type !== 2).slice(start, start + 20),
      total: fallback.total,
    };
  }
}

/**
 * Global popular studios/production companies sorted by real Bangumi collects descending.
 * Scans top producer pages ordered by `orderby=collects`, filters strictly to company/studio entities,
 * and caches the sorted pool. Falls back to API `career=['producer']` search if `/bgm-web` is unavailable.
 */
export async function browseStudiosByCollects(
  config: ApiConfig,
  page = 1,
  pageSize = 20,
): Promise<{ data: BgmPersonDetail[]; total: number }> {
  const poolKey = 'browse:studios:collects:pool:v1';
  let pool = (await getCachedMeta<BgmPersonDetail[]>(poolKey))?.data;

  if (!pool) {
    try {
      const htmlPages = await Promise.all(
        [1, 2, 3, 4, 5, 6].map((p) =>
          fetch(`${getWebBase(config)}/person?type=3&orderby=collects&page=${p}`).then((r) =>
            r.ok ? r.text() : '',
          ),
        ),
      );
      const allIds: number[] = [];
      const seen = new Set<number>();
      for (const html of htmlPages) {
        if (!html) continue;
        const { ids } = parseBgmBrowseIds(html, 'person', { skipIndividuals: true });
        for (const id of ids) {
          if (!seen.has(id)) {
            seen.add(id);
            allIds.push(id);
          }
        }
      }
      if (allIds.length === 0) throw new Error('No studio IDs parsed');

      const details: BgmPersonDetail[] = [];
      for (let i = 0; i < allIds.length; i += 20) {
        const chunk = await Promise.all(
          allIds.slice(i, i + 20).map((id) => getPersonDetail(config, id).catch(() => null)),
        );
        for (const d of chunk) {
          if (d && isStudioEntity(d)) details.push(d);
        }
      }

      details.sort((a, b) => {
        const ca = a.stat?.collects ?? 0;
        const cb = b.stat?.collects ?? 0;
        if (cb !== ca) return cb - ca;
        return (b.stat?.comments ?? 0) - (a.stat?.comments ?? 0);
      });

      if (details.length === 0) throw new Error('No studios resolved');
      pool = details;
      await setCachedMeta(poolKey, pool, TTL_CALENDAR);
    } catch {
      const fallback = await searchPersonsSorted(config, '', { studiosOnly: true, maxPages: 6 });
      pool = fallback.data;
    }
  }

  const start = (page - 1) * pageSize;
  return {
    data: pool.slice(start, start + pageSize),
    total: pool.length,
  };
}

export async function searchCharacters(
  config: ApiConfig,
  keyword: string,
  limit = 20,
  offset = 0,
): Promise<BgmSearchResponse<BgmCharacterDetail>> {
  const cacheKey = `search:chars:v2:${keyword}:${limit}:${offset}`;
  const cached = await getCachedMeta<BgmSearchResponse<BgmCharacterDetail>>(cacheKey);
  if (cached) return cached.data;
  const data = await fetchJson<BgmSearchResponse<BgmCharacterDetail>>(
    `${getBase(config.proxyBaseUrl)}/v0/search/characters?limit=${limit}&offset=${offset}`,
    {
      method: 'POST',
      body: JSON.stringify({ keyword }),
    },
    config.token,
  );
  await setCachedMeta(cacheKey, data, TTL_SEARCH);
  return data;
}

/**
 * Fetch multiple pages of characters and sort strictly descending by collection count (stat.collects).
 */
export async function searchCharactersSorted(
  config: ApiConfig,
  keyword: string,
  maxPages = 5,
): Promise<{ data: BgmCharacterDetail[]; total: number }> {
  const cacheKey = `search:chars:sorted:v2:${keyword}:${maxPages}`;
  const cached = await getCachedMeta<{ data: BgmCharacterDetail[]; total: number }>(cacheKey);
  if (cached) return cached.data;

  const limit = 20;
  const collected: BgmCharacterDetail[] = [];
  let total = 0;

  for (let p = 0; p < maxPages; p++) {
    const res = await searchCharacters(config, keyword, limit, p * limit);
    total = res.total || total;
    if (!res.data?.length) break;
    collected.push(...res.data);
    if (collected.length >= total || res.data.length < limit) break;
  }

  const deduped = Array.from(new Map(collected.map((item) => [item.id, item])).values());
  deduped.sort((a, b) => {
    const ca = a.stat?.collects ?? 0;
    const cb = b.stat?.collects ?? 0;
    if (cb !== ca) return cb - ca;
    return (b.stat?.comments ?? 0) - (a.stat?.comments ?? 0);
  });

  const payload = { data: deduped, total: deduped.length };
  await setCachedMeta(cacheKey, payload, TTL_SEARCH);
  return payload;
}

/**
 * Global popular characters sorted by real Bangumi collects descending (`orderby=collects`).
 * Falls back to API empty-keyword search if `/bgm-web` is unavailable.
 */
export async function browseCharactersByCollects(
  config: ApiConfig,
  page = 1,
): Promise<{ data: BgmCharacterDetail[]; total: number }> {
  const cacheKey = `browse:chars:collects:v1:${page}`;
  const cached = await getCachedMeta<{ data: BgmCharacterDetail[]; total: number }>(cacheKey);
  if (cached) return cached.data;

  try {
    const res = await fetch(`${getWebBase(config)}/character?orderby=collects&page=${page}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const { ids, totalPages } = parseBgmBrowseIds(html, 'character');
    if (ids.length === 0) throw new Error('No character IDs parsed');

    const details = await Promise.all(
      ids.map((id) => getCharacterDetail(config, id).catch(() => null)),
    );
    const list = details
      .filter((c): c is BgmCharacterDetail => Boolean(c))
      .sort((a, b) => (b.stat?.collects ?? 0) - (a.stat?.collects ?? 0));

    const payload = { data: list, total: totalPages * 20 };
    await setCachedMeta(cacheKey, payload, TTL_CALENDAR);
    return payload;
  } catch {
    const fallback = await searchCharactersSorted(config, '', 5);
    const start = (page - 1) * 20;
    return {
      data: fallback.data.slice(start, start + 20),
      total: fallback.total,
    };
  }
}

export async function getSubjectDetail(config: ApiConfig, id: number): Promise<BgmSubject> {
  const key = `subject:${id}`;
  const cached = await getCachedMeta<BgmSubject>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmSubject>(`${getBase(config.proxyBaseUrl)}/v0/subjects/${id}`, {}, config.token);
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export async function getSubjectCharacters(config: ApiConfig, id: number): Promise<BgmRelatedCharacter[]> {
  const key = `subject:${id}:characters`;
  const cached = await getCachedMeta<BgmRelatedCharacter[]>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmRelatedCharacter[]>(
    `${getBase(config.proxyBaseUrl)}/v0/subjects/${id}/characters`,
    {},
    config.token,
  );
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export async function getSubjectPersons(config: ApiConfig, id: number): Promise<BgmRelatedPerson[]> {
  const key = `subject:${id}:persons`;
  const cached = await getCachedMeta<BgmRelatedPerson[]>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmRelatedPerson[]>(
    `${getBase(config.proxyBaseUrl)}/v0/subjects/${id}/persons`,
    {},
    config.token,
  );
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export async function getSubjectRelations(config: ApiConfig, id: number): Promise<BgmRelatedSubject[]> {
  const key = `subject:${id}:subjects`;
  const cached = await getCachedMeta<BgmRelatedSubject[]>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmRelatedSubject[]>(
    `${getBase(config.proxyBaseUrl)}/v0/subjects/${id}/subjects`,
    {},
    config.token,
  );
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export async function getSubjectEpisodes(config: ApiConfig, subjectId: number): Promise<BgmEpisode[]> {
  const key = `subject:${subjectId}:episodes`;
  const cached = await getCachedMeta<BgmEpisode[]>(key);
  if (cached) return cached.data;
  const all: BgmEpisode[] = [];
  let offset = 0;
  const limit = 100;
  for (let i = 0; i < 10; i++) {
    const res = await fetchJson<BgmSearchResponse<BgmEpisode>>(
      `${getBase(config.proxyBaseUrl)}/v0/episodes?subject_id=${subjectId}&limit=${limit}&offset=${offset}`,
      {},
      config.token,
    );
    if (!res.data?.length) break;
    all.push(...res.data);
    if (all.length >= res.total || res.data.length < limit) break;
    offset += limit;
  }
  await setCachedMeta(key, all, TTL_DETAIL);
  return all;
}

export async function getEpisodeDetail(config: ApiConfig, episodeId: number): Promise<BgmEpisode> {
  const key = `episode:${episodeId}`;
  const cached = await getCachedMeta<BgmEpisode>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmEpisode>(
    `${getBase(config.proxyBaseUrl)}/v0/episodes/${episodeId}`,
    {},
    config.token,
  );
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export async function getEpisodeComments(
  config: ApiConfig,
  episodeId: number,
): Promise<BgmEpisodeComment[]> {
  const key = `episode:${episodeId}:comments`;
  const cached = await getCachedMeta<BgmEpisodeComment[]>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmEpisodeComment[]>(
    `${getNextBase(config)}/p1/episodes/${episodeId}/comments`,
    {},
    config.token,
  );
  const list = Array.isArray(data) ? data : [];
  await setCachedMeta(key, list, TTL_SEARCH);
  return list;
}

export async function getSubjectComments(
  config: ApiConfig,
  subjectId: number,
  options?: { limit?: number; offset?: number; type?: number },
): Promise<{ data: BgmSubjectComment[]; total: number }> {
  const limit = options?.limit ?? 20;
  const offset = options?.offset ?? 0;
  const type = options?.type ?? 0;
  const key = `subject:${subjectId}:comments:v1:${type}:${limit}:${offset}`;
  const cached = await getCachedMeta<{ data: BgmSubjectComment[]; total: number }>(key);
  if (cached) return cached.data;
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (type > 0) qs.set('type', String(type));
  const res = await fetchJson<{ data: BgmSubjectComment[]; total: number }>(
    `${getNextBase(config)}/p1/subjects/${subjectId}/comments?${qs.toString()}`,
    {},
    config.token,
  );
  const payload = { data: res.data || [], total: res.total || 0 };
  await setCachedMeta(key, payload, TTL_SEARCH);
  return payload;
}

export async function getSubjectReviews(
  config: ApiConfig,
  subjectId: number,
  options?: { limit?: number; offset?: number },
): Promise<{ data: BgmSubjectReview[]; total: number }> {
  const limit = options?.limit ?? 20;
  const offset = options?.offset ?? 0;
  const key = `subject:${subjectId}:reviews:v1:${limit}:${offset}`;
  const cached = await getCachedMeta<{ data: BgmSubjectReview[]; total: number }>(key);
  if (cached) return cached.data;
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  const res = await fetchJson<{ data: BgmSubjectReview[]; total: number }>(
    `${getNextBase(config)}/p1/subjects/${subjectId}/reviews?${qs.toString()}`,
    {},
    config.token,
  );
  const payload = { data: res.data || [], total: res.total || 0 };
  await setCachedMeta(key, payload, TTL_SEARCH);
  return payload;
}

export async function getSubjectTopics(
  config: ApiConfig,
  subjectId: number,
  options?: { limit?: number; offset?: number },
): Promise<{ data: BgmSubjectTopic[]; total: number }> {
  const limit = options?.limit ?? 20;
  const offset = options?.offset ?? 0;
  const key = `subject:${subjectId}:topics:v1:${limit}:${offset}`;
  const cached = await getCachedMeta<{ data: BgmSubjectTopic[]; total: number }>(key);
  if (cached) return cached.data;
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  const res = await fetchJson<{ data: BgmSubjectTopic[]; total: number }>(
    `${getNextBase(config)}/p1/subjects/${subjectId}/topics?${qs.toString()}`,
    {},
    config.token,
  );
  const payload = { data: res.data || [], total: res.total || 0 };
  await setCachedMeta(key, payload, TTL_SEARCH);
  return payload;
}

export async function getBlogDetail(config: ApiConfig, blogId: number): Promise<BgmBlogDetail> {
  const key = `blog:${blogId}:v1`;
  const cached = await getCachedMeta<BgmBlogDetail>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmBlogDetail>(
    `${getNextBase(config)}/p1/blogs/${blogId}`,
    {},
    config.token,
  );
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export async function getCharacterComments(
  config: ApiConfig,
  characterId: number,
): Promise<BgmEpisodeComment[]> {
  const key = `char:${characterId}:comments:v1`;
  const cached = await getCachedMeta<BgmEpisodeComment[]>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmEpisodeComment[]>(
    `${getNextBase(config)}/p1/characters/${characterId}/comments`,
    {},
    config.token,
  );
  const list = Array.isArray(data) ? data : [];
  await setCachedMeta(key, list, TTL_SEARCH);
  return list;
}

export async function getSubjectStaffPersons(
  config: ApiConfig,
  subjectId: number,
): Promise<BgmSubjectStaffEntry[]> {
  const key = `subject:${subjectId}:staffs:persons:v1`;
  const cached = await getCachedMeta<BgmSubjectStaffEntry[]>(key);
  if (cached) return cached.data;

  const limit = 100;
  const all: BgmSubjectStaffEntry[] = [];
  let offset = 0;

  for (let i = 0; i < 10; i++) {
    const res = await fetchJson<{ data: BgmSubjectStaffEntry[]; total: number }>(
      `${getNextBase(config)}/p1/subjects/${subjectId}/staffs/persons?limit=${limit}&offset=${offset}`,
      {},
      config.token,
    );
    if (!res.data?.length) break;
    all.push(...res.data);
    if (all.length >= (res.total || 0) || res.data.length < limit) break;
    offset += limit;
  }

  await setCachedMeta(key, all, TTL_DETAIL);
  return all;
}

export async function getCharacterDetail(config: ApiConfig, id: number): Promise<BgmCharacterDetail> {
  const key = `char:${id}`;
  const cached = await getCachedMeta<BgmCharacterDetail>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmCharacterDetail>(
    `${getBase(config.proxyBaseUrl)}/v0/characters/${id}`,
    {},
    config.token,
  );
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export async function getCharacterSubjects(config: ApiConfig, id: number): Promise<BgmCharacterSubject[]> {
  const key = `char:${id}:subjects`;
  const cached = await getCachedMeta<BgmCharacterSubject[]>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmCharacterSubject[]>(
    `${getBase(config.proxyBaseUrl)}/v0/characters/${id}/subjects`,
    {},
    config.token,
  );
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export async function getCharacterPersons(config: ApiConfig, id: number): Promise<BgmCharacterPerson[]> {
  const key = `char:${id}:persons`;
  const cached = await getCachedMeta<BgmCharacterPerson[]>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmCharacterPerson[]>(
    `${getBase(config.proxyBaseUrl)}/v0/characters/${id}/persons`,
    {},
    config.token,
  );
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export async function getPersonDetail(config: ApiConfig, id: number): Promise<BgmPersonDetail> {
  const key = `person:${id}`;
  const cached = await getCachedMeta<BgmPersonDetail>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmPersonDetail>(
    `${getBase(config.proxyBaseUrl)}/v0/persons/${id}`,
    {},
    config.token,
  );
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export async function getPersonCharacters(config: ApiConfig, id: number): Promise<BgmPersonCharacter[]> {
  const key = `person:${id}:characters`;
  const cached = await getCachedMeta<BgmPersonCharacter[]>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmPersonCharacter[]>(
    `${getBase(config.proxyBaseUrl)}/v0/persons/${id}/characters`,
    {},
    config.token,
  );
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export async function getPersonSubjects(config: ApiConfig, id: number): Promise<BgmPersonSubject[]> {
  const key = `person:${id}:subjects`;
  const cached = await getCachedMeta<BgmPersonSubject[]>(key);
  if (cached) return cached.data;
  const data = await fetchJson<BgmPersonSubject[]>(
    `${getBase(config.proxyBaseUrl)}/v0/persons/${id}/subjects`,
    {},
    config.token,
  );
  await setCachedMeta(key, data, TTL_DETAIL);
  return data;
}

export interface PersonAnimeWork {
  subjectId: number;
  name: string;
  name_cn: string;
  image?: string;
  staffRoles: string[];
  primaryStaff: string;
  isMainProduction: boolean;
  subject?: BgmSubject;
}

const MAIN_PRODUCTION_STAFF_RE = /^(?:动画制作|動畫製作|制作|製作|OP・ED\s*动画制作|OP・ED\s*動畫製作)$/i;

function staffRolePriority(staff: string): number {
  const s = staff.trim();
  if (/^(?:动画制作|動畫製作)$/.test(s)) return 0;
  if (/^(?:制作|製作)$/.test(s)) return 1;
  if (/OP・ED/i.test(s)) return 2;
  if (/制作协力|製作協力|协力|協力/.test(s)) return 3;
  if (s === '声优') return 5;
  return 4;
}

/**
 * Resolve a studio name (e.g. from StatsPage or Discover search bar) to its Bangumi person entity.
 */
export async function resolveStudioPerson(
  config: ApiConfig,
  studioName: string,
): Promise<BgmPersonDetail | null> {
  const cleaned = studioName.trim();
  if (!cleaned) return null;
  const key = `studio:resolve:v1:${cleaned.toLowerCase()}`;
  const cached = await getCachedMeta<BgmPersonDetail | null>(key);
  if (cached) return cached.data;

  const res = await searchPersons(config, cleaned, 10, 0, { career: ['producer'] });
  const candidates = res.data || [];
  if (candidates.length === 0) return null;

  const lower = cleaned.toLowerCase();
  const studioMatches = candidates.filter((p) => isStudioEntity(p));
  const pool = studioMatches.length > 0 ? studioMatches : candidates;

  const exact = pool.find((p) => p.name.trim().toLowerCase() === lower);
  const best =
    exact ||
    [...pool].sort((a, b) => (b.stat?.collects ?? 0) - (a.stat?.collects ?? 0))[0] ||
    null;

  await setCachedMeta(key, best, TTL_DETAIL);
  return best;
}

const VOICE_CREDIT_ROLE_RE = /^(?:声优|聲優|配音|旁白|出演|cast)$/i;

/**
 * Build deduplicated anime-only (`type === 2` / `subject_type === 2`) credit records
 * from a person/studio's `/subjects` and optional `/characters` payloads.
 * When `seiyuOnly` is true, excludes theme song / non-voice credits (`主题歌演出`, `插入歌演出`, etc.).
 */
export function buildPersonAnimeBaseWorks(
  subjects: BgmPersonSubject[],
  characters: BgmPersonCharacter[] = [],
  options?: { seiyuOnly?: boolean },
): PersonAnimeWork[] {
  const seiyuOnly = Boolean(options?.seiyuOnly);
  const byId = new Map<
    number,
    {
      subjectId: number;
      name: string;
      name_cn: string;
      image?: string;
      roles: string[];
    }
  >();

  for (const w of subjects) {
    const mediaType = w.type ?? (w as unknown as { subject_type?: number }).subject_type;
    if (mediaType !== 2) continue;
    const role = (w.staff || '').trim();
    if (seiyuOnly && !VOICE_CREDIT_ROLE_RE.test(role)) continue;
    const cur = byId.get(w.id) || {
      subjectId: w.id,
      name: w.name,
      name_cn: w.name_cn,
      image: w.image,
      roles: [],
    };
    if (role && !cur.roles.includes(role)) cur.roles.push(role);
    if (!cur.image && w.image) cur.image = w.image;
    byId.set(w.id, cur);
  }

  for (const c of characters) {
    if (c.subject_type !== 2) continue;
    const cur = byId.get(c.subject_id) || {
      subjectId: c.subject_id,
      name: c.subject_name,
      name_cn: c.subject_name_cn,
      image: undefined,
      roles: [],
    };
    if (!cur.roles.includes('声优')) cur.roles.push('声优');
    byId.set(c.subject_id, cur);
  }

  return Array.from(byId.values()).map((entry) => {
    const sortedRoles = [...entry.roles].sort(
      (a, b) => staffRolePriority(a) - staffRolePriority(b),
    );
    const primaryStaff = sortedRoles[0] || '';
    const isMainProduction = sortedRoles.some((r) => MAIN_PRODUCTION_STAFF_RE.test(r.trim()));
    return {
      subjectId: entry.subjectId,
      name: entry.name,
      name_cn: entry.name_cn,
      image: entry.image,
      staffRoles: sortedRoles,
      primaryStaff,
      isMainProduction,
    };
  });
}

/**
 * Fetch and hydrate anime-only (`subject_type === 2`) works for a person or studio with full
 * Bangumi `BgmSubject` metadata (rating, rank, date, collection counts) for sorting & filtering.
 */
export async function getPersonAnimeWorks(
  config: ApiConfig,
  personId: number,
  options?: { includeCharacters?: boolean; seiyuOnly?: boolean },
): Promise<PersonAnimeWork[]> {
  const includeChars = Boolean(options?.includeCharacters);
  const seiyuOnly = Boolean(options?.seiyuOnly);
  const cacheKey = `person:${personId}:anime-works:v2:${includeChars ? 'withchars' : 'subsonly'}:${seiyuOnly ? 'seiyu' : 'all'}`;
  const cached = await getCachedMeta<PersonAnimeWork[]>(cacheKey);
  if (cached) return cached.data;

  const [subs, chars] = await Promise.all([
    getPersonSubjects(config, personId).catch(() => []),
    includeChars ? getPersonCharacters(config, personId).catch(() => []) : Promise.resolve([]),
  ]);

  const baseWorks = buildPersonAnimeBaseWorks(subs, chars, { seiyuOnly });
  const hydrated: PersonAnimeWork[] = new Array(baseWorks.length);

  for (let i = 0; i < baseWorks.length; i += 25) {
    const slice = baseWorks.slice(i, i + 25);
    const details = await Promise.all(
      slice.map((item) => getSubjectDetail(config, item.subjectId).catch(() => null)),
    );
    for (let j = 0; j < slice.length; j++) {
      const subj = details[j] || undefined;
      hydrated[i + j] = {
        ...slice[j],
        image:
          slice[j].image ||
          subj?.images?.large ||
          subj?.images?.common ||
          subj?.images?.medium ||
          subj?.image,
        subject: subj,
      };
    }
  }

  // Re-verify anime type after hydration in case any entry was misclassified upstream
  const animeOnly = hydrated.filter((w) => !w.subject || w.subject.type === 2);
  await setCachedMeta(cacheKey, animeOnly, TTL_CALENDAR);
  return animeOnly;
}

export async function getCalendar(
  config: ApiConfig,
  forceRefresh = false,
): Promise<{ data: BgmCalendarItem[]; fetchedAt: number }> {
  const key = 'calendar:weekly';
  if (!forceRefresh) {
    const cached = await getCachedMeta<BgmCalendarItem[]>(key);
    if (cached) return cached;
  }
  const data = await fetchJson<BgmCalendarItem[]>(`${getBase(config.proxyBaseUrl)}/calendar`, {}, config.token);
  await setCachedMeta(key, data, TTL_CALENDAR);
  return { data, fetchedAt: Date.now() };
}

export async function getAnitabiLite(config: ApiConfig, bangumiId: number): Promise<AnitabiLite | null> {
  const key = `anitabi:${bangumiId}`;
  const cached = await getCachedMeta<AnitabiLite | null>(key);
  if (cached) return cached.data;
  try {
    const data = await fetchJson<AnitabiLite>(`${getAnitabiBase(config)}/bangumi/${bangumiId}/lite`);
    await setCachedMeta(key, data, TTL_ANITABI);
    return data;
  } catch {
    await setCachedMeta(key, null, 24 * 60 * 60 * 1000);
    return null;
  }
}

export async function testConnection(config: ApiConfig): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = performance.now();
  try {
    const res = await fetchJson<BgmCalendarItem[]>(`${getBase(config.proxyBaseUrl)}/calendar`, {}, config.token);
    const ms = Math.round(performance.now() - start);
    return {
      ok: true,
      latencyMs: ms,
      message: `${res.length} weekdays returned (${ms}ms)`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

// === Account Sync (Personal Access Token) ===

export interface BgmUserCollection {
  subject_id: number;
  subject_type: number;
  rate: number;
  type: number; // 1 wish, 2 collect, 3 doing, 4 on_hold, 5 dropped
  comment: string | null;
  tags: string[];
  ep_status: number;
  vol_status: number;
  updated_at: string;
  private: boolean;
  subject?: BgmSubject;
}

export function bgmColTypeToStatus(type: number): 'plan' | 'completed' | 'watching' | 'on_hold' | 'dropped' {
  switch (type) {
    case 1: return 'plan';
    case 2: return 'completed';
    case 3: return 'watching';
    case 4: return 'on_hold';
    case 5: return 'dropped';
    default: return 'plan';
  }
}

export function statusToBgmColType(status: 'plan' | 'completed' | 'watching' | 'on_hold' | 'dropped'): number {
  switch (status) {
    case 'plan': return 1;
    case 'completed': return 2;
    case 'watching': return 3;
    case 'on_hold': return 4;
    case 'dropped': return 5;
  }
}

export async function fetchUserCollections(
  config: ApiConfig,
  username: string,
): Promise<BgmUserCollection[]> {
  const all: BgmUserCollection[] = [];
  let offset = 0;
  const limit = 50;
  for (let i = 0; i < 40; i++) {
    const res = await fetchJson<BgmSearchResponse<BgmUserCollection>>(
      `${getBase(config.proxyBaseUrl)}/v0/users/${encodeURIComponent(username)}/collections?limit=${limit}&offset=${offset}`,
      {},
      config.token,
    );
    if (!res.data?.length) break;
    all.push(...res.data);
    if (all.length >= res.total || res.data.length < limit) break;
    offset += limit;
    await new Promise((r) => setTimeout(r, 450));
  }
  return all;
}

export async function patchUserCollection(
  config: ApiConfig,
  subjectId: number,
  payload: {
    type?: number;
    rate?: number;
    ep_status?: number;
    vol_status?: number;
    comment?: string;
    tags?: string[];
    private?: boolean;
  },
): Promise<void> {
  await fetchJson<void>(
    `${getBase(config.proxyBaseUrl)}/v0/users/-/collections/${subjectId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
    config.token,
  );
}
