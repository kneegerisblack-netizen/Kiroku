import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowUpDown, ExternalLink, Star } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  buildPersonAnimeBaseWorks,
  getPersonAnimeWorks,
  getPersonCharacters,
  getPersonDetail,
  getPersonSubjects,
  type PersonAnimeWork,
} from '../lib/bangumi';
import { formatInfoboxValue, isLikelyUrl, normalizeExternalUrl } from '../lib/utils';
import { displayTitle } from '../lib/opencc';
import type { BgmPersonCharacter, BgmPersonDetail } from '../types';
import { AvatarImage, PosterImage } from '../components/PosterCard';

function parseDateSortKey(dateStr?: string): number | null {
  if (!dateStr) return null;
  const m = dateStr.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2] || 1);
  const d = Number(m[3] || 1);
  return y * 10000 + mo * 100 + d;
}

export function PersonDetailPage() {
  const { personId } = useParams();
  const id = Number(personId);
  const navigate = useNavigate();
  const { t, locale, zh, tax, fmt, apiConfig } = useI18n();

  const [person, setPerson] = useState<BgmPersonDetail | null>(null);
  const [voiced, setVoiced] = useState<BgmPersonCharacter[]>([]);
  const [works, setWorks] = useState<PersonAnimeWork[]>([]);
  const [worksHydrating, setWorksHydrating] = useState(false);
  const [workSortBy, setWorkSortBy] = useState<'score' | 'date'>('score');
  const [workSortDir, setWorkSortDir] = useState<'desc' | 'asc'>('desc');
  const [showAllWorks, setShowAllWorks] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    let alive = true;
    setLoading(true);
    setWorksHydrating(false);
    setShowAllWorks(false);
    setError('');
    Promise.all([
      getPersonDetail(apiConfig, id),
      getPersonCharacters(apiConfig, id).catch(() => []),
      getPersonSubjects(apiConfig, id).catch(() => []),
    ])
      .then(([p, vc, w]) => {
        if (!alive) return;
        const isSeiyu = Boolean(p.career?.includes('seiyu'));
        setPerson(p);
        setVoiced(vc);
        setWorks(buildPersonAnimeBaseWorks(w, vc, { seiyuOnly: isSeiyu }));
        setLoading(false);

        setWorksHydrating(true);
        getPersonAnimeWorks(apiConfig, id, { includeCharacters: true, seiyuOnly: isSeiyu })
          .then((hydrated) => {
            if (!alive) return;
            setWorks(hydrated);
          })
          .catch(() => {})
          .finally(() => {
            if (alive) setWorksHydrating(false);
          });
      })
      .catch((err) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : t.errorLoad);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, apiConfig, t.errorLoad]);

  // Preserve multiple roles per character across subjects: key by (character_id, subject_id)
  const uniqueVoiced = useMemo(
    () => Array.from(new Map(voiced.map((v) => [`${v.id}-${v.subject_id}`, v])).values()),
    [voiced],
  );

  // Strictly anime (`type === 2`) works, sorted by Rating or Year/Date with missing values sunk to bottom
  const sortedAnimeWorks = useMemo(() => {
    const list = [...works];
    list.sort((a, b) => {
      if (workSortBy === 'score') {
        const sa = a.subject?.rating?.score ?? a.subject?.score ?? 0;
        const sb = b.subject?.rating?.score ?? b.subject?.score ?? 0;
        const hasA = sa > 0;
        const hasB = sb > 0;
        if (hasA !== hasB) return hasA ? -1 : 1;
        if (hasA && sb !== sa) return workSortDir === 'desc' ? sb - sa : sa - sb;
        // Tie-break: main production first, then votes
        if (a.isMainProduction !== b.isMainProduction) return a.isMainProduction ? -1 : 1;
        return (b.subject?.rating?.total ?? 0) - (a.subject?.rating?.total ?? 0);
      } else {
        const da = parseDateSortKey(a.subject?.date);
        const db = parseDateSortKey(b.subject?.date);
        const hasA = da !== null;
        const hasB = db !== null;
        if (hasA !== hasB) return hasA ? -1 : 1;
        if (da !== null && db !== null && da !== db) {
          return workSortDir === 'desc' ? db - da : da - db;
        }
        if (a.isMainProduction !== b.isMainProduction) return a.isMainProduction ? -1 : 1;
        const sa = a.subject?.rating?.score ?? a.subject?.score ?? 0;
        const sb = b.subject?.rating?.score ?? b.subject?.score ?? 0;
        return sb - sa;
      }
    });
    return list;
  }, [works, workSortBy, workSortDir]);

  const INITIAL_VISIBLE = 25;
  const visibleWorks = showAllWorks ? sortedAnimeWorks : sortedAnimeWorks.slice(0, INITIAL_VISIBLE);

  return (
    <div className="max-w-4xl mx-auto px-4 md:px-6 pt-4 pb-10 space-y-5">
      {/* Header Bar */}
      <div className="flex items-center gap-3 sticky top-0 z-20 py-2 bg-[var(--bg-app)]/85 backdrop-blur-xl -mx-4 px-4 md:mx-0 md:px-0">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="w-10 h-10 rounded-full flex items-center justify-center bg-[var(--surface-pill)] hover:bg-[var(--surface-pill-hover)] cursor-pointer"
          aria-label={t.back}
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="font-semibold text-[17px]">{t.detail.personTitle}</h1>
      </div>

      {loading && (
        <div className="kiroku-card p-8 text-center text-[var(--text-muted)] animate-pulse">{t.loading}</div>
      )}

      {error && (
        <div className="kiroku-card p-6 text-center text-[var(--tint-dropped-fg)]">{error}</div>
      )}

      {person && !loading && (
        <>
          {/* Hero */}
          <div className="kiroku-card p-6 flex flex-col items-center text-center">
            <AvatarImage
              src={person.images?.large || person.images?.medium || person.images?.grid}
              alt={person.name}
              size="w-28 h-28"
            />
            <h2 className="text-[22px] font-bold mt-4">{zh(person.name)}</h2>
            {person.career?.length > 0 && (
              <div className="flex flex-wrap justify-center gap-1.5 mt-2">
                {person.career.map((c) => (
                  <span
                    key={c}
                    className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]"
                  >
                    {c}
                  </span>
                ))}
              </div>
            )}
            <div className="text-[13px] text-[var(--text-muted)] mt-2 tabular-nums">
              {t.detail.collectStat} {person.stat?.collects ?? 0} · {t.detail.commentStat} {person.stat?.comments ?? 0}
            </div>
            <div className="flex flex-wrap justify-center gap-2.5 mt-4">
              <a
                href={`https://bgm.tv/person/${person.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="kiroku-pill-active px-4 py-2 text-[13px] font-medium inline-flex items-center gap-1.5"
              >
                {t.detail.viewOnBgm}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href={`https://zh.moegirl.org.cn/index.php?search=${encodeURIComponent(person.name)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="kiroku-pill px-4 py-2 text-[13px] font-medium text-[var(--accent-sage)] border-[var(--accent-sage-border)] inline-flex items-center gap-1.5"
              >
                {t.detail.moegirl}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {/* Basic Info */}
          {person.infobox && person.infobox.length > 0 && (
            <section className="kiroku-card p-5 space-y-3">
              <h3 className="font-semibold text-[15px]">{t.detail.basicInfo}</h3>
              <div className="divide-y divide-[var(--border-subtle)]">
                {person.infobox.map((row, idx) => {
                  const val = formatInfoboxValue(row.value);
                  const url = isLikelyUrl(val) ? normalizeExternalUrl(val) : '';
                  return (
                    <div key={`${row.key}-${idx}`} className="py-2.5 flex justify-between gap-4 text-[13px]">
                      <span className="text-[var(--text-muted)] shrink-0">{tax(row.key)}</span>
                      {url ? (
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[var(--accent-sage)] hover:underline text-right break-all inline-flex items-center gap-1"
                        >
                          {t.openLink}
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      ) : (
                        <span className="text-right break-words min-w-0">{zh(val)}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Summary */}
          {person.summary && (
            <section className="kiroku-card p-5 space-y-2.5">
              <h3 className="font-semibold text-[15px]">{t.detail.synopsis}</h3>
              <p className="text-[14px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-line">
                {zh(person.summary)}
              </p>
            </section>
          )}

          {/* Voiced Characters */}
          {uniqueVoiced.length > 0 && (
            <section className="kiroku-card p-5 space-y-3">
              <h3 className="font-semibold text-[15px]">{t.detail.voicedChars}</h3>
              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                {uniqueVoiced.map((vc) => {
                  const subTitle = displayTitle(vc.subject_name_cn, vc.subject_name, locale).primary;
                  return (
                    <button
                      key={`${vc.id}-${vc.subject_id}`}
                      type="button"
                      onClick={() => navigate(`/character/${vc.id}`)}
                      className="w-[120px] shrink-0 p-3 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage-border)] flex flex-col items-center text-center cursor-pointer"
                    >
                      <AvatarImage
                        src={vc.images?.medium || vc.images?.grid}
                        alt={vc.name}
                        size="w-16 h-16"
                      />
                      <div className="text-[13px] font-medium mt-2 line-clamp-1">{zh(vc.name)}</div>
                      <div className="text-[11px] text-[var(--text-muted)] line-clamp-2 mt-0.5 leading-snug">
                        {subTitle}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Credited Anime Works */}
          <section className="kiroku-card p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-[15px]">{t.detail.participatedWorks}</h3>
                {sortedAnimeWorks.length > 0 && (
                  <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                    ({sortedAnimeWorks.length})
                  </span>
                )}
                {worksHydrating && (
                  <span className="text-[11px] text-[var(--text-muted)] animate-pulse">
                    {t.detail.hydratingWorks}
                  </span>
                )}
              </div>

              {sortedAnimeWorks.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setWorkSortBy('score')}
                    className={`px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                      workSortBy === 'score' ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                    }`}
                  >
                    {t.detail.sortScore}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkSortBy('date')}
                    className={`px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                      workSortBy === 'date' ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                    }`}
                  >
                    {t.detail.sortYearDate}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
                    className="kiroku-pill px-2.5 py-1 text-[12px] font-medium cursor-pointer inline-flex items-center gap-1 text-[var(--accent-sage)] border-[var(--accent-sage-border)]/60"
                    title={workSortDir === 'desc' ? t.detail.sortDesc : t.detail.sortAsc}
                  >
                    <ArrowUpDown className="w-3 h-3" />
                    {workSortDir === 'desc' ? t.detail.sortDesc : t.detail.sortAsc}
                  </button>
                </div>
              )}
            </div>

            {sortedAnimeWorks.length === 0 ? (
              <div className="py-6 text-center text-[13px] text-[var(--text-muted)]">
                {t.detail.noAnimeWorks}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
                  {visibleWorks.map((w) => {
                    const titles = displayTitle(w.name_cn, w.name, locale);
                    const score = w.subject?.rating?.score ?? w.subject?.score;
                    const dateStr = w.subject?.date;
                    const yearStr = dateStr ? dateStr.slice(0, 4) : '';
                    return (
                      <div
                        key={w.subjectId}
                        onClick={() => navigate(`/subject/${w.subjectId}`)}
                        className="cursor-pointer group min-w-0"
                      >
                        <div className="relative">
                          <PosterImage src={w.image} alt={titles.primary} rounded="rounded-2xl" />
                          {score && score > 0 ? (
                            <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-black/75 backdrop-blur-sm text-[10px] font-semibold tabular-nums text-[var(--accent-cyan)] inline-flex items-center gap-0.5">
                              <Star className="w-2.5 h-2.5 fill-current" />
                              {score.toFixed(1)}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-1 text-[11px]">
                          <span className="text-[var(--accent-sage)] truncate">{tax(w.primaryStaff)}</span>
                          {yearStr && (
                            <span className="text-[var(--text-muted)] tabular-nums shrink-0">{yearStr}</span>
                          )}
                        </div>
                        <div className="text-[13px] font-medium leading-snug line-clamp-2 mt-0.5 group-hover:text-[var(--accent-sage)]">
                          {titles.primary}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {sortedAnimeWorks.length > INITIAL_VISIBLE && (
                  <div className="pt-1 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setShowAllWorks((v) => !v)}
                      className="kiroku-pill px-4 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] cursor-pointer"
                    >
                      {showAllWorks
                        ? t.detail.collapseWorks
                        : fmt(t.detail.showAllWorks, { n: sortedAnimeWorks.length })}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
