import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Check,
  Compass,
  Dices,
  Grid2x2,
  Layers,
  LayoutGrid,
  List,
  Plus,
  RotateCcw,
  Search,
  Star,
  Table2,
  Undo2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { db, logSession, upsertLibraryItem } from '../db';
import { displayTitle } from '../lib/opencc';
import { todayIso } from '../lib/utils';
import type { ItemStatus, LibraryItem, LibraryViewMode, MediaType } from '../types';
import { STATUS_ORDER } from '../types';
import { PosterImage } from '../components/PosterCard';
import { Sheet } from '../components/ui/Sheet';
import { QuickAddSheet } from '../components/QuickAddSheet';
import { SpinWheelModal } from '../components/SpinWheelModal';

type SortKey = 'updated' | 'myScore' | 'bgmScore' | 'delta' | 'title' | 'year';
type LibraryScope = 'anime' | 'novel' | 'manga' | 'galgame' | 'all';

function matchesLibraryScope(item: LibraryItem, scope: LibraryScope): boolean {
  if (scope === 'all') return true;
  if (scope === 'anime') return item.mediaType === 'anime';
  if (scope === 'galgame') {
    return (
      item.mediaType === 'game' ||
      item.format === 'Galgame' ||
      item.audience.includes('Galgame')
    );
  }
  if (item.mediaType !== 'book') return false;
  if (scope === 'novel') {
    if (item.format === '漫画') return false;
    return (
      item.format === '小说' ||
      item.subFormat === '轻小说' ||
      item.genres.includes('轻小说') ||
      item.genres.includes('小说') ||
      item.rawTags.some((tg) => /轻小说|輕小說|小说|小說|novel/i.test(tg)) ||
      /轻小说|輕小說|小说|小說/i.test(item.platform || '')
    );
  }
  // scope === 'manga'
  if (item.format === '小说' || item.subFormat === '轻小说') return false;
  return (
    item.format === '漫画' ||
    item.genres.includes('漫画') ||
    item.rawTags.some((tg) => /漫画|漫畫|manga/i.test(tg)) ||
    /漫画|漫畫/i.test(item.platform || '')
  );
}

function scopeToMediaType(scope: LibraryScope): MediaType | 'all' {
  if (scope === 'anime') return 'anime';
  if (scope === 'novel' || scope === 'manga') return 'book';
  if (scope === 'galgame') return 'game';
  return 'all';
}

export function LibraryPage() {
  const { t, locale, prefs, updatePrefs, zh, tax, fmt, statusLabel } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [items, setItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<LibraryScope>('anime');
  const [statusFilter, setStatusFilter] = useState<ItemStatus | 'all'>('all');
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('updated');
  const [groupFranchise, setGroupFranchise] = useState(false);
  const [lengthFilter, setLengthFilter] = useState<'any' | 'short' | 'mid' | 'long'>('any');
  const [healthFilter, setHealthFilter] = useState<string>(searchParams.get('health') || '');

  const [editingItem, setEditingItem] = useState<LibraryItem | null>(null);
  const [sessionItem, setSessionItem] = useState<LibraryItem | null>(null);
  const [sessionAmount, setSessionAmount] = useState('1');
  const [sessionDate, setSessionDate] = useState(todayIso());
  const [sessionNote, setSessionNote] = useState('');
  const [sessionRewatch, setSessionRewatch] = useState(false);
  const [spinOpen, setSpinOpen] = useState(false);
  const [undoStack, setUndoStack] = useState<{ item: LibraryItem; label: string } | null>(null);

  const loadItems = useCallback(async () => {
    const all = await db.items.toArray();
    setItems(all);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadItems();
  }, [loadItems]);

  useEffect(() => {
    const h = searchParams.get('health');
    if (h) setHealthFilter(h);
  }, [searchParams]);

  const filtered = useMemo(() => {
    let list = items.filter((item) => {
      if (!matchesLibraryScope(item, scope)) return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (healthFilter === 'missingRating' && item.rating) return false;
      if (healthFilter === 'missingDates' && (item.startDate || item.completionDate)) return false;
      if (healthFilter === 'missingGenres' && item.genres.length > 0) return false;
      if (healthFilter === 'missingCover' && item.imageUrl) return false;

      if (statusFilter === 'plan' && lengthFilter !== 'any') {
        const len =
          item.mediaType === 'anime'
            ? item.totalEpisodes || 0
            : item.mediaType === 'book'
              ? item.totalVolumes || 0
              : item.playtimeHours || 0;
        if (lengthFilter === 'short' && (len === 0 || len > (item.mediaType === 'game' ? 10 : 12))) return false;
        if (lengthFilter === 'mid' && (len <= (item.mediaType === 'game' ? 10 : 12) || len > (item.mediaType === 'game' ? 30 : 26))) return false;
        if (lengthFilter === 'long' && len <= (item.mediaType === 'game' ? 30 : 26)) return false;
      }

      if (query.trim()) {
        const q = query.trim().toLowerCase();
        const hay = `${item.title} ${item.altTitle} ${item.studioOrDev || ''} ${item.authorOrIllustrator || ''} ${item.rawTags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (sortBy) {
        case 'myScore': return (b.rating ?? -1) - (a.rating ?? -1);
        case 'bgmScore': return (b.bangumiScore ?? -1) - (a.bangumiScore ?? -1);
        case 'delta': {
          const da = a.rating && a.bangumiScore ? Math.abs(a.rating - a.bangumiScore) : -1;
          const dbv = b.rating && b.bangumiScore ? Math.abs(b.rating - b.bangumiScore) : -1;
          return dbv - da;
        }
        case 'title': return a.title.localeCompare(b.title);
        case 'year': return (b.releaseYear ?? 0) - (a.releaseYear ?? 0);
        default: return b.updatedAt.localeCompare(a.updatedAt);
      }
    });
    return list;
  }, [items, scope, statusFilter, healthFilter, lengthFilter, query, sortBy]);

  const planItems = useMemo(
    () => items.filter((i) => i.status === 'plan' && matchesLibraryScope(i, scope)),
    [items, scope],
  );

  // Quick increment progress (+1 Ep / +1 Vol / +1 Ch / +1 hr)
  const quickIncrement = async (item: LibraryItem, mode: 'ep' | 'vol' | 'ch' | 'hr', amount = 1) => {
    const prevSnapshot = { ...item };
    const patch: Partial<LibraryItem> = { id: item.id };
    let sessionPayload: Parameters<typeof logSession>[0] = {
      itemId: item.id,
      date: todayIso(),
      isRewatchOrReplay: false,
    };

    if (mode === 'ep') {
      const curr = item.watchedEpisodes || 0;
      const next = item.totalEpisodes ? Math.min(item.totalEpisodes, curr + amount) : curr + amount;
      patch.watchedEpisodes = next;
      if (item.status === 'plan') {
        patch.status = 'watching';
        patch.startDate = item.startDate || todayIso();
      }
      if (item.totalEpisodes && next >= item.totalEpisodes) {
        patch.status = 'completed';
        patch.completionDate = item.completionDate || todayIso();
      }
      sessionPayload = { ...sessionPayload, episodesWatched: amount, episodeFrom: curr + 1, episodeTo: next };
    } else if (mode === 'vol') {
      const curr = item.readVolumes || 0;
      const next = item.totalVolumes ? Math.min(item.totalVolumes, curr + amount) : curr + amount;
      patch.readVolumes = next;
      if (item.status === 'plan') {
        patch.status = 'watching';
        patch.startDate = item.startDate || todayIso();
      }
      if (item.totalVolumes && next >= item.totalVolumes) {
        patch.status = 'completed';
        patch.completionDate = item.completionDate || todayIso();
      }
      sessionPayload = { ...sessionPayload, volumesRead: amount, volumeFrom: curr + 1, volumeTo: next };
    } else if (mode === 'ch') {
      const curr = item.readChapters || 0;
      const next = item.totalChapters ? Math.min(item.totalChapters, curr + amount) : curr + amount;
      patch.readChapters = next;
      if (item.status === 'plan') {
        patch.status = 'watching';
        patch.startDate = item.startDate || todayIso();
      }
      sessionPayload = { ...sessionPayload, chaptersRead: amount, chapterFrom: curr + 1, chapterTo: next };
    } else {
      const curr = item.playtimeHours || 0;
      const next = Math.round((curr + amount) * 10) / 10;
      patch.playtimeHours = next;
      if (item.status === 'plan') {
        patch.status = 'watching';
        patch.startDate = item.startDate || todayIso();
      }
      sessionPayload = { ...sessionPayload, hoursLogged: amount };
    }

    await upsertLibraryItem(patch);
    await logSession(sessionPayload);
    setUndoStack({ item: prevSnapshot, label: t.library.logSaved });
    loadItems();
  };

  const handleUndo = async () => {
    if (!undoStack) return;
    await upsertLibraryItem(undoStack.item);
    setUndoStack(null);
    loadItems();
  };

  const handleMarkComplete = async (item: LibraryItem) => {
    const prevSnapshot = { ...item };
    const patch: Partial<LibraryItem> = {
      id: item.id,
      status: 'completed',
      completionDate: item.completionDate || todayIso(),
    };
    if (item.mediaType === 'anime' && item.totalEpisodes) patch.watchedEpisodes = item.totalEpisodes;
    if (item.mediaType === 'book' && item.totalVolumes) patch.readVolumes = item.totalVolumes;
    await upsertLibraryItem(patch);
    setUndoStack({ item: prevSnapshot, label: statusLabel('completed', item.mediaType) });
    loadItems();
  };

  const handleSaveSession = async () => {
    if (!sessionItem) return;
    const amt = Math.max(0.5, Number(sessionAmount) || 1);
    if (sessionItem.mediaType === 'anime') {
      await quickIncrement(sessionItem, 'ep', Math.round(amt));
    } else if (sessionItem.mediaType === 'book') {
      await quickIncrement(sessionItem, 'vol', Math.round(amt));
    } else {
      await quickIncrement(sessionItem, 'hr', amt);
    }
    if (sessionNote.trim() || sessionRewatch || sessionDate !== todayIso()) {
      await logSession({
        itemId: sessionItem.id,
        date: sessionDate,
        hoursLogged: sessionItem.mediaType === 'game' ? amt : undefined,
        episodesWatched: sessionItem.mediaType === 'anime' ? Math.round(amt) : undefined,
        volumesRead: sessionItem.mediaType === 'book' ? Math.round(amt) : undefined,
        isRewatchOrReplay: sessionRewatch,
        note: sessionNote.trim() || undefined,
      });
    }
    setSessionItem(null);
    setSessionNote('');
    setSessionRewatch(false);
    setSessionAmount('1');
  };

  const openDetail = (item: LibraryItem) => {
    navigate(item.bangumiId ? `/subject/${item.bangumiId}` : `/item/${item.id}`);
  };

  const statusColorClass: Record<ItemStatus, string> = {
    completed: 'bg-[var(--tint-completed-bg)] text-[var(--tint-completed-fg)]',
    watching: 'bg-[var(--tint-active-bg)] text-[var(--tint-active-fg)]',
    plan: 'bg-[var(--tint-plan-bg)] text-[var(--tint-plan-fg)]',
    on_hold: 'bg-[var(--tint-hold-bg)] text-[var(--tint-hold-fg)]',
    dropped: 'bg-[var(--tint-dropped-bg)] text-[var(--tint-dropped-fg)]',
  };

  const progressText = (item: LibraryItem) => {
    if (item.mediaType === 'anime') {
      if (item.format === '剧场版') return tax('剧场版');
      return `${item.watchedEpisodes || 0}${item.totalEpisodes ? ` / ${item.totalEpisodes}` : ''} ${t.library.epsLabel}`;
    }
    if (item.mediaType === 'book') {
      const parts: string[] = [];
      if (item.readVolumes || item.totalVolumes) {
        parts.push(`${item.readVolumes || 0}${item.totalVolumes ? `/${item.totalVolumes}` : ''}${t.library.volsLabel}`);
      }
      if (item.readChapters || item.totalChapters) {
        parts.push(`${item.readChapters || 0}${item.totalChapters ? `/${item.totalChapters}` : ''}${t.library.chsLabel}`);
      }
      return parts.join(' · ') || tax(item.format);
    }
    return `${item.playtimeHours || 0} ${t.library.hrsLabel}${item.totalRoutes ? ` · ${item.routesCleared || 0}/${item.totalRoutes}` : ''}`;
  };

  const progressPct = (item: LibraryItem): number => {
    if (item.status === 'completed') return 100;
    if (item.mediaType === 'anime' && item.totalEpisodes) {
      return Math.min(100, Math.round(((item.watchedEpisodes || 0) / item.totalEpisodes) * 100));
    }
    if (item.mediaType === 'book' && item.totalVolumes) {
      return Math.min(100, Math.round(((item.readVolumes || 0) / item.totalVolumes) * 100));
    }
    if (item.mediaType === 'game' && item.totalRoutes) {
      return Math.min(100, Math.round(((item.routesCleared || 0) / item.totalRoutes) * 100));
    }
    return 0;
  };

  // Optional franchise grouping by stripped title prefix
  const groupedItems = useMemo(() => {
    if (!groupFranchise) return null;
    const map = new Map<string, LibraryItem[]>();
    for (const item of filtered) {
      const baseKey =
        item.franchiseName ||
        item.title
          .replace(/\s*(第[二三四五六七八九十\d]+[季期部]|Season\s*\d+|S\d+|劇場版|剧场版|OVA|Special).*$/i, '')
          .trim();
      const arr = map.get(baseKey) || [];
      arr.push(item);
      map.set(baseKey, arr);
    }
    return Array.from(map.entries());
  }, [filtered, groupFranchise]);

  const viewOptions: Array<{ id: LibraryViewMode; icon: typeof Grid2x2; label: string }> = [
    { id: 'grid', icon: Grid2x2, label: t.library.viewGrid },
    { id: 'wall', icon: LayoutGrid, label: t.library.viewWall },
    { id: 'list', icon: List, label: t.library.viewList },
    { id: 'compact', icon: Table2, label: t.library.viewCompact },
  ];

  const renderCardActions = (item: LibraryItem) => {
    if (item.status === 'completed') {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSessionItem(item);
            setSessionRewatch(true);
            setSessionDate(todayIso());
          }}
          className="kiroku-pill px-2.5 py-1 text-[11px] inline-flex items-center gap-1 text-[var(--text-secondary)] cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          {t.library.rewatch}
        </button>
      );
    }
    return (
      <div className="flex items-center gap-1.5 flex-wrap">
        {item.mediaType === 'anime' && item.format !== '剧场版' && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              quickIncrement(item, 'ep', 1);
            }}
            className="kiroku-pill-active px-2.5 py-1 text-[11px] font-medium cursor-pointer"
          >
            {t.library.plusEp}
          </button>
        )}
        {item.mediaType === 'book' && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                quickIncrement(item, 'vol', 1);
              }}
              className="kiroku-pill-active px-2.5 py-1 text-[11px] font-medium cursor-pointer"
            >
              {t.library.plusVol}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                quickIncrement(item, 'ch', 1);
              }}
              className="kiroku-pill px-2.5 py-1 text-[11px] cursor-pointer"
            >
              {t.library.plusCh}
            </button>
          </>
        )}
        {item.mediaType === 'game' && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              quickIncrement(item, 'hr', 1);
            }}
            className="kiroku-pill-active px-2.5 py-1 text-[11px] font-medium cursor-pointer"
          >
            {t.library.plusHr}
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleMarkComplete(item);
          }}
          className="kiroku-pill w-7 h-7 flex items-center justify-center text-[var(--accent-sage)] cursor-pointer"
          title={t.library.markComplete}
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSessionItem(item);
            setSessionDate(todayIso());
            setSessionRewatch(false);
          }}
          className="kiroku-pill w-7 h-7 flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
          title={t.library.customSession}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  };

  return (
    <div className="max-w-6xl mx-auto px-4 md:px-6 pt-4 md:pt-7 space-y-4">
      {/* Header */}
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-[24px] md:text-[28px] font-bold tracking-tight">{t.library.title}</h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-0.5 tabular-nums">
            {fmt(t.library.itemsCount, { n: filtered.length })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {planItems.length > 0 && (
            <button
              type="button"
              onClick={() => setSpinOpen(true)}
              className="kiroku-pill-active px-3.5 py-2 text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Dices className="w-4 h-4" />
              <span className="hidden sm:inline">{t.library.spinWheel}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/discover')}
            className="kiroku-pill px-3.5 py-2 text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Compass className="w-4 h-4 text-[var(--accent-sage)]" />
            <span className="hidden sm:inline">{t.nav.discover}</span>
          </button>
        </div>
      </div>

      {/* Scope Pills */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar">
        {([
          { id: 'anime', label: t.media.anime },
          { id: 'novel', label: t.media.novel },
          { id: 'manga', label: t.media.manga },
          { id: 'galgame', label: 'Galgame' },
          { id: 'all', label: t.media.all },
        ] as const).map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setScope(opt.id)}
            className={`px-3.5 py-1.5 text-[13px] font-medium shrink-0 cursor-pointer ${
              scope === opt.id ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Status Pills */}
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`px-3 py-1.5 text-[12px] font-medium shrink-0 cursor-pointer ${
            statusFilter === 'all' ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
          }`}
        >
          {t.status.all} ({items.filter((i) => matchesLibraryScope(i, scope)).length})
        </button>
        {STATUS_ORDER.map((st) => {
          const cnt = items.filter((i) => matchesLibraryScope(i, scope) && i.status === st).length;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-[12px] font-medium shrink-0 cursor-pointer tabular-nums ${
                statusFilter === st ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
              }`}
            >
              {statusLabel(st, scopeToMediaType(scope))} ({cnt})
            </button>
          );
        })}
      </div>

      {/* Health filter pill if jumped from Stats */}
      {healthFilter && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setHealthFilter('')}
            className="kiroku-pill-active px-3 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
          >
            {healthFilter}
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Search, Sort, View Switcher, Group Toggle */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[200px] flex items-center gap-2 h-10 px-3.5 rounded-full bg-[var(--surface-card)] border border-[var(--border-subtle)]">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.library.searchPlaceholder}
            className="flex-1 min-w-0 bg-transparent outline-none text-[13px]"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} className="cursor-pointer text-[var(--text-muted)]">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortKey)}
          className="h-10 px-3.5 flex items-center leading-10 rounded-full bg-[var(--surface-card)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-secondary)] cursor-pointer outline-none"
        >
          <option value="updated">{t.library.sortRecent}</option>
          <option value="myScore">{t.library.sortMyScore}</option>
          <option value="bgmScore">{t.library.sortBgmScore}</option>
          <option value="delta">{t.library.sortDelta}</option>
          <option value="title">{t.library.sortTitle}</option>
          <option value="year">{t.library.sortYear}</option>
        </select>

        {statusFilter === 'plan' && (
          <select
            value={lengthFilter}
            onChange={(e) => setLengthFilter(e.target.value as typeof lengthFilter)}
            className="h-10 px-3 rounded-full bg-[var(--surface-card)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-secondary)] cursor-pointer outline-none"
          >
            <option value="any">{t.library.lengthAny}</option>
            <option value="short">{t.library.lengthShort}</option>
            <option value="mid">{t.library.lengthMid}</option>
            <option value="long">{t.library.lengthLong}</option>
          </select>
        )}

        <button
          type="button"
          onClick={() => setGroupFranchise((v) => !v)}
          className={`h-10 px-3 rounded-full text-[12px] flex items-center gap-1.5 cursor-pointer ${
            groupFranchise ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
          }`}
          title={t.library.groupFranchise}
        >
          <Layers className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{t.library.groupFranchise}</span>
        </button>

        <div className="flex items-center p-1 rounded-full bg-[var(--surface-card)] border border-[var(--border-subtle)]">
          {viewOptions.map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => updatePrefs({ libraryView: id })}
              className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition ${
                prefs.libraryView === id
                  ? 'bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
              title={label}
            >
              <Icon className="w-4 h-4" />
            </button>
          ))}
        </div>
      </div>

      {/* Undo Banner */}
      {undoStack && (
        <div className="flex items-center justify-between px-4 py-2.5 rounded-2xl bg-[var(--surface-card)] border border-[var(--accent-sage-border)] text-[13px]">
          <span>{undoStack.label} · {zh(undoStack.item.title)}</span>
          <button
            type="button"
            onClick={handleUndo}
            className="text-[var(--accent-sage)] font-medium inline-flex items-center gap-1 cursor-pointer hover:underline"
          >
            <Undo2 className="w-3.5 h-3.5" />
            {t.library.undo}
          </button>
        </div>
      )}

      {/* Empty State */}
      {!loading && items.length === 0 && (
        <div className="kiroku-card py-16 px-6 flex flex-col items-center text-center">
          <div className="w-14 h-14 rounded-2xl bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] flex items-center justify-center mb-4">
            <Compass className="w-7 h-7" />
          </div>
          <h2 className="text-[18px] font-semibold">{t.library.emptyTitle}</h2>
          <p className="text-[13px] text-[var(--text-muted)] mt-1.5 max-w-sm">{t.library.emptyDesc}</p>
          <button
            type="button"
            onClick={() => navigate('/discover')}
            className="mt-5 h-11 px-6 rounded-full bg-[var(--accent-sage)] text-[#081008] font-semibold text-[14px] cursor-pointer hover:opacity-95"
          >
            {t.library.goDiscover}
          </button>
        </div>
      )}

      {/* No filter match */}
      {!loading && items.length > 0 && filtered.length === 0 && (
        <div className="kiroku-card py-14 text-center text-[var(--text-muted)] text-[14px]">{t.noResults}</div>
      )}

      {/* Grouped Franchise Mode */}
      {!loading && filtered.length > 0 && groupedItems && (
        <div className="space-y-3">
          {groupedItems.map(([franchise, group]) => (
            <div key={franchise} className="kiroku-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-[15px]">{zh(franchise)}</h3>
                <span className="text-[12px] text-[var(--text-muted)] tabular-nums">{group.length}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
                {group.map((item) => (
                  <div key={item.id} onClick={() => openDetail(item)} className="cursor-pointer group">
                    <PosterImage src={item.imageUrl} alt={item.title} rounded="rounded-2xl" />
                    <div className="text-[12px] font-medium line-clamp-1 mt-1.5 group-hover:text-[var(--accent-sage)]">
                      {displayTitle(item.title, item.altTitle, locale).primary}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      {statusLabel(item.status, item.mediaType)} · {progressText(item)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* View 1: 2:3 Poster Grid */}
      {!loading && filtered.length > 0 && !groupedItems && prefs.libraryView === 'grid' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
          {filtered.map((item) => {
            const titles = displayTitle(item.title, item.altTitle, locale);
            const pct = progressPct(item);
            return (
              <div
                key={item.id}
                onClick={() => openDetail(item)}
                className="kiroku-card p-2.5 flex flex-col cursor-pointer hover:border-[var(--border-strong)] transition group"
              >
                <div className="relative">
                  <PosterImage src={item.imageUrl} alt={titles.primary} rounded="rounded-2xl" />
                  <span
                    className={`absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold backdrop-blur-md ${statusColorClass[item.status]}`}
                  >
                    {statusLabel(item.status, item.mediaType)}
                  </span>
                  {item.rating ? (
                    <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-semibold tabular-nums bg-black/65 text-[var(--accent-sage)] backdrop-blur-md inline-flex items-center gap-0.5">
                      <Star className="w-2.5 h-2.5 fill-current" />
                      {item.rating.toFixed(1)}
                    </span>
                  ) : null}
                </div>
                <h3 className="font-semibold text-[13px] leading-snug line-clamp-2 mt-2.5 group-hover:text-[var(--accent-sage)] transition-colors">
                  {titles.primary}
                </h3>
                <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5">{progressText(item)}</div>
                {pct > 0 && pct < 100 && (
                  <div className="h-1 rounded-full bg-[var(--surface-pill)] overflow-hidden mt-1.5">
                    <div className="h-full bg-[var(--accent-sage)] rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                )}
                <div className="mt-auto pt-2.5">{renderCardActions(item)}</div>
              </div>
            );
          })}
        </div>
      )}

      {/* View 2: Photo Wall */}
      {!loading && filtered.length > 0 && !groupedItems && prefs.libraryView === 'wall' && (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => openDetail(item)}
              className="relative group cursor-pointer overflow-hidden rounded-2xl"
              title={displayTitle(item.title, item.altTitle, locale).primary}
            >
              <PosterImage src={item.imageUrl} alt={item.title} rounded="rounded-2xl" />
              <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/85 via-black/40 to-transparent opacity-0 group-hover:opacity-100 transition">
                <div className="text-[11px] text-white font-medium line-clamp-2 text-left">
                  {displayTitle(item.title, item.altTitle, locale).primary}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* View 3: Compact List */}
      {!loading && filtered.length > 0 && !groupedItems && prefs.libraryView === 'list' && (
        <div className="space-y-2.5">
          {filtered.map((item) => {
            const titles = displayTitle(item.title, item.altTitle, locale);
            return (
              <div
                key={item.id}
                onClick={() => openDetail(item)}
                className="kiroku-card p-3 flex gap-3.5 items-center cursor-pointer hover:border-[var(--border-strong)] transition"
              >
                <div className="w-12 shrink-0">
                  <PosterImage src={item.imageUrl} alt={titles.primary} rounded="rounded-xl" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${statusColorClass[item.status]}`}>
                      {statusLabel(item.status, item.mediaType)}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)] tabular-nums">{progressText(item)}</span>
                  </div>
                  <div className="font-semibold text-[14px] truncate mt-0.5">{titles.primary}</div>
                  {item.rating ? (
                    <div className="text-[11px] text-[var(--accent-sage)] tabular-nums">
                      ★ {item.rating.toFixed(1)}
                      {item.bangumiScore ? <span className="text-[var(--text-muted)] ml-1.5">BGM {item.bangumiScore.toFixed(1)}</span> : null}
                    </div>
                  ) : null}
                </div>
                <div className="shrink-0 hidden sm:block">{renderCardActions(item)}</div>
              </div>
            );
          })}
        </div>
      )}

      {/* View 4: Compact Table */}
      {!loading && filtered.length > 0 && !groupedItems && prefs.libraryView === 'compact' && (
        <div className="kiroku-card overflow-x-auto">
          <table className="w-full text-[13px] min-w-[600px]">
            <thead className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-[11px]">
              <tr>
                <th className="text-left py-3 px-4 font-medium">{t.library.sortTitle}</th>
                <th className="text-left py-3 px-3 font-medium">{t.media.all}</th>
                <th className="text-left py-3 px-3 font-medium">{t.status.all}</th>
                <th className="text-left py-3 px-3 font-medium">Progress</th>
                <th className="text-right py-3 px-3 font-medium">{t.detail.myScore}</th>
                <th className="text-right py-3 px-4 font-medium">BGM</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filtered.map((item) => (
                <tr
                  key={item.id}
                  onClick={() => openDetail(item)}
                  className="hover:bg-[var(--surface-pill)] cursor-pointer transition"
                >
                  <td className="py-2.5 px-4 font-medium max-w-[260px] truncate">
                    {displayTitle(item.title, item.altTitle, locale).primary}
                  </td>
                  <td className="py-2.5 px-3 text-[var(--text-secondary)]">{tax(item.format)}</td>
                  <td className="py-2.5 px-3">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${statusColorClass[item.status]}`}>
                      {statusLabel(item.status, item.mediaType)}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-[var(--text-secondary)]">{progressText(item)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-[var(--accent-sage)] font-medium">
                    {item.rating ? item.rating.toFixed(1) : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums text-[var(--accent-cyan)]">
                    {item.bangumiScore ? item.bangumiScore.toFixed(1) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Custom Session Sheet */}
      <Sheet open={Boolean(sessionItem)} onClose={() => setSessionItem(null)} title={t.library.sessionTitle}>
        {sessionItem && (
          <div className="space-y-4">
            <div className="font-semibold text-[15px]">{zh(sessionItem.title)}</div>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-[12px] text-[var(--text-muted)]">{t.library.sessionDate}</span>
                <input
                  type="date"
                  value={sessionDate}
                  onChange={(e) => setSessionDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px] tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[12px] text-[var(--text-muted)]">{t.library.sessionAmount}</span>
                <input
                  type="number"
                  min={0.5}
                  step={sessionItem.mediaType === 'game' ? 0.5 : 1}
                  value={sessionAmount}
                  onChange={(e) => setSessionAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px] tabular-nums"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-[13px] cursor-pointer">
              <input
                type="checkbox"
                checked={sessionRewatch}
                onChange={(e) => setSessionRewatch(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent-sage)]"
              />
              {t.library.sessionRewatch}
            </label>
            <label className="block space-y-1">
              <span className="text-[12px] text-[var(--text-muted)]">{t.library.sessionNote}</span>
              <input
                type="text"
                value={sessionNote}
                onChange={(e) => setSessionNote(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px]"
              />
            </label>
            <button
              type="button"
              onClick={handleSaveSession}
              className="w-full h-11 rounded-full bg-[var(--accent-sage)] text-[#081008] font-semibold text-[14px] cursor-pointer"
            >
              {t.save}
            </button>
          </div>
        )}
      </Sheet>

      {/* Edit Sheet */}
      <QuickAddSheet
        open={Boolean(editingItem)}
        onClose={() => setEditingItem(null)}
        existingItem={editingItem}
        onSaved={loadItems}
        onDeleted={loadItems}
      />

      {/* Spin the Wheel Modal */}
      <SpinWheelModal
        open={spinOpen}
        onClose={() => setSpinOpen(false)}
        planItems={planItems}
        allItems={items}
      />
    </div>
  );
}
