import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowUpDown,
  BookOpen,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  Gamepad2,
  LayoutGrid,
  Music,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tv,
  User,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import {
  browseCharactersByCollects,
  browsePersonsByCollects,
  browseStudiosByCollects,
  browseSubjects,
  getPersonAnimeWorks,
  getPersonDetail,
  resolveStudioPerson,
  searchCharactersSorted,
  searchPersonsSorted,
  searchSubjects,
  searchSubjectsByCollect,
} from '../lib/bangumi';
import {
  ANIME_AUDIENCES,
  ANIME_GENRES,
  ANIME_SOURCES,
  BOOK_AUDIENCES,
  BOOK_GENRES,
  BOOK_SOURCES,
  GAME_AUDIENCES,
  GAME_GENRES,
  QUICK_GENRES,
} from '../lib/taxonomy';
import { displayTitle } from '../lib/opencc';
import { extractCurrentSeasonFilter, getTotalCollections, matchKnownStudioQuery } from '../lib/utils';
import { db } from '../db';
import type { BgmCharacterDetail, BgmPersonDetail, BgmSubject, LibraryItem } from '../types';
import { AvatarImage, PosterImage } from '../components/PosterCard';
import { Sheet } from '../components/ui/Sheet';
import { QuickAddSheet } from '../components/QuickAddSheet';

type SearchMode = 'works' | 'persons' | 'studios' | 'characters';
type SortMode = 'match' | 'score' | 'heat' | 'collect' | 'rank';

const MEDIA_TYPES = [
  { key: 'all', typeId: 0, icon: LayoutGrid },
  { key: 'anime', typeId: 2, icon: Film },
  { key: 'book', typeId: 1, icon: BookOpen },
  { key: 'game', typeId: 4, icon: Gamepad2 },
  { key: 'music', typeId: 3, icon: Music },
  { key: 'real', typeId: 6, icon: Tv },
] as const;

export function DiscoverPage() {
  const { t, locale, prefs, updatePrefs, zh, tax, fmt, apiConfig } = useI18n();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [mode, setMode] = useState<SearchMode>('works');
  const [keyword, setKeyword] = useState(searchParams.get('q') || searchParams.get('studio') || '');
  const [debouncedKw, setDebouncedKw] = useState(searchParams.get('q') || searchParams.get('studio') || '');
  const [studioTarget, setStudioTarget] = useState<{ id?: number; name: string } | null>(() => {
    const stName = searchParams.get('studio');
    const stId = Number(searchParams.get('studioId'));
    if (stName) return { id: Number.isFinite(stId) && stId > 0 ? stId : undefined, name: stName };
    return null;
  });
  const [resolvedStudio, setResolvedStudio] = useState<BgmPersonDetail | null>(null);
  const [studioMainOnly, setStudioMainOnly] = useState(true);
  const [plainTextKw, setPlainTextKw] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<number>(() => {
    const tp = Number(searchParams.get('type'));
    if (Number.isFinite(tp) && tp > 0) return tp;
    return searchParams.get('studio') ? 2 : 0;
  }); // 0 = all
  const [bookSeriesMode, setBookSeriesMode] = useState<'all' | '系列' | '单行本'>('all');
  const [selectedGenres, setSelectedGenres] = useState<string[]>(() => {
    const tag = searchParams.get('tag');
    return tag ? [tag] : [];
  });
  const [customTag, setCustomTag] = useState<string>(searchParams.get('tag') || '');
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [selectedAudiences, setSelectedAudiences] = useState<string[]>([]);
  const [sortMode, setSortMode] = useState<SortMode>('rank');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 20;
  const [yearFilter, setYearFilter] = useState('');
  const [seasonOnly, setSeasonOnly] = useState(false);
  const [minRating, setMinRating] = useState('');
  const [minVotes, setMinVotes] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);

  const [subjects, setSubjects] = useState<BgmSubject[]>([]);
  const [persons, setPersons] = useState<BgmPersonDetail[]>([]);
  const [chars, setChars] = useState<BgmCharacterDetail[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [savedIds, setSavedIds] = useState<Map<number, LibraryItem>>(new Map());
  const [quickAddSubject, setQuickAddSubject] = useState<BgmSubject | null>(null);
  const debounceRef = useRef<number | undefined>(undefined);

  // Load saved library bangumiIds
  const refreshSavedIds = useCallback(async () => {
    const all = await db.items.toArray();
    const map = new Map<number, LibraryItem>();
    for (const item of all) {
      if (item.bangumiId) map.set(item.bangumiId, item);
    }
    setSavedIds(map);
  }, []);

  useEffect(() => {
    refreshSavedIds();
  }, [refreshSavedIds]);

  // Sync tag / q / type / studio query params when navigated from detail, studio card, or stats page
  useEffect(() => {
    const tag = searchParams.get('tag');
    const q = searchParams.get('q');
    const studio = searchParams.get('studio');
    const studioId = Number(searchParams.get('studioId'));
    const tp = Number(searchParams.get('type'));
    if (tag) {
      setCustomTag(tag);
      setMode('works');
    }
    if (Number.isFinite(tp) && tp > 0) {
      setTypeFilter(tp);
      setMode('works');
    }
    if (studio) {
      setMode('works');
      setTypeFilter(2);
      setStudioTarget({
        id: Number.isFinite(studioId) && studioId > 0 ? studioId : undefined,
        name: studio,
      });
      setPlainTextKw('');
      setKeyword(studio);
      setDebouncedKw(studio);
    } else if (q !== null && q !== keyword) {
      setStudioTarget(null);
      setKeyword(q);
      setDebouncedKw(q);
    }
  }, [searchParams]);

  // 300ms debounce
  useEffect(() => {
    window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      const trimmed = keyword.trim();
      setDebouncedKw(trimmed);
      if (studioTarget && trimmed.toLowerCase() !== studioTarget.name.trim().toLowerCase()) {
        setStudioTarget(null);
      }
      if (!trimmed || (plainTextKw && trimmed.toLowerCase() !== plainTextKw.toLowerCase())) {
        setPlainTextKw('');
      }
    }, 300);
    return () => window.clearTimeout(debounceRef.current);
  }, [keyword, studioTarget, plainTextKw]);

  const currentMediaScope = typeFilter === 1 ? 'book' : typeFilter === 4 ? 'game' : typeFilter === 2 ? 'anime' : 'all';

  const quickGenres = QUICK_GENRES[currentMediaScope];

  const filterGenrePool = useMemo(() => {
    if (typeFilter === 1) return BOOK_GENRES;
    if (typeFilter === 4) return GAME_GENRES;
    return ANIME_GENRES;
  }, [typeFilter]);

  const filterSourcePool = typeFilter === 1 ? BOOK_SOURCES : typeFilter === 4 ? [] : ANIME_SOURCES;
  const filterAudiencePool = typeFilter === 1 ? BOOK_AUDIENCES : typeFilter === 4 ? GAME_AUDIENCES : ANIME_AUDIENCES;

  const hasActiveFilter =
    selectedGenres.length > 0 ||
    selectedSources.length > 0 ||
    selectedAudiences.length > 0 ||
    Boolean(customTag) ||
    Boolean(yearFilter) ||
    seasonOnly ||
    Boolean(minRating) ||
    Boolean(minVotes);

  const runSearch = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      if (mode === 'works') {
        const kw = debouncedKw;
        const matchedKnownStudio =
          kw && plainTextKw.toLowerCase() !== kw.toLowerCase()
            ? matchKnownStudioQuery(kw)
            : null;
        const activeStudioLookup =
          studioTarget || (matchedKnownStudio ? { name: matchedKnownStudio } : null);

        if (activeStudioLookup && (typeFilter === 0 || typeFilter === 2)) {
          const studioPerson = activeStudioLookup.id
            ? await getPersonDetail(apiConfig, activeStudioLookup.id).catch(() => null)
            : await resolveStudioPerson(apiConfig, activeStudioLookup.name);

          if (studioPerson) {
            setResolvedStudio(studioPerson);
            const rawWorks = await getPersonAnimeWorks(apiConfig, studioPerson.id, {
              includeCharacters: false,
            });
            const offset = (page - 1) * PAGE_SIZE;

            let filteredWorks = rawWorks.filter((w) => {
              if (studioMainOnly && !w.isMainProduction) return false;
              const s = w.subject;
              if (!s) return true;
              if (!prefs.showNsfw && s.nsfw) return false;
              if (seasonOnly) {
                const [startBound, endBound] = extractCurrentSeasonFilter().airDateRange;
                const minD = startBound.replace(/^>=/, '');
                const maxD = endBound.replace(/^</, '');
                if (!s.date || s.date < minD || s.date >= maxD) return false;
              } else if (yearFilter && /^\d{4}$/.test(yearFilter)) {
                if (!s.date || !s.date.startsWith(yearFilter)) return false;
              }
              if (minRating && Number(minRating) > 0) {
                const sc = s.rating?.score ?? s.score ?? 0;
                if (sc < Number(minRating)) return false;
              }
              if (minVotes && Number(minVotes) > 0) {
                if ((s.rating?.total ?? 0) < Number(minVotes)) return false;
              }
              const tagList = [...selectedGenres];
              if (customTag && !tagList.includes(customTag)) tagList.push(customTag);
              if (tagList.length > 0) {
                const subjTags = new Set([
                  ...(s.tags || []).map((t) => t.name),
                  ...(s.meta_tags || []),
                ]);
                if (!tagList.every((tg) => subjTags.has(tg))) return false;
              }
              const metaList = [...selectedSources, ...selectedAudiences];
              if (metaList.length > 0) {
                const metaSet = new Set(s.meta_tags || []);
                if (!metaList.every((m) => metaSet.has(m))) return false;
              }
              return true;
            });

            filteredWorks.sort((a, b) => {
              const saObj = a.subject;
              const sbObj = b.subject;
              const scoreA = saObj?.rating?.score ?? saObj?.score ?? 0;
              const scoreB = sbObj?.rating?.score ?? sbObj?.score ?? 0;
              const rankA = saObj?.rating?.rank || saObj?.rank || 0;
              const rankB = sbObj?.rating?.rank || sbObj?.rank || 0;
              const colA =
                prefs.collectSortMode === 'total'
                  ? getTotalCollections(saObj?.collection)
                  : (saObj?.collection?.collect ?? 0);
              const colB =
                prefs.collectSortMode === 'total'
                  ? getTotalCollections(sbObj?.collection)
                  : (sbObj?.collection?.collect ?? 0);

              if (sortMode === 'match') {
                if (a.isMainProduction !== b.isMainProduction) {
                  return a.isMainProduction ? -1 : 1;
                }
                if (scoreB !== scoreA) return sortOrder === 'asc' ? scoreA - scoreB : scoreB - scoreA;
                return colB - colA;
              }
              if (sortMode === 'rank') {
                if ((rankA > 0) !== (rankB > 0)) return rankA > 0 ? -1 : 1;
                if (rankA > 0 && rankB > 0 && rankA !== rankB) {
                  return sortOrder === 'asc' ? rankB - rankA : rankA - rankB;
                }
                if (a.isMainProduction !== b.isMainProduction) return a.isMainProduction ? -1 : 1;
                return scoreB - scoreA;
              }
              if (sortMode === 'score') {
                if ((scoreA > 0) !== (scoreB > 0)) return scoreA > 0 ? -1 : 1;
                if (scoreB !== scoreA) return sortOrder === 'asc' ? scoreA - scoreB : scoreB - scoreA;
                if (a.isMainProduction !== b.isMainProduction) return a.isMainProduction ? -1 : 1;
                return (sbObj?.rating?.total ?? 0) - (saObj?.rating?.total ?? 0);
              }
              if (sortMode === 'collect') {
                if (colB !== colA) return sortOrder === 'asc' ? colA - colB : colB - colA;
                if (a.isMainProduction !== b.isMainProduction) return a.isMainProduction ? -1 : 1;
                return scoreB - scoreA;
              }
              // heat
              const heatA = getTotalCollections(saObj?.collection);
              const heatB = getTotalCollections(sbObj?.collection);
              if (heatB !== heatA) return sortOrder === 'asc' ? heatA - heatB : heatB - heatA;
              if (a.isMainProduction !== b.isMainProduction) return a.isMainProduction ? -1 : 1;
              return scoreB - scoreA;
            });

            const mappedSubjects: BgmSubject[] = filteredWorks
              .slice(offset, offset + PAGE_SIZE)
              .map((w) =>
                w.subject || {
                  id: w.subjectId,
                  type: 2,
                  name: w.name,
                  name_cn: w.name_cn,
                  summary: '',
                  images: w.image ? { large: w.image, common: w.image } : undefined,
                  image: w.image,
                },
              );

            setSubjects(mappedSubjects);
            setTotal(filteredWorks.length);
            return;
          }
        }

        setResolvedStudio(null);
        const filter: NonNullable<Parameters<typeof searchSubjects>[1]['filter']> = {};
        if (typeFilter > 0) filter.type = [typeFilter];
        const tagList = [...selectedGenres];
        if (customTag && !tagList.includes(customTag)) tagList.push(customTag);
        if (typeFilter === 1 && bookSeriesMode !== 'all') tagList.push(bookSeriesMode);
        if (tagList.length > 0) filter.tag = tagList;

        const metaList = [...selectedSources, ...selectedAudiences];
        if (metaList.length > 0) filter.meta_tags = metaList;

        if (seasonOnly) {
          filter.air_date = extractCurrentSeasonFilter().airDateRange;
        } else if (yearFilter && /^\d{4}$/.test(yearFilter)) {
          const y = Number(yearFilter);
          filter.air_date = [`>=${y}-01-01`, `<${y + 1}-01-01`];
        }
        if (minRating && Number(minRating) > 0) {
          filter.rating = [`>=${minRating}`];
        }
        if (minVotes && Number(minVotes) > 0) {
          filter.rating_count = [`>=${minVotes}`];
        }
        if (!prefs.showNsfw) filter.nsfw = false;

        const canUseRankBrowse =
          sortMode === 'rank' &&
          !kw &&
          !hasActiveFilter &&
          bookSeriesMode === 'all';
        const offset = (page - 1) * PAGE_SIZE;

        if (canUseRankBrowse) {
          // Bangumi GET /v0/subjects?sort=rank returns true rank order (best first)
          if (sortOrder === 'asc') {
            // Probe total first if needed, then fetch from the tail
            const probe = await browseSubjects(apiConfig, {
              type: typeFilter || 2,
              sort: 'rank',
              limit: 1,
              offset: 0,
            });
            const knownTotal = probe.total || 0;
            const revOffset = Math.max(0, knownTotal - offset - PAGE_SIZE);
            const res = await browseSubjects(apiConfig, {
              type: typeFilter || 2,
              sort: 'rank',
              limit: PAGE_SIZE,
              offset: revOffset,
            });
            const sorted = [...(res.data || [])].sort(
              (a, b) => (b.rating?.rank || b.rank || 0) - (a.rating?.rank || a.rank || 0),
            );
            setSubjects(sorted);
            setTotal(knownTotal || res.total || sorted.length);
          } else {
            const res = await browseSubjects(apiConfig, {
              type: typeFilter || 2,
              sort: 'rank',
              limit: PAGE_SIZE,
              offset,
            });
            const sorted = [...(res.data || [])].sort(
              (a, b) => (a.rating?.rank || a.rank || 999999) - (b.rating?.rank || b.rank || 999999),
            );
            setSubjects(sorted);
            setTotal(res.total || sorted.length);
          }
        } else if (sortMode === 'collect') {
          const res = await searchSubjectsByCollect(
            apiConfig,
            { keyword: kw, filter },
            prefs.collectSortMode,
          );
          const ordered = sortOrder === 'asc' ? [...res.data].reverse() : res.data;
          setSubjects(ordered.slice(offset, offset + PAGE_SIZE));
          setTotal(ordered.length);
        } else {
          const effectiveFilter = { ...filter };
          if (sortMode === 'rank') {
            effectiveFilter.rank = ['>0'];
          } else if (sortMode === 'score' && !kw && !(minVotes && Number(minVotes) > 0)) {
            effectiveFilter.rating_count = ['>=100'];
          }

          let reqOffset = offset;
          let knownTotal = 0;
          if (sortOrder === 'asc') {
            const probe = await searchSubjects(apiConfig, {
              keyword: kw,
              sort: kw ? sortMode : sortMode === 'match' ? 'heat' : sortMode,
              limit: 1,
              offset: 0,
              filter: effectiveFilter,
            });
            knownTotal = probe.total || 0;
            // Bangumi search caps practical offsets at ~1000
            const cappedTotal = Math.min(knownTotal, 1000);
            reqOffset = Math.max(0, cappedTotal - offset - PAGE_SIZE);
          }

          const res = await searchSubjects(apiConfig, {
            keyword: kw,
            sort: kw ? sortMode : sortMode === 'match' ? 'heat' : sortMode,
            limit: PAGE_SIZE,
            offset: reqOffset,
            filter: effectiveFilter,
          });
          let list = [...(res.data || [])];
          if (sortMode === 'rank') {
            list.sort((a, b) => {
              const ra = a.rating?.rank || a.rank || 0;
              const rb = b.rating?.rank || b.rank || 0;
              if (ra > 0 && rb > 0) return sortOrder === 'asc' ? rb - ra : ra - rb;
              if (ra > 0) return sortOrder === 'asc' ? 1 : -1;
              if (rb > 0) return sortOrder === 'asc' ? -1 : 1;
              const sa = a.rating?.score ?? a.score ?? 0;
              const sb = b.rating?.score ?? b.score ?? 0;
              return sortOrder === 'asc' ? sa - sb : sb - sa;
            });
          } else if (sortMode === 'score') {
            list.sort((a, b) => {
              const sa = a.rating?.score ?? a.score ?? 0;
              const sb = b.rating?.score ?? b.score ?? 0;
              if (sb !== sa) return sortOrder === 'asc' ? sa - sb : sb - sa;
              return sortOrder === 'asc'
                ? (a.rating?.total ?? 0) - (b.rating?.total ?? 0)
                : (b.rating?.total ?? 0) - (a.rating?.total ?? 0);
            });
          } else if (sortMode === 'heat') {
            list.sort((a, b) =>
              sortOrder === 'asc'
                ? getTotalCollections(a.collection) - getTotalCollections(b.collection)
                : getTotalCollections(b.collection) - getTotalCollections(a.collection),
            );
          } else if (sortOrder === 'asc') {
            list.reverse();
          }
          setSubjects(list);
          setTotal(knownTotal || res.total || list.length);
        }
      } else if (mode === 'persons') {
        const res = debouncedKw
          ? await searchPersonsSorted(apiConfig, debouncedKw, { maxPages: 5 })
          : await browsePersonsByCollects(apiConfig, page);
        const start = debouncedKw ? (page - 1) * PAGE_SIZE : 0;
        setPersons(debouncedKw ? res.data.slice(start, start + PAGE_SIZE) : res.data);
        setTotal(res.total);
      } else if (mode === 'studios') {
        const res = debouncedKw
          ? await searchPersonsSorted(apiConfig, debouncedKw, { studiosOnly: true, maxPages: 5 })
          : await browseStudiosByCollects(apiConfig, page, PAGE_SIZE);
        const start = debouncedKw ? (page - 1) * PAGE_SIZE : 0;
        setPersons(debouncedKw ? res.data.slice(start, start + PAGE_SIZE) : res.data);
        setTotal(res.total);
      } else {
        const res = debouncedKw
          ? await searchCharactersSorted(apiConfig, debouncedKw, 5)
          : await browseCharactersByCollects(apiConfig, page);
        const start = debouncedKw ? (page - 1) * PAGE_SIZE : 0;
        setChars(debouncedKw ? res.data.slice(start, start + PAGE_SIZE) : res.data);
        setTotal(res.total);
      }
      if (mode !== 'works') {
        setResolvedStudio(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errorLoad);
    } finally {
      setLoading(false);
    }
  }, [
    mode,
    debouncedKw,
    typeFilter,
    bookSeriesMode,
    selectedGenres,
    customTag,
    selectedSources,
    selectedAudiences,
    seasonOnly,
    yearFilter,
    minRating,
    minVotes,
    sortMode,
    sortOrder,
    page,
    hasActiveFilter,
    studioTarget,
    studioMainOnly,
    plainTextKw,
    prefs.showNsfw,
    prefs.collectSortMode,
    apiConfig,
    t.errorLoad,
  ]);

  // Reset to page 1 when filters/query/sort change
  useEffect(() => {
    setPage(1);
  }, [
    mode,
    debouncedKw,
    typeFilter,
    bookSeriesMode,
    selectedGenres,
    customTag,
    selectedSources,
    selectedAudiences,
    seasonOnly,
    yearFilter,
    minRating,
    minVotes,
    sortMode,
    sortOrder,
    studioTarget,
    studioMainOnly,
    plainTextKw,
    prefs.collectSortMode,
    prefs.showNsfw,
  ]);

  useEffect(() => {
    runSearch();
  }, [runSearch]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const pageNumbers = useMemo(() => {
    if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1);
    const out: Array<number | 'ellipsis'> = [1];
    if (page > 3) out.push('ellipsis');
    const start = Math.max(2, page - 1);
    const end = Math.min(totalPages - 1, page + 1);
    for (let i = start; i <= end; i++) out.push(i);
    if (page < totalPages - 2) out.push('ellipsis');
    out.push(totalPages);
    return out;
  }, [page, totalPages]);

  const goToPage = (next: number) => {
    const clamped = Math.max(1, Math.min(totalPages, next));
    if (clamped === page) return;
    setPage(clamped);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const displayedSubjects = subjects;

  const toggleGenre = (g: string) => {
    setSelectedGenres((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]));
  };

  const toggleTagInList = (setter: React.Dispatch<React.SetStateAction<string[]>>, value: string) => {
    setter((prev) => (prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value]));
  };

  const clearFilters = () => {
    setSelectedGenres([]);
    setCustomTag('');
    setSelectedSources([]);
    setSelectedAudiences([]);
    setYearFilter('');
    setSeasonOnly(false);
    setMinRating('');
    setMinVotes('');
    setBookSeriesMode('all');
    if (searchParams.has('tag')) {
      const next = new URLSearchParams(searchParams);
      next.delete('tag');
      setSearchParams(next, { replace: true });
    }
  };

  const typeLabelOf = (type: number) => {
    switch (type) {
      case 1: return t.media.book;
      case 2: return t.media.anime;
      case 3: return t.media.music;
      case 4: return t.media.game;
      case 6: return t.media.real;
      default: return t.media.anime;
    }
  };

  const placeholder =
    mode === 'persons'
      ? t.discover.placeholderPersons
      : mode === 'studios'
        ? t.discover.placeholderStudios
        : mode === 'characters'
          ? t.discover.placeholderChars
          : t.discover.placeholderWorks;

  return (
    <div className="max-w-6xl mx-auto px-4 md:px-6 pt-4 md:pt-7 space-y-4">
      {/* Header */}
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-[24px] md:text-[28px] font-bold tracking-tight">{t.discover.title}</h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-0.5">{t.discover.subtitle}</p>
        </div>
        {mode === 'works' && (
          <button
            type="button"
            onClick={() => {
              setSeasonOnly((v) => !v);
              setYearFilter('');
            }}
            className={`px-3 py-1.5 text-[12px] font-medium flex items-center gap-1.5 shrink-0 cursor-pointer ${
              seasonOnly ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            {t.discover.newSeason}
          </button>
        )}
      </div>

      {/* Search Bar */}
      <div className="flex items-center gap-2">
        <div className="flex-1 flex items-center gap-2.5 h-12 px-4 rounded-full bg-[var(--surface-card)] border border-[var(--border-subtle)] focus-within:border-[var(--accent-sage-border)] transition">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            type="search"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={placeholder}
            className="flex-1 min-w-0 bg-transparent outline-none text-[14px] placeholder:text-[var(--text-muted)]"
          />
          {keyword && (
            <button
              type="button"
              onClick={() => {
                setKeyword('');
                setDebouncedKw('');
                setStudioTarget(null);
                setResolvedStudio(null);
                setPlainTextKw('');
                if (searchParams.has('studio') || searchParams.has('studioId') || searchParams.has('q')) {
                  const next = new URLSearchParams(searchParams);
                  next.delete('studio');
                  next.delete('studioId');
                  next.delete('q');
                  setSearchParams(next, { replace: true });
                }
              }}
              className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[var(--surface-pill)] text-[var(--text-muted)] cursor-pointer"
              aria-label={t.clear}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        {mode === 'works' && (
          <button
            type="button"
            onClick={() => setFilterOpen(true)}
            className={`h-12 px-4 rounded-full flex items-center gap-2 text-[13px] font-medium shrink-0 cursor-pointer ${
              hasActiveFilter ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span className="hidden sm:inline">{t.filter}</span>
          </button>
        )}
      </div>

      {/* Search Mode Pill Switcher */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {(
          [
            { id: 'works', label: t.discover.modeWorks, icon: Film },
            { id: 'persons', label: t.discover.modePersons, icon: User },
            { id: 'studios', label: t.discover.modeStudios, icon: Building2 },
            { id: 'characters', label: t.discover.modeChars, icon: Sparkles },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setMode(id);
              setPage(1);
            }}
            className={`px-3.5 py-2 text-[13px] font-medium flex items-center gap-1.5 shrink-0 cursor-pointer min-h-[38px] ${
              mode === id ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Works Filters: Media Type Strip, Book Sub-toggle, Genre Quick Chips, Sort Strip */}
      {mode === 'works' && (
        <div className="space-y-3">
          {/* Media Type Strip */}
          <div className="flex gap-2 overflow-x-auto no-scrollbar">
            {MEDIA_TYPES.map(({ key, typeId, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setTypeFilter(typeId);
                  setBookSeriesMode('all');
                }}
                className={`px-3 py-1.5 text-[12px] font-medium flex items-center gap-1.5 shrink-0 cursor-pointer ${
                  typeFilter === typeId ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.media[key]}
              </button>
            ))}
          </div>

          {/* Books Series / One-Shot Sub-Toggle */}
          {typeFilter === 1 && (
            <div className="flex gap-2">
              {(['all', '系列', '单行本'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setBookSeriesMode(s)}
                  className={`px-3 py-1 text-[12px] font-medium cursor-pointer ${
                    bookSeriesMode === s ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                  }`}
                >
                  {s === 'all' ? t.discover.seriesAll : s === '系列' ? t.discover.seriesOnly : t.discover.oneshotOnly}
                </button>
              ))}
            </div>
          )}

          {/* Genre Quick Chips */}
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
            {customTag && (
              <button
                type="button"
                onClick={() => setCustomTag('')}
                className="kiroku-pill-active px-3 py-1 text-[12px] flex items-center gap-1 shrink-0 cursor-pointer"
              >
                #{zh(customTag)}
                <X className="w-3 h-3" />
              </button>
            )}
            {quickGenres.map((g) => {
              const active = selectedGenres.includes(g);
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => toggleGenre(g)}
                  className={`px-3 py-1 text-[12px] shrink-0 cursor-pointer ${
                    active ? 'kiroku-pill-active font-medium' : 'kiroku-pill text-[var(--text-secondary)]'
                  }`}
                >
                  {tax(g)}
                </button>
              );
            })}
            {hasActiveFilter && (
              <button
                type="button"
                onClick={clearFilters}
                className="px-3 py-1 text-[12px] text-[var(--tint-dropped-fg)] shrink-0 cursor-pointer hover:underline"
              >
                {t.reset}
              </button>
            )}
          </div>

          {/* Sort Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {(
                [
                  { id: 'match', label: t.discover.sortMatch },
                  { id: 'score', label: t.discover.sortScore },
                  { id: 'heat', label: t.discover.sortHeat },
                  { id: 'collect', label: t.discover.sortCollect },
                  { id: 'rank', label: t.discover.sortRank },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSortMode(s.id)}
                  className={`px-3 py-1 text-[12px] font-medium shrink-0 cursor-pointer ${
                    sortMode === s.id ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSortOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
                className="kiroku-pill px-2.5 py-1 text-[12px] font-medium shrink-0 cursor-pointer inline-flex items-center gap-1 text-[var(--accent-sage)] border-[var(--accent-sage-border)]/60"
                title={sortOrder === 'desc' ? t.discover.sortDesc : t.discover.sortAsc}
              >
                <ArrowUpDown className="w-3 h-3" />
                {sortOrder === 'desc' ? t.discover.sortDesc : t.discover.sortAsc}
              </button>
            </div>

            {sortMode === 'collect' ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    updatePrefs({
                      collectSortMode: prefs.collectSortMode === 'collect' ? 'total' : 'collect',
                    })
                  }
                  className="kiroku-pill px-2.5 py-1 text-[11px] text-[var(--accent-cyan)] cursor-pointer"
                >
                  {prefs.collectSortMode === 'collect'
                    ? t.discover.collectModeCollect
                    : t.discover.collectModeTotal}
                </button>
                <span className="text-[11px] text-[var(--text-muted)] hidden sm:inline">
                  {t.discover.collectNote}
                </span>
              </div>
            ) : (
              total > 0 && (
                <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                  {fmt(t.discover.browseCount, { n: total })}
                </span>
              )
            )}
          </div>
        </div>
      )}

      {/* Studio-to-Anime Banner in Works tab */}
      {mode === 'works' && resolvedStudio && (
        <div className="kiroku-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-[var(--accent-sage-border)]/70 bg-[var(--accent-sage-soft)]/30">
          <div className="flex items-center gap-2 min-w-0">
            <Building2 className="w-4 h-4 text-[var(--accent-sage)] shrink-0" />
            <span className="text-[12px] text-[var(--text-secondary)] truncate">
              {t.discover.studioLookupLabel}:{' '}
              <strong className="text-[var(--text-primary)]">{zh(resolvedStudio.name)}</strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setStudioMainOnly((v) => !v)}
              className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                studioMainOnly ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
              }`}
              title={studioMainOnly ? t.discover.studioMainOnly : t.discover.studioAllAnime}
            >
              {t.discover.studioMainOnly}
            </button>
            <button
              type="button"
              onClick={() => navigate(`/person/${resolvedStudio.id}`)}
              className="kiroku-pill px-2.5 py-1 text-[11px] font-medium text-[var(--accent-sage)] cursor-pointer"
            >
              {t.discover.studioViewPage}
            </button>
            <button
              type="button"
              onClick={() => {
                setPlainTextKw(debouncedKw || resolvedStudio.name);
                setStudioTarget(null);
                setResolvedStudio(null);
                if (searchParams.has('studio') || searchParams.has('studioId')) {
                  const next = new URLSearchParams(searchParams);
                  next.delete('studio');
                  next.delete('studioId');
                  if (!next.has('q')) next.set('q', debouncedKw || resolvedStudio.name);
                  setSearchParams(next, { replace: true });
                }
              }}
              className="kiroku-pill px-2.5 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {t.discover.studioPlainText}
            </button>
          </div>
        </div>
      )}

      {/* Non-works Result Count & Studio Quick Filter Helper */}
      {mode !== 'works' && (!loading && !error && (total > 0 || (mode === 'studios' && Boolean(debouncedKw)))) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
          {mode === 'studios' && debouncedKw ? (
            <div className="flex items-center gap-2">
              <span>{t.discover.studioQuickTip}</span>
              <button
                type="button"
                onClick={() => {
                  setMode('works');
                  setPage(1);
                  setCustomTag(debouncedKw);
                  setKeyword('');
                  setDebouncedKw('');
                }}
                className="kiroku-pill-active px-2.5 py-1 text-[12px] cursor-pointer"
              >
                {t.discover.filterByTag}: {debouncedKw}
              </button>
            </div>
          ) : (
            <span />
          )}
          {total > 0 && (
            <span className="tabular-nums">
              {fmt(t.discover.browseCount, { n: total.toLocaleString() })}
            </span>
          )}
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="kiroku-card p-5 flex items-center justify-between gap-4 border-[var(--tint-dropped-fg)]/30">
          <div className="text-[13px] text-[var(--tint-dropped-fg)]">{error}</div>
          <button
            type="button"
            onClick={runSearch}
            className="kiroku-pill px-3.5 py-1.5 text-[12px] font-medium cursor-pointer shrink-0"
          >
            {t.retry}
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="kiroku-card p-3.5 flex gap-3.5 animate-pulse">
              <div className="w-[84px] aspect-[2/3] rounded-2xl bg-[var(--surface-pill)] shrink-0" />
              <div className="flex-1 space-y-2.5 py-1">
                <div className="h-3 w-24 rounded bg-[var(--surface-pill)]" />
                <div className="h-4 w-3/4 rounded bg-[var(--surface-pill)]" />
                <div className="h-3 w-1/2 rounded bg-[var(--surface-pill)]" />
                <div className="h-3 w-full rounded bg-[var(--surface-pill)]" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Results: Works */}
      {!loading && !error && mode === 'works' && (
        subjects.length === 0 ? (
          <div className="kiroku-card py-14 text-center text-[var(--text-muted)] text-[14px]">
            {t.noResults}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {displayedSubjects.map((subj) => {
              const titles = displayTitle(subj.name_cn, subj.name, locale);
              const saved = savedIds.get(subj.id);
              const score = subj.rating?.score ?? subj.score;
              const votes = subj.rating?.total;
              const collectVal =
                prefs.collectSortMode === 'total'
                  ? getTotalCollections(subj.collection)
                  : subj.collection?.collect || 0;
              return (
                <div
                  key={subj.id}
                  onClick={() => navigate(`/subject/${subj.id}`)}
                  className="kiroku-card p-3.5 flex gap-3.5 cursor-pointer hover:border-[var(--border-strong)] transition group"
                >
                  <div className="w-[84px] sm:w-[92px] shrink-0">
                    <PosterImage
                      src={subj.images?.large || subj.images?.common || subj.images?.medium || subj.image}
                      alt={titles.primary}
                    />
                  </div>
                  <div className="flex-1 min-w-0 flex flex-col">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="text-[11px] font-medium text-[var(--accent-sage)]">
                          {typeLabelOf(subj.type)}
                        </span>
                        {score && score > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[11px] tabular-nums text-[var(--accent-cyan)] font-medium">
                            <Star className="w-3 h-3 fill-current" />
                            {score.toFixed(1)}
                            {votes ? <span className="text-[var(--text-muted)] font-normal">({votes})</span> : null}
                          </span>
                        )}
                        {sortMode === 'collect' && collectVal > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[var(--surface-pill)] text-[10px] tabular-nums text-[var(--text-secondary)]">
                            {collectVal.toLocaleString()} {t.discover.collectUnit}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setQuickAddSubject(subj);
                        }}
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition ${
                          saved
                            ? 'bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] border border-[var(--accent-sage-border)]'
                            : 'bg-[var(--surface-pill)] hover:bg-[var(--accent-sage-soft)] hover:text-[var(--accent-sage)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
                        }`}
                        title={saved ? t.added : t.discover.quickAdd}
                      >
                        {saved ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                      </button>
                    </div>

                    <h3 className="font-semibold text-[15px] leading-snug line-clamp-2 mt-1 group-hover:text-[var(--accent-sage)] transition-colors">
                      {titles.primary}
                    </h3>
                    {titles.secondary && (
                      <div className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">
                        {titles.secondary}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px] text-[var(--text-secondary)]">
                      {subj.platform && (
                        <span className="px-2 py-0.5 rounded-full bg-[var(--surface-pill)]">{tax(subj.platform)}</span>
                      )}
                      {subj.date && <span className="tabular-nums text-[var(--text-muted)]">{subj.date}</span>}
                      {subj.rating?.rank ? (
                        <span className="tabular-nums text-[var(--text-muted)]">#{subj.rating.rank}</span>
                      ) : null}
                    </div>
                    {subj.summary && (
                      <p className="text-[12px] text-[var(--text-secondary)] line-clamp-2 mt-2 leading-relaxed">
                        {zh(subj.summary)}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* Results: Persons / Studios */}
      {!loading && !error && (mode === 'persons' || mode === 'studios') && (
        persons.length === 0 ? (
          <div className="kiroku-card py-14 text-center text-[var(--text-muted)] text-[14px]">
            {t.noResults}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {persons.map((person) => (
              <div
                key={person.id}
                onClick={() => navigate(`/person/${person.id}`)}
                className="kiroku-card p-4 flex gap-3.5 items-center cursor-pointer hover:border-[var(--border-strong)] transition"
              >
                <AvatarImage
                  src={person.images?.medium || person.images?.grid || person.images?.large}
                  alt={person.name}
                  size="w-16 h-16"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-[15px] truncate">{zh(person.name)}</div>
                    {person.stat?.collects ? (
                      <span className="text-[11px] tabular-nums text-[var(--accent-cyan)] shrink-0">
                        {person.stat.collects.toLocaleString()} {t.discover.collectUnit}
                      </span>
                    ) : null}
                  </div>
                  {person.career?.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 mt-1">
                      {person.career.map((c) => (
                        <span key={c} className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]">
                          {c}
                        </span>
                      ))}
                      {mode === 'studios' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/discover?studioId=${person.id}&studio=${encodeURIComponent(person.name)}&type=2`);
                          }}
                          className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--surface-pill)] hover:bg-[var(--accent-sage-soft)] text-[var(--accent-cyan)] hover:text-[var(--accent-sage)] border border-[var(--border-subtle)] cursor-pointer transition ml-auto"
                        >
                          {t.discover.studioWorksBtn}
                        </button>
                      )}
                    </div>
                  )}
                  {person.summary && (
                    <p className="text-[12px] text-[var(--text-muted)] line-clamp-2 mt-1.5">
                      {zh(person.summary)}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {/* Results: Characters */}
      {!loading && !error && mode === 'characters' && (
        chars.length === 0 ? (
          <div className="kiroku-card py-14 text-center text-[var(--text-muted)] text-[14px]">
            {t.noResults}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {chars.map((char) => (
              <div
                key={char.id}
                onClick={() => navigate(`/character/${char.id}`)}
                className="kiroku-card p-4 flex gap-3.5 items-center cursor-pointer hover:border-[var(--border-strong)] transition"
              >
                <AvatarImage
                  src={char.images?.medium || char.images?.grid || char.images?.large}
                  alt={char.name}
                  size="w-16 h-16"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-[15px] truncate">{zh(char.name)}</div>
                    {char.stat?.collects ? (
                      <span className="text-[11px] tabular-nums text-[var(--accent-cyan)] shrink-0">
                        {char.stat.collects.toLocaleString()} {t.discover.collectUnit}
                      </span>
                    ) : null}
                  </div>
                  {char.summary && (
                    <p className="text-[12px] text-[var(--text-muted)] line-clamp-2 mt-1">
                      {zh(char.summary)}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {/* Result Count & Pagination Controls */}
      {!loading && !error && total > 0 && (
        <nav
          aria-label="Pagination"
          className="pt-2 pb-1 flex flex-wrap items-center justify-center gap-1.5"
        >
          {totalPages > 1 && (
            <>
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => goToPage(page - 1)}
                className="kiroku-pill h-9 px-3 text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-default text-[var(--text-secondary)]"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                {t.discover.prevPage}
              </button>

              {pageNumbers.map((pn, idx) =>
                pn === 'ellipsis' ? (
                  <span key={`el-${idx}`} className="px-1.5 text-[12px] text-[var(--text-muted)]">
                    …
                  </span>
                ) : (
                  <button
                    key={pn}
                    type="button"
                    onClick={() => goToPage(pn)}
                    className={`min-w-[36px] h-9 px-2.5 text-[12px] font-medium tabular-nums cursor-pointer ${
                      pn === page
                        ? 'kiroku-pill-active font-semibold'
                        : 'kiroku-pill text-[var(--text-secondary)]'
                    }`}
                  >
                    {pn}
                  </button>
                ),
              )}

              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => goToPage(page + 1)}
                className="kiroku-pill h-9 px-3 text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-default text-[var(--text-secondary)]"
              >
                {t.discover.nextPage}
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <span className="w-full text-center text-[11px] text-[var(--text-muted)] tabular-nums mt-1">
            {fmt(t.discover.browseCount, { n: total.toLocaleString() })}
            {totalPages > 1 ? ` · ${fmt(t.discover.pageInfo, { page, totalPages })}` : ''}
          </span>
        </nav>
      )}

      {/* Filter Sheet */}
      <Sheet open={filterOpen} onClose={() => setFilterOpen(false)} title={t.discover.filterTitle}>
        <div className="space-y-5">
          <div>
            <div className="text-[12px] text-[var(--text-muted)] mb-2">{t.discover.filterGenres}</div>
            <div className="flex flex-wrap gap-1.5">
              {filterGenrePool.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => toggleGenre(g)}
                  className={`px-3 py-1.5 text-[12px] cursor-pointer ${
                    selectedGenres.includes(g) ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                  }`}
                >
                  {tax(g)}
                </button>
              ))}
            </div>
          </div>

          {filterSourcePool.length > 0 && (
            <div>
              <div className="text-[12px] text-[var(--text-muted)] mb-2">{t.discover.filterSource}</div>
              <div className="flex flex-wrap gap-1.5">
                {filterSourcePool.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => toggleTagInList(setSelectedSources, s)}
                    className={`px-3 py-1.5 text-[12px] cursor-pointer ${
                      selectedSources.includes(s) ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                    }`}
                  >
                    {tax(s)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="text-[12px] text-[var(--text-muted)] mb-2">{t.discover.filterAudience}</div>
            <div className="flex flex-wrap gap-1.5">
              {filterAudiencePool.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleTagInList(setSelectedAudiences, a)}
                  className={`px-3 py-1.5 text-[12px] cursor-pointer ${
                    selectedAudiences.includes(a) ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                  }`}
                >
                  {tax(a)}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-[12px] text-[var(--text-muted)]">{t.discover.filterYear}</span>
              <input
                type="number"
                placeholder="2024"
                value={yearFilter}
                onChange={(e) => {
                  setYearFilter(e.target.value);
                  setSeasonOnly(false);
                }}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px] tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-[var(--text-muted)]">{t.discover.filterMinRating}</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="10"
                placeholder="7.5"
                value={minRating}
                onChange={(e) => setMinRating(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px] tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-[var(--text-muted)]">{t.discover.filterMinVotes}</span>
              <input
                type="number"
                placeholder="100"
                value={minVotes}
                onChange={(e) => setMinVotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px] tabular-nums"
              />
            </label>
          </div>

          <label className="flex items-center justify-between py-1 cursor-pointer">
            <span className="text-[13px] text-[var(--text-secondary)]">{t.discover.filterNsfw}</span>
            <input
              type="checkbox"
              checked={prefs.showNsfw}
              onChange={(e) => updatePrefs({ showNsfw: e.target.checked })}
              className="w-4 h-4 accent-[var(--accent-sage)]"
            />
          </label>

          <div className="flex gap-2.5 pt-2">
            <button
              type="button"
              onClick={clearFilters}
              className="kiroku-pill px-5 h-11 text-[13px] font-medium cursor-pointer"
            >
              {t.reset}
            </button>
            <button
              type="button"
              onClick={() => setFilterOpen(false)}
              className="flex-1 h-11 rounded-full bg-[var(--accent-sage)] text-[#081008] font-semibold text-[14px] cursor-pointer"
            >
              {t.apply}
            </button>
          </div>
        </div>
      </Sheet>

      {/* Quick Add Sheet */}
      <QuickAddSheet
        open={Boolean(quickAddSubject)}
        onClose={() => setQuickAddSubject(null)}
        subject={quickAddSubject}
        existingItem={quickAddSubject ? savedIds.get(quickAddSubject.id) || null : null}
        onSaved={refreshSavedIds}
        onDeleted={refreshSavedIds}
      />
    </div>
  );
}
