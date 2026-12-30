import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Star, Trash2 } from 'lucide-react';
import { Sheet } from './ui/Sheet';
import { useI18n } from '../i18n';
import { deleteLibraryItem, upsertLibraryItem } from '../db';
import { getSubjectPersons } from '../lib/bangumi';
import type { BgmRelatedPerson, BgmSubject, ItemStatus, LibraryItem, MediaType, SubRatings } from '../types';
import { STATUS_ORDER } from '../types';
import { extractTaxonomy } from '../lib/taxonomy';
import {
  bgmTypeToMediaType,
  getInfoboxFirst,
  getTotalCollections,
  parseDateToYear,
  resolveStudioFromInfobox,
  resolveStudioFromPersons,
  resolveStudioName,
  todayIso,
} from '../lib/utils';
import { PosterImage } from './PosterCard';

interface QuickAddSheetProps {
  open: boolean;
  onClose: () => void;
  subject?: BgmSubject | null;
  persons?: BgmRelatedPerson[];
  existingItem?: LibraryItem | null;
  mainEpisodeCount?: number;
  onSaved?: (item: LibraryItem) => void;
  onDeleted?: () => void;
}

export function subjectToDraftItem(
  subject: BgmSubject,
  mainEpisodeCount?: number,
  persons?: BgmRelatedPerson[],
): Partial<LibraryItem> {
  const mediaType: MediaType = bgmTypeToMediaType(subject.type);
  const tax = extractTaxonomy(subject, mediaType);
  const airDate = subject.date || getInfoboxFirst(subject.infobox, ['放送开始', '发行日期', '发售日', '发售日期']);
  const endDate = getInfoboxFirst(subject.infobox, ['播放结束', '完结日期']);
  const studio =
    mediaType === 'anime'
      ? resolveStudioFromInfobox(subject.infobox) || resolveStudioFromPersons(persons)
      : mediaType === 'game'
        ? getInfoboxFirst(subject.infobox, ['开发', '制作', '发行'])
        : '';
  const author = getInfoboxFirst(subject.infobox, ['作者', '原作', '插图']);
  const publisher = getInfoboxFirst(subject.infobox, ['出版社', '发行', '连载杂志']);
  const totalEps =
    mediaType === 'anime'
      ? (mainEpisodeCount || subject.eps || Number(getInfoboxFirst(subject.infobox, ['话数'])) || subject.total_episodes || undefined)
      : undefined;

  return {
    bangumiId: subject.id,
    mediaType,
    format: tax.format,
    subFormat: tax.subFormat,
    seriesType: tax.seriesType,
    serialStatus: tax.serialStatus,
    title: subject.name_cn || subject.name,
    altTitle: subject.name_cn && subject.name !== subject.name_cn ? subject.name : '',
    genres: tax.genres,
    source: tax.source,
    audience: tax.audience,
    rawTags: tax.rawTags,
    status: 'plan',
    priority: 3,
    totalEpisodes: totalEps,
    watchedEpisodes: 0,
    durationMin: tax.format === '剧场版' ? 100 : 24,
    totalVolumes: subject.volumes || undefined,
    readVolumes: 0,
    readChapters: 0,
    studioOrDev: studio || undefined,
    authorOrIllustrator: author || undefined,
    publisher: publisher || undefined,
    platform: subject.platform || undefined,
    releaseYear: parseDateToYear(airDate),
    airDate: airDate || undefined,
    endDate: endDate || undefined,
    bangumiScore: subject.rating?.score ?? subject.score ?? undefined,
    bangumiRank: subject.rating?.rank ?? subject.rank ?? undefined,
    bangumiVoteCount: subject.rating?.total ?? undefined,
    bangumiCollectCount: subject.collection?.collect ?? undefined,
    bangumiTotalCollections: subject.collection ? getTotalCollections(subject.collection) : undefined,
    imageUrl: subject.images?.large || subject.images?.common || subject.images?.medium || subject.image || '',
    summary: subject.summary || '',
    notes: '',
  };
}

export function QuickAddSheet({ open, onClose, subject, persons, existingItem, mainEpisodeCount, onSaved, onDeleted }: QuickAddSheetProps) {
  const { t, zh, statusLabel, apiConfig } = useI18n();
  const [status, setStatus] = useState<ItemStatus>('plan');
  const [rating, setRating] = useState<number>(0);
  const [showSub, setShowSub] = useState(false);
  const [subRatings, setSubRatings] = useState<SubRatings>({});
  const [watchedEpisodes, setWatchedEpisodes] = useState<string>('0');
  const [totalEpisodes, setTotalEpisodes] = useState<string>('');
  const [readVolumes, setReadVolumes] = useState<string>('0');
  const [totalVolumes, setTotalVolumes] = useState<string>('');
  const [readChapters, setReadChapters] = useState<string>('0');
  const [totalChapters, setTotalChapters] = useState<string>('');
  const [playtimeHours, setPlaytimeHours] = useState<string>('0');
  const [routesCleared, setRoutesCleared] = useState<string>('0');
  const [totalRoutes, setTotalRoutes] = useState<string>('');
  const [priority, setPriority] = useState<number>(3);
  const [startDate, setStartDate] = useState<string>('');
  const [completionDate, setCompletionDate] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [dropReason, setDropReason] = useState<string>('');
  const [subFormat, setSubFormat] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const mediaType: MediaType =
    existingItem?.mediaType ?? (subject ? bgmTypeToMediaType(subject.type) : 'anime');
  const draft = existingItem ?? (subject ? subjectToDraftItem(subject, mainEpisodeCount, persons) : {});

  useEffect(() => {
    if (!open) return;
    const isNew = !existingItem;
    const initialStatus: ItemStatus = existingItem?.status || 'completed';
    const resolvedTotalEps = existingItem?.totalEpisodes ?? draft.totalEpisodes;
    const resolvedTotalVols = existingItem?.totalVolumes ?? draft.totalVolumes;

    setStatus(initialStatus);
    setRating(existingItem?.rating ?? 0);
    setSubRatings(existingItem?.subRatings || {});
    setShowSub(false);
    setWatchedEpisodes(
      String(
        isNew && mediaType === 'anime' && resolvedTotalEps
          ? resolvedTotalEps
          : (existingItem?.watchedEpisodes ?? draft.watchedEpisodes ?? 0),
      ),
    );
    setTotalEpisodes(resolvedTotalEps ? String(resolvedTotalEps) : '');
    setReadVolumes(
      String(
        isNew && mediaType === 'book' && resolvedTotalVols
          ? resolvedTotalVols
          : (existingItem?.readVolumes ?? draft.readVolumes ?? 0),
      ),
    );
    setTotalVolumes(resolvedTotalVols ? String(resolvedTotalVols) : '');
    setReadChapters(String(existingItem?.readChapters ?? 0));
    setTotalChapters(existingItem?.totalChapters ? String(existingItem.totalChapters) : '');
    setPlaytimeHours(String(existingItem?.playtimeHours ?? 0));
    setRoutesCleared(String(existingItem?.routesCleared ?? 0));
    setTotalRoutes(existingItem?.totalRoutes ? String(existingItem.totalRoutes) : '');
    setPriority(existingItem?.priority ?? 3);
    setStartDate(existingItem?.startDate || '');
    setCompletionDate(
      existingItem?.completionDate || (isNew && initialStatus === 'completed' ? todayIso() : ''),
    );
    setNotes(existingItem?.notes || '');
    setDropReason(existingItem?.dropReason || '');
    setSubFormat(existingItem?.subFormat || draft.subFormat || '');
  }, [open, existingItem, subject, mediaType, draft.totalEpisodes, draft.watchedEpisodes, draft.totalVolumes, draft.readVolumes, draft.subFormat]);

  const handleStatusPick = (next: ItemStatus) => {
    setStatus(next);
    if (next === 'watching' && !startDate) setStartDate(todayIso());
    if (next === 'completed') {
      if (!completionDate) setCompletionDate(todayIso());
      if (mediaType === 'anime' && totalEpisodes) setWatchedEpisodes(totalEpisodes);
      if (mediaType === 'book' && totalVolumes) setReadVolumes(totalVolumes);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError('');
    try {
      let resolvedStudio =
        mediaType === 'anime'
          ? resolveStudioName(draft.studioOrDev)
          : draft.studioOrDev;

      if (mediaType === 'anime' && !resolvedStudio) {
        const targetBgmId = existingItem?.bangumiId ?? subject?.id;
        if (targetBgmId) {
          const fallbackPersons = persons?.length
            ? persons
            : await getSubjectPersons(apiConfig, targetBgmId).catch(() => []);
          resolvedStudio = resolveStudioFromPersons(fallbackPersons) || undefined;
        }
      }

      const saved = await upsertLibraryItem({
        ...draft,
        ...(existingItem?.id ? { id: existingItem.id } : {}),
        studioOrDev: resolvedStudio || undefined,
        status,
        rating: rating > 0 ? rating : undefined,
        subRatings: Object.values(subRatings).some((v) => v && v > 0) ? subRatings : undefined,
        watchedEpisodes: mediaType === 'anime' ? Number(watchedEpisodes) || 0 : undefined,
        totalEpisodes: mediaType === 'anime' ? (Number(totalEpisodes) || undefined) : undefined,
        readVolumes: mediaType === 'book' ? Number(readVolumes) || 0 : undefined,
        totalVolumes: mediaType === 'book' ? (Number(totalVolumes) || undefined) : undefined,
        readChapters: mediaType === 'book' ? Number(readChapters) || 0 : undefined,
        totalChapters: mediaType === 'book' ? (Number(totalChapters) || undefined) : undefined,
        playtimeHours: mediaType === 'game' ? Number(playtimeHours) || 0 : undefined,
        routesCleared: mediaType === 'game' ? Number(routesCleared) || 0 : undefined,
        totalRoutes: mediaType === 'game' ? (Number(totalRoutes) || undefined) : undefined,
        priority,
        startDate: startDate || undefined,
        completionDate: completionDate || undefined,
        notes,
        dropReason: status === 'dropped' ? dropReason || undefined : undefined,
        subFormat: subFormat || undefined,
      });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existingItem) return;
    if (!window.confirm(t.library.removeConfirm)) return;
    await deleteLibraryItem(existingItem.id);
    onDeleted?.();
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} title={existingItem ? t.edit : t.detail.addToCollection}>
      <div className="space-y-5">
        {/* Header Preview */}
        <div className="flex gap-3.5 items-center">
          <div className="w-14 shrink-0">
            <PosterImage src={draft.imageUrl} alt={draft.title || ''} rounded="rounded-xl" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-[15px] leading-snug line-clamp-2">{zh(draft.title)}</div>
            {draft.altTitle && <div className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">{draft.altTitle}</div>}
          </div>
        </div>

        {/* Status pills */}
        <div>
          <div className="flex flex-wrap gap-2">
            {STATUS_ORDER.map((s) => {
              const active = status === s;
              const styleMap: Record<ItemStatus, string> = {
                completed: 'bg-[var(--tint-completed-bg)] text-[var(--tint-completed-fg)] border-[var(--tint-completed-fg)]/40',
                watching: 'bg-[var(--tint-active-bg)] text-[var(--tint-active-fg)] border-[var(--tint-active-fg)]/40',
                plan: 'bg-[var(--tint-plan-bg)] text-[var(--tint-plan-fg)] border-[var(--tint-plan-fg)]/40',
                on_hold: 'bg-[var(--tint-hold-bg)] text-[var(--tint-hold-fg)] border-[var(--tint-hold-fg)]/40',
                dropped: 'bg-[var(--tint-dropped-bg)] text-[var(--tint-dropped-fg)] border-[var(--tint-dropped-fg)]/40',
              };
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => handleStatusPick(s)}
                  className={`px-3.5 py-2 rounded-full text-[13px] font-medium border cursor-pointer transition-all min-h-[38px] ${
                    active ? styleMap[s] : 'bg-[var(--surface-pill)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                  }`}
                >
                  {statusLabel(s, mediaType)}
                </button>
              );
            })}
          </div>
        </div>

        {/* 0.5-step rating slider */}
        <div className="p-3.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-[var(--text-secondary)] flex items-center gap-1.5">
              <Star className="w-4 h-4 text-[var(--accent-sage)]" />
              {t.detail.myScore}
            </span>
            <span className="tabular-nums font-semibold text-[16px] text-[var(--accent-sage)]">
              {rating > 0 ? rating.toFixed(1) : '—'}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={10}
            step={0.5}
            value={rating}
            onChange={(e) => setRating(Number(e.target.value))}
            className="w-full accent-[var(--accent-sage)] cursor-pointer"
          />
          <button
            type="button"
            onClick={() => setShowSub((v) => !v)}
            className="flex items-center gap-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {showSub ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {t.library.subRatings}
          </button>
          {showSub && (
            <div className="grid grid-cols-2 gap-3 pt-1">
              {(['story', 'art', 'music', 'enjoyment'] as const).map((key) => (
                <div key={key} className="space-y-1">
                  <div className="flex justify-between text-[12px]">
                    <span className="text-[var(--text-secondary)]">{t.library[key]}</span>
                    <span className="tabular-nums">{subRatings[key] ? subRatings[key]?.toFixed(1) : '—'}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={0.5}
                    value={subRatings[key] || 0}
                    onChange={(e) => setSubRatings((p) => ({ ...p, [key]: Number(e.target.value) || undefined }))}
                    className="w-full accent-[var(--accent-sage)]"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Progress Inputs by Media Type */}
        <div className="grid grid-cols-2 gap-3">
          {mediaType === 'anime' && (
            <>
              <label className="space-y-1">
                <span className="text-[12px] text-[var(--text-muted)]">{t.library.epsLabel}</span>
                <input
                  type="number"
                  min={0}
                  value={watchedEpisodes}
                  onChange={(e) => setWatchedEpisodes(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[14px] tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[12px] text-[var(--text-muted)]">{t.detail.totalEps}</span>
                <input
                  type="number"
                  min={0}
                  value={totalEpisodes}
                  onChange={(e) => setTotalEpisodes(e.target.value)}
                  placeholder="—"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[14px] tabular-nums"
                />
              </label>
            </>
          )}

          {mediaType === 'book' && (
            <>
              <label className="space-y-1">
                <span className="text-[12px] text-[var(--text-muted)]">{t.library.volsLabel}</span>
                <input
                  type="number"
                  min={0}
                  value={readVolumes}
                  onChange={(e) => setReadVolumes(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[14px] tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[12px] text-[var(--text-muted)]">{t.detail.totalVols}</span>
                <input
                  type="number"
                  min={0}
                  value={totalVolumes}
                  onChange={(e) => setTotalVolumes(e.target.value)}
                  placeholder="—"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[14px] tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[12px] text-[var(--text-muted)]">{t.library.chsLabel}</span>
                <input
                  type="number"
                  min={0}
                  value={readChapters}
                  onChange={(e) => setReadChapters(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[14px] tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[12px] text-[var(--text-muted)]">{t.media.lightNovel}</span>
                <select
                  value={subFormat}
                  onChange={(e) => setSubFormat(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[14px]"
                >
                  <option value="">{t.none}</option>
                  <option value="轻小说">{t.media.lightNovel}</option>
                </select>
              </label>
            </>
          )}

          {mediaType === 'game' && (
            <>
              <label className="space-y-1">
                <span className="text-[12px] text-[var(--text-muted)]">{t.library.hrsLabel}</span>
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  value={playtimeHours}
                  onChange={(e) => setPlaytimeHours(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[14px] tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[12px] text-[var(--text-muted)]">{t.library.routesLabel}</span>
                <div className="flex gap-1.5 items-center">
                  <input
                    type="number"
                    min={0}
                    value={routesCleared}
                    onChange={(e) => setRoutesCleared(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[14px] tabular-nums"
                  />
                  <span className="text-[var(--text-muted)]">/</span>
                  <input
                    type="number"
                    min={0}
                    value={totalRoutes}
                    onChange={(e) => setTotalRoutes(e.target.value)}
                    placeholder="—"
                    className="w-full px-2.5 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[14px] tabular-nums"
                  />
                </div>
              </label>
            </>
          )}
        </div>

        {/* Dates */}
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-[12px] text-[var(--text-muted)]">{t.library.startDate}</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px] tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[12px] text-[var(--text-muted)]">{t.library.completionDate}</span>
            <input
              type="date"
              value={completionDate}
              onChange={(e) => setCompletionDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px] tabular-nums"
            />
          </label>
        </div>

        {/* Priority */}
        <div className="flex items-center justify-between">
          <span className="text-[13px] text-[var(--text-secondary)]">{t.library.priority}</span>
          <div className="flex gap-1.5">
            {[1, 2, 3, 4, 5].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPriority(p)}
                className={`w-8 h-8 rounded-full text-[13px] tabular-nums font-medium cursor-pointer border ${
                  priority === p
                    ? 'bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] border-[var(--accent-sage-border)]'
                    : 'bg-[var(--surface-pill)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        {/* Notes / Drop Reason */}
        {status === 'dropped' && (
          <label className="block space-y-1">
            <span className="text-[12px] text-[var(--text-muted)]">{t.library.dropReason}</span>
            <input
              type="text"
              value={dropReason}
              onChange={(e) => setDropReason(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[14px]"
            />
          </label>
        )}

        <label className="block space-y-1">
          <span className="text-[12px] text-[var(--text-muted)]">{t.library.notes}</span>
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[14px] resize-none"
          />
        </label>

        {/* Actions */}
        {saveError && (
          <div className="px-3.5 py-2 rounded-xl bg-[var(--tint-dropped-bg)] text-[var(--tint-dropped-fg)] text-[12px]">
            {saveError}
          </div>
        )}
        <div className="flex items-center gap-2.5 pt-2">
          {existingItem && (
            <button
              type="button"
              onClick={handleDelete}
              className="w-11 h-11 rounded-full flex items-center justify-center bg-[var(--tint-dropped-bg)] text-[var(--tint-dropped-fg)] border border-[var(--tint-dropped-fg)]/30 cursor-pointer shrink-0"
              title={t.delete}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="flex-1 h-11 rounded-full bg-[var(--accent-sage)] text-[#081008] font-semibold text-[14px] cursor-pointer hover:opacity-95 disabled:opacity-60 transition"
          >
            {saving ? t.loading : t.save}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
