import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, MessageSquare } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  getCharacterComments,
  getCharacterDetail,
  getCharacterPersons,
  getCharacterSubjects,
} from '../lib/bangumi';
import {
  formatInfoboxValue,
  formatUnixStamp,
  isLikelyUrl,
  normalizeExternalUrl,
  stripBbcode,
} from '../lib/utils';
import { displayTitle } from '../lib/opencc';
import type {
  BgmCharacterDetail,
  BgmCharacterPerson,
  BgmCharacterSubject,
  BgmEpisodeComment,
} from '../types';
import { AvatarImage, PosterImage } from '../components/PosterCard';

export function CharacterDetailPage() {
  const { characterId } = useParams();
  const id = Number(characterId);
  const navigate = useNavigate();
  const { t, locale, isEn, zh, tax, apiConfig } = useI18n();

  const [char, setChar] = useState<BgmCharacterDetail | null>(null);
  const [subjects, setSubjects] = useState<BgmCharacterSubject[]>([]);
  const [persons, setPersons] = useState<BgmCharacterPerson[]>([]);
  const [comments, setComments] = useState<BgmEpisodeComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    let alive = true;
    setLoading(true);
    setError('');
    Promise.all([
      getCharacterDetail(apiConfig, id),
      getCharacterSubjects(apiConfig, id).catch((err) => {
        console.error('[Kiroku Character] Failed to load subjects:', err);
        return [];
      }),
      getCharacterPersons(apiConfig, id).catch((err) => {
        console.error('[Kiroku Character] Failed to load persons:', err);
        return [];
      }),
      getCharacterComments(apiConfig, id).catch((err) => {
        console.error('[Kiroku Character] Failed to load comments:', err);
        return [];
      }),
    ])
      .then(([c, s, p, cmts]) => {
        if (!alive) return;
        setChar(c);
        setSubjects(s);
        setPersons(p);
        setComments(cmts);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : t.errorLoad);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, apiConfig, t.errorLoad]);

  // Deduplicate voice actor entries by (person_id, subject_id)
  const uniqueActors = Array.from(
    new Map(persons.map((p) => [`${p.id}-${p.subject_id}`, p])).values(),
  );

  const typeLabel = (type: number) =>
    type === 1 ? t.media.book : type === 4 ? t.media.game : type === 3 ? t.media.music : t.media.anime;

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
        <h1 className="font-semibold text-[17px]">{t.detail.charTitle}</h1>
      </div>

      {loading && (
        <div className="kiroku-card p-8 text-center text-[var(--text-muted)] animate-pulse">{t.loading}</div>
      )}

      {error && (
        <div className="kiroku-card p-6 text-center text-[var(--tint-dropped-fg)]">{error}</div>
      )}

      {char && !loading && (
        <>
          {/* Hero Card */}
          <div className="kiroku-card p-6 flex flex-col items-center text-center">
            <AvatarImage
              src={char.images?.large || char.images?.medium || char.images?.grid}
              alt={char.name}
              size="w-28 h-28"
            />
            <h2 className="text-[22px] font-bold mt-4">{zh(char.name)}</h2>
            <div className="text-[13px] text-[var(--text-muted)] mt-1 tabular-nums">
              {t.detail.collectStat} {char.stat?.collects ?? 0} · {t.detail.commentStat} {char.stat?.comments ?? 0}
            </div>
            <div className="flex flex-wrap justify-center gap-2.5 mt-4">
              <a
                href={`https://bgm.tv/character/${char.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="kiroku-pill-active px-4 py-2 text-[13px] font-medium inline-flex items-center gap-1.5"
              >
                {t.detail.viewOnBgm}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href={`https://zh.moegirl.org.cn/index.php?search=${encodeURIComponent(char.name)}`}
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
          {char.infobox && char.infobox.length > 0 && (
            <section className="kiroku-card p-5 space-y-3">
              <h3 className="font-semibold text-[15px]">{t.detail.basicInfo}</h3>
              <div className="divide-y divide-[var(--border-subtle)]">
                {char.infobox.map((row, idx) => {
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

          {/* Voice Actors (CV) */}
          {uniqueActors.length > 0 && (
            <section className="kiroku-card p-5 space-y-3">
              <h3 className="font-semibold text-[15px]">{t.detail.voicedBy}</h3>
              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                {uniqueActors.map((actor) => (
                  <button
                    key={`${actor.id}-${actor.subject_id}`}
                    type="button"
                    onClick={() => navigate(`/person/${actor.id}`)}
                    className="flex items-center gap-2.5 p-2.5 pr-4 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage-border)] shrink-0 cursor-pointer text-left"
                  >
                    <AvatarImage
                      src={actor.images?.medium || actor.images?.grid}
                      alt={actor.name}
                      size="w-11 h-11"
                    />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[var(--accent-sage)]">{zh(actor.name)}</div>
                      <div className="text-[11px] text-[var(--text-muted)] max-w-[140px] truncate">
                        {displayTitle(actor.subject_name_cn, actor.subject_name, locale).primary}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Summary */}
          {char.summary && (
            <section className="kiroku-card p-5 space-y-2.5">
              <h3 className="font-semibold text-[15px]">{t.detail.synopsis}</h3>
              <p className="text-[14px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-line">
                {zh(char.summary)}
              </p>
            </section>
          )}

          {/* Appeared In */}
          {subjects.length > 0 && (
            <section className="kiroku-card p-5 space-y-3">
              <h3 className="font-semibold text-[15px]">{t.detail.appearedIn}</h3>
              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                {subjects.map((sub) => {
                  const titles = displayTitle(sub.name_cn, sub.name, locale);
                  return (
                    <div
                      key={`${sub.id}-${sub.staff}`}
                      onClick={() => navigate(`/subject/${sub.id}`)}
                      className="w-[120px] shrink-0 cursor-pointer group"
                    >
                      <PosterImage src={sub.image} alt={titles.primary} rounded="rounded-2xl" />
                      <div className="mt-2 text-[11px] text-[var(--accent-sage)]">
                        {t.detail.roleLabel}：{tax(sub.staff)}
                      </div>
                      <div className="text-[13px] font-medium leading-snug line-clamp-2 mt-0.5 group-hover:text-[var(--accent-sage)]">
                        {titles.primary}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">{typeLabel(sub.type)}</div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Character Comments / 吐槽箱 */}
          <section className="kiroku-card p-5 space-y-3.5">
            <h3 className="font-semibold text-[15px] flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[var(--accent-sage)]" />
              {t.detail.commentsBoxTitle}
              {comments.length > 0 && (
                <span className="text-[12px] font-normal text-[var(--text-muted)] tabular-nums">
                  ({comments.length})
                </span>
              )}
            </h3>
            {comments.length === 0 ? (
              <div className="text-[13px] text-[var(--text-muted)] py-3">{t.detail.commentsEmpty}</div>
            ) : (
              <div className="space-y-2.5">
                {comments.map((cmt) => (
                  <div
                    key={cmt.id}
                    className="p-3.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] space-y-2"
                  >
                    <div className="flex gap-3">
                      <AvatarImage
                        src={cmt.user?.avatar?.medium || cmt.user?.avatar?.small}
                        alt={cmt.user?.nickname || ''}
                        size="w-9 h-9"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold truncate">{cmt.user?.nickname}</span>
                          <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                            {formatUnixStamp(cmt.createdAt, isEn)}
                          </span>
                        </div>
                        <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed whitespace-pre-line">
                          {zh(stripBbcode(cmt.content, true))}
                        </p>
                      </div>
                    </div>
                    {cmt.replies && cmt.replies.length > 0 && (
                      <div className="ml-12 space-y-1.5 pt-2 border-t border-[var(--border-subtle)]">
                        {cmt.replies.map((rep) => (
                          <div key={rep.id} className="text-[12px] text-[var(--text-secondary)]">
                            <span className="font-semibold text-[var(--text-primary)] mr-1.5">
                              {rep.user?.nickname}:
                            </span>
                            <span>{zh(stripBbcode(rep.content, true))}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
