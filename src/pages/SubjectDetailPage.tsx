import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Compass,
  ExternalLink,
  FileText,
  MapPin,
  MessageSquare,
  Music,
  PenSquare,
  Play,
  Plus,
  Share2,
  Star,
  Users,
} from 'lucide-react';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useI18n } from '../i18n';
import {
  getAnitabiLite,
  getBlogDetail,
  getEpisodeComments,
  getEpisodeDetail,
  getSubjectCharacters,
  getSubjectComments,
  getSubjectDetail,
  getSubjectEpisodes,
  getSubjectPersons,
  getSubjectReviews,
  getSubjectStaffPersons,
  searchSubjects,
} from '../lib/bangumi';
import { db, upsertLibraryItem } from '../db';
import { displayTitle } from '../lib/opencc';
import { extractTaxonomy } from '../lib/taxonomy';
import {
  bgmTypeToMediaType,
  computeLibraryPercentile,
  computeRatingStdDev,
  formatInfoboxValue,
  formatUnixStamp,
  getInfoboxFirst,
  getTotalCollections,
  isLikelyUrl,
  normalizeExternalUrl,
  stripBbcode,
} from '../lib/utils';
import type {
  AnitabiLite,
  BgmBlogDetail,
  BgmEpisode,
  BgmEpisodeComment,
  BgmRelatedCharacter,
  BgmRelatedPerson,
  BgmSubject,
  BgmSubjectComment,
  BgmSubjectReview,
  BgmSubjectStaffEntry,
  ItemStatus,
  LibraryItem,
} from '../types';
import { AvatarImage, PosterImage } from '../components/PosterCard';
import { Sheet } from '../components/ui/Sheet';
import { QuickAddSheet } from '../components/QuickAddSheet';

type DetailTab = 'overview' | 'episodes' | 'characters' | 'staff' | 'comments' | 'reviews';

const MUSIC_KEYS = ['主题歌作词', '主题歌作曲', '主题歌编曲', '主题歌演出', '插入歌演出', '片头曲', '片尾曲', '音乐', '音乐制作'];
const INFO_SKIP_KEYS = new Set([
  '导演', '监督', '系列构成', '脚本', '分镜', '演出', '人物设定', '总作画监督',
  '作画监督', '美术监督', '色彩设计', '摄影监督', '剪辑', '音响监督',
  ...MUSIC_KEYS,
]);
const LONG_STAFF_KEYS = new Set(['作画监督', '作画监督补佐', '原画', '第二原画', '分镜', '演出', '动画检查', '背景美术', '设定']);
const EP_STAFF_LINE_RE =
  /^(脚本|絵コンテ|分镜|分鏡|演出|作画监督|作画監督|总作画监督|総作画監督|原画|设定|美術|美术|色彩|撮影|摄影|音響|音响|人物设定|角色设计)[：:]\s*(.+)$/;

function isValidReviewIcon(icon?: string): boolean {
  if (!icon) return false;
  return !icon.includes('no_photo');
}

function parseEpisodeDesc(desc?: string): {
  synopsis: string;
  staff: Array<{ key: string; value: string }>;
} {
  if (!desc) return { synopsis: '', staff: [] };
  const lines = desc.split(/\r?\n/);
  const synopsisLines: string[] = [];
  const staff: Array<{ key: string; value: string }> = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (synopsisLines.length > 0 && synopsisLines[synopsisLines.length - 1] !== '') {
        synopsisLines.push('');
      }
      continue;
    }
    const m = trimmed.match(EP_STAFF_LINE_RE);
    if (m) {
      staff.push({ key: m[1], value: m[2].trim() });
    } else {
      synopsisLines.push(trimmed);
    }
  }
  return {
    synopsis: synopsisLines.join('\n').trim(),
    staff,
  };
}

function bgmCommentTypeToStatus(typeNum: number): ItemStatus {
  switch (typeNum) {
    case 1: return 'plan';
    case 2: return 'completed';
    case 3: return 'watching';
    case 4: return 'on_hold';
    case 5: return 'dropped';
    default: return 'completed';
  }
}

export function SubjectDetailPage() {
  const { bangumiId, localId } = useParams();
  const bgmId = bangumiId ? Number(bangumiId) : 0;
  const navigate = useNavigate();
  const { t, locale, isEn, zh, tax, fmt, statusLabel, apiConfig } = useI18n();
  const tabBarRef = useRef<HTMLDivElement>(null);

  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const [subject, setSubject] = useState<BgmSubject | null>(null);
  const [savedItem, setSavedItem] = useState<LibraryItem | null>(null);
  const [allLibItems, setAllLibItems] = useState<LibraryItem[]>([]);
  const [characters, setCharacters] = useState<BgmRelatedCharacter[]>([]);
  const [persons, setPersons] = useState<BgmRelatedPerson[]>([]);
  const [staffEntries, setStaffEntries] = useState<BgmSubjectStaffEntry[]>([]);
  const [episodes, setEpisodes] = useState<BgmEpisode[]>([]);
  const [recs, setRecs] = useState<BgmSubject[]>([]);
  const [anitabi, setAnitabi] = useState<AnitabiLite | null>(null);

  // Overview community previews
  const [commentsPreview, setCommentsPreview] = useState<BgmSubjectComment[]>([]);
  const [commentsTotal, setCommentsTotal] = useState(0);
  const [reviewsPreview, setReviewsPreview] = useState<BgmSubjectReview[]>([]);
  const [reviewsTotal, setReviewsTotal] = useState(0);

  // Full review reader modal
  const [activeReview, setActiveReview] = useState<BgmSubjectReview | null>(null);
  const [activeReviewDetail, setActiveReviewDetail] = useState<BgmBlogDetail | null>(null);
  const [activeReviewLoading, setActiveReviewLoading] = useState(false);

  // Full tab states: Episodes detail
  const [selectedEp, setSelectedEp] = useState<BgmEpisode | null>(null);
  const [epDetail, setEpDetail] = useState<BgmEpisode | null>(null);
  const [epComments, setEpComments] = useState<BgmEpisodeComment[]>([]);
  const [epDetailLoading, setEpDetailLoading] = useState(false);

  // Full tab states: Comments / Reviews
  const [commentStatusFilter, setCommentStatusFilter] = useState<number>(0); // 0=all, 1..5
  const [commentsPage, setCommentsPage] = useState(1);
  const [commentsList, setCommentsList] = useState<BgmSubjectComment[]>([]);
  const [commentsTabTotal, setCommentsTabTotal] = useState(0);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState('');

  const [reviewsPage, setReviewsPage] = useState(1);
  const [reviewsList, setReviewsList] = useState<BgmSubjectReview[]>([]);
  const [reviewsTabTotal, setReviewsTabTotal] = useState(0);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [reviewsError, setReviewsError] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [showOrigSummary, setShowOrigSummary] = useState(false);
  const [showAllStaff, setShowAllStaff] = useState(false);
  const [expandedStaffRows, setExpandedStaffRows] = useState<Record<string, boolean>>({});
  const [showMusic, setShowMusic] = useState(false);
  const [showSpEps, setShowSpEps] = useState(false);
  const [copied, setCopied] = useState(false);

  const TAB_PAGE_SIZE = 20;

  const jumpToTab = (tab: DetailTab) => {
    setActiveTab(tab);
    window.requestAnimationFrame(() => {
      tabBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const loadLocal = useCallback(async (targetBgmId?: number) => {
    const items = await db.items.toArray();
    setAllLibItems(items);
    if (localId) {
      const found = items.find((i) => i.id === localId) || null;
      setSavedItem(found);
      return found;
    }
    if (targetBgmId) {
      const found = items.find((i) => i.bangumiId === targetBgmId) || null;
      setSavedItem(found);
      return found;
    }
    return null;
  }, [localId]);

  useEffect(() => {
    let alive = true;
    const run = async () => {
      setLoading(true);
      setError('');
      setActiveTab('overview');
      setSelectedEp(null);
      setEpDetail(null);
      setEpComments([]);
      setActiveReview(null);
      setActiveReviewDetail(null);
      setStaffEntries([]);
      setCommentStatusFilter(0);
      setCommentsPage(1);
      setReviewsPage(1);
      setShowSpEps(false);
      setShowOrigSummary(false);
      const local = await loadLocal(bgmId || undefined);
      const effectiveBgmId = bgmId || local?.bangumiId || 0;

      if (!effectiveBgmId) {
        if (alive) setLoading(false);
        return;
      }

      try {
        const subj = await getSubjectDetail(apiConfig, effectiveBgmId);
        if (!alive) return;
        setSubject(subj);
        setLoading(false);

        // Fetch secondary panels & community previews in parallel
        const [chars, pers, staffList, eps, anitabiRes, cPrev, rPrev] = await Promise.all([
          getSubjectCharacters(apiConfig, effectiveBgmId).catch((err) => {
            console.error('[Kiroku Subject] Failed to load characters:', err);
            return [];
          }),
          getSubjectPersons(apiConfig, effectiveBgmId).catch((err) => {
            console.error('[Kiroku Subject] Failed to load persons:', err);
            return [];
          }),
          getSubjectStaffPersons(apiConfig, effectiveBgmId).catch((err) => {
            console.error('[Kiroku Subject] Failed to load staff:', err);
            return [];
          }),
          getSubjectEpisodes(apiConfig, effectiveBgmId).catch((err) => {
            console.error('[Kiroku Subject] Failed to load episodes:', err);
            return [];
          }),
          getAnitabiLite(apiConfig, effectiveBgmId).catch((err) => {
            console.error('[Kiroku Subject] Failed to load Anitabi:', err);
            return null;
          }),
          getSubjectComments(apiConfig, effectiveBgmId, { limit: 5, offset: 0 }).catch((err) => {
            console.error('[Kiroku Subject] Failed to load comments preview:', err);
            return { data: [], total: 0 };
          }),
          getSubjectReviews(apiConfig, effectiveBgmId, { limit: 3, offset: 0 }).catch((err) => {
            console.error('[Kiroku Subject] Failed to load reviews preview:', err);
            return { data: [], total: 0 };
          }),
        ]);
        if (!alive) return;
        setCharacters(chars);
        setPersons(pers);
        setStaffEntries(staffList);
        setEpisodes(eps);
        setAnitabi(anitabiRes);
        setCommentsPreview(cPrev.data);
        setCommentsTotal(cPrev.total);
        setReviewsPreview(rPrev.data);
        setReviewsTotal(rPrev.total);

        // Fetch recommendations using top official genres
        const mediaType = bgmTypeToMediaType(subj.type);
        const taxData = extractTaxonomy(subj, mediaType);
        if (taxData.genres.length > 0) {
          searchSubjects(apiConfig, {
            keyword: '',
            sort: 'heat',
            limit: 12,
            filter: {
              type: [subj.type],
              tag: taxData.genres.slice(0, 2),
              nsfw: false,
            },
          })
            .then((r) => {
              if (!alive) return;
              setRecs((r.data || []).filter((x) => x.id !== effectiveBgmId).slice(0, 10));
            })
            .catch(() => {});
        }
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : t.errorLoad);
        setLoading(false);
      }
    };
    run();
    return () => {
      alive = false;
    };
  }, [bgmId, localId, apiConfig, loadLocal, t.errorLoad]);

  const titles = useMemo(() => {
    if (subject) return displayTitle(subject.name_cn, subject.name, locale);
    if (savedItem) return displayTitle(savedItem.title, savedItem.altTitle, locale);
    return { primary: '', secondary: '' };
  }, [subject, savedItem, locale]);

  const coverUrl =
    subject?.images?.large ||
    subject?.images?.common ||
    subject?.images?.medium ||
    savedItem?.imageUrl ||
    '';

  const mediaType = subject ? bgmTypeToMediaType(subject.type) : savedItem?.mediaType || 'anime';
  const effectiveBgmId = subject?.id || savedItem?.bangumiId || bgmId;

  // Fetch full Comments tab when active
  useEffect(() => {
    if (activeTab !== 'comments' || !effectiveBgmId) return;
    let alive = true;
    setCommentsLoading(true);
    setCommentsError('');
    getSubjectComments(apiConfig, effectiveBgmId, {
      limit: TAB_PAGE_SIZE,
      offset: (commentsPage - 1) * TAB_PAGE_SIZE,
      type: commentStatusFilter,
    })
      .then((res) => {
        if (!alive) return;
        setCommentsList(res.data);
        setCommentsTabTotal(res.total);
      })
      .catch((err) => {
        if (!alive) return;
        console.error('[Kiroku Subject] Failed to load comments tab:', err);
        setCommentsError(err instanceof Error ? err.message : t.errorLoad);
        setCommentsList([]);
      })
      .finally(() => {
        if (alive) setCommentsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeTab, effectiveBgmId, commentsPage, commentStatusFilter, apiConfig, t.errorLoad]);

  // Fetch full Reviews tab when active
  useEffect(() => {
    if (activeTab !== 'reviews' || !effectiveBgmId) return;
    let alive = true;
    setReviewsLoading(true);
    setReviewsError('');
    getSubjectReviews(apiConfig, effectiveBgmId, {
      limit: TAB_PAGE_SIZE,
      offset: (reviewsPage - 1) * TAB_PAGE_SIZE,
    })
      .then((res) => {
        if (!alive) return;
        setReviewsList(res.data);
        setReviewsTabTotal(res.total);
      })
      .catch((err) => {
        if (!alive) return;
        console.error('[Kiroku Subject] Failed to load reviews tab:', err);
        setReviewsError(err instanceof Error ? err.message : t.errorLoad);
        setReviewsList([]);
      })
      .finally(() => {
        if (alive) setReviewsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeTab, effectiveBgmId, reviewsPage, apiConfig, t.errorLoad]);

  // Fetch full review body when a review card is clicked
  useEffect(() => {
    if (!activeReview) {
      setActiveReviewDetail(null);
      return;
    }
    let alive = true;
    setActiveReviewLoading(true);
    setActiveReviewDetail(null);
    getBlogDetail(apiConfig, activeReview.entry.id)
      .then((det) => {
        if (!alive) return;
        setActiveReviewDetail(det);
      })
      .catch((err) => {
        console.error('[Kiroku Subject] Failed to load blog detail:', err);
      })
      .finally(() => {
        if (alive) setActiveReviewLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeReview, apiConfig]);

  // Fetch episode detail + comments when an episode is selected in 章節 tab
  useEffect(() => {
    if (!selectedEp) return;
    let alive = true;
    setEpDetailLoading(true);
    setEpDetail(selectedEp);
    setEpComments([]);
    Promise.all([
      getEpisodeDetail(apiConfig, selectedEp.id).catch((err) => {
        console.error('[Kiroku Episode] Failed to load episode detail:', err);
        return selectedEp;
      }),
      getEpisodeComments(apiConfig, selectedEp.id).catch((err) => {
        console.error('[Kiroku Episode] Failed to load episode comments:', err);
        return [];
      }),
    ])
      .then(([det, cmts]) => {
        if (!alive) return;
        setEpDetail(det);
        setEpComments(cmts);
      })
      .finally(() => {
        if (alive) setEpDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedEp, apiConfig]);

  // Separate mainline vs SP/decimal episodes
  const { mainEps, spEps } = useMemo(() => {
    const sorted = [...episodes].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    const main: BgmEpisode[] = [];
    const sp: BgmEpisode[] = [];
    for (const ep of sorted) {
      if (ep.type === 0 && Number.isInteger(ep.sort)) main.push(ep);
      else sp.push(ep);
    }
    return { mainEps: main, spEps: sp };
  }, [episodes]);

  // Keep only the original Japanese CV per character (filter out Chinese/Mandarin dubs) and deduplicate characters
  const charActorCards = useMemo(() => {
    const CN_DUB_RE = /中国|中國|台湾|台灣|香港|北京|上海|广州|廣州|成都|配音演员|配音演員|配音员|配音員|国语|國語|普通话|普通話|粤语|粵語|中配|台配|港配|华语|華語|Mandarin|Cantonese|Taiwan|Chinese/i;
    const JP_CV_RE = /日本|東京|东京|大阪|京都|神奈川|埼玉|千葉|愛知|福岡|北海道|声優|声优|所属|事務所|事务所|アーツビジョン|大沢事務所|青二|81プロデュース|アイムエンタープライズ|マウスプロモーション|シグマ・セブン|俳協|ラクーンドッグ|ミューレ|スタイルキューブ|響|アニプレックス/i;
    const KANA_RE = /[\u3040-\u30ff]/;

    const seenCharIds = new Set<number>();
    const rows: Array<{
      key: string;
      char: BgmRelatedCharacter;
      actor?: { id: number; name: string };
    }> = [];

    for (const c of characters) {
      if (seenCharIds.has(c.id)) continue;
      seenCharIds.add(c.id);

      const actors = c.actors || [];
      if (actors.length === 0) {
        rows.push({ key: `${c.id}-none`, char: c });
        continue;
      }

      // Filter out clearly Chinese/Mandarin dub actors
      const nonCn = actors.filter((a) => {
        const summary = a.short_summary || '';
        if (CN_DUB_RE.test(summary) && !JP_CV_RE.test(summary)) return false;
        return true;
      });
      const pool = nonCn.length > 0 ? nonCn : actors;

      // Pick the best Japanese CV candidate (prefer JP summary or kana name, else first in Bangumi order)
      const jpPreferred =
        pool.find((a) => JP_CV_RE.test(a.short_summary || '')) ||
        pool.find((a) => KANA_RE.test(a.name || '')) ||
        pool[0];

      rows.push({
        key: `${c.id}-${jpPreferred.id}`,
        char: c,
        actor: { id: jpPreferred.id, name: jpPreferred.name },
      });
    }
    return rows;
  }, [characters]);

  // Key staff avatar cards
  const keyStaffAvatars = useMemo(() => {
    const priorityRoles = ['导演', '监督', '动画制作', '系列构成', '音乐', '人物设定', '原作', '作者', '开发'];
    const scored = persons.map((p) => {
      const idx = priorityRoles.findIndex((r) => p.relation.includes(r));
      return { p, score: idx === -1 ? 99 : idx };
    });
    scored.sort((a, b) => a.score - b.score);
    return scored.slice(0, 18).map((x) => x.p);
  }, [persons]);

  // Grouped staff list for the 製作人員 tab (from p1/staffs/persons with v0/persons fallback)
  const groupedStaff = useMemo(() => {
    const rolePriority = [
      '原作', '导演', '监督', '系列构成', '脚本', '分镜', '演出', '人物设定',
      '总作画监督', '作画监督', '原画', '美术监督', '色彩设计', '摄影监督',
      '剪辑', '音响监督', '音乐', '音乐制作', '动画制作', '制作', '製作',
    ];
    const groups = new Map<
      string,
      {
        roleKey: string;
        roleLabel: string;
        orderHint: number;
        members: Array<{
          id: number;
          name: string;
          nameCN?: string;
          avatar?: string;
          appearEps?: string;
        }>;
      }
    >();

    const getPriority = (roleCn: string, typeId: number) => {
      const idx = rolePriority.findIndex((r) => roleCn.includes(r));
      return idx !== -1 ? idx : 100 + typeId;
    };

    if (staffEntries.length > 0) {
      for (const entry of staffEntries) {
        const s = entry.staff;
        for (const pos of entry.positions || []) {
          const roleRaw = pos.type?.cn || pos.type?.jp || pos.type?.en || '';
          if (!roleRaw) continue;
          const roleLabel = isEn && pos.type?.en ? pos.type.en : tax(roleRaw);
          const group = groups.get(roleRaw) || {
            roleKey: roleRaw,
            roleLabel,
            orderHint: getPriority(roleRaw, pos.type?.id || 999),
            members: [],
          };
          const existing = group.members.find((m) => m.id === s.id);
          if (existing) {
            if (pos.appearEps && !existing.appearEps) existing.appearEps = pos.appearEps;
          } else {
            group.members.push({
              id: s.id,
              name: s.name,
              nameCN: s.nameCN,
              avatar: s.images?.medium || s.images?.grid || s.images?.small,
              appearEps: pos.appearEps?.trim() || undefined,
            });
          }
          groups.set(roleRaw, group);
        }
      }
    } else {
      for (const p of persons) {
        const roleRaw = p.relation || '';
        if (!roleRaw) continue;
        const group = groups.get(roleRaw) || {
          roleKey: roleRaw,
          roleLabel: tax(roleRaw),
          orderHint: getPriority(roleRaw, 999),
          members: [],
        };
        if (!group.members.some((m) => m.id === p.id)) {
          group.members.push({
            id: p.id,
            name: p.name,
            avatar: p.images?.medium || p.images?.grid || p.images?.small,
            appearEps: p.eps?.trim() || undefined,
          });
        }
        groups.set(roleRaw, group);
      }
    }

    return Array.from(groups.values()).sort((a, b) => a.orderHint - b.orderHint);
  }, [staffEntries, persons, isEn, tax]);

  // Split infobox into Basic Info, Music Credits, Staff Credits
  const { basicRows, staffRows, musicRows } = useMemo(() => {
    const basic: Array<{ key: string; value: string; url: string }> = [];
    const staff: Array<{ key: string; value: string }> = [];
    const music: Array<{ key: string; value: string }> = [];
    for (const row of subject?.infobox || []) {
      const val = formatInfoboxValue(row.value);
      if (!val) continue;
      if (MUSIC_KEYS.includes(row.key)) {
        music.push({ key: row.key, value: val });
      } else if (INFO_SKIP_KEYS.has(row.key)) {
        staff.push({ key: row.key, value: val });
      } else {
        basic.push({
          key: row.key,
          value: val,
          url: isLikelyUrl(val) ? normalizeExternalUrl(val) : '',
        });
      }
    }
    return { basicRows: basic, staffRows: staff, musicRows: music };
  }, [subject?.infobox]);

  // Rating histogram data
  const ratingData = useMemo(() => {
    const countMap = subject?.rating?.count;
    if (!countMap) return [];
    return Array.from({ length: 10 }, (_, idx) => {
      const score = String(idx + 1);
      return { score, count: Number(countMap[score] || 0) };
    });
  }, [subject?.rating?.count]);

  const stdDev = useMemo(() => computeRatingStdDev(subject?.rating?.count), [subject?.rating?.count]);
  const controversyLabel =
    stdDev === null ? '—' : stdDev < 1.25 ? t.detail.controversyLow : stdDev < 1.65 ? t.detail.controversyMid : t.detail.controversyHigh;

  const libPercentile = useMemo(
    () => computeLibraryPercentile(savedItem?.rating ?? subject?.rating?.score, allLibItems),
    [savedItem?.rating, subject?.rating?.score, allLibItems],
  );

  // Community collection 5-segment bar
  const colCounts = subject?.collection;
  const colTotal = getTotalCollections(colCounts);
  const colSegments = colCounts
    ? [
        { key: 'wish', label: statusLabel('plan', mediaType), val: colCounts.wish || 0, color: '#7f93c4' },
        { key: 'collect', label: statusLabel('completed', mediaType), val: colCounts.collect || 0, color: '#74ba6f' },
        { key: 'doing', label: statusLabel('watching', mediaType), val: colCounts.doing || 0, color: '#d99a4e' },
        { key: 'on_hold', label: statusLabel('on_hold', mediaType), val: colCounts.on_hold || 0, color: '#a682c4' },
        { key: 'dropped', label: statusLabel('dropped', mediaType), val: colCounts.dropped || 0, color: '#cf6f75' },
      ]
    : [];

  const airStart = subject?.date || getInfoboxFirst(subject?.infobox, ['放送开始', '发行日期', '发售日']) || savedItem?.airDate;
  const airEnd = getInfoboxFirst(subject?.infobox, ['播放结束', '完结日期']) || savedItem?.endDate;
  const displayEpCount =
    mediaType === 'anime'
      ? (mainEps.length || subject?.total_episodes || subject?.eps || savedItem?.totalEpisodes || 0)
      : (subject?.volumes || savedItem?.totalVolumes || 0);

  const checkedSpCount = useMemo(
    () => spEps.filter((ep) => Boolean(savedItem?.checkedSpIds?.includes(ep.id))).length,
    [spEps, savedItem?.checkedSpIds],
  );

  const toggleEpisodeWatched = async (ep: BgmEpisode, isSp: boolean) => {
    if (!savedItem) return;
    if (isSp) {
      const curr = new Set(savedItem.checkedSpIds || []);
      const wasChecked = curr.has(ep.id);
      if (wasChecked) curr.delete(ep.id);
      else curr.add(ep.id);
      const nextSpIds = Array.from(curr);
      const delta = wasChecked ? -1 : 1;
      const nextWatched = Math.max(0, (savedItem.watchedEpisodes || 0) + delta);
      const updated = await upsertLibraryItem({
        id: savedItem.id,
        checkedSpIds: nextSpIds,
        watchedEpisodes: nextWatched,
      });
      setSavedItem(updated);
    } else {
      const curr = new Set(savedItem.checkedEpIds || []);
      if (curr.has(ep.id)) curr.delete(ep.id);
      else curr.add(ep.id);
      const spWatched = (savedItem.checkedSpIds || []).filter((id) => spEps.some((e) => e.id === id)).length;
      const watchedCount = curr.size + spWatched;
      const updated = await upsertLibraryItem({
        id: savedItem.id,
        checkedEpIds: Array.from(curr),
        watchedEpisodes: Math.max(watchedCount, ep.sort && curr.has(ep.id) ? ep.sort + spWatched : watchedCount),
      });
      setSavedItem(updated);
    }
  };

  const handleShare = () => {
    const shareUrl = window.location.href;
    navigator.clipboard?.writeText(shareUrl).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 pt-6">
        <div className="kiroku-card p-10 text-center text-[var(--text-muted)] animate-pulse">{t.loading}</div>
      </div>
    );
  }

  if (error && !savedItem) {
    return (
      <div className="max-w-5xl mx-auto px-4 pt-6 space-y-4">
        <button type="button" onClick={() => navigate(-1)} className="kiroku-pill px-4 py-2 inline-flex items-center gap-2 cursor-pointer">
          <ArrowLeft className="w-4 h-4" />
          {t.back}
        </button>
        <div className="kiroku-card p-8 text-center text-[var(--tint-dropped-fg)]">{error}</div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh">
      {/* Blurred Hero Backdrop */}
      <div className="relative overflow-hidden">
        {coverUrl && (
          <img
            src={coverUrl}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover blur-3xl scale-110 opacity-45 pointer-events-none select-none"
          />
        )}
        <div className="absolute inset-0 pointer-events-none" style={{ background: 'var(--hero-scrim)' }} />

        <div className="relative max-w-6xl mx-auto px-4 md:px-6 pt-4 pb-6 md:pb-8">
          {/* Top Bar */}
          <div className="flex items-center justify-between gap-3 mb-5">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="w-10 h-10 rounded-full flex items-center justify-center bg-black/35 backdrop-blur-md border border-white/15 text-white hover:bg-black/50 cursor-pointer"
              aria-label={t.back}
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleShare}
                className="h-10 px-3.5 rounded-full flex items-center gap-1.5 bg-black/35 backdrop-blur-md border border-white/15 text-white text-[13px] cursor-pointer hover:bg-black/50"
              >
                <Share2 className="w-4 h-4" />
                {copied && <span className="text-[12px]">{t.copied}</span>}
              </button>
              {effectiveBgmId > 0 && (
                <a
                  href={`https://bgm.tv/subject/${effectiveBgmId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-10 px-3.5 rounded-full flex items-center gap-1.5 bg-black/35 backdrop-blur-md border border-white/15 text-white text-[13px] hover:bg-black/50"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span className="hidden sm:inline">Bangumi</span>
                </a>
              )}
            </div>
          </div>

          {/* Hero Split Layout */}
          <div className="flex flex-col lg:flex-row gap-6 lg:gap-8 items-start">
            {/* Poster */}
            <div className="w-44 sm:w-52 lg:w-64 shrink-0 mx-auto lg:mx-0 lg:sticky lg:top-6 shadow-2xl rounded-3xl overflow-hidden border border-white/12">
              <PosterImage src={coverUrl} alt={titles.primary} rounded="rounded-3xl" />
            </div>

            {/* Right Info Stack */}
            <div className="flex-1 min-w-0 w-full space-y-4">
              <div className="text-center lg:text-left">
                <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2 mb-2">
                  <span className="text-[12px] font-medium px-2.5 py-0.5 rounded-full bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] border border-[var(--accent-sage-border)]">
                    {t.media[mediaType]}
                  </span>
                  {(subject?.platform || savedItem?.format) && (
                    <span className="text-[12px] px-2.5 py-0.5 rounded-full bg-[var(--surface-pill)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                      {tax(subject?.platform || savedItem?.format || '')}
                    </span>
                  )}
                  {(subject?.rating?.rank || savedItem?.bangumiRank) ? (
                    <span className="text-[12px] font-semibold tabular-nums px-2.5 py-0.5 rounded-full bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]">
                      Rank #{subject?.rating?.rank || savedItem?.bangumiRank}
                    </span>
                  ) : null}
                </div>

                <h1 className="text-[24px] sm:text-[28px] lg:text-[32px] font-bold tracking-tight leading-tight">
                  {titles.primary}
                </h1>
                {titles.secondary && (
                  <p className="text-[14px] text-[var(--text-secondary)] mt-1">{titles.secondary}</p>
                )}
                {(airStart || airEnd) && (
                  <div className="text-[12px] text-[var(--text-muted)] mt-2 tabular-nums">
                    {t.detail.airRange}：{airStart || '—'} {airEnd ? `→ ${airEnd}` : ''}
                  </div>
                )}
              </div>

              {/* Primary Action Button */}
              <div className="flex flex-wrap justify-center lg:justify-start gap-2.5">
                <button
                  type="button"
                  onClick={() => setSheetOpen(true)}
                  className="h-11 px-5 rounded-full bg-[var(--accent-sage)] text-[#081008] font-semibold text-[14px] inline-flex items-center gap-2 cursor-pointer hover:opacity-95 transition"
                >
                  {savedItem ? (
                    <>
                      <Check className="w-4 h-4" />
                      {statusLabel(savedItem.status, savedItem.mediaType)}
                      {savedItem.rating ? <span className="tabular-nums">· ★{savedItem.rating.toFixed(1)}</span> : null}
                      <ChevronRight className="w-4 h-4 opacity-70" />
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4" />
                      {t.detail.addToCollection}
                      <ChevronRight className="w-4 h-4 opacity-70" />
                    </>
                  )}
                </button>
              </div>

              {/* 3 Compact KPI Tiles */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="kiroku-card-tight p-3.5 text-center">
                  <div className="text-[11px] text-[var(--text-muted)] flex items-center justify-center gap-1">
                    <Star className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                    {t.detail.bgmScore}
                  </div>
                  <div className="text-[20px] font-bold tabular-nums mt-1 text-[var(--accent-cyan)]">
                    {(subject?.rating?.score ?? savedItem?.bangumiScore)?.toFixed(1) || '—'}
                  </div>
                </div>
                <div className="kiroku-card-tight p-3.5 text-center">
                  <div className="text-[11px] text-[var(--text-muted)] flex items-center justify-center gap-1">
                    <Play className="w-3.5 h-3.5 text-[var(--accent-sage)]" />
                    {mediaType === 'anime' ? t.detail.totalEps : t.detail.totalVols}
                  </div>
                  <div className="text-[20px] font-bold tabular-nums mt-1">
                    {displayEpCount > 0 ? displayEpCount : '—'}
                  </div>
                </div>
                <div className="kiroku-card-tight p-3.5 text-center">
                  <div className="text-[11px] text-[var(--text-muted)] flex items-center justify-center gap-1">
                    <Users className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                    {t.detail.voteCount}
                  </div>
                  <div className="text-[18px] sm:text-[20px] font-bold tabular-nums mt-1">
                    {(subject?.rating?.total ?? savedItem?.bangumiVoteCount)?.toLocaleString() || '—'}
                  </div>
                </div>
              </div>

              {/* 5-Segment Community Collection Breakdown */}
              {colCounts && colTotal > 0 && (
                <div className="kiroku-card-tight p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-medium text-[var(--text-secondary)]">{t.detail.collectionBreakdown}</span>
                    <span className="tabular-nums text-[var(--text-muted)]">
                      {t.detail.totalCollections} {colTotal.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex h-2.5 rounded-full overflow-hidden gap-0.5 bg-[var(--surface-pill)]">
                    {colSegments.map((seg) => {
                      const pct = (seg.val / colTotal) * 100;
                      if (pct <= 0) return null;
                      return (
                        <div
                          key={seg.key}
                          style={{ width: `${pct}%`, backgroundColor: seg.color }}
                          title={`${seg.label}: ${seg.val.toLocaleString()}`}
                        />
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] tabular-nums">
                    {colSegments.map((seg) => (
                      <span key={seg.key} className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: seg.color }} />
                        {seg.label} {seg.val.toLocaleString()}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Navigation Tab Bar (without 關聯) */}
      <div
        ref={tabBarRef}
        className="sticky top-0 z-20 bg-[var(--bg-app)]/90 backdrop-blur-xl border-b border-[var(--border-subtle)]"
      >
        <div className="max-w-6xl mx-auto px-4 md:px-6 flex gap-1.5 overflow-x-auto no-scrollbar py-2.5">
          {([
            { id: 'overview', label: t.detail.tabOverview },
            { id: 'episodes', label: t.detail.tabEpisodes },
            { id: 'characters', label: t.detail.tabCharacters },
            { id: 'staff', label: t.detail.tabStaff },
            { id: 'comments', label: t.detail.tabComments },
            { id: 'reviews', label: t.detail.tabReviews },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                if (tab.id !== 'episodes') setSelectedEp(null);
              }}
              className={`px-3.5 py-1.5 text-[13px] font-medium shrink-0 cursor-pointer transition ${
                activeTab === tab.id ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Detail Body Sections */}
      <div className="max-w-6xl mx-auto px-4 md:px-6 space-y-5 mt-4 pb-10">
        {activeTab === 'overview' && (
          <>
        {/* Anitabi.cn Pilgrimage Map Card */}
        {effectiveBgmId > 0 && (
          <section className="kiroku-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 border-[var(--accent-sage-border)]/60">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] flex items-center justify-center shrink-0">
                <MapPin className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-semibold text-[15px]">{t.detail.pilgrimageTitle}</h2>
                <p className="text-[12px] text-[var(--text-secondary)] mt-0.5 tabular-nums">
                  {anitabi && anitabi.pointsLength && anitabi.pointsLength > 0
                    ? `${fmt(t.detail.pilgrimageSpots, { n: anitabi.pointsLength })}${anitabi.city ? ` · ${anitabi.city}` : ''}`
                    : t.detail.pilgrimageCheck}
                </p>
              </div>
            </div>
            <a
              href={`https://anitabi.cn/map?bangumiId=${effectiveBgmId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-4 rounded-full bg-[var(--accent-sage)] text-[#081008] font-semibold text-[13px] inline-flex items-center justify-center gap-1.5 shrink-0 hover:opacity-95 transition"
            >
              <Compass className="w-4 h-4" />
              {t.detail.pilgrimageBtn}
              {anitabi && anitabi.pointsLength ? ` · ${anitabi.pointsLength}` : ''}
            </a>
          </section>
        )}

        {/* Synopsis */}
        {(subject?.summary || savedItem?.summary) && (
          <section className="kiroku-card p-5 space-y-3">
            <h2 className="font-semibold text-[16px]">{t.detail.synopsis}</h2>
            <p className="text-[14px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-line">
              {zh(subject?.summary || savedItem?.summary)}
            </p>
            {locale !== 'zh-CN' && subject?.summary && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowOrigSummary((v) => !v)}
                  className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
                >
                  {showOrigSummary ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  [{t.detail.synopsisOrig}]
                </button>
                {showOrigSummary && (
                  <p className="mt-2 p-3.5 rounded-2xl bg-[var(--surface-card-2)] text-[13px] leading-relaxed text-[var(--text-muted)] whitespace-pre-line">
                    {subject.summary}
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {/* Rating & Distribution + Basic Info (2-col on laptop) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Rating Card */}
          <section className="kiroku-card p-5 space-y-4 min-w-0">
            <h2 className="font-semibold text-[16px]">{t.detail.ratingSection}</h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)]">
                <div className="text-[11px] text-[var(--text-muted)]">{t.detail.myScore}</div>
                <div className="text-[26px] font-bold tabular-nums text-[var(--accent-sage)] mt-0.5">
                  {savedItem?.rating ? savedItem.rating.toFixed(1) : '—'}
                </div>
              </div>
              <div className="p-3.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)]">
                <div className="text-[11px] text-[var(--text-muted)]">{t.detail.bgmScore}</div>
                <div className="text-[26px] font-bold tabular-nums text-[var(--accent-cyan)] mt-0.5">
                  {subject?.rating?.score ? subject.rating.score.toFixed(1) : '—'}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 text-[12px] text-[var(--text-secondary)]">
              <span className="kiroku-pill px-3 py-1 tabular-nums">
                {t.detail.controversy}：{controversyLabel}
                {stdDev !== null ? ` (${stdDev.toFixed(2)})` : ''}
              </span>
              {libPercentile !== null && (
                <span className="kiroku-pill px-3 py-1 tabular-nums">
                  {t.detail.libPercentile}：{libPercentile}%
                </span>
              )}
            </div>
            {ratingData.length > 0 && (
              <div className="min-w-0">
                <div className="text-[12px] text-[var(--text-muted)] mb-2">{t.detail.ratingDist}</div>
                <div className="h-40 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ratingData} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                      <XAxis dataKey="score" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 10 }} axisLine={false} tickLine={false} />
                      <Tooltip
                        cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                        contentStyle={{
                          background: 'var(--surface-card)',
                          border: '1px solid var(--border-strong)',
                          borderRadius: 12,
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                        {ratingData.map((d) => (
                          <Cell key={d.score} fill="var(--accent-sage)" fillOpacity={0.85} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </section>

          {/* Infobox Details Card */}
          {basicRows.length > 0 && (
            <section className="kiroku-card p-5 space-y-3 min-w-0">
              <h2 className="font-semibold text-[16px]">{t.detail.infobox}</h2>
              <div className="divide-y divide-[var(--border-subtle)] max-h-[340px] overflow-y-auto pr-1">
                {basicRows.map((row, idx) => (
                  <div key={`${row.key}-${idx}`} className="py-2.5 flex justify-between gap-4 text-[13px]">
                    <span className="text-[var(--text-muted)] shrink-0">{tax(row.key)}</span>
                    {row.url ? (
                      <a
                        href={row.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="kiroku-pill-active px-2.5 py-0.5 text-[12px] inline-flex items-center gap-1 shrink-0"
                        title={row.url}
                      >
                        {t.openLink}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="text-right break-words min-w-0">{zh(row.value)}</span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Characters (Keyed by (character_id, actor_id)) */}
        {charActorCards.length > 0 && (
          <section className="kiroku-card p-5 space-y-3.5">
            <h2 className="font-semibold text-[16px]">{t.detail.characters}</h2>
            <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
              {charActorCards.map(({ key, char, actor }) => (
                <div
                  key={key}
                  onClick={() => navigate(`/character/${char.id}`)}
                  className="w-[126px] shrink-0 p-3 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage-border)] flex flex-col items-center text-center cursor-pointer transition"
                >
                  <AvatarImage
                    src={char.images?.medium || char.images?.grid || char.images?.large}
                    alt={char.name}
                    size="w-16 h-16"
                  />
                  <div className="text-[13px] font-medium mt-2 line-clamp-1 w-full">{zh(char.name)}</div>
                  <div className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--surface-pill)] text-[var(--text-secondary)] mt-1">
                    {tax(char.relation)}
                  </div>
                  {actor && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/person/${actor.id}`);
                      }}
                      className="text-[11px] text-[var(--accent-sage)] hover:underline mt-1.5 line-clamp-1 w-full cursor-pointer"
                    >
                      CV: {zh(actor.name)}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Staff & Studio Avatars + Collapsible Credits + Music Credits */}
        {(keyStaffAvatars.length > 0 || staffRows.length > 0 || musicRows.length > 0) && (
          <section className="kiroku-card p-5 space-y-4">
            <h2 className="font-semibold text-[16px]">{t.detail.staff}</h2>

            {keyStaffAvatars.length > 0 && (
              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                {keyStaffAvatars.map((p, idx) => (
                  <button
                    key={`${p.id}-${p.relation}-${idx}`}
                    type="button"
                    onClick={() => navigate(`/person/${p.id}`)}
                    className="w-[116px] shrink-0 p-3 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage-border)] flex flex-col items-center text-center cursor-pointer transition"
                  >
                    <AvatarImage
                      src={p.images?.medium || p.images?.grid || p.images?.large}
                      alt={p.name}
                      size="w-14 h-14"
                    />
                    <div className="text-[12px] font-medium mt-2 line-clamp-1 w-full">{zh(p.name)}</div>
                    <div className="text-[10px] text-[var(--accent-sage)] line-clamp-1 mt-0.5">{tax(p.relation)}</div>
                  </button>
                ))}
              </div>
            )}

            {staffRows.length > 0 && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowAllStaff((v) => !v)}
                  className="text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {showAllStaff ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  {t.detail.staffCredits} ({staffRows.length})
                </button>
                {showAllStaff && (
                  <div className="divide-y divide-[var(--border-subtle)] rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] px-4">
                    {staffRows.map((row, idx) => {
                      const isLong = LONG_STAFF_KEYS.has(row.key) || row.value.length > 90;
                      const expanded = Boolean(expandedStaffRows[row.key]);
                      return (
                        <div key={`${row.key}-${idx}`} className="py-2.5 flex justify-between gap-4 text-[12px]">
                          <span className="text-[var(--text-muted)] shrink-0">{tax(row.key)}</span>
                          <div className="text-right min-w-0">
                            <div className={isLong && !expanded ? 'line-clamp-2' : ''}>{zh(row.value)}</div>
                            {isLong && (
                              <button
                                type="button"
                                onClick={() => setExpandedStaffRows((p) => ({ ...p, [row.key]: !p[row.key] }))}
                                className="text-[11px] text-[var(--accent-sage)] mt-0.5 cursor-pointer hover:underline"
                              >
                                {expanded ? t.collapse : t.expand}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {musicRows.length > 0 && (
              <div className="space-y-2 pt-1 border-t border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => setShowMusic((v) => !v)}
                  className="text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Music className="w-4 h-4 text-[var(--accent-sage)]" />
                  {t.detail.musicCredits} ({musicRows.length})
                  {showMusic ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                {showMusic && (
                  <div className="divide-y divide-[var(--border-subtle)] rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] px-4">
                    {musicRows.map((row, idx) => (
                      <div key={`${row.key}-${idx}`} className="py-2.5 flex justify-between gap-4 text-[12px]">
                        <span className="text-[var(--text-muted)] shrink-0">{tax(row.key)}</span>
                        <span className="text-right break-words min-w-0">{zh(row.value)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Episodes (Mainline vs Collapsed SP) */}
        {episodes.length > 0 && (
          <section className="kiroku-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-[16px]">
                {t.detail.episodes}
                <span className="text-[13px] font-normal text-[var(--text-muted)] ml-2 tabular-nums">
                  {t.detail.episodesMain} {savedItem ? `${savedItem.watchedEpisodes || 0}/${mainEps.length + checkedSpCount}` : mainEps.length}
                  {spEps.length > 0 && checkedSpCount > 0 ? ` · SP ${checkedSpCount}/${spEps.length}` : ''}
                </span>
              </h2>
              {!savedItem && (
                <span className="text-[11px] text-[var(--text-muted)] hidden sm:inline">{t.detail.saveToTrack}</span>
              )}
            </div>

            {mainEps.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {mainEps.map((ep) => {
                  const checked =
                    Boolean(savedItem?.checkedEpIds?.includes(ep.id)) ||
                    Boolean(savedItem && (savedItem.watchedEpisodes || 0) >= ep.sort);
                  const epTitle = displayTitle(ep.name_cn, ep.name, locale).primary;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      disabled={!savedItem}
                      onClick={() => toggleEpisodeWatched(ep, false)}
                      className={`p-3 rounded-2xl border text-left flex items-center gap-3 transition ${
                        savedItem ? 'cursor-pointer hover:border-[var(--accent-sage-border)]' : 'cursor-default'
                      } ${
                        checked
                          ? 'bg-[var(--tint-completed-bg)] border-[var(--tint-completed-fg)]/35'
                          : 'bg-[var(--surface-card-2)] border-[var(--border-subtle)]'
                      }`}
                    >
                      <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-[12px] font-semibold tabular-nums shrink-0 ${
                          checked
                            ? 'bg-[var(--accent-sage)] text-[#081008]'
                            : 'bg-[var(--surface-pill)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {checked ? <Check className="w-4 h-4" /> : String(ep.sort).padStart(2, '0')}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium truncate">{epTitle || fmt(t.detail.epPrefix, { n: ep.sort })}</div>
                        <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                          {ep.airdate || '—'}{ep.duration ? ` · ${ep.duration}` : ''}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-[13px] text-[var(--text-muted)]">{t.detail.episodesEmpty}</div>
            )}

            {spEps.length > 0 && (
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => setShowSpEps((v) => !v)}
                  className="text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer tabular-nums"
                >
                  {showSpEps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  {t.detail.episodesSp} ({savedItem ? `${checkedSpCount}/${spEps.length}` : spEps.length})
                </button>
                {showSpEps && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 mt-3">
                    {spEps.map((ep) => {
                      const checked = Boolean(savedItem?.checkedSpIds?.includes(ep.id));
                      const epTitle = displayTitle(ep.name_cn, ep.name, locale).primary;
                      return (
                        <button
                          key={ep.id}
                          type="button"
                          disabled={!savedItem}
                          onClick={() => toggleEpisodeWatched(ep, true)}
                          className={`p-3 rounded-2xl border text-left flex items-center gap-3 transition ${
                            savedItem ? 'cursor-pointer hover:border-[var(--tint-plan-fg)]/60' : 'cursor-default'
                          } ${
                            checked
                              ? 'bg-[var(--tint-plan-bg)] border-[var(--tint-plan-fg)]/50'
                              : 'bg-[var(--surface-card-2)] border-[var(--border-subtle)]'
                          }`}
                        >
                          <div
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold tabular-nums shrink-0 inline-flex items-center gap-1 ${
                              checked
                                ? 'bg-[var(--tint-plan-fg)] text-[#081008]'
                                : 'bg-[var(--surface-pill)] text-[var(--text-secondary)]'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                            {ep.type === 1 ? `SP ${ep.sort}` : `${ep.sort}`}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[12px] font-medium truncate">{epTitle}</div>
                            <div className="text-[11px] text-[var(--text-muted)] tabular-nums">{ep.airdate || '—'}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Recommendations */}
        {recs.length > 0 && (
          <section className="kiroku-card p-5 space-y-3">
            <h2 className="font-semibold text-[16px]">{t.detail.recommendations}</h2>
            <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
              {recs.map((rec) => {
                const rTitle = displayTitle(rec.name_cn, rec.name, locale).primary;
                return (
                  <div
                    key={rec.id}
                    onClick={() => navigate(`/subject/${rec.id}`)}
                    className="w-[116px] shrink-0 cursor-pointer group"
                  >
                    <PosterImage
                      src={rec.images?.medium || rec.images?.common || rec.images?.large}
                      alt={rTitle}
                      rounded="rounded-2xl"
                    />
                    <div className="text-[12px] font-medium leading-snug line-clamp-2 mt-2 group-hover:text-[var(--accent-sage)]">
                      {rTitle}
                    </div>
                    {rec.rating?.score ? (
                      <div className="text-[11px] text-[var(--accent-cyan)] tabular-nums mt-0.5">
                        ★ {rec.rating.score.toFixed(1)}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Raw Crowd Tag Cloud */}
        {subject?.tags && subject.tags.length > 0 && (
          <section className="kiroku-card p-5 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold text-[16px]">{t.detail.rawTags}</h2>
              <span className="text-[11px] text-[var(--text-muted)]">{t.detail.rawTagsNote}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {subject.tags.map((tag) => (
                <button
                  key={tag.name}
                  type="button"
                  onClick={() => navigate(`/discover?tag=${encodeURIComponent(tag.name)}`)}
                  className="kiroku-pill px-3 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--accent-sage)] cursor-pointer tabular-nums"
                >
                  {zh(tag.name)} <span className="text-[var(--text-muted)] ml-0.5">{tag.count}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Community Discussion (Reviews + Board + CommentsBox rendered directly + direct links) */}
        {effectiveBgmId > 0 && (
          <section className="kiroku-card p-5 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-[16px] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[var(--accent-sage)]" />
                {t.detail.community}
              </h2>
              <div className="flex flex-wrap gap-2">
                <a
                  href={`https://bgm.tv/subject/${effectiveBgmId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="kiroku-pill-active px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5"
                >
                  {t.detail.viewOnBgm} <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href={`https://zh.moegirl.org.cn/index.php?search=${encodeURIComponent(subject?.name_cn || subject?.name || savedItem?.title || '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="kiroku-pill px-3 py-1.5 text-[12px] text-[var(--accent-sage)] border-[var(--accent-sage-border)] inline-flex items-center gap-1.5"
                >
                  {t.detail.moegirl} <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>

            {/* 評論 Preview */}
            <div className="space-y-3 pt-2 border-t border-[var(--border-subtle)]">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-[14px] flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-[var(--accent-sage)]" />
                  {t.detail.reviews}
                  {reviewsTotal > 0 && (
                    <span className="text-[12px] font-normal text-[var(--text-muted)] tabular-nums">({reviewsTotal})</span>
                  )}
                </h3>
                <button
                  type="button"
                  onClick={() => jumpToTab('reviews')}
                  className="kiroku-pill px-3 py-1 text-[12px] font-medium text-[var(--accent-sage)] cursor-pointer inline-flex items-center gap-1"
                >
                  {t.detail.moreReviews}
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              {reviewsPreview.length === 0 ? (
                <div className="text-[12px] text-[var(--text-muted)] py-2">{t.detail.reviewsEmpty}</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {reviewsPreview.map((rev) => (
                    <button
                      key={rev.id}
                      type="button"
                      onClick={() => setActiveReview(rev)}
                      className="p-3.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage-border)] transition flex flex-col justify-between gap-2.5 text-left cursor-pointer"
                    >
                      <div className="space-y-1.5 w-full">
                        <div className="flex items-center gap-2">
                          <AvatarImage
                            src={isValidReviewIcon(rev.entry.icon) ? rev.entry.icon : (rev.user?.avatar?.medium || rev.user?.avatar?.small)}
                            alt={rev.user?.nickname || ''}
                            size="w-8 h-8"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-semibold line-clamp-1">{zh(rev.entry.title)}</div>
                            <div className="text-[11px] text-[var(--text-muted)] truncate">{rev.user?.nickname}</div>
                          </div>
                        </div>
                        {rev.entry.summary && (
                          <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                            {zh(stripBbcode(rev.entry.summary))}
                          </p>
                        )}
                      </div>
                      <div className="w-full flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
                        <span>{formatUnixStamp(rev.entry.createdAt, isEn)}</span>
                        <span className="text-[var(--accent-sage)]">{t.detail.readFullReview} · {rev.entry.replies} {t.detail.repliesUnit}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 吐槽箱 Preview */}
            <div className="space-y-3 pt-2 border-t border-[var(--border-subtle)]">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-[14px] flex items-center gap-1.5">
                  <MessageSquare className="w-4 h-4 text-[var(--accent-sage)]" />
                  {t.detail.commentsBoxTitle}
                  {commentsTotal > 0 && (
                    <span className="text-[12px] font-normal text-[var(--text-muted)] tabular-nums">({commentsTotal.toLocaleString()})</span>
                  )}
                </h3>
                <button
                  type="button"
                  onClick={() => jumpToTab('comments')}
                  className="kiroku-pill px-3 py-1 text-[12px] font-medium text-[var(--accent-sage)] cursor-pointer inline-flex items-center gap-1"
                >
                  {t.detail.moreComments}
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              {commentsPreview.length === 0 ? (
                <div className="text-[12px] text-[var(--text-muted)] py-2">{t.detail.commentsEmpty}</div>
              ) : (
                <div className="space-y-2.5">
                  {commentsPreview.map((cmt) => {
                    const st = bgmCommentTypeToStatus(cmt.type);
                    return (
                      <div
                        key={cmt.id}
                        className="p-3.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] flex gap-3"
                      >
                        <AvatarImage
                          src={cmt.user?.avatar?.medium || cmt.user?.avatar?.small}
                          alt={cmt.user?.nickname || ''}
                          size="w-9 h-9"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="text-[13px] font-semibold truncate">{cmt.user?.nickname}</span>
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--surface-pill)] text-[var(--text-secondary)]">
                                {statusLabel(st, mediaType)}
                              </span>
                              {cmt.rate > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-[11px] tabular-nums text-[var(--accent-cyan)] font-medium">
                                  <Star className="w-3 h-3 fill-current" />
                                  {cmt.rate}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                              {formatUnixStamp(cmt.updatedAt, isEn)}
                            </span>
                          </div>
                          {cmt.comment && (
                            <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed whitespace-pre-line">
                              {zh(cmt.comment)}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}
          </>
        )}

        {/* TAB 2: 章節 (Episodes list + Episode detail view) */}
        {activeTab === 'episodes' && (
          selectedEp ? (
            <section className="kiroku-card p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedEp(null)}
                  className="kiroku-pill px-3.5 py-1.5 text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {t.detail.epDetailBack}
                </button>
                <a
                  href={`https://bgm.tv/ep/${selectedEp.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="kiroku-pill px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5"
                >
                  {t.detail.viewOnBgm}
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {(() => {
                const ep = epDetail || selectedEp;
                const epTitle = displayTitle(ep.name_cn, ep.name, locale);
                const parsed = parseEpisodeDesc(ep.desc);
                return (
                  <>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-muted)] tabular-nums">
                        <span className="px-2.5 py-0.5 rounded-full bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] font-semibold">
                          {ep.type === 0 ? fmt(t.detail.epPrefix, { n: ep.sort }) : `SP ${ep.sort}`}
                        </span>
                        {ep.airdate && <span>{ep.airdate}</span>}
                        {ep.duration && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {ep.duration}
                          </span>
                        )}
                      </div>
                      <h2 className="text-[20px] font-bold">{epTitle.primary || fmt(t.detail.epPrefix, { n: ep.sort })}</h2>
                      {epTitle.secondary && (
                        <p className="text-[13px] text-[var(--text-muted)]">{epTitle.secondary}</p>
                      )}
                    </div>

                    {epDetailLoading ? (
                      <div className="py-6 text-center text-[13px] text-[var(--text-muted)] animate-pulse">{t.loading}</div>
                    ) : (
                      <>
                        {(parsed.synopsis || parsed.staff.length > 0) && (
                          <div className="space-y-3 pt-2 border-t border-[var(--border-subtle)]">
                            <h3 className="font-semibold text-[14px]">{t.detail.epInfoCredits}</h3>
                            {parsed.synopsis && (
                              <p className="text-[13px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-line">
                                {zh(parsed.synopsis)}
                              </p>
                            )}
                            {parsed.staff.length > 0 && (
                              <div className="divide-y divide-[var(--border-subtle)] rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] px-4">
                                {parsed.staff.map((row, idx) => (
                                  <div key={`${row.key}-${idx}`} className="py-2 flex justify-between gap-4 text-[12px]">
                                    <span className="text-[var(--text-muted)] shrink-0">{tax(row.key)}</span>
                                    <span className="text-right break-words min-w-0">{zh(row.value)}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="space-y-3 pt-2 border-t border-[var(--border-subtle)]">
                          <h3 className="font-semibold text-[14px] flex items-center gap-1.5">
                            <MessageSquare className="w-4 h-4 text-[var(--accent-sage)]" />
                            {t.detail.epComments}
                            <span className="text-[12px] font-normal text-[var(--text-muted)] tabular-nums">
                              ({epComments.length})
                            </span>
                          </h3>
                          {epComments.length === 0 ? (
                            <div className="text-[12px] text-[var(--text-muted)] py-3">{t.detail.epCommentsEmpty}</div>
                          ) : (
                            <div className="space-y-2.5">
                              {epComments.map((c) => (
                                <div
                                  key={c.id}
                                  className="p-3.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] space-y-2"
                                >
                                  <div className="flex gap-3">
                                    <AvatarImage
                                      src={c.user?.avatar?.medium || c.user?.avatar?.small}
                                      alt={c.user?.nickname || ''}
                                      size="w-8 h-8"
                                    />
                                    <div className="min-w-0 flex-1 space-y-1">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[13px] font-semibold truncate">{c.user?.nickname}</span>
                                        <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                          {formatUnixStamp(c.createdAt, isEn)}
                                        </span>
                                      </div>
                                      <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed whitespace-pre-line">
                                        {zh(stripBbcode(c.content))}
                                      </p>
                                    </div>
                                  </div>
                                  {c.replies && c.replies.length > 0 && (
                                    <div className="ml-11 space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                                      {c.replies.map((rep) => (
                                        <div key={rep.id} className="text-[12px] text-[var(--text-secondary)]">
                                          <span className="font-semibold text-[var(--text-primary)] mr-1.5">
                                            {rep.user?.nickname}:
                                          </span>
                                          <span>{zh(stripBbcode(rep.content))}</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </>
                );
              })()}
            </section>
          ) : (
            <section className="kiroku-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-[16px]">
                  {t.detail.tabEpisodes}
                  <span className="text-[13px] font-normal text-[var(--text-muted)] ml-2 tabular-nums">
                    {t.detail.episodesMain} {savedItem ? `${savedItem.watchedEpisodes || 0}/${mainEps.length + checkedSpCount}` : mainEps.length}
                    {spEps.length > 0 ? ` · SP ${spEps.length}` : ''}
                  </span>
                </h2>
              </div>

              {episodes.length === 0 ? (
                <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">{t.detail.episodesEmpty}</div>
              ) : (
                <>
                  {mainEps.length > 0 && (
                    <div className="divide-y divide-[var(--border-subtle)] rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)]">
                      {mainEps.map((ep) => {
                        const checked =
                          Boolean(savedItem?.checkedEpIds?.includes(ep.id)) ||
                          Boolean(savedItem && (savedItem.watchedEpisodes || 0) >= ep.sort);
                        const epTitle = displayTitle(ep.name_cn, ep.name, locale);
                        return (
                          <div
                            key={ep.id}
                            onClick={() => setSelectedEp(ep)}
                            className="px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--surface-pill)]/50 transition"
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <button
                                type="button"
                                disabled={!savedItem}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleEpisodeWatched(ep, false);
                                }}
                                className={`w-8 h-8 rounded-full flex items-center justify-center text-[12px] font-semibold tabular-nums shrink-0 ${
                                  savedItem ? 'cursor-pointer' : 'cursor-default'
                                } ${
                                  checked
                                    ? 'bg-[var(--accent-sage)] text-[#081008]'
                                    : 'bg-[var(--surface-pill)] text-[var(--text-secondary)]'
                                }`}
                              >
                                {checked ? <Check className="w-4 h-4" /> : String(ep.sort).padStart(2, '0')}
                              </button>
                              <div className="min-w-0 flex-1">
                                <div className="text-[13px] font-medium truncate">
                                  {epTitle.primary || fmt(t.detail.epPrefix, { n: ep.sort })}
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                  {ep.airdate || '—'}
                                  {ep.duration ? ` · ${ep.duration}` : ''}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 text-[11px] text-[var(--text-muted)] tabular-nums">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--surface-pill)]">
                                <MessageSquare className="w-3 h-3" />
                                {ep.comment ?? 0}
                              </span>
                              <ChevronRight className="w-4 h-4 opacity-60" />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {spEps.length > 0 && (
                    <div className="space-y-2.5 pt-2">
                      <h3 className="text-[13px] font-semibold text-[var(--text-secondary)]">
                        {t.detail.episodesSp} ({spEps.length})
                      </h3>
                      <div className="divide-y divide-[var(--border-subtle)] rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)]">
                        {spEps.map((ep) => {
                          const checked = Boolean(savedItem?.checkedSpIds?.includes(ep.id));
                          const epTitle = displayTitle(ep.name_cn, ep.name, locale);
                          return (
                            <div
                              key={ep.id}
                              onClick={() => setSelectedEp(ep)}
                              className="px-4 py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--surface-pill)]/50 transition"
                            >
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <button
                                  type="button"
                                  disabled={!savedItem}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleEpisodeWatched(ep, true);
                                  }}
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold tabular-nums shrink-0 inline-flex items-center gap-1 ${
                                    savedItem ? 'cursor-pointer' : 'cursor-default'
                                  } ${
                                    checked
                                      ? 'bg-[var(--tint-plan-fg)] text-[#081008]'
                                      : 'bg-[var(--surface-pill)] text-[var(--text-secondary)]'
                                  }`}
                                >
                                  {checked && <Check className="w-3 h-3" />}
                                  {ep.type === 1 ? `SP ${ep.sort}` : `${ep.sort}`}
                                </button>
                                <div className="min-w-0 flex-1">
                                  <div className="text-[13px] font-medium truncate">{epTitle.primary}</div>
                                  <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                    {ep.airdate || '—'}
                                    {ep.duration ? ` · ${ep.duration}` : ''}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 text-[11px] text-[var(--text-muted)] tabular-nums">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--surface-pill)]">
                                  <MessageSquare className="w-3 h-3" />
                                  {ep.comment ?? 0}
                                </span>
                                <ChevronRight className="w-4 h-4 opacity-60" />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          )
        )}

        {/* TAB 3: 角色 (Full Characters list) */}
        {activeTab === 'characters' && (
          <section className="kiroku-card p-5 space-y-4">
            <h2 className="font-semibold text-[16px]">
              {t.detail.tabCharacters}
              {charActorCards.length > 0 && (
                <span className="text-[13px] font-normal text-[var(--text-muted)] ml-2 tabular-nums">
                  ({charActorCards.length})
                </span>
              )}
            </h2>
            {charActorCards.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">{t.noResults}</div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {charActorCards.map(({ key, char, actor }) => (
                  <div
                    key={key}
                    onClick={() => navigate(`/character/${char.id}`)}
                    className="p-4 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage-border)] flex gap-3.5 cursor-pointer transition"
                  >
                    <AvatarImage
                      src={char.images?.medium || char.images?.grid || char.images?.large}
                      alt={char.name}
                      size="w-16 h-16"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[15px] truncate">{zh(char.name)}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--surface-pill)] text-[var(--text-secondary)] shrink-0">
                          {tax(char.relation)}
                        </span>
                      </div>
                      {actor && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/person/${actor.id}`);
                          }}
                          className="text-[12px] text-[var(--accent-sage)] hover:underline cursor-pointer block"
                        >
                          CV: {zh(actor.name)}
                        </button>
                      )}
                      {char.summary && (
                        <p className="text-[12px] text-[var(--text-muted)] line-clamp-3 leading-relaxed pt-0.5">
                          {zh(char.summary)}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 4: 製作人員 (Clean Staff List grouped by role, zero 討論 badges) */}
        {activeTab === 'staff' && (
          <section className="kiroku-card p-5 space-y-5">
            <h2 className="font-semibold text-[16px]">
              {t.detail.tabStaff}
              {groupedStaff.length > 0 && (
                <span className="text-[13px] font-normal text-[var(--text-muted)] ml-2 tabular-nums">
                  ({groupedStaff.reduce((acc, g) => acc + g.members.length, 0)})
                </span>
              )}
            </h2>

            {groupedStaff.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
                {t.detail.staffEmpty}
              </div>
            ) : (
              <div className="space-y-5">
                {groupedStaff.map((group) => (
                  <div key={group.roleKey} className="space-y-2.5">
                    <h3 className="text-[13px] font-semibold text-[var(--accent-sage)] flex items-center gap-2">
                      <span>{group.roleLabel}</span>
                      <span className="text-[11px] font-normal text-[var(--text-muted)] tabular-nums">
                        ({group.members.length})
                      </span>
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {group.members.map((m) => {
                        const localizedCn = m.nameCN ? zh(m.nameCN) : '';
                        const origName = m.name;
                        const showCn = Boolean(localizedCn) && localizedCn !== origName && localizedCn !== zh(origName);
                        return (
                          <button
                            key={`${group.roleKey}-${m.id}`}
                            type="button"
                            onClick={() => navigate(`/person/${m.id}`)}
                            className="p-3 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage-border)] flex items-center gap-3 text-left cursor-pointer transition"
                          >
                            <AvatarImage src={m.avatar} alt={origName} size="w-10 h-10" />
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] font-medium truncate text-[var(--text-primary)]">
                                {origName}
                              </div>
                              {showCn && (
                                <div className="text-[11px] text-[var(--text-secondary)] truncate">
                                  {localizedCn}
                                </div>
                              )}
                              {m.appearEps && (
                                <div className="text-[11px] text-[var(--text-muted)] tabular-nums truncate mt-0.5">
                                  {t.detail.staffParticipatePrefix}: {m.appearEps}
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 5: 吐槽 (Full Comments list with status filter pills) */}
        {activeTab === 'comments' && (
          <section className="kiroku-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-[16px] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[var(--accent-sage)]" />
                {t.detail.commentsBoxTitle}
                {commentsTabTotal > 0 && (
                  <span className="text-[13px] font-normal text-[var(--text-muted)] tabular-nums">
                    ({commentsTabTotal.toLocaleString()})
                  </span>
                )}
              </h2>
              {effectiveBgmId > 0 && (
                <a
                  href={`https://bgm.tv/subject/${effectiveBgmId}/comments`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="kiroku-pill px-3 py-1 text-[12px] inline-flex items-center gap-1"
                >
                  {t.detail.viewOnBgm} <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {([
                { type: 0, label: t.status.all },
                { type: 1, label: statusLabel('plan', mediaType) },
                { type: 2, label: statusLabel('completed', mediaType) },
                { type: 3, label: statusLabel('watching', mediaType) },
                { type: 4, label: statusLabel('on_hold', mediaType) },
                { type: 5, label: statusLabel('dropped', mediaType) },
              ] as const).map((opt) => (
                <button
                  key={opt.type}
                  type="button"
                  onClick={() => {
                    setCommentStatusFilter(opt.type);
                    setCommentsPage(1);
                  }}
                  className={`px-3 py-1.5 text-[12px] font-medium shrink-0 cursor-pointer ${
                    commentStatusFilter === opt.type ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {commentsLoading ? (
              <div className="py-8 text-center text-[13px] text-[var(--text-muted)] animate-pulse">{t.loading}</div>
            ) : commentsError ? (
              <div className="py-6 text-center text-[13px] text-[var(--tint-dropped-fg)]">{commentsError}</div>
            ) : commentsList.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">{t.detail.commentsEmpty}</div>
            ) : (
              <div className="space-y-2.5">
                {commentsList.map((cmt) => {
                  const st = bgmCommentTypeToStatus(cmt.type);
                  return (
                    <div
                      key={cmt.id}
                      className="p-3.5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] flex gap-3"
                    >
                      <AvatarImage
                        src={cmt.user?.avatar?.medium || cmt.user?.avatar?.small}
                        alt={cmt.user?.nickname || ''}
                        size="w-9 h-9"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="text-[13px] font-semibold truncate">{cmt.user?.nickname}</span>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--surface-pill)] text-[var(--text-secondary)]">
                              {statusLabel(st, mediaType)}
                            </span>
                            {cmt.rate > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-[11px] tabular-nums text-[var(--accent-cyan)] font-medium">
                                <Star className="w-3 h-3 fill-current" />
                                {cmt.rate}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                            {formatUnixStamp(cmt.updatedAt, isEn)}
                          </span>
                        </div>
                        {cmt.comment && (
                          <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed whitespace-pre-line">
                            {zh(cmt.comment)}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {commentsTabTotal > TAB_PAGE_SIZE && (
              <div className="flex items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={commentsPage <= 1}
                  onClick={() => setCommentsPage((p) => Math.max(1, p - 1))}
                  className="kiroku-pill h-9 px-3 text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  {t.discover.prevPage}
                </button>
                <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                  {fmt(t.discover.pageInfo, {
                    page: commentsPage,
                    totalPages: Math.max(1, Math.ceil(commentsTabTotal / TAB_PAGE_SIZE)),
                  })}
                </span>
                <button
                  type="button"
                  disabled={commentsPage >= Math.ceil(commentsTabTotal / TAB_PAGE_SIZE)}
                  onClick={() => setCommentsPage((p) => p + 1)}
                  className="kiroku-pill h-9 px-3 text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  {t.discover.nextPage}
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </section>
        )}

        {/* TAB 6: 評論 (Full Reviews list) */}
        {activeTab === 'reviews' && (
          <section className="kiroku-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-[16px] flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[var(--accent-sage)]" />
                {t.detail.reviews}
                {reviewsTabTotal > 0 && (
                  <span className="text-[13px] font-normal text-[var(--text-muted)] tabular-nums">
                    ({reviewsTabTotal.toLocaleString()})
                  </span>
                )}
              </h2>
              {effectiveBgmId > 0 && (
                <a
                  href={`https://bgm.tv/blog/create/subject/${effectiveBgmId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="kiroku-pill-active px-3.5 py-1.5 text-[12px] font-semibold inline-flex items-center gap-1.5"
                >
                  <PenSquare className="w-3.5 h-3.5" />
                  {t.detail.writeReview}
                </a>
              )}
            </div>

            {reviewsLoading ? (
              <div className="py-8 text-center text-[13px] text-[var(--text-muted)] animate-pulse">{t.loading}</div>
            ) : reviewsError ? (
              <div className="py-6 text-center text-[13px] text-[var(--tint-dropped-fg)]">{reviewsError}</div>
            ) : reviewsList.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">{t.detail.reviewsEmpty}</div>
            ) : (
              <div className="space-y-3">
                {reviewsList.map((rev) => (
                  <button
                    key={rev.id}
                    type="button"
                    onClick={() => setActiveReview(rev)}
                    className="w-full p-4 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] hover:border-[var(--accent-sage-border)] transition flex gap-3.5 text-left cursor-pointer"
                  >
                    <AvatarImage
                      src={isValidReviewIcon(rev.entry.icon) ? rev.entry.icon : (rev.user?.avatar?.medium || rev.user?.avatar?.small)}
                      alt={rev.user?.nickname || ''}
                      size="w-12 h-12"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="font-semibold text-[15px] leading-snug">{zh(rev.entry.title)}</div>
                      {rev.entry.summary && (
                        <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                          {zh(stripBbcode(rev.entry.summary))}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] tabular-nums">
                        <div className="flex flex-wrap items-center gap-3">
                          <span>{rev.user?.nickname}</span>
                          <span>{formatUnixStamp(rev.entry.createdAt, isEn)}</span>
                          <span>{rev.entry.replies} {t.detail.repliesUnit}</span>
                        </div>
                        <span className="text-[var(--accent-sage)] font-medium">{t.detail.readFullReview} →</span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {reviewsTabTotal > TAB_PAGE_SIZE && (
              <div className="flex items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={reviewsPage <= 1}
                  onClick={() => setReviewsPage((p) => Math.max(1, p - 1))}
                  className="kiroku-pill h-9 px-3 text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  {t.discover.prevPage}
                </button>
                <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                  {fmt(t.discover.pageInfo, {
                    page: reviewsPage,
                    totalPages: Math.max(1, Math.ceil(reviewsTabTotal / TAB_PAGE_SIZE)),
                  })}
                </span>
                <button
                  type="button"
                  disabled={reviewsPage >= Math.ceil(reviewsTabTotal / TAB_PAGE_SIZE)}
                  onClick={() => setReviewsPage((p) => p + 1)}
                  className="kiroku-pill h-9 px-3 text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  {t.discover.nextPage}
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Full Review Reader Sheet */}
      <Sheet
        open={Boolean(activeReview)}
        onClose={() => setActiveReview(null)}
        title={activeReview ? zh(activeReview.entry.title) : ''}
      >
        {activeReview && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <AvatarImage
                  src={activeReview.user?.avatar?.medium || activeReview.user?.avatar?.small}
                  alt={activeReview.user?.nickname || ''}
                  size="w-10 h-10"
                />
                <div className="min-w-0">
                  <div className="text-[14px] font-semibold truncate">{activeReview.user?.nickname}</div>
                  <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                    {formatUnixStamp(activeReviewDetail?.createdAt || activeReview.entry.createdAt, isEn)}
                    {activeReviewDetail?.views ? ` · ${activeReviewDetail.views} ${t.detail.viewsUnit}` : ''}
                    {` · ${activeReviewDetail?.replies ?? activeReview.entry.replies} ${t.detail.repliesUnit}`}
                  </div>
                </div>
              </div>
              <a
                href={`https://bgm.tv/blog/${activeReview.entry.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="kiroku-pill px-3 py-1.5 text-[12px] inline-flex items-center gap-1 shrink-0"
              >
                {t.detail.viewOnBgm}
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <div className="pt-3 border-t border-[var(--border-subtle)]">
              {activeReviewLoading ? (
                <div className="py-8 text-center text-[13px] text-[var(--text-muted)] animate-pulse">
                  {t.loading}
                </div>
              ) : (
                <p className="text-[14px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-line break-words">
                  {zh(
                    stripBbcode(
                      activeReviewDetail?.content || activeReview.entry.summary,
                      true,
                    ),
                  )}
                </p>
              )}
            </div>
          </div>
        )}
      </Sheet>

      {/* Quick Add / Edit Sheet */}
      <QuickAddSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        subject={subject}
        persons={persons}
        existingItem={savedItem}
        mainEpisodeCount={mediaType === 'anime' ? (mainEps.length || undefined) : undefined}
        onSaved={(item) => {
          setSavedItem(item);
          loadLocal(effectiveBgmId);
        }}
        onDeleted={() => {
          setSavedItem(null);
          if (localId && !effectiveBgmId) navigate('/');
        }}
      />
    </div>
  );
}
