import type { BgmInfoboxItem, BgmRelatedPerson, LibraryItem, MediaType } from '../types';

/**
 * Normalize scheme-less URLs from Bangumi infobox (e.g. "bocchi.rocks/tv/" -> "https://bocchi.rocks/tv/")
 */
export function normalizeExternalUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return '';
}

const NON_URL_UNIT_TLDS = new Set([
  'cm', 'mm', 'dm', 'km', 'um', 'nm', 'kg', 'mg', 'lb', 'oz', 'ml', 'hz', 'khz', 'mhz', 'ghz',
  'db', 'gb', 'mb', 'kb', 'tb', 'px', 'pt', 'em', 'ms', 'fps', 'rpm', 'kcal', 'sec', 'min',
]);

export function isLikelyUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes(' ')) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  const match = trimmed.match(/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.([a-z]{2,})(?:(\/[^\s]*))?$/i);
  if (!match) return false;
  const tld = match[1].toLowerCase();
  const hasPath = Boolean(match[2]);
  if (!hasPath && NON_URL_UNIT_TLDS.has(tld)) return false;
  return true;
}

export function formatInfoboxValue(val: BgmInfoboxItem['value']): string {
  if (typeof val === 'string') return val.trim();
  if (Array.isArray(val)) {
    return val
      .map((entry) => {
        if (entry.k) return `${entry.k}: ${entry.v}`;
        return entry.v;
      })
      .filter(Boolean)
      .join(' / ');
  }
  return '';
}

export function getInfoboxValues(infobox: BgmInfoboxItem[] | undefined, keys: string[]): string[] {
  if (!infobox) return [];
  const results: string[] = [];
  for (const item of infobox) {
    if (keys.includes(item.key)) {
      if (typeof item.value === 'string') {
        if (item.value.trim()) results.push(item.value.trim());
      } else if (Array.isArray(item.value)) {
        for (const v of item.value) {
          if (v?.v?.trim()) results.push(v.v.trim());
        }
      }
    }
  }
  return results;
}

export function getInfoboxFirst(infobox: BgmInfoboxItem[] | undefined, keys: string[]): string {
  return getInfoboxValues(infobox, keys)[0] || '';
}

const KNOWN_ANIME_STUDIOS = [
  'J.C.STAFF',
  'Kyoto Animation',
  '京都アニメーション',
  '京都动画',
  'SHAFT',
  'シャフト',
  'CloverWorks',
  'ufotable',
  'MAPPA',
  'WIT STUDIO',
  'BONES',
  'ボンズ',
  'A-1 Pictures',
  'Production I.G',
  'MADHOUSE',
  'マッドハウス',
  'TRIGGER',
  'トリガー',
  'Studio Bind',
  'スタジオバインド',
  'P.A.WORKS',
  '動画工房',
  '动画工房',
  'WHITE FOX',
  'Sunrise',
  'サンライズ',
  'コミックス・ウェーブ・フィルム',
  'CoMix Wave Films',
  'SILVER LINK.',
  'Lerche',
  'LIDENFILMS',
  'Science SARU',
  'サイエンスSARU',
  'TMS Entertainment',
  '東映アニメーション',
  'Toei Animation',
  'スタジオジブリ',
  'Studio Ghibli',
  'スタジオディーン',
  'Studio Deen',
  'ぴえろ',
  'Studio Pierrot',
  'GAINAX',
  'khara',
  'カラー',
  'キネマシトラス',
  'Kinema Citrus',
  'feel.',
  'david production',
  'Orange',
  'オレンジ',
  'CygamesPictures',
  'Passione',
  'パッショーネ',
  'GoHands',
  '8bit',
  'エイトビット',
  'Nexus',
  'TROYCA',
  'バイブリーアニメーションスタジオ',
  'OLM',
  'GONZO',
  'AIC',
  'XEBEC',
  'ZEXCS',
  'サテライト',
  'Satelight',
  "Brain's Base",
  'ブレインズ・ベース',
  'Diomedéa',
  'セブン・アークス',
  'Seven Arcs',
  'TNK',
  'スタジオ五組',
  'Millepensee',
  'project No.9',
  'ENGI',
  'Lay-duce',
  '手塚プロダクション',
  'タツノコプロ',
  'ポリゴン・ピクチュアズ',
  'サンジゲン',
  'グラフィニカ',
  'NUT',
  'スタジオKAI',
  'studio MOTHER',
  'Yostar Pictures',
  'C2C',
  'GEEKTOYS',
  'ZERO-G',
  'ゼロジー',
  'SYNERGYSP',
  'ARVO ANIMATION',
  'スタジオコメット',
  '亜細亜堂',
  '日本アニメーション',
  'ラパントラック',
  'PINE JAM',
  '信号機',
  'マングローブ',
  'C-Station',
  'CONNECT',
  'SIGNAL.MD',
  'ライデンフィルム',
  'サブリメイション',
  'スタジオ雲雀',
  'エイトビット',
];

const COMMITTEE_OR_STAFF_MARKER_RE =
  /製作委員会|制作委员会|応援委員会|應援委員會|製作协力|製作協力|制作协力|制作協力/i;

const NON_STUDIO_COMMITTEE_RE =
  /製作委員会|制作委员会|応援委員会|應援委員會|製作协力|製作協力|制作协力|制作協力|キングレコード|ジェンコ|アスキー|メディアワークス|読売広告社|アニプレックス|Aniplex|KADOKAWA|角川|集英社|講談社|小学館|バンダイ|東宝|フジテレビ|TBS|テレビ東京|MBS|AT-X|BS11|電通|博報堂|ポニーキャニオン|ランティス|ソニー|avex|エイベックス|ブシロード|フロンティアワークス|日本テレビ|NBCユニバーサル|ワーナー|出版|文庫|ブックス|刊|テレビ朝日|毎日放送|朝日放送|文化放送|小学馆|讲谈社|集英社|腾讯|哔哩哔哩|bilibili|爱奇艺|优酷/i;

const STUDIO_CANONICAL_MAP: Record<string, string> = {
  京都动画: '京都アニメーション',
  'Kyoto Animation': '京都アニメーション',
  动画工房: '動画工房',
  シャフト: 'SHAFT',
  マッドハウス: 'MADHOUSE',
  ボンズ: 'BONES',
  トリガー: 'TRIGGER',
  スタジオバインド: 'Studio Bind',
  サンライズ: 'Sunrise',
  'コミックス・ウェーブ・フィルム': 'CoMix Wave Films',
  サイエンスSARU: 'Science SARU',
  東映アニメーション: 'Toei Animation',
  スタジオジブリ: 'Studio Ghibli',
  スタジオディーン: 'Studio Deen',
  ぴえろ: 'Studio Pierrot',
  カラー: 'khara',
  キネマシトラス: 'Kinema Citrus',
  オレンジ: 'Orange',
  パッショーネ: 'Passione',
  エイトビット: '8bit',
  サテライト: 'Satelight',
  'ブレインズ・ベース': "Brain's Base",
  'セブン・アークス': 'Seven Arcs',
  ゼロジー: 'ZERO-G',
  ライデンフィルム: 'LIDENFILMS',
};

const CANONICAL_KNOWN_STUDIOS = new Set(
  KNOWN_ANIME_STUDIOS.map((st) => (STUDIO_CANONICAL_MAP[st] || st).toLowerCase()),
);

/**
 * Returns true if the given string matches a known animation studio in KNOWN_ANIME_STUDIOS.
 */
export function isKnownAnimeStudio(name: string | undefined): boolean {
  const s = (name || '').trim().toLowerCase();
  if (!s) return false;
  return CANONICAL_KNOWN_STUDIOS.has(s);
}

const STUDIO_QUERY_ALIASES: Record<string, string> = {
  京都動畫: '京都アニメーション',
  京阿尼: '京都アニメーション',
  動畫工房: '動画工房',
  東映動畫: 'Toei Animation',
  骨頭社: 'BONES',
  飛碟社: 'ufotable',
  吉卜力: 'Studio Ghibli',
  吉卜力工作室: 'Studio Ghibli',
  日昇: 'Sunrise',
  日昇動畫: 'Sunrise',
  瘋房子: 'MADHOUSE',
  節操社: 'J.C.STAFF',
  霸權社: 'WIT STUDIO',
  扳機社: 'TRIGGER',
  大衛社: 'david production',
  白狐社: 'WHITE FOX',
  銀鏈: 'SILVER LINK.',
  手塚製作: '手塚プロダクション',
  龍之子: 'タツノコプロ',
};

/**
 * If a search query matches a known animation studio (by canonical name, variant, or alias),
 * return the canonical Bangumi studio name to resolve its `person_id`; otherwise return null.
 */
export function matchKnownStudioQuery(query: string | undefined): string | null {
  const s = (query || '').trim();
  if (!s) return null;
  const alias = STUDIO_QUERY_ALIASES[s];
  if (alias) return STUDIO_CANONICAL_MAP[alias] || alias;

  const lower = s.toLowerCase();
  for (const studio of KNOWN_ANIME_STUDIOS) {
    if (studio.toLowerCase() === lower) {
      return STUDIO_CANONICAL_MAP[studio] || studio;
    }
  }
  return null;
}

/**
 * Returns true if the given string contains production committee or staff-cooperation markers.
 */
export function isCommitteeOrStaffString(name: string | undefined): boolean {
  const s = (name || '').trim();
  if (!s) return false;
  return COMMITTEE_OR_STAFF_MARKER_RE.test(s);
}

/**
 * Infer the most probable animation studio name from raw infobox strings (handles `製作委員会 (...)` lists).
 */
export function resolveStudioName(raw: string | undefined): string {
  const s = (raw || '').trim();
  if (!s) return '';

  const lower = s.toLowerCase();
  // 1) Direct match against known animation studios anywhere in the string
  for (const studio of KNOWN_ANIME_STUDIOS) {
    if (lower.includes(studio.toLowerCase())) return STUDIO_CANONICAL_MAP[studio] || studio;
  }

  // 2) Reject committee / staff-cooperation strings that did not match any known animation studio
  if (COMMITTEE_OR_STAFF_MARKER_RE.test(s)) {
    return '';
  }

  // 3) Reject pure publisher/author imprint strings
  if (/（.*(?:刊|文庫|文库|ブックス|KADOKAWA|讲谈社|講談社|集英社|小学馆|小學館).*）|\(.*(?:刊|文庫|文库|ブックス|KADOKAWA).*\)/i.test(s)) {
    return '';
  }

  return STUDIO_CANONICAL_MAP[s] || s;
}

function pickBestStudioCandidate(rawValues: string[]): string {
  let firstNonCommittee = '';
  let firstNonEmpty = '';

  for (const raw of rawValues) {
    const resolved = resolveStudioName(raw);
    if (!resolved) continue;
    if (isKnownAnimeStudio(resolved)) return resolved;
    if (!firstNonCommittee && !NON_STUDIO_COMMITTEE_RE.test(resolved)) {
      firstNonCommittee = resolved;
    }
    if (!firstNonEmpty) firstNonEmpty = resolved;
  }

  return firstNonCommittee || firstNonEmpty;
}

/**
 * Inspect all `动画制作`/`動畫製作` entries BEFORE falling back to `制作`/`製作` in a Bangumi
 * infobox, picking the best studio match and prioritizing known animation studios.
 */
export function resolveStudioFromInfobox(infobox: BgmInfoboxItem[] | undefined): string {
  const primaryValues = getInfoboxValues(infobox, ['动画制作', '動畫製作']);
  const fromPrimary = pickBestStudioCandidate(primaryValues);
  if (fromPrimary) return fromPrimary;

  const fallbackValues = getInfoboxValues(infobox, ['制作', '製作']);
  return pickBestStudioCandidate(fallbackValues);
}

/**
 * Fallback resolver from `/v0/subjects/{id}/persons` credits when infobox lacks studio entries.
 */
export function resolveStudioFromPersons(persons: BgmRelatedPerson[] | undefined): string {
  if (!persons?.length) return '';
  const priorityRoles = ['动画制作', '動畫製作', '制作', '製作'];
  for (const role of priorityRoles) {
    const matches = persons.filter((p) => p.relation === role && p.name?.trim());
    for (const p of matches) {
      const resolved = resolveStudioName(p.name);
      if (resolved && isKnownAnimeStudio(resolved)) return resolved;
    }
    for (const p of matches) {
      const resolved = resolveStudioName(p.name);
      if (resolved && !NON_STUDIO_COMMITTEE_RE.test(resolved)) return resolved;
    }
  }
  return '';
}

export function parseDateToYear(dateStr?: string): number | undefined {
  if (!dateStr) return undefined;
  const m = dateStr.match(/(\d{4})/);
  return m ? Number(m[1]) : undefined;
}

export function parseDurationToMin(duration?: string, fallback = 24): number {
  if (!duration) return fallback;
  const m = duration.match(/(\d+)\s*(?:m|min|分)/i);
  if (m) return Number(m[1]);
  const colon = duration.match(/^(?:(\d+):)?(\d+):(\d+)$/);
  if (colon) {
    const h = Number(colon[1] || 0);
    const min = Number(colon[2] || 0);
    return h * 60 + min || fallback;
  }
  const num = duration.match(/(\d+)/);
  return num ? Number(num[1]) : fallback;
}

export function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatShortDate(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${m}/${d}`;
}

export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeRatingStdDev(countMap?: Record<string, number>): number | null {
  if (!countMap) return null;
  let total = 0;
  let sum = 0;
  for (let i = 1; i <= 10; i++) {
    const c = Number(countMap[String(i)] || 0);
    total += c;
    sum += c * i;
  }
  if (total === 0) return null;
  const mean = sum / total;
  let sq = 0;
  for (let i = 1; i <= 10; i++) {
    const c = Number(countMap[String(i)] || 0);
    sq += c * Math.pow(i - mean, 2);
  }
  return Math.sqrt(sq / total);
}

export function getTotalCollections(col?: {
  wish?: number;
  collect?: number;
  doing?: number;
  on_hold?: number;
  dropped?: number;
}): number {
  if (!col) return 0;
  return (col.wish || 0) + (col.collect || 0) + (col.doing || 0) + (col.on_hold || 0) + (col.dropped || 0);
}

export function computeLibraryPercentile(score: number | undefined, items: LibraryItem[]): number | null {
  if (score === undefined || score === null) return null;
  const scored = items
    .map((i) => i.rating ?? i.bangumiScore)
    .filter((v): v is number => typeof v === 'number' && v > 0);
  if (scored.length < 2) return null;
  const below = scored.filter((v) => v <= score).length;
  return Math.round((below / scored.length) * 100);
}

export function estimateItemHours(item: LibraryItem): number {
  if (item.mediaType === 'anime') {
    if (item.format === '剧场版') {
      const min = item.durationMin || 100;
      return item.status === 'completed' ? min / 60 : (item.watchedEpisodes ? min / 60 : 0);
    }
    const eps = item.watchedEpisodes || (item.status === 'completed' ? item.totalEpisodes || 0 : 0);
    return (eps * (item.durationMin || 24)) / 60;
  }
  if (item.mediaType === 'book') {
    if (item.readingHours && item.readingHours > 0) return item.readingHours;
    const vols = item.readVolumes || 0;
    const chs = item.readChapters || 0;
    return vols * 1.5 + chs * 0.2;
  }
  return item.playtimeHours || 0;
}

export function bgmTypeToMediaType(type: number): MediaType {
  if (type === 1) return 'book';
  if (type === 4) return 'game';
  return 'anime';
}

export function mediaTypeToBgmType(mediaType: MediaType): number {
  if (mediaType === 'book') return 1;
  if (mediaType === 'game') return 4;
  return 2;
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function formatRelativeTime(timestamp: number, isEn: boolean): string {
  const diffMin = Math.max(0, Math.round((Date.now() - timestamp) / 60000));
  if (diffMin < 1) return isEn ? 'just now' : '剛剛';
  if (diffMin < 60) return isEn ? `${diffMin}m ago` : `${diffMin} 分鐘前`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return isEn ? `${diffHr}h ago` : `${diffHr} 小時前`;
  const diffDay = Math.round(diffHr / 24);
  return isEn ? `${diffDay}d ago` : `${diffDay} 天前`;
}

export function stripBbcode(raw: string, preserveNewlines = false): string {
  const cleaned = (raw || '')
    .replace(/\[(?:url|img|size|color|font|align|quote|code|mask|b|i|u|s)[^\]]*\]/gi, '')
    .replace(/\[\/(?:url|img|size|color|font|align|quote|code|mask|b|i|u|s)\]/gi, '');
  if (preserveNewlines) {
    return cleaned
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return cleaned.replace(/\s+/g, ' ').trim();
}

export function formatUnixStamp(tsSec: number | undefined, isEn: boolean): string {
  if (!tsSec || tsSec <= 0) return '';
  const ms = tsSec * 1000;
  const ageDays = (Date.now() - ms) / 86400000;
  if (ageDays >= 0 && ageDays < 14) return formatRelativeTime(ms, isEn);
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function buildCalendarIcs(
  events: Array<{ id: number; title: string; weekday: number; airDate?: string }>,
): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Kiroku//Bangumi Airing Calendar//EN',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Kiroku Airing Schedule',
  ];

  const today = new Date();
  const dayMap = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

  for (const ev of events) {
    // Bangumi weekday 1=Mon..7=Sun -> JS 1..6,0
    const jsDay = ev.weekday === 7 ? 0 : ev.weekday;
    const target = new Date(today);
    const diff = (jsDay - today.getDay() + 7) % 7;
    target.setDate(today.getDate() + diff);
    const y = target.getFullYear();
    const m = String(target.getMonth() + 1).padStart(2, '0');
    const d = String(target.getDate()).padStart(2, '0');
    const dateKey = `${y}${m}${d}`;
    const safeTitle = ev.title.replace(/[,;\\]/g, '\\$&').replace(/\n/g, ' ');

    lines.push(
      'BEGIN:VEVENT',
      `UID:kiroku-bgm-${ev.id}@kiroku.local`,
      `DTSTART;VALUE=DATE:${dateKey}`,
      `RRULE:FREQ=WEEKLY;BYDAY=${dayMap[jsDay]};COUNT=12`,
      `SUMMARY:${safeTitle}`,
      `URL:https://bgm.tv/subject/${ev.id}`,
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function triggerDownload(content: string, filename: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function getNextAirDateForWeekday(weekday: number): Date {
  // Bangumi weekday: 1 = Mon ... 7 = Sun
  const jsDay = weekday === 7 ? 0 : weekday;
  const now = new Date();
  const diff = (jsDay - now.getDay() + 7) % 7;
  const out = new Date(now);
  out.setHours(0, 0, 0, 0);
  out.setDate(now.getDate() + diff);
  return out;
}

export function extractCurrentSeasonFilter(): { label: string; airDateRange: string[]; year: number; month: number } {
  const now = new Date();
  const year = now.getFullYear();
  const m = now.getMonth() + 1;
  const seasonStartMonth = m <= 3 ? 1 : m <= 6 ? 4 : m <= 9 ? 7 : 10;
  const endYear = seasonStartMonth === 10 ? year + 1 : year;
  const endMonth = seasonStartMonth === 10 ? 1 : seasonStartMonth + 3;
  const start = `${year}-${String(seasonStartMonth).padStart(2, '0')}-01`;
  const end = `${endYear}-${String(endMonth).padStart(2, '0')}-01`;
  return {
    label: `${year}-${String(seasonStartMonth).padStart(2, '0')}`,
    airDateRange: [`>=${start}`, `<${end}`],
    year,
    month: seasonStartMonth,
  };
}
