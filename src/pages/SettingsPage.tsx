import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  Globe,
  Languages,
  Moon,
  RefreshCw,
  Sun,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { clearApiCache, db, exportDatabaseJson, importDatabaseJson, upsertLibraryItem } from '../db';
import {
  bgmColTypeToStatus,
  fetchUserCollections,
  patchUserCollection,
  statusToBgmColType,
  testConnection,
  type BgmUserCollection,
} from '../lib/bangumi';
import { backfillAnimeStudios } from '../lib/studioBackfill';
import { bgmTypeToMediaType, resolveStudioFromInfobox, todayIso, triggerDownload } from '../lib/utils';
import { extractTaxonomy } from '../lib/taxonomy';
import type { LocaleMode } from '../types';
import { BrandMark } from '../components/BrandMark';

export function SettingsPage() {
  const { t, locale, prefs, updatePrefs, fmt, apiConfig } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);

  const [connStatus, setConnStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [counts, setCounts] = useState({ items: 0, sessions: 0, cache: 0 });
  const [notice, setNotice] = useState('');

  // Sync states
  const [syncLoading, setSyncLoading] = useState(false);
  const [pullPreview, setPullPreview] = useState<{
    remote: BgmUserCollection[];
    added: number;
    updated: number;
  } | null>(null);
  const [pushDiffs, setPushDiffs] = useState<Array<{ subjectId: number; title: string; payload: Record<string, unknown> }>>([]);

  // Backfill states
  const [backfillProgress, setBackfillProgress] = useState<{ done: number; total: number } | null>(null);

  const loadCounts = async () => {
    const [items, sessions, cache] = await Promise.all([
      db.items.count(),
      db.sessions.count(),
      db.metaCache.count(),
    ]);
    setCounts({ items, sessions, cache });
  };

  useEffect(() => {
    loadCounts();
  }, []);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 3000);
  };

  const handleTest = async () => {
    setTesting(true);
    setConnStatus(null);
    const res = await testConnection(apiConfig);
    setConnStatus(res);
    setTesting(false);
  };

  const handleExport = async () => {
    const json = await exportDatabaseJson();
    triggerDownload(json, `kiroku-backup-${todayIso()}.json`, 'application/json');
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importDatabaseJson(text);
      flashNotice(fmt(t.settings.importDone, res));
      loadCounts();
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Import failed');
    } finally {
      e.target.value = '';
    }
  };

  const handleClearCache = async () => {
    await clearApiCache();
    await loadCounts();
    flashNotice(t.settings.cacheCleared);
  };

  const handleBackfillStudios = async () => {
    if (backfillProgress) return;
    setBackfillProgress({ done: 0, total: 0 });
    try {
      const res = await backfillAnimeStudios(apiConfig, {
        onProgress: (done, total) => setBackfillProgress({ done, total }),
      });
      if (res.total === 0) {
        flashNotice(t.settings.backfillNone);
        return;
      }
      await loadCounts();
      const msg =
        res.failed > 0
          ? fmt(t.settings.backfillDoneFailed, { total: res.total, updated: res.updated, failed: res.failed })
          : fmt(t.settings.backfillDone, { total: res.total, updated: res.updated });
      setNotice(msg);
      window.setTimeout(() => setNotice(''), 5000);
    } finally {
      setBackfillProgress(null);
    }
  };

  const handlePullDryRun = async () => {
    if (!prefs.bgmUsername.trim()) return;
    setSyncLoading(true);
    try {
      const remote = await fetchUserCollections(apiConfig, prefs.bgmUsername.trim());
      const localItems = await db.items.toArray();
      const localByBgm = new Map(localItems.filter((i) => i.bangumiId).map((i) => [i.bangumiId!, i]));
      let added = 0;
      let updated = 0;
      for (const rc of remote) {
        if (localByBgm.has(rc.subject_id)) updated++;
        else added++;
      }
      setPullPreview({ remote, added, updated });
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : t.errorLoad);
    } finally {
      setSyncLoading(false);
    }
  };

  const handlePullApply = async () => {
    if (!pullPreview) return;
    setSyncLoading(true);
    try {
      const localItems = await db.items.toArray();
      const localByBgm = new Map(localItems.filter((i) => i.bangumiId).map((i) => [i.bangumiId!, i]));
      for (const rc of pullPreview.remote) {
        const existing = localByBgm.get(rc.subject_id);
        const subj = rc.subject;
        const mediaType = bgmTypeToMediaType(rc.subject_type);
        const tax = subj ? extractTaxonomy(subj, mediaType) : null;
        await upsertLibraryItem({
          id: existing?.id,
          bangumiId: rc.subject_id,
          mediaType,
          format: existing?.format || tax?.format || (mediaType === 'anime' ? 'TV' : mediaType === 'book' ? '漫画' : '游戏'),
          title: existing?.title || subj?.name_cn || subj?.name || `#${rc.subject_id}`,
          altTitle: existing?.altTitle || (subj?.name_cn && subj?.name !== subj?.name_cn ? subj.name : ''),
          status: bgmColTypeToStatus(rc.type),
          rating: rc.rate > 0 ? rc.rate : existing?.rating,
          watchedEpisodes: mediaType === 'anime' ? rc.ep_status : existing?.watchedEpisodes,
          totalEpisodes: existing?.totalEpisodes || subj?.eps,
          readVolumes: mediaType === 'book' ? rc.vol_status : existing?.readVolumes,
          totalVolumes: existing?.totalVolumes || subj?.volumes,
          genres: existing?.genres?.length ? existing.genres : tax?.genres || [],
          source: existing?.source?.length ? existing.source : tax?.source || [],
          audience: existing?.audience?.length ? existing.audience : tax?.audience || [],
          rawTags: existing?.rawTags?.length ? existing.rawTags : rc.tags || [],
          studioOrDev: existing?.studioOrDev || (mediaType === 'anime' && subj?.infobox ? resolveStudioFromInfobox(subj.infobox) || undefined : undefined),
          imageUrl: existing?.imageUrl || subj?.images?.large || subj?.images?.common || '',
          summary: existing?.summary || subj?.summary || '',
          notes: existing?.notes || rc.comment || '',
        });
      }
      setPullPreview(null);
      await loadCounts();
      flashNotice(t.save);
    } finally {
      setSyncLoading(false);
    }
  };

  const handlePushPreview = async () => {
    const localItems = await db.items.toArray();
    const diffs = localItems
      .filter((i) => i.bangumiId)
      .slice(0, 50)
      .map((i) => ({
        subjectId: i.bangumiId!,
        title: i.title,
        payload: {
          type: statusToBgmColType(i.status),
          rate: i.rating ? Math.round(i.rating) : undefined,
          ep_status: i.mediaType === 'anime' ? i.watchedEpisodes || 0 : undefined,
          vol_status: i.mediaType === 'book' ? i.readVolumes || 0 : undefined,
          comment: i.notes || undefined,
        },
      }));
    setPushDiffs(diffs);
  };

  const handlePushApply = async () => {
    if (!prefs.bgmToken.trim() || pushDiffs.length === 0) return;
    setSyncLoading(true);
    try {
      for (const d of pushDiffs) {
        await patchUserCollection(apiConfig, d.subjectId, d.payload as Parameters<typeof patchUserCollection>[2]);
        await new Promise((r) => setTimeout(r, 450));
      }
      setPushDiffs([]);
      flashNotice(t.save);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : t.errorLoad);
    } finally {
      setSyncLoading(false);
    }
  };

  const langOptions: Array<{ id: LocaleMode; label: string }> = [
    { id: 'zh-TW', label: '繁體中文 (TW)' },
    { id: 'zh-HK', label: '繁體中文 (HK)' },
    { id: 'en', label: 'English' },
    { id: 'zh-CN', label: '簡體原樣' },
  ];

  return (
    <div className="max-w-3xl mx-auto px-4 md:px-6 pt-4 md:pt-7 space-y-5">
      <div>
        <h1 className="text-[24px] md:text-[28px] font-bold tracking-tight">{t.settings.title}</h1>
      </div>

      {notice && (
        <div className="px-4 py-2.5 rounded-2xl bg-[var(--accent-sage-soft)] border border-[var(--accent-sage-border)] text-[var(--accent-sage)] text-[13px] font-medium">
          {notice}
        </div>
      )}

      {/* Language & Script */}
      <section className="kiroku-card p-5 space-y-3.5">
        <div className="flex items-start gap-3">
          <Languages className="w-5 h-5 text-[var(--accent-sage)] mt-0.5 shrink-0" />
          <div>
            <h2 className="font-semibold text-[15px]">{t.settings.langTitle}</h2>
            <p className="text-[12px] text-[var(--text-muted)] mt-0.5">{t.settings.langDesc}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {langOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => updatePrefs({ locale: opt.id })}
              className={`px-4 py-2 text-[13px] font-medium cursor-pointer ${
                locale === opt.id ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      {/* Theme */}
      <section className="kiroku-card p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {prefs.theme === 'dark' ? (
            <Moon className="w-5 h-5 text-[var(--accent-sage)]" />
          ) : (
            <Sun className="w-5 h-5 text-[var(--accent-sage)]" />
          )}
          <h2 className="font-semibold text-[15px]">{t.settings.themeTitle}</h2>
        </div>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => updatePrefs({ theme: 'dark' })}
            className={`px-3.5 py-1.5 text-[12px] font-medium cursor-pointer ${
              prefs.theme === 'dark' ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
            }`}
          >
            {t.settings.dark}
          </button>
          <button
            type="button"
            onClick={() => updatePrefs({ theme: 'light' })}
            className={`px-3.5 py-1.5 text-[12px] font-medium cursor-pointer ${
              prefs.theme === 'light' ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
            }`}
          >
            {t.settings.light}
          </button>
        </div>
      </section>

      {/* Proxy */}
      <section className="kiroku-card p-5 space-y-4">
        <div className="flex items-start gap-3">
          <Globe className="w-5 h-5 text-[var(--accent-sage)] mt-0.5 shrink-0" />
          <div>
            <h2 className="font-semibold text-[15px]">{t.settings.proxyTitle}</h2>
            <p className="text-[12px] text-[var(--text-muted)] mt-0.5">{t.settings.proxyDesc}</p>
          </div>
        </div>
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="text-[12px] text-[var(--text-muted)]">{t.settings.proxyUrlLabel}</span>
            <input
              type="text"
              value={prefs.proxyBaseUrl}
              onChange={(e) => updatePrefs({ proxyBaseUrl: e.target.value })}
              placeholder="/bgm-api"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px] font-mono"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[12px] text-[var(--text-muted)]">{t.settings.anitabiUrlLabel}</span>
            <input
              type="text"
              value={prefs.anitabiProxyUrl}
              onChange={(e) => updatePrefs({ anitabiProxyUrl: e.target.value })}
              placeholder="/anitabi-api"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px] font-mono"
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="kiroku-pill-active px-4 py-2 text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
            {testing ? t.settings.testing : t.settings.testConn}
          </button>
          {connStatus && (
            <span
              className={`inline-flex items-center gap-1.5 text-[12px] ${
                connStatus.ok ? 'text-[var(--accent-sage)]' : 'text-[var(--tint-dropped-fg)]'
              }`}
            >
              {connStatus.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
              {connStatus.message}
            </span>
          )}
        </div>
      </section>

      {/* Account Sync */}
      <section className="kiroku-card p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-[15px]">{t.settings.syncTitle}</h2>
            <p className="text-[12px] text-[var(--text-muted)] mt-0.5">{t.settings.syncDesc}</p>
          </div>
          <a
            href="https://next.bgm.tv/demo/access-token/create"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[12px] text-[var(--accent-sage)] inline-flex items-center gap-1 shrink-0 hover:underline"
          >
            {t.settings.tokenLink}
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <span className="text-[12px] text-[var(--text-muted)]">{t.settings.username}</span>
            <input
              type="text"
              value={prefs.bgmUsername}
              onChange={(e) => updatePrefs({ bgmUsername: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[12px] text-[var(--text-muted)]">{t.settings.token}</span>
            <input
              type="password"
              value={prefs.bgmToken}
              onChange={(e) => updatePrefs({ bgmToken: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] text-[13px]"
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={syncLoading || !prefs.bgmUsername.trim()}
            onClick={handlePullDryRun}
            className="kiroku-pill px-4 py-2 text-[13px] font-medium cursor-pointer disabled:opacity-50"
          >
            {t.settings.pullPreview}
          </button>
          <button
            type="button"
            disabled={syncLoading || !prefs.bgmToken.trim()}
            onClick={handlePushPreview}
            className="kiroku-pill px-4 py-2 text-[13px] font-medium cursor-pointer disabled:opacity-50"
          >
            {t.settings.pushPreview}
          </button>
        </div>
        {pullPreview && (
          <div className="p-3.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--accent-sage-border)] flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] tabular-nums">
              {fmt(t.settings.syncSummary, {
                total: pullPreview.remote.length,
                added: pullPreview.added,
                updated: pullPreview.updated,
              })}
            </span>
            <button
              type="button"
              disabled={syncLoading}
              onClick={handlePullApply}
              className="kiroku-pill-active px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer"
            >
              {t.settings.pullApply}
            </button>
          </div>
        )}
        {pushDiffs.length > 0 && (
          <div className="p-3.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--accent-sage-border)] flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] tabular-nums">
              {fmt(t.settings.pushSummary, { n: pushDiffs.length })}
            </span>
            <button
              type="button"
              disabled={syncLoading}
              onClick={handlePushApply}
              className="kiroku-pill-active px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer"
            >
              {t.settings.pushApply}
            </button>
          </div>
        )}
      </section>

      {/* Backup & Cache */}
      <section className="kiroku-card p-5 space-y-4">
        <div className="flex items-start gap-3">
          <Database className="w-5 h-5 text-[var(--accent-sage)] mt-0.5 shrink-0" />
          <div>
            <h2 className="font-semibold text-[15px]">{t.settings.backupTitle}</h2>
            <p className="text-[12px] text-[var(--text-muted)] mt-0.5 tabular-nums">
              {fmt(t.settings.storageReadout, counts)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleExport}
            className="kiroku-pill-active px-4 py-2 text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            {t.settings.exportJson}
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="kiroku-pill px-4 py-2 text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            {t.settings.importJson}
          </button>
          <input ref={fileRef} type="file" accept="application/json" onChange={handleImport} className="hidden" />
          <button
            type="button"
            disabled={Boolean(backfillProgress)}
            onClick={handleBackfillStudios}
            className="kiroku-pill px-4 py-2 text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${backfillProgress ? 'animate-spin' : ''}`} />
            {backfillProgress
              ? (backfillProgress.total > 0
                  ? fmt(t.settings.backfillingStudios, backfillProgress)
                  : t.loading)
              : t.settings.backfillStudios}
          </button>
          <button
            type="button"
            onClick={handleClearCache}
            className="kiroku-pill px-4 py-2 text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer text-[var(--text-secondary)]"
          >
            <Trash2 className="w-4 h-4" />
            {t.settings.clearCache}
          </button>
        </div>
      </section>

      {/* About */}
      <section className="kiroku-card p-5 flex items-center gap-3.5">
        <BrandMark size={38} />
        <div>
          <div className="font-semibold text-[15px]">
            {t.appName} <span className="text-[var(--text-muted)] font-normal text-[13px]">· {t.appSub}</span>
          </div>
          <p className="text-[12px] text-[var(--text-muted)] mt-0.5">{t.settings.aboutDesc}</p>
        </div>
      </section>
    </div>
  );
}
