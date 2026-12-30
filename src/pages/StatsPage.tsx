import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toPng } from 'html-to-image';
import { useI18n } from '../i18n';
import { db } from '../db';
import { autoBackfillAnimeStudiosOnce } from '../lib/studioBackfill';
import {
  getAniListMonthSchedule,
  getAniListNext7DaysSchedule,
  type AniListAiringEntry,
} from '../lib/anilist';
import { displayTitle } from '../lib/opencc';
import {
  buildCalendarIcs,
  estimateItemHours,
  formatRelativeTime,
  formatShortDate,
  isCommitteeOrStaffString,
  resolveStudioName,
  toIsoDate,
  triggerDownload,
} from '../lib/utils';
import type { ItemStatus, LibraryItem, MediaType, SessionLog } from '../types';
import { PosterImage } from '../components/PosterCard';
import { Sheet } from '../components/ui/Sheet';

const WEEKDAY_LABELS_ZH = ['一', '二', '三', '四', '五', '六', '日'];
const WEEKDAY_LABELS_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const CN_ANIME_MARKER_RE =
  /國漫|国漫|中國|中国|Streaming\s*\(China\)|bilibili|腾讯视频|愛奇藝|爱奇艺|優酷|优酷|芒果TV|搜狐视频/i;
const KANA_OR_LATIN_RE = /[\u3040-\u30ffA-Za-z]/;
const PURE_CJK_RE = /^[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef\d\s·・：:！!？?]+$/;

function formatDaysHours(totalHours: number, isEn: boolean): string {
  const rounded = Math.max(0, Math.round(totalHours));
  const days = Math.floor(rounded / 24);
  const hrs = rounded % 24;
  if (days > 0) {
    return isEn ? `${days}d ${hrs}h` : `${days} 天 ${hrs} 小時`;
  }
  return isEn ? `${hrs}h` : `${hrs} 小時`;
}

function normalizeLocalDate(raw?: string): string | null {
  if (!raw) return null;
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/**
 * Renders the first loadable cover URL from an ordered candidate list.
 * Falls back to subsequent candidates on error so days with anime never show a blank box.
 */
function FallbackCover({
  candidates,
  className,
}: {
  candidates: string[];
  className: string;
}) {
  const [idx, setIdx] = useState(0);
  const key = candidates.join('|');

  useEffect(() => {
    setIdx(0);
  }, [key]);

  if (candidates.length === 0 || idx >= candidates.length) return null;

  return (
    <img
      src={candidates[idx]}
      alt=""
      loading="lazy"
      onError={() => setIdx((prev) => prev + 1)}
      className={className}
    />
  );
}

/**
 * Filter out Chinese donghua / non-Japanese anime from schedule & cover pools.
 */
function isLikelyChineseAnime(
  nameOrig?: string,
  nameCn?: string,
  summary?: string,
): boolean {
  const combined = `${nameOrig || ''} ${nameCn || ''} ${summary || ''}`;
  if (CN_ANIME_MARKER_RE.test(combined)) return true;
  const orig = (nameOrig || '').trim();
  // On Bangumi /calendar, Japanese anime original titles contain Kana or Latin/Romaji.
  // Pure-Han original titles (e.g., 凡人修仙传, 仙逆, 牧神记, 斗破苍穹) are overwhelmingly donghua.
  if (orig && !KANA_OR_LATIN_RE.test(orig) && PURE_CJK_RE.test(orig)) {
    return true;
  }
  return false;
}

export function StatsPage() {
  const { t, locale, isEn, zh, tax, fmt, statusLabel, apiConfig } = useI18n();
  const navigate = useNavigate();

  const [scope, setScope] = useState<MediaType | 'all'>('all');
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [sessions, setSessions] = useState<SessionLog[]>([]);
  const [calFetchedAt, setCalFetchedAt] = useState<number>(0);
  const [calLoading, setCalLoading] = useState(false);
  const [aniListEntries, setAniListEntries] = useState<AniListAiringEntry[]>([]);
  const [next7Entries, setNext7Entries] = useState<AniListAiringEntry[]>([]);

  const [calMode, setCalMode] = useState<'personal' | 'broadcast'>('broadcast');
  const [calView, setCalView] = useState<'month' | 'week'>('month');
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [calMonth, setCalMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedYear, setSelectedYear] = useState(() => new Date().getFullYear());
  const [drilldown, setDrilldown] = useState<{ title: string; items: LibraryItem[] } | null>(null);
  const [annualTab, setAnnualTab] = useState<'anime' | 'lightNovel' | 'manga' | 'galgame' | 'all'>('anime');
  const [photoWallFilter, setPhotoWallFilter] = useState<'anime' | 'lightNovel' | 'manga' | 'galgame' | 'all'>('anime');
  const annualRef = useRef<HTMLDivElement>(null);

  const loadLocal = useCallback(async () => {
    const [allItems, allSessions] = await Promise.all([db.items.toArray(), db.sessions.toArray()]);
    setItems(allItems);
    setSessions(allSessions);
  }, []);

  const loadNext7 = useCallback(async (force = false) => {
    try {
      const res = await getAniListNext7DaysSchedule(force);
      // Only update state when we received valid data (or cached fallback with entries)
      if (res.entries.length > 0 || (res.ok && !res.rateLimited)) {
        setNext7Entries(res.entries);
      }
    } catch {
      // Keep existing next 7 days state on transient error
    }
  }, []);

  const loadCalendar = useCallback(
    async (force = false) => {
      setCalLoading(true);
      try {
        const alRes = await getAniListMonthSchedule(calMonth.getFullYear(), calMonth.getMonth(), force);
        if (alRes.entries.length > 0 || (alRes.ok && !alRes.rateLimited)) {
          setAniListEntries(alRes.entries);
          if (alRes.fetchedAt > 0) setCalFetchedAt(alRes.fetchedAt);
        }
        if (force) {
          await loadNext7(true);
        }
      } catch {
        // Keep existing calendar data on transient error
      } finally {
        setCalLoading(false);
      }
    },
    [calMonth, loadNext7],
  );

  useEffect(() => {
    loadLocal();
    loadNext7(false);
    autoBackfillAnimeStudiosOnce(apiConfig).then((res) => {
      if (res && res.updated > 0) loadLocal();
    });
  }, [loadLocal, loadNext7, apiConfig]);

  useEffect(() => {
    loadCalendar(false);
  }, [loadCalendar]);

  // When top scope is 'all', keep anime-specific stats strictly focused on anime;
  // non-anime media types (galgames, light novels, manga, etc.) appear only in 格式分布 and 分類明細.
  const scopedItems = useMemo(
    () =>
      scope === 'all'
        ? items.filter((i) => i.mediaType === 'anime')
        : items.filter((i) => i.mediaType === scope),
    [items, scope],
  );

  const scopedItemIds = useMemo(() => new Set(scopedItems.map((i) => i.id)), [scopedItems]);

  // Photo Wall filtered items (defaults to Anime)
  const photoWallItems = useMemo(() => {
    return items.filter((i) => {
      if (photoWallFilter === 'all') return true;
      if (photoWallFilter === 'anime') return i.mediaType === 'anime';
      if (photoWallFilter === 'lightNovel') {
        return i.mediaType === 'book' && (i.subFormat === '轻小说' || i.genres.includes('轻小说'));
      }
      if (photoWallFilter === 'manga') {
        return i.mediaType === 'book' && i.format === '漫画';
      }
      if (photoWallFilter === 'galgame') {
        return i.mediaType === 'game' && (i.format === 'Galgame' || i.audience.includes('Galgame'));
      }
      return true;
    });
  }, [items, photoWallFilter]);

  // Current Monday–Sunday week ISOs (weekly /calendar only applies to this week, never stamped across the entire month)
  const currentWeekIsos = useMemo(() => {
    const set = new Set<string>();
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const offset = (now.getDay() + 6) % 7; // Mon=0..Sun=6
    const mon = new Date(now);
    mon.setDate(now.getDate() - offset);
    for (let i = 0; i < 7; i++) {
      const d = new Date(mon);
      d.setDate(mon.getDate() + i);
      set.add(toIsoDate(d));
    }
    return set;
  }, []);

  // AniList airing schedule entries grouped by exact local YYYY-MM-DD date (strict JP, non-FINISHED, valid EP)
  const aniListByDate = useMemo(() => {
    const map = new Map<string, AniListAiringEntry[]>();
    for (const entry of aniListEntries) {
      if (entry.countryOfOrigin !== 'JP') continue;
      if (entry.status === 'FINISHED') continue;
      if (!entry.episode || entry.episode <= 0 || !entry.airingAt || entry.airingAt <= 0) continue;
      if (entry.endDate && entry.date > entry.endDate) continue;
      if (isLikelyChineseAnime(entry.titleNative || entry.titleRomaji, entry.titleEnglish)) continue;
      const list = map.get(entry.date) || [];
      list.push(entry);
      map.set(entry.date, list);
    }
    return map;
  }, [aniListEntries]);

  // Independent Next 7 Days map (completely decoupled from calMonth)
  const next7ByDate = useMemo(() => {
    const map = new Map<string, AniListAiringEntry[]>();
    for (const entry of next7Entries) {
      if (entry.countryOfOrigin !== 'JP') continue;
      if (entry.status === 'FINISHED') continue;
      if (!entry.episode || entry.episode <= 0 || !entry.airingAt || entry.airingAt <= 0) continue;
      if (entry.endDate && entry.date > entry.endDate) continue;
      if (isLikelyChineseAnime(entry.titleNative || entry.titleRomaji, entry.titleEnglish)) continue;
      const list = map.get(entry.date) || [];
      list.push(entry);
      map.set(entry.date, list);
    }
    return map;
  }, [next7Entries]);

  // Next 7 Days Forecast — exclusively from independent next7ByDate (never cleared when changing calendar month)
  const next7Days = useMemo(() => {
    const out: Array<{ iso: string; label: string; shortDate: string; weekday: number; items: AniListAiringEntry[]; coverCandidates: string[] }> = [];
    const usedNext7 = new Set<string>();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (let i = 0; i < 7; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() + i);
      const iso = toIsoDate(d);
      const jsDay = d.getDay();
      const bgmWd = jsDay === 0 ? 7 : jsDay;
      const wdLabel = isEn ? WEEKDAY_LABELS_EN[bgmWd - 1] : `週${WEEKDAY_LABELS_ZH[bgmWd - 1]}`;
      const dayEntries = next7ByDate.get(iso) || [];
      const dayCovers = Array.from(new Set(dayEntries.map((a) => a.cover).filter(Boolean)));
      const unusedDay = dayCovers.filter((c) => !usedNext7.has(c));
      const usedDay = dayCovers.filter((c) => usedNext7.has(c));
      const primary = unusedDay[0] || usedDay[0];
      if (primary) usedNext7.add(primary);

      // Strictly use this day's own valid covers (rotate unused ones first, fallback only within this day's items)
      const coverCandidates =
        dayEntries.length > 0
          ? Array.from(new Set([...unusedDay, ...usedDay]))
          : [];

      out.push({
        iso,
        label: i === 0 ? t.stats.today : wdLabel,
        shortDate: formatShortDate(d),
        weekday: bgmWd,
        items: dayEntries,
        coverCandidates,
      });
    }
    return out;
  }, [next7ByDate, isEn, t.stats.today]);

  const totalNext7Updates = useMemo(
    () => next7Days.reduce((acc, d) => acc + d.items.length, 0),
    [next7Days],
  );

  // Personal events by date ISO
  const personalByDate = useMemo(() => {
    const map = new Map<
      string,
      Array<{
        kind: 'start' | 'done' | 'session';
        item: LibraryItem;
        label: string;
      }>
    >();
    const push = (iso: string | undefined, entry: { kind: 'start' | 'done' | 'session'; item: LibraryItem; label: string }) => {
      if (!iso) return;
      const arr = map.get(iso) || [];
      arr.push(entry);
      map.set(iso, arr);
    };
    const itemById = new Map(scopedItems.map((i) => [i.id, i]));
    for (const item of scopedItems) {
      if (item.startDate) push(item.startDate, { kind: 'start', item, label: `● ${t.stats.markerStart}` });
      if (item.completionDate) push(item.completionDate, { kind: 'done', item, label: `○ ${t.stats.markerDone}` });
    }
    for (const s of sessions) {
      if (!scopedItemIds.has(s.itemId)) continue;
      const item = itemById.get(s.itemId);
      if (!item) continue;
      const bits: string[] = [];
      if (s.episodesWatched) bits.push(`+${s.episodesWatched}${t.library.epsLabel}`);
      if (s.volumesRead) bits.push(`+${s.volumesRead}${t.library.volsLabel}`);
      if (s.chaptersRead) bits.push(`+${s.chaptersRead}${t.library.chsLabel}`);
      if (s.hoursLogged) bits.push(`+${s.hoursLogged}${t.stats.hourShort}`);
      push(s.date, { kind: 'session', item, label: bits.join(' ') || '+1' });
    }
    return map;
  }, [scopedItems, scopedItemIds, sessions, t.stats.markerStart, t.stats.markerDone, t.library.epsLabel, t.library.volsLabel, t.library.chsLabel, t.stats.hourShort]);

  // Monthly calendar grid cells (Monday-first)
  const monthCells = useMemo(() => {
    const year = calMonth.getFullYear();
    const month = calMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const startOffset = (firstDay.getDay() + 6) % 7; // Mon=0..Sun=6
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ date: Date; inMonth: boolean; iso: string; bgmWd: number }> = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(year, month, 1 - startOffset + i);
      const jsDay = d.getDay();
      const bgmWd = jsDay === 0 ? 7 : jsDay;
      cells.push({
        date: d,
        inMonth: d.getMonth() === month,
        iso: toIsoDate(d),
        bgmWd,
      });
      if (i >= startOffset + daysInMonth - 1 && (i + 1) % 7 === 0) break;
    }
    return cells;
  }, [calMonth]);

  // Unified schedule map shared by calendar grid cells, covers, AND 當日明細 (merges active month + Next 7 Days, deduped by key)
  const calendarScheduleByDate = useMemo(() => {
    const map = new Map<string, AniListAiringEntry[]>();
    const seenByDate = new Map<string, Set<string>>();

    const addEntries = (source: Map<string, AniListAiringEntry[]>) => {
      source.forEach((entries, iso) => {
        const list = map.get(iso) || [];
        const seen = seenByDate.get(iso) || new Set<string>();
        for (const e of entries) {
          if (seen.has(e.key)) continue;
          seen.add(e.key);
          list.push(e);
        }
        list.sort((a, b) => a.airingAt - b.airingAt);
        map.set(iso, list);
        seenByDate.set(iso, seen);
      });
    };

    addEntries(aniListByDate);
    addEntries(next7ByDate);
    return map;
  }, [aniListByDate, next7ByDate]);

  // Cover candidates per calendar day — strictly from that exact day's own scheduled shows (matches 當日明細 1:1)
  const cellCoverCandidatesByIso = useMemo(() => {
    const result = new Map<string, string[]>();
    const usedGlobal = new Set<string>();
    const usedByWeekday = new Map<number, Set<string>>();

    for (let i = 0; i < monthCells.length; i++) {
      const cell = monthCells[i];
      const alList = calendarScheduleByDate.get(cell.iso) || [];
      if (alList.length === 0) continue;

      const dayCovers = Array.from(new Set(alList.map((a) => a.cover).filter((url): url is string => Boolean(url))));
      if (dayCovers.length === 0) continue;

      const colSet = usedByWeekday.get(cell.bgmWd) || new Set<string>();
      const unusedGlobal = dayCovers.filter((url) => !usedGlobal.has(url));
      const unusedCol = dayCovers.filter((url) => !colSet.has(url) && usedGlobal.has(url));

      // Priority strictly within this day's own items:
      // fresh globally -> fresh in column -> remaining day covers (never pulls unrelated anime from another day)
      const ordered = Array.from(new Set([...unusedGlobal, ...unusedCol, ...dayCovers]));
      const primary = ordered[0];
      result.set(cell.iso, ordered);
      usedGlobal.add(primary);
      colSet.add(primary);
      usedByWeekday.set(cell.bgmWd, colSet);
    }
    return result;
  }, [monthCells, calendarScheduleByDate]);

  // Selected day details — reads the exact same unified map as calendar cells
  const selectedDayInfo = useMemo(() => {
    if (!selectedDate) return null;
    return {
      iso: selectedDate,
      personal: personalByDate.get(selectedDate) || [],
      aniList: calendarScheduleByDate.get(selectedDate) || [],
    };
  }, [selectedDate, personalByDate, calendarScheduleByDate]);

  // Export .ics from AniList airing schedules
  const handleExportIcs = () => {
    const allEvs: Array<{ id: number; title: string; weekday: number; airDate?: string }> = aniListEntries.map((al) => {
      const dt = new Date(al.airingAt * 1000);
      const jsDay = dt.getDay();
      return {
        id: al.id,
        title: `${al.titleNative || al.titleRomaji || al.titleEnglish} EP ${al.episode}`,
        weekday: jsDay === 0 ? 7 : jsDay,
        airDate: al.date,
      };
    });
    const ics = buildCalendarIcs(allEvs);
    triggerDownload(ics, 'kiroku-airing-schedule.ics', 'text/calendar');
  };

  // Timeline (reverse-chronological completed/started)
  const timelineItems = useMemo(() => {
    return [...scopedItems]
      .filter((i) => i.completionDate || i.startDate)
      .sort((a, b) => (b.completionDate || b.startDate || '').localeCompare(a.completionDate || a.startDate || ''))
      .slice(0, 8);
  }, [scopedItems]);

  // KPIs & Status counts
  const kpis = useMemo(() => {
    const statusCounts: Record<ItemStatus, number> = {
      completed: 0,
      watching: 0,
      plan: 0,
      on_hold: 0,
      dropped: 0,
    };
    const rated: number[] = [];
    let mainEps = 0;
    let movieCount = 0;
    let totalVols = 0;
    let totalChs = 0;
    let gameHours = 0;
    let totalHours = 0;
    let animeCount = 0;
    let mangaCount = 0;
    let novelCount = 0;
    let otherBookCount = 0;
    let gameCount = 0;

    // Category Breakdown (分類明細) always reflects ALL media types in the collection
    for (const i of items) {
      if (i.mediaType === 'anime') {
        if (i.format === '剧场版') movieCount++;
        else animeCount++;
      } else if (i.mediaType === 'book') {
        if (i.format === '漫画') mangaCount++;
        else if (i.format === '小说' || i.subFormat === '轻小说') novelCount++;
        else otherBookCount++;
      } else {
        gameCount++;
      }
    }

    for (const i of scopedItems) {
      statusCounts[i.status]++;
      if (i.rating && i.rating > 0) rated.push(i.rating);
      totalHours += estimateItemHours(i);

      if (i.mediaType === 'anime') {
        if (i.format !== '剧场版') {
          mainEps += i.watchedEpisodes || (i.status === 'completed' ? i.totalEpisodes || 0 : 0);
        }
      } else if (i.mediaType === 'book') {
        totalVols += i.readVolumes || (i.status === 'completed' ? i.totalVolumes || 0 : 0);
        totalChs += i.readChapters || 0;
      } else {
        gameHours += i.playtimeHours || 0;
      }
    }

    const avg = rated.length > 0 ? rated.reduce((a, b) => a + b, 0) / rated.length : 0;
    const activeDenom = scopedItems.length - statusCounts.plan;
    const completionRate = activeDenom > 0 ? Math.round((statusCounts.completed / activeDenom) * 100) : 0;

    // Accurate timezone-safe streak calculation from real activity dates (sessions + startDate + completionDate)
    const dateSet = new Set<string>();
    for (const s of sessions) {
      if (scopedItemIds.has(s.itemId)) {
        const d = normalizeLocalDate(s.date);
        if (d) dateSet.add(d);
      }
    }
    for (const item of scopedItems) {
      const sd = normalizeLocalDate(item.startDate);
      const cd = normalizeLocalDate(item.completionDate);
      if (sd) dateSet.add(sd);
      if (cd) dateSet.add(cd);
    }

    const now = new Date();
    const cur = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayKey = toIsoDate(cur);
    const yesterdayDate = new Date(cur);
    yesterdayDate.setDate(cur.getDate() - 1);
    const yesterdayKey = toIsoDate(yesterdayDate);

    let streak = 0;
    if (dateSet.has(todayKey) || dateSet.has(yesterdayKey)) {
      const walker = dateSet.has(todayKey) ? new Date(cur) : new Date(yesterdayDate);
      for (let step = 0; step < 365; step++) {
        const iso = toIsoDate(walker);
        if (dateSet.has(iso)) {
          streak++;
          walker.setDate(walker.getDate() - 1);
        } else {
          break;
        }
      }
    }

    return {
      total: scopedItems.length,
      avg,
      completionRate,
      statusCounts,
      mainEps,
      movieCount,
      totalVols,
      totalChs,
      gameHours: Math.round(gameHours * 10) / 10,
      totalHours: Math.round(totalHours),
      streak,
      animeCount,
      mangaCount,
      novelCount,
      otherBookCount,
      gameCount,
    };
  }, [items, scopedItems, sessions, scopedItemIds]);

  // Collection Health
  const health = useMemo(
    () => ({
      missingRating: scopedItems.filter((i) => i.status === 'completed' && !i.rating).length,
      missingDates: scopedItems.filter((i) => !i.startDate && !i.completionDate).length,
      missingGenres: scopedItems.filter((i) => i.genres.length === 0).length,
      missingCover: scopedItems.filter((i) => !i.imageUrl).length,
    }),
    [scopedItems],
  );

  // Charts strictly from official Bangumi taxonomy whitelists (item.genres/source/audience)
  const genreStats = useMemo(() => {
    const map = new Map<string, { count: number; sum: number; rated: number; items: LibraryItem[] }>();
    let totalMentions = 0;
    for (const i of scopedItems) {
      for (const g of i.genres) {
        totalMentions++;
        const entry = map.get(g) || { count: 0, sum: 0, rated: 0, items: [] };
        entry.count++;
        entry.items.push(i);
        if (i.rating && i.rating > 0) {
          entry.sum += i.rating;
          entry.rated++;
        }
        map.set(g, entry);
      }
    }
    return Array.from(map.entries())
      .map(([key, v]) => {
        const pct = totalMentions > 0 ? ((v.count / totalMentions) * 100).toFixed(1) : '0.0';
        return {
          key,
          name: tax(key),
          count: v.count,
          pct,
          pctLabel: `${v.count} (${pct}%)`,
          avg: v.rated > 0 ? Number((v.sum / v.rated).toFixed(1)) : 0,
          items: v.items,
        };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);
  }, [scopedItems, tax]);

  // Per-item Rating Comparison (Mine vs Bangumi + diff)
  const ratingCompareItems = useMemo(() => {
    return scopedItems
      .filter((i) => typeof i.rating === 'number' && i.rating > 0 && typeof i.bangumiScore === 'number' && i.bangumiScore > 0)
      .map((i, idx) => {
        const mine = Number((i.rating || 0).toFixed(1));
        const bgm = Number((i.bangumiScore || 0).toFixed(1));
        const diff = Number((mine - bgm).toFixed(1));
        return {
          id: i.id,
          bangumiId: i.bangumiId,
          index: String(idx + 1),
          title: displayTitle(i.title, i.altTitle, locale).primary,
          mine,
          bgm,
          diff,
        };
      });
  }, [scopedItems, locale]);

  // Format Distribution (格式分布) includes ALL media types (TV, Movie, Manga, Light Novel, Galgame, etc.)
  const formatStats = useMemo(() => {
    const map = new Map<string, { count: number; items: LibraryItem[] }>();
    for (const i of items) {
      const k = i.subFormat || i.format;
      const entry = map.get(k) || { count: 0, items: [] };
      entry.count++;
      entry.items.push(i);
      map.set(k, entry);
    }
    return Array.from(map.entries())
      .map(([k, v]) => ({ key: k, name: tax(k), count: v.count, items: v.items }))
      .sort((a, b) => b.count - a.count);
  }, [items, tax]);

  const sourceStats = useMemo(() => {
    const map = new Map<string, { count: number; items: LibraryItem[] }>();
    for (const i of scopedItems) {
      for (const s of i.source) {
        const entry = map.get(s) || { count: 0, items: [] };
        entry.count++;
        entry.items.push(i);
        map.set(s, entry);
      }
    }
    return Array.from(map.entries())
      .map(([k, v]) => ({ key: k, name: tax(k), count: v.count, items: v.items }))
      .sort((a, b) => b.count - a.count);
  }, [scopedItems, tax]);

  const audienceStats = useMemo(() => {
    const map = new Map<string, { count: number; items: LibraryItem[] }>();
    for (const i of scopedItems) {
      for (const a of i.audience) {
        const entry = map.get(a) || { count: 0, items: [] };
        entry.count++;
        entry.items.push(i);
        map.set(a, entry);
      }
    }
    return Array.from(map.entries())
      .map(([k, v]) => ({ key: k, name: tax(k), count: v.count, items: v.items }))
      .sort((a, b) => b.count - a.count);
  }, [scopedItems, tax]);

  // Monthly trend (last 12 months) with matching items for click drill-down
  const monthlyTrend = useMemo(() => {
    const map = new Map<string, { count: number; sum: number; rated: number; items: LibraryItem[] }>();
    const now = new Date();
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      map.set(key, { count: 0, sum: 0, rated: 0, items: [] });
    }
    for (const item of scopedItems) {
      const dateStr = item.completionDate || item.createdAt.slice(0, 10);
      const key = dateStr.slice(0, 7);
      const bucket = map.get(key);
      if (!bucket) continue;
      bucket.items.push(item);
      if (item.status === 'completed') bucket.count++;
      if (item.rating && item.rating > 0) {
        bucket.sum += item.rating;
        bucket.rated++;
      }
    }
    return Array.from(map.entries()).map(([k, v]) => ({
      fullMonth: k,
      month: k.slice(5),
      count: v.count,
      avg: v.rated > 0 ? Number((v.sum / v.rated).toFixed(1)) : null,
      items: v.items,
    }));
  }, [scopedItems]);

  // Rating Distribution: Mine vs Bangumi (1-10) with matching items for click drill-down
  const ratingComparison = useMemo(() => {
    const buckets = Array.from({ length: 10 }, (_, idx) => ({
      score: String(idx + 1),
      mine: 0,
      bgm: 0,
      mineItems: [] as LibraryItem[],
      bgmItems: [] as LibraryItem[],
    }));
    for (const i of scopedItems) {
      if (i.rating && i.rating >= 1) {
        const b = Math.min(10, Math.max(1, Math.round(i.rating))) - 1;
        buckets[b].mine++;
        buckets[b].mineItems.push(i);
      }
      if (i.bangumiScore && i.bangumiScore >= 1) {
        const b = Math.min(10, Math.max(1, Math.round(i.bangumiScore))) - 1;
        buckets[b].bgm++;
        buckets[b].bgmItems.push(i);
      }
    }
    return buckets;
  }, [scopedItems]);

  // Biggest rating deltas
  const deltaItems = useMemo(() => {
    return scopedItems
      .filter((i) => i.rating && i.bangumiScore)
      .map((i) => ({ item: i, delta: Number(((i.rating || 0) - (i.bangumiScore || 0)).toFixed(1)) }))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      .slice(0, 5);
  }, [scopedItems]);

  // Studio / Production Company breakdown (infers real studios from committee strings, strictly sorted desc by count)
  const studioStats = useMemo(() => {
    const map = new Map<string, number>();
    for (const i of scopedItems) {
      const raw = (i.studioOrDev || '').trim();
      if (!raw) continue;
      const resolved = i.mediaType === 'anime' ? resolveStudioName(raw) : raw;
      if (!resolved || isCommitteeOrStaffString(resolved)) continue;
      map.set(resolved, (map.get(resolved) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ rawName: name, name: zh(name), count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 12);
  }, [scopedItems, zh]);

  const yearStats = useMemo(() => {
    const map = new Map<string, { count: number; items: LibraryItem[] }>();
    for (const i of scopedItems) {
      if (!i.releaseYear) continue;
      const y = String(i.releaseYear);
      const entry = map.get(y) || { count: 0, items: [] };
      entry.count++;
      entry.items.push(i);
      map.set(y, entry);
    }
    return Array.from(map.entries())
      .map(([year, v]) => ({ year, count: v.count, items: v.items }))
      .sort((a, b) => a.year.localeCompare(b.year));
  }, [scopedItems]);

  // Yearly Heatmap (last 182 days / ~26 weeks)
  const heatmapCells = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sessions) {
      if (scopedItemIds.has(s.itemId)) counts.set(s.date, (counts.get(s.date) || 0) + 1);
    }
    for (const i of scopedItems) {
      if (i.completionDate) counts.set(i.completionDate, (counts.get(i.completionDate) || 0) + 1);
    }
    const cells: Array<{ iso: string; count: number }> = [];
    const today = new Date();
    for (let i = 139; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const iso = toIsoDate(d);
      cells.push({ iso, count: counts.get(iso) || 0 });
    }
    return cells;
  }, [sessions, scopedItemIds, scopedItems]);

  // Annual Summary (includes ALL media types: Anime, Light Novels, Manga, Galgames)
  const annual = useMemo(() => {
    const prefix = String(selectedYear);
    const inYearAdded = (i: LibraryItem) => (i.createdAt || '').startsWith(prefix);
    const inYearCompleted = (i: LibraryItem) =>
      i.status === 'completed' && ((i.completionDate || i.createdAt || '').startsWith(prefix));

    const isAnime = (i: LibraryItem) => i.mediaType === 'anime';
    const isLN = (i: LibraryItem) =>
      i.mediaType === 'book' && (i.subFormat === '轻小说' || i.genres.includes('轻小说') || i.format === '小说');
    const isManga = (i: LibraryItem) => i.mediaType === 'book' && i.format === '漫画';
    const isGalgame = (i: LibraryItem) => i.mediaType === 'game';

    const animeAdded = items.filter((i) => isAnime(i) && inYearAdded(i));
    const animeDone = items.filter((i) => isAnime(i) && inYearCompleted(i));
    let animeEps = 0;
    let animeMovies = 0;
    let animeHours = 0;
    for (const i of items.filter((x) => isAnime(x) && (inYearAdded(x) || inYearCompleted(x)))) {
      if (i.format === '剧场版') {
        if (i.status === 'completed') {
          animeMovies++;
          animeHours += (i.durationMin || 100) / 60;
        }
      } else {
        const eps = i.watchedEpisodes || (i.status === 'completed' ? i.totalEpisodes || 0 : 0);
        animeEps += eps;
        animeHours += (eps * (i.durationMin || 24)) / 60;
      }
    }

    const lnAdded = items.filter((i) => isLN(i) && inYearAdded(i));
    const lnDone = items.filter((i) => isLN(i) && inYearCompleted(i));
    const lnVols = items
      .filter((i) => isLN(i) && (inYearAdded(i) || inYearCompleted(i)))
      .reduce((acc, i) => acc + (i.readVolumes || i.totalVolumes || (i.status === 'completed' ? 1 : 0)), 0);

    const mangaAdded = items.filter((i) => isManga(i) && inYearAdded(i));
    const mangaDone = items.filter((i) => isManga(i) && inYearCompleted(i));
    const mangaUnits = items
      .filter((i) => isManga(i) && (inYearAdded(i) || inYearCompleted(i)))
      .reduce((acc, i) => acc + (i.readChapters || i.readVolumes || i.totalVolumes || (i.status === 'completed' ? 1 : 0)), 0);

    const galAdded = items.filter((i) => isGalgame(i) && inYearAdded(i));
    const galDone = items.filter((i) => isGalgame(i) && inYearCompleted(i));
    const galHours = items
      .filter((i) => isGalgame(i) && (inYearAdded(i) || inYearCompleted(i)))
      .reduce((acc, i) => acc + (i.playtimeHours || 0), 0);

    return {
      anime: {
        added: animeAdded.length,
        eps: animeEps,
        movies: animeMovies,
        hours: animeHours,
        done: animeDone.length,
      },
      lightNovel: {
        added: lnAdded.length,
        vols: lnVols,
        done: lnDone.length,
      },
      manga: {
        added: mangaAdded.length,
        units: mangaUnits,
        done: mangaDone.length,
      },
      galgame: {
        added: galAdded.length,
        hours: galHours,
        done: galDone.length,
      },
      all: {
        added: animeAdded.length + lnAdded.length + mangaAdded.length + galAdded.length,
        anime: animeAdded.length,
        lightNovel: lnAdded.length,
        manga: mangaAdded.length,
        galgame: galAdded.length,
      },
    };
  }, [items, selectedYear]);

  const handleSaveAnnualPng = async () => {
    if (!annualRef.current) return;
    try {
      const url = await toPng(annualRef.current, { cacheBust: true, pixelRatio: 2, backgroundColor: '#0e110e' });
      const a = document.createElement('a');
      a.href = url;
      a.download = `kiroku-summary-${selectedYear}.png`;
      a.click();
    } catch {
      // Ignore CORS canvas taint if remote image blocks export
    }
  };

  const monthHeading = isEn
    ? calMonth.toLocaleString('en-US', { month: 'long', year: 'numeric' })
    : `${calMonth.getFullYear()}年${calMonth.getMonth() + 1}月`;

  const wdHeaders = isEn ? WEEKDAY_LABELS_EN : WEEKDAY_LABELS_ZH;

  return (
    <div className="max-w-6xl mx-auto px-4 md:px-6 pt-4 md:pt-7 space-y-5">
      {/* Header + Scope */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[24px] md:text-[28px] font-bold tracking-tight">{t.stats.title}</h1>
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
          {(['all', 'anime', 'book', 'game'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setScope(s)}
              className={`px-3.5 py-1.5 text-[12px] font-medium shrink-0 cursor-pointer ${
                scope === s ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
              }`}
            >
              {t.media[s]}
            </button>
          ))}
        </div>
      </div>

      {/* 1. Next 7 Days Forecast Card */}
      <section className="kiroku-card p-5 space-y-3.5">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-semibold text-[16px]">{t.stats.next7Title}</h2>
          <span className="text-[12px] text-[var(--accent-sage)] tabular-nums">
            {fmt(t.stats.next7Count, { n: totalNext7Updates })}
          </span>
        </div>
        <div className="grid grid-cols-7 gap-2 overflow-x-auto no-scrollbar">
          {next7Days.map((day, idx) => (
            <button
              key={day.iso}
              type="button"
              onClick={() => setSelectedDate(day.iso)}
              className={`p-2 rounded-2xl border flex flex-col items-center gap-1.5 cursor-pointer transition min-w-[44px] ${
                idx === 0
                  ? 'bg-[var(--accent-sage-soft)] border-[var(--accent-sage-border)]'
                  : 'bg-[var(--surface-card-2)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <span className={`text-[10px] font-semibold ${idx === 0 ? 'text-[var(--accent-sage)]' : 'text-[var(--text-secondary)]'}`}>
                {day.label}
              </span>
              <span className="text-[10px] tabular-nums text-[var(--text-muted)]">{day.shortDate}</span>
              <div className="w-full aspect-[2/3] rounded-lg overflow-hidden bg-[var(--surface-pill)]">
                <FallbackCover
                  candidates={day.coverCandidates}
                  className="w-full h-full object-cover object-top"
                />
              </div>
              <span className="text-[11px] font-semibold tabular-nums text-[var(--accent-cyan)]">
                {day.items.length}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* 2 & 3. Calendar + Timeline Side by Side on Laptop */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Calendar Card */}
        <section className="kiroku-card p-5 space-y-4 lg:col-span-2 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCalMode('personal')}
                className={`px-3 py-1.5 text-[12px] font-medium cursor-pointer ${
                  calMode === 'personal' ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                }`}
              >
                {t.stats.calendarPersonal}
              </button>
              <button
                type="button"
                onClick={() => setCalMode('broadcast')}
                className={`px-3 py-1.5 text-[12px] font-medium cursor-pointer ${
                  calMode === 'broadcast' ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                }`}
              >
                {t.stats.calendarBroadcast}
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCalView(calView === 'month' ? 'week' : 'month')}
                className="kiroku-pill px-3 py-1 text-[11px] cursor-pointer text-[var(--text-secondary)]"
              >
                {calView === 'month' ? t.stats.calendarWeek : t.stats.calendarMonth}
              </button>
              <button
                type="button"
                onClick={() => setShowHeatmap((v) => !v)}
                className={`px-3 py-1 text-[11px] cursor-pointer ${
                  showHeatmap ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                }`}
              >
                {t.stats.calendarHeatmap}
              </button>
            </div>
          </div>

          {/* Month Header */}
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setCalMonth((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))}
              className="kiroku-pill w-8 h-8 flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="font-semibold text-[15px] tabular-nums">{monthHeading}</div>
            <button
              type="button"
              onClick={() => setCalMonth((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))}
              className="kiroku-pill w-8 h-8 flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-[var(--text-muted)]">
            {wdHeaders.map((w) => (
              <div key={w} className="py-1">{w}</div>
            ))}
          </div>

          {/* Grid Cells */}
          <div className="grid grid-cols-7 gap-1">
            {(calView === 'week'
              ? monthCells.filter((c) => currentWeekIsos.has(c.iso))
              : monthCells
            ).map((cell) => {
              const pList = personalByDate.get(cell.iso) || [];
              const alList = calendarScheduleByDate.get(cell.iso) || [];
              const isToday = cell.iso === toIsoDate(new Date());

              const broadcastCount = alList.length;
              const activeCount = calMode === 'broadcast' ? broadcastCount : pList.length;
              const thumbCandidates =
                calMode === 'broadcast'
                  ? cellCoverCandidatesByIso.get(cell.iso) || []
                  : pList.map((p) => p.item.imageUrl).filter(Boolean);

              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => setSelectedDate(cell.iso)}
                  className={`relative rounded-xl p-1 min-h-[56px] sm:min-h-[68px] flex flex-col items-start justify-between border text-left overflow-hidden cursor-pointer transition ${
                    !cell.inMonth ? 'opacity-35' : ''
                  } ${
                    isToday
                      ? 'border-[var(--accent-sage-border)] bg-[var(--accent-sage-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-card-2)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <FallbackCover
                    candidates={thumbCandidates}
                    className="absolute inset-0 w-full h-full object-cover object-top opacity-25 pointer-events-none"
                  />
                  <span className="relative text-[10px] font-medium tabular-nums z-10">{cell.date.getDate()}</span>
                  {activeCount > 0 && (
                    <span className="relative z-10 text-[9px] font-semibold tabular-nums px-1 rounded bg-black/55 text-white">
                      {calMode === 'broadcast' ? `◆ ${broadcastCount}` : pList.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Calendar Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{t.stats.calendarRef}</span>
              {calFetchedAt > 0 && (
                <span>{fmt(t.stats.calendarUpdated, { t: formatRelativeTime(calFetchedAt, isEn) })}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => loadCalendar(true)}
                className="kiroku-pill px-2.5 py-1 inline-flex items-center gap-1 cursor-pointer text-[var(--text-secondary)]"
              >
                <RefreshCw className={`w-3 h-3 ${calLoading ? 'animate-spin' : ''}`} />
                {t.refresh}
              </button>
              <button
                type="button"
                onClick={handleExportIcs}
                className="kiroku-pill-active px-2.5 py-1 inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                {t.stats.calendarExportIcs}
              </button>
            </div>
          </div>

          {/* Expandable Yearly Heatmap */}
          {showHeatmap && (
            <div className="pt-3 border-t border-[var(--border-subtle)]">
              <div className="grid grid-cols-20 gap-1">
                {heatmapCells.map((c) => (
                  <button
                    key={c.iso}
                    type="button"
                    title={`${c.iso}: ${c.count}`}
                    onClick={() => setSelectedDate(c.iso)}
                    className="aspect-square rounded-sm cursor-pointer"
                    style={{
                      backgroundColor:
                        c.count === 0
                          ? 'var(--surface-pill)'
                          : c.count === 1
                            ? 'rgba(116,186,111,0.35)'
                            : c.count <= 3
                              ? 'rgba(116,186,111,0.65)'
                              : '#74ba6f',
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Timeline Card */}
        <section className="kiroku-card p-5 space-y-3 min-w-0">
          <h2 className="font-semibold text-[16px] flex items-center gap-2">
            <CalendarIcon className="w-4 h-4 text-[var(--accent-sage)]" />
            {t.stats.timeline}
          </h2>
          {timelineItems.length === 0 ? (
            <div className="text-[13px] text-[var(--text-muted)] py-8 text-center">{t.stats.emptyStats}</div>
          ) : (
            <div className="space-y-2.5 max-h-[430px] overflow-y-auto pr-1">
              {timelineItems.map((item) => (
                <div
                  key={item.id}
                  onClick={() => navigate(item.bangumiId ? `/subject/${item.bangumiId}` : `/item/${item.id}`)}
                  className="flex items-center gap-3 p-2.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage-border)] cursor-pointer transition"
                >
                  <div className="w-10 shrink-0">
                    <PosterImage src={item.imageUrl} alt={item.title} rounded="rounded-lg" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium truncate">
                      {displayTitle(item.title, item.altTitle, locale).primary}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">
                      {item.completionDate || item.startDate}
                      {item.rating ? <span className="text-[var(--accent-sage)] ml-1.5">★{item.rating.toFixed(1)}</span> : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* 4. Asymmetric Bento KPIs + Status Cards */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <div className="kiroku-card p-5 col-span-2 md:col-span-2 flex flex-col justify-between">
          <span className="text-[12px] text-[var(--text-muted)]">{t.stats.kpiTotal}</span>
          <div className="text-[40px] font-bold tabular-nums leading-none mt-2 text-[var(--accent-sage)]">
            {kpis.total}
          </div>
        </div>
        <div className="kiroku-card p-4 flex flex-col justify-between">
          <span className="text-[12px] text-[var(--text-muted)]">{t.stats.kpiAvg}</span>
          <div className="text-[28px] font-bold tabular-nums text-[var(--accent-cyan)]">
            {kpis.avg > 0 ? kpis.avg.toFixed(1) : '—'}
          </div>
        </div>
        <div className="kiroku-card p-4 flex flex-col justify-between">
          <span className="text-[12px] text-[var(--text-muted)]">{t.stats.kpiCompletion}</span>
          <div className="text-[28px] font-bold tabular-nums">{kpis.completionRate}%</div>
        </div>
        {(['completed', 'watching', 'plan', 'on_hold', 'dropped'] as ItemStatus[]).map((st) => {
          const bgVar = {
            completed: '--tint-completed-bg',
            watching: '--tint-active-bg',
            plan: '--tint-plan-bg',
            on_hold: '--tint-hold-bg',
            dropped: '--tint-dropped-bg',
          }[st];
          const fgVar = {
            completed: '--tint-completed-fg',
            watching: '--tint-active-fg',
            plan: '--tint-plan-fg',
            on_hold: '--tint-hold-fg',
            dropped: '--tint-dropped-fg',
          }[st];
          return (
            <div
              key={st}
              className="rounded-[20px] p-4 border border-[var(--border-subtle)] flex flex-col justify-between"
              style={{ backgroundColor: `var(${bgVar})`, color: `var(${fgVar})` }}
            >
              <span className="text-[12px] font-medium opacity-90">{statusLabel(st, scope)}</span>
              <span className="text-[26px] font-bold tabular-nums mt-1">{kpis.statusCounts[st]}</span>
            </div>
          );
        })}
      </div>

      {/* 5. Category Breakdown, Volume & Time, and Collection Health (3-col on desktop; Genre Pie removed) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <section className="kiroku-card p-5 space-y-2.5">
          <h3 className="font-semibold text-[15px]">{t.stats.breakdownTitle}</h3>
          <div className="space-y-2 text-[13px] tabular-nums">
            {[
              { label: t.media.anime, val: kpis.animeCount, color: '#74ba6f' },
              { label: t.media.movie, val: kpis.movieCount, color: '#22c7e0' },
              { label: t.media.manga, val: kpis.mangaCount, color: '#d99a4e' },
              { label: t.media.novel, val: kpis.novelCount, color: '#7f93c4' },
              { label: t.media.otherBook, val: kpis.otherBookCount, color: '#a682c4' },
              { label: t.media.game, val: kpis.gameCount, color: '#cf6f75' },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: row.color }} />
                  {row.label}
                </span>
                <span className="font-semibold">{row.val}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="kiroku-card p-5 space-y-2.5">
          <h3 className="font-semibold text-[15px]">{t.stats.volumeTitle}</h3>
          <div className="space-y-2 text-[13px] tabular-nums">
            <div className="flex justify-between"><span className="text-[var(--text-secondary)]">{t.stats.totalMainEps}</span><span className="font-semibold">{kpis.mainEps}</span></div>
            <div className="flex justify-between"><span className="text-[var(--text-secondary)]">{t.stats.totalMovies}</span><span className="font-semibold">{kpis.movieCount}</span></div>
            <div className="flex justify-between"><span className="text-[var(--text-secondary)]">{t.stats.totalVols}</span><span className="font-semibold">{kpis.totalVols}</span></div>
            <div className="flex justify-between"><span className="text-[var(--text-secondary)]">{t.stats.totalChs}</span><span className="font-semibold">{kpis.totalChs}</span></div>
            <div className="flex justify-between"><span className="text-[var(--text-secondary)]">{t.stats.gameHours}</span><span className="font-semibold">{kpis.gameHours} {t.stats.hourShort}</span></div>
            <div className="flex justify-between"><span className="text-[var(--text-secondary)]">{t.stats.estTime}</span><span className="font-semibold text-[var(--accent-sage)]">{formatDaysHours(kpis.totalHours, isEn)}</span></div>
            <div className="flex justify-between"><span className="text-[var(--text-secondary)]">{t.stats.streak}</span><span className="font-semibold text-[var(--accent-cyan)]">{kpis.streak} {t.stats.daysUnit}</span></div>
          </div>
        </section>

        <section className="kiroku-card p-5 space-y-2.5">
          <h3 className="font-semibold text-[15px] flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 text-[var(--tint-active-fg)]" />
            {t.stats.healthTitle}
          </h3>
          <div className="space-y-2 text-[13px] tabular-nums">
            {(
              [
                { key: 'missingRating', label: t.stats.missingRating, val: health.missingRating },
                { key: 'missingDates', label: t.stats.missingDates, val: health.missingDates },
                { key: 'missingGenres', label: t.stats.missingGenres, val: health.missingGenres },
                { key: 'missingCover', label: t.stats.missingCover, val: health.missingCover },
              ] as const
            ).map((h) => (
              <button
                key={h.key}
                type="button"
                onClick={() => navigate(`/?health=${h.key}`)}
                className="w-full flex items-center justify-between py-1 px-2 -mx-2 rounded-xl hover:bg-[var(--surface-pill)] cursor-pointer transition"
              >
                <span className="text-[var(--text-secondary)]">{h.label}</span>
                <span className={h.val > 0 ? 'font-semibold text-[var(--tint-active-fg)]' : 'text-[var(--text-muted)]'}>
                  {h.val}
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* 6. Charts (Strictly Official Bangumi Taxonomy; 狀態分布 removed) */}
      {scopedItems.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Format Horizontal Bars (clickable drill-down, includes all media types) */}
          <section className="kiroku-card p-5 space-y-3 min-w-0">
            <h3 className="font-semibold text-[15px]">{t.stats.formatDist}</h3>
            <div className="h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={formatStats} layout="vertical" margin={{ left: 10, right: 24 }}>
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="name" width={76} tick={{ fill: 'var(--text-secondary)', fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ background: 'var(--surface-card)', border: '1px solid var(--border-strong)', borderRadius: 12, fontSize: 12 }} />
                  <Bar
                    dataKey="count"
                    fill="var(--accent-sage)"
                    radius={[0, 8, 8, 0]}
                    maxBarSize={28}
                    className="cursor-pointer"
                    onClick={(data) => {
                      const entry = data as unknown as { name?: string; items?: LibraryItem[] };
                      if (entry?.items?.length) {
                        setDrilldown({ title: `${t.stats.formatDist} · ${entry.name || ''}`, items: entry.items });
                      }
                    }}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {formatStats.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setDrilldown({ title: `${t.stats.formatDist} · ${f.name}`, items: f.items })}
                  className="kiroku-pill px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-sage)] cursor-pointer tabular-nums"
                >
                  {f.name} <span className="font-semibold text-[var(--accent-sage)] ml-1">{f.count}</span>
                </button>
              ))}
            </div>
          </section>

          {/* Genre Horizontal Bars with Percentages & Clickable Drill-Down (Official Only) */}
          {genreStats.length > 0 && (
            <section className="kiroku-card p-5 space-y-3 min-w-0">
              <div>
                <h3 className="font-semibold text-[15px]">{t.stats.genreDist}</h3>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">{t.stats.genreNote}</p>
              </div>
              <div className="space-y-2.5 pt-1">
                {genreStats.map((g) => {
                  const maxCount = Math.max(1, genreStats[0]?.count || 1);
                  const barWidth = Math.max(6, Math.round((g.count / maxCount) * 100));
                  return (
                    <button
                      key={g.key}
                      type="button"
                      onClick={() => setDrilldown({ title: `${g.name} (${g.count} · ${g.pct}%)`, items: g.items })}
                      className="w-full text-left group cursor-pointer space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[12px]">
                        <span className="text-[var(--text-secondary)] group-hover:text-[var(--accent-sage)] transition font-medium truncate">
                          {g.name}
                        </span>
                        <span className="tabular-nums shrink-0 flex items-center gap-2">
                          <span className="font-semibold text-[var(--text-primary)]">{g.count}</span>
                          <span className="text-[var(--accent-sage)] text-[11px]">{g.pct}%</span>
                          {g.avg > 0 && <span className="text-[var(--accent-cyan)] text-[11px]">★{g.avg.toFixed(1)}</span>}
                        </span>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-[var(--surface-pill)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--accent-sage)] group-hover:opacity-90 transition-all"
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Monthly Trend Dual Axis (clickable bars + month chips) */}
          <section className="kiroku-card p-5 space-y-3 min-w-0">
            <h3 className="font-semibold text-[15px]">{t.stats.monthlyTrend}</h3>
            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={monthlyTrend} margin={{ left: -20, right: -16, top: 8 }}>
                  <CartesianGrid stroke="var(--border-subtle)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="month" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="left" tick={{ fill: 'var(--text-muted)', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="right" orientation="right" domain={[0, 10]} tick={{ fill: 'var(--accent-cyan)', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ background: 'var(--surface-card)', border: '1px solid var(--border-strong)', borderRadius: 12, fontSize: 12 }} />
                  <Bar
                    yAxisId="left"
                    dataKey="count"
                    name={t.stats.barsCount}
                    fill="var(--accent-sage)"
                    radius={[6, 6, 0, 0]}
                    className="cursor-pointer"
                    onClick={(data) => {
                      const entry = data as unknown as { fullMonth?: string; items?: LibraryItem[] };
                      if (entry?.items?.length) {
                        setDrilldown({ title: `${t.stats.monthlyTrend} · ${entry.fullMonth || ''}`, items: entry.items });
                      }
                    }}
                  />
                  <Line yAxisId="right" type="monotone" dataKey="avg" name={t.stats.trendAvg} stroke="var(--accent-cyan)" strokeWidth={2} dot={{ r: 3 }} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            {monthlyTrend.some((m) => m.items.length > 0) && (
              <div className="flex flex-wrap gap-1.5">
                {monthlyTrend
                  .filter((m) => m.items.length > 0)
                  .map((m) => (
                    <button
                      key={m.fullMonth}
                      type="button"
                      onClick={() => setDrilldown({ title: `${t.stats.monthlyTrend} · ${m.fullMonth}`, items: m.items })}
                      className="kiroku-pill px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-sage)] cursor-pointer tabular-nums"
                    >
                      {m.fullMonth} <span className="font-semibold text-[var(--accent-sage)] ml-1">{m.items.length}</span>
                    </button>
                  ))}
              </div>
            )}
          </section>

          {/* Rating Distribution Comparison (clickable bars) */}
          <section className="kiroku-card p-5 space-y-3 min-w-0">
            <h3 className="font-semibold text-[15px]">{t.stats.ratingCompare}</h3>
            <div className="h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={ratingComparison} margin={{ left: -24, right: 4 }}>
                  <XAxis dataKey="score" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ background: 'var(--surface-card)', border: '1px solid var(--border-strong)', borderRadius: 12, fontSize: 12 }} />
                  <Bar
                    dataKey="mine"
                    name={t.stats.mine}
                    fill="var(--accent-sage)"
                    radius={[4, 4, 0, 0]}
                    className="cursor-pointer"
                    onClick={(data) => {
                      const entry = data as unknown as { score?: string; mineItems?: LibraryItem[] };
                      if (entry?.mineItems?.length) {
                        setDrilldown({ title: `${t.detail.myScore} · ★${entry.score}`, items: entry.mineItems });
                      }
                    }}
                  />
                  <Bar
                    dataKey="bgm"
                    name={t.stats.bgm}
                    fill="var(--accent-cyan)"
                    radius={[4, 4, 0, 0]}
                    className="cursor-pointer"
                    onClick={(data) => {
                      const entry = data as unknown as { score?: string; bgmItems?: LibraryItem[] };
                      if (entry?.bgmItems?.length) {
                        setDrilldown({ title: `${t.detail.bgmScore} · ★${entry.score}`, items: entry.bgmItems });
                      }
                    }}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ratingComparison
                .filter((b) => b.mine > 0 || b.bgm > 0)
                .map((b) => (
                  <button
                    key={b.score}
                    type="button"
                    onClick={() => {
                      const merged = Array.from(new Map([...b.mineItems, ...b.bgmItems].map((x) => [x.id, x])).values());
                      setDrilldown({ title: `${t.stats.ratingCompare} · ★${b.score}`, items: merged });
                    }}
                    className="kiroku-pill px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-sage)] cursor-pointer tabular-nums"
                  >
                    ★{b.score} <span className="text-[var(--accent-sage)] ml-1">{b.mine}</span>/<span className="text-[var(--accent-cyan)]">{b.bgm}</span>
                  </button>
                ))}
            </div>
          </section>

          {/* Source, Audience & Biggest Rating Gaps (paired side-by-side with Studios — zero grid hole) */}
          {(sourceStats.length > 0 || audienceStats.length > 0 || deltaItems.length > 0) && (
            <section className="kiroku-card p-5 space-y-4 min-w-0">
              {sourceStats.length > 0 && (
                <div>
                  <h3 className="font-semibold text-[15px] mb-2">{t.stats.sourceDist}</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {sourceStats.map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => setDrilldown({ title: `${t.stats.sourceDist} · ${s.name}`, items: s.items })}
                        className="kiroku-pill px-3 py-1 text-[12px] tabular-nums cursor-pointer hover:text-[var(--accent-sage)] transition"
                      >
                        {s.name} <span className="text-[var(--accent-sage)] font-semibold ml-1">{s.count}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {audienceStats.length > 0 && (
                <div>
                  <h3 className="font-semibold text-[15px] mb-2">{t.stats.audienceDist}</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {audienceStats.map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => setDrilldown({ title: `${t.stats.audienceDist} · ${s.name}`, items: s.items })}
                        className="kiroku-pill px-3 py-1 text-[12px] tabular-nums cursor-pointer hover:text-[var(--accent-cyan)] transition"
                      >
                        {s.name} <span className="text-[var(--accent-cyan)] font-semibold ml-1">{s.count}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {deltaItems.length > 0 && (
                <div>
                  <h3 className="font-semibold text-[14px] mb-2">{t.stats.ratingDeltaList}</h3>
                  <div className="space-y-1 text-[12px]">
                    {deltaItems.map(({ item, delta }) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigate(item.bangumiId ? `/subject/${item.bangumiId}` : `/item/${item.id}`)}
                        className="w-full flex items-center justify-between gap-2 px-2 py-1.5 -mx-2 rounded-xl hover:bg-[var(--surface-pill)] cursor-pointer transition text-left group"
                      >
                        <span className="truncate text-[var(--text-secondary)] group-hover:text-[var(--accent-sage)]">
                          {displayTitle(item.title, item.altTitle, locale).primary}
                        </span>
                        <span className={`tabular-nums font-semibold shrink-0 ${delta >= 0 ? 'text-[var(--accent-sage)]' : 'text-[var(--tint-dropped-fg)]'}`}>
                          {delta >= 0 ? `+${delta}` : delta}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Studios / Production Companies (fills col 2 cleanly next to Source/Audience) */}
          {studioStats.length > 0 && (
            <section className="kiroku-card p-5 space-y-3 min-w-0">
              <h3 className="font-semibold text-[15px]">{t.stats.studioDist}</h3>
              <div className="space-y-1 text-[12px]">
                {studioStats.map((s) => (
                  <button
                    key={s.rawName}
                    type="button"
                    onClick={() => navigate(`/discover?studio=${encodeURIComponent(s.rawName)}&type=2`)}
                    className="w-full flex items-center justify-between gap-2 px-2 py-1.5 -mx-2 rounded-xl hover:bg-[var(--surface-pill)] cursor-pointer transition text-left group"
                  >
                    <span className="truncate text-[var(--text-secondary)] group-hover:text-[var(--accent-sage)]">{s.name}</span>
                    <span className="tabular-nums font-semibold shrink-0">{s.count}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Release Years (clean full-width row — zero empty holes) */}
          {yearStats.length > 0 && (
            <section className="kiroku-card p-5 space-y-3 lg:col-span-2 min-w-0">
              <h3 className="font-semibold text-[15px]">{t.stats.yearDist}</h3>
              <div className="h-44 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={yearStats} margin={{ left: -24, right: 4 }}>
                    <XAxis dataKey="year" tick={{ fill: 'var(--text-muted)', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ background: 'var(--surface-card)', border: '1px solid var(--border-strong)', borderRadius: 12, fontSize: 12 }} />
                    <Bar
                      dataKey="count"
                      fill="var(--accent-cyan)"
                      radius={[4, 4, 0, 0]}
                      className="cursor-pointer"
                      onClick={(data) => {
                        const entry = data as unknown as { year?: string; items?: LibraryItem[] };
                        if (entry?.items?.length) {
                          setDrilldown({ title: `${t.stats.yearDist} · ${entry.year || ''}`, items: entry.items });
                        }
                      }}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {yearStats.map((y) => (
                  <button
                    key={y.year}
                    type="button"
                    onClick={() => setDrilldown({ title: `${t.stats.yearDist} · ${y.year}`, items: y.items })}
                    className="kiroku-pill px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] cursor-pointer tabular-nums"
                  >
                    {y.year} <span className="font-semibold text-[var(--accent-cyan)] ml-1">{y.count}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* 6.5. Per-Item Score Comparison Card (Mine vs Bangumi + Diff) */}
      {ratingCompareItems.length > 0 && (
        <section className="kiroku-card p-5 space-y-4 min-w-0">
          <div className="space-y-2">
            <h2 className="font-semibold text-[16px]">{t.stats.ratingCompare}</h2>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#74ba6f]" />
                {t.detail.myScore}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#22c7e0]" />
                {t.detail.bgmScore}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#a8c4a6]" />
                {t.stats.ratingCompareDiff}
              </span>
            </div>
          </div>

          <div className="h-56 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={ratingCompareItems} margin={{ left: -20, right: -16, top: 8, bottom: 0 }}>
                <CartesianGrid stroke="var(--border-subtle)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="index" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="left" domain={[0, 10]} tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="right" orientation="right" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  labelFormatter={(_, payload) => payload?.[0]?.payload?.title || ''}
                  contentStyle={{
                    background: 'var(--surface-card)',
                    border: '1px solid var(--border-strong)',
                    borderRadius: 12,
                    fontSize: 12,
                  }}
                />
                <Bar yAxisId="left" dataKey="mine" name={t.detail.myScore} fill="#74ba6f" radius={[4, 4, 0, 0]} maxBarSize={64} />
                <Bar yAxisId="left" dataKey="bgm" name={t.detail.bgmScore} fill="#22c7e0" radius={[4, 4, 0, 0]} maxBarSize={64} />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="diff"
                  name={t.stats.ratingCompareDiff}
                  stroke="#a8c4a6"
                  strokeWidth={2}
                  dot={{ r: 3, fill: '#a8c4a6' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <div className="divide-y divide-[var(--border-subtle)] pt-1">
            {ratingCompareItems.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => navigate(row.bangumiId ? `/subject/${row.bangumiId}` : `/item/${row.id}`)}
                className="w-full py-2.5 flex items-center justify-between gap-4 text-[14px] hover:bg-[var(--surface-pill)] px-2 -mx-2 rounded-xl cursor-pointer transition text-left"
              >
                <span className="truncate font-medium">{row.title}</span>
                <span className="tabular-nums shrink-0 font-semibold">
                  <span className="text-[#74ba6f]">{row.mine.toFixed(1)}</span>
                  <span className="text-[var(--text-muted)] font-normal mx-1.5">/</span>
                  <span className="text-[var(--text-primary)]">{row.bgm.toFixed(1)}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 7. Annual Summary Card (Exportable PNG) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="font-semibold text-[16px]">{t.stats.annualTitle}</h2>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="kiroku-pill px-3 py-1 text-[12px] tabular-nums bg-[var(--surface-card)] cursor-pointer outline-none"
            >
              {[0, 1, 2, 3].map((off) => {
                const y = new Date().getFullYear() - off;
                return <option key={y} value={y}>{y}</option>;
              })}
            </select>
          </div>
          <button
            type="button"
            onClick={handleSaveAnnualPng}
            className="kiroku-pill-active px-3.5 py-1.5 text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {t.stats.savePng}
          </button>
        </div>

        <div ref={annualRef} className="kiroku-card p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-3">
              <div className="text-[22px] font-bold tabular-nums">{selectedYear} · {t.stats.annualTitle}</div>
              <div className="text-[12px] text-[var(--accent-sage)] font-medium">Kiroku · 記録</div>
            </div>
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {(
                [
                  { id: 'anime', label: t.media.anime },
                  { id: 'lightNovel', label: t.media.lightNovel },
                  { id: 'manga', label: t.media.manga },
                  { id: 'galgame', label: 'Galgame' },
                  { id: 'all', label: t.all },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAnnualTab(tab.id)}
                  className={`px-3 py-1 text-[12px] font-medium shrink-0 cursor-pointer ${
                    annualTab === tab.id ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
            {(annualTab === 'anime'
              ? [
                  { label: t.stats.annualNew, val: annual.anime.added },
                  { label: isEn ? 'Episodes' : '觀看集數', val: annual.anime.eps },
                  { label: isEn ? 'Watch Time' : '觀看時長', val: formatDaysHours(annual.anime.hours, isEn) },
                  { label: isEn ? 'Movies' : '劇場版／電影', val: annual.anime.movies },
                ]
              : annualTab === 'lightNovel'
                ? [
                    { label: t.stats.annualNew, val: annual.lightNovel.added },
                    { label: isEn ? 'Volumes Read' : '閱讀卷數', val: annual.lightNovel.vols },
                    { label: t.stats.annualCompleted, val: annual.lightNovel.done },
                  ]
                : annualTab === 'manga'
                  ? [
                      { label: t.stats.annualNew, val: annual.manga.added },
                      { label: isEn ? 'Chapters / Vols' : '閱讀話／卷', val: annual.manga.units },
                      { label: t.stats.annualCompleted, val: annual.manga.done },
                    ]
                  : annualTab === 'galgame'
                    ? [
                        { label: t.stats.annualNew, val: annual.galgame.added },
                        { label: isEn ? 'Play Time' : '遊玩時長', val: formatDaysHours(annual.galgame.hours, isEn) },
                        { label: t.stats.annualCompleted, val: annual.galgame.done },
                      ]
                    : [
                        { label: t.stats.annualNew, val: annual.all.added },
                        { label: t.media.anime, val: annual.all.anime },
                        { label: t.media.lightNovel, val: annual.all.lightNovel },
                        { label: t.media.manga, val: annual.all.manga },
                        { label: 'Galgame', val: annual.all.galgame },
                      ]
            ).map((stat) => (
              <div key={stat.label} className="p-3.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-center">
                <div className="text-[11px] text-[var(--text-muted)]">{stat.label}</div>
                <div className="text-[20px] sm:text-[22px] font-bold mt-1">{stat.val}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 8. Photo Wall (Defaults to 動畫; order: 輕小說 -> 漫畫 -> Galgame -> 全部) */}
      {items.length > 0 && (
        <section className="kiroku-card p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <h2 className="font-semibold text-[16px]">{t.stats.photoWall}</h2>
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {(
                [
                  { id: 'anime', label: t.media.anime },
                  { id: 'lightNovel', label: t.media.lightNovel },
                  { id: 'manga', label: t.media.manga },
                  { id: 'galgame', label: 'Galgame' },
                  { id: 'all', label: t.all },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPhotoWallFilter(tab.id)}
                  className={`px-3 py-1 text-[12px] font-medium shrink-0 cursor-pointer ${
                    photoWallFilter === tab.id ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {photoWallItems.length === 0 ? (
            <div className="text-[13px] text-[var(--text-muted)] py-8 text-center">{t.noResults}</div>
          ) : (
            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2">
              {photoWallItems.slice(0, 32).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.bangumiId ? `/subject/${item.bangumiId}` : `/item/${item.id}`)}
                  className="cursor-pointer rounded-xl overflow-hidden hover:scale-[1.03] transition"
                  title={zh(item.title)}
                >
                  <PosterImage src={item.imageUrl} alt={item.title} rounded="rounded-xl" />
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Drill-Down Modal for Clickable Genre / Format Bars */}
      <Sheet
        open={Boolean(drilldown)}
        onClose={() => setDrilldown(null)}
        title={drilldown?.title || ''}
      >
        {drilldown && (
          <div className="space-y-2.5">
            {drilldown.items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setDrilldown(null);
                  navigate(item.bangumiId ? `/subject/${item.bangumiId}` : `/item/${item.id}`);
                }}
                className="w-full flex items-center gap-3 p-2.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage-border)] cursor-pointer text-left"
              >
                <div className="w-11 shrink-0">
                  <PosterImage src={item.imageUrl} alt={item.title} rounded="rounded-lg" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold truncate">
                    {displayTitle(item.title, item.altTitle, locale).primary}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5 flex items-center gap-2">
                    <span>{statusLabel(item.status, item.mediaType)}</span>
                    {item.rating ? <span className="text-[var(--accent-sage)]">★ {item.rating.toFixed(1)}</span> : null}
                    {item.bangumiScore ? <span className="text-[var(--accent-cyan)]">BGM {item.bangumiScore.toFixed(1)}</span> : null}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </Sheet>

      {/* Date Detail Sheet (Click any day/cover -> Subject Detail!) */}
      <Sheet
        open={Boolean(selectedDayInfo)}
        onClose={() => setSelectedDate(null)}
        title={`${t.stats.dateSheetTitle} · ${selectedDayInfo?.iso || ''}`}
      >
        {selectedDayInfo && (
          <div className="space-y-5">
            {selectedDayInfo.personal.length > 0 && (
              <div className="space-y-2.5">
                <div className="text-[12px] font-medium text-[var(--accent-sage)]">{t.stats.calendarPersonal}</div>
                {selectedDayInfo.personal.map((ev, idx) => (
                  <button
                    key={`${ev.item.id}-${idx}`}
                    type="button"
                    onClick={() => {
                      setSelectedDate(null);
                      navigate(ev.item.bangumiId ? `/subject/${ev.item.bangumiId}` : `/item/${ev.item.id}`);
                    }}
                    className="w-full flex items-center gap-3 p-2.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage-border)] cursor-pointer text-left"
                  >
                    <div className="w-11 shrink-0">
                      <PosterImage src={ev.item.imageUrl} alt={ev.item.title} rounded="rounded-lg" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold truncate">{zh(ev.item.title)}</div>
                      <div className="text-[11px] text-[var(--accent-sage)] mt-0.5">{ev.label}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-2.5">
              <div className="text-[12px] font-medium text-[var(--accent-cyan)]">{t.stats.calendarBroadcast}</div>

              {selectedDayInfo.aniList.length === 0 ? (
                <div className="text-[13px] text-[var(--text-muted)] py-4 text-center">
                  {t.stats.calendarNoExactRelease}
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedDayInfo.aniList.map((al) => {
                    const display = isEn
                      ? al.titleEnglish || al.titleRomaji || al.titleNative
                      : al.titleNative || al.titleRomaji || al.titleEnglish;
                    const sub = isEn
                      ? al.titleNative && al.titleNative !== display ? al.titleNative : al.titleRomaji
                      : al.titleRomaji && al.titleRomaji !== display ? al.titleRomaji : '';
                    return (
                      <a
                        key={al.key}
                        href={al.siteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-3 p-2.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-cyan)]/40 transition"
                      >
                        <div className="w-11 shrink-0">
                          <PosterImage src={al.cover} alt={display} rounded="rounded-lg" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="px-1.5 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] text-[10px] font-semibold shrink-0 tabular-nums">
                              {isEn ? `EP ${al.episode}` : fmt(t.detail.epPrefix, { n: al.episode })}
                            </span>
                            <span className="text-[13px] font-semibold truncate">{display}</span>
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5 flex items-center gap-2 truncate">
                            <span>{al.time}</span>
                            {al.score ? <span className="text-[var(--accent-sage)]">★ {al.score.toFixed(1)}</span> : null}
                            {sub && <span className="truncate">{sub}</span>}
                          </div>
                        </div>
                        <ExternalLink className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                      </a>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}
