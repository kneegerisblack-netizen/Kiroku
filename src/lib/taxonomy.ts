import type { BgmSubject, LocaleMode, MediaType } from '../types';
import { convertZh } from './opencc';

// === Official Bangumi Taxonomy Whitelists (Canonical SC Keys) ===

export const ANIME_FORMATS = ['TV', 'WEB', 'OVA', '剧场版', '动态漫画', '其他'] as const;
export const ANIME_GENRES = [
  '科幻', '喜剧', '同人', '百合', '校园', '惊悚', '后宫', '机战', '悬疑', '恋爱',
  '奇幻', '推理', '运动', '耽美', '音乐', '战斗', '冒险', '萌系', '穿越', '玄幻',
  '乙女', '恐怖', '历史', '日常', '剧情', '武侠', '短片集', '美食', '职场',
] as const;
export const ANIME_SOURCES = ['原创', '漫画改', '游戏改', '小说改', '动画改', '影视改'] as const;
export const ANIME_AUDIENCES = ['BL', 'GL', '子供向', '女性向', '少女向', '少年向', '青年向', '无cp'] as const;

export const BOOK_FORMATS = ['漫画', '小说', '画集', '绘本', '公式书', '写真', '其他'] as const;
export const BOOK_SERIES_TYPES = ['系列', '单行本'] as const;
export const BOOK_GENRES = [
  '推理', '后宫', '科幻', '百合', '恐怖', '恋爱', '音乐', '爱情', '校园', '穿越',
  '战斗', '运动', '游戏', '武侠', '现实', '奇幻', '惊悚', '搞笑', '日常', '悬疑',
  '剧情', '冒险', '异世界', '历史', '军事', '乙女', '美食', '职场', '玄幻', '机战',
  '言情', '都市', '仙侠', '无限',
] as const;
export const BOOK_SOURCES = ['游戏改', '原创', '小说改', '动画改', '漫画改', '影视改'] as const;
export const BOOK_AUDIENCES = [
  '少年', '少女', '青年', 'BL', '一般向', 'GL', '名著', '儿童', '女性', 'TL', '无cp',
] as const;
export const BOOK_SERIAL_STATUSES = ['已完结', '连载中', '停载'] as const;

export const GAME_AUDIENCES = ['Galgame', '同人', 'BL', '乙女', 'GL'] as const;
export const GAME_GENRES = [
  'AAVG', 'ACT', 'ADV', 'ARPG', 'AVG', 'CCG', 'CRPG', 'DBG', 'DRPG', 'EDU',
  'FPS', 'FTG', 'Fly', 'Horror', 'JRPG', 'MMORPG', 'MOBA', 'MUG', 'PUZ', 'Platform',
  'RAC', 'RPG', 'RTS', 'RTT', 'Rhythm', 'Roguelike', 'SIM', 'SLG', 'SPG', 'SRPG',
  'STG', 'Sandbox', 'Strategy', 'Survival', 'TAB', 'TBS', 'TBT', 'TCG', 'TPS', 'VN', '休闲',
] as const;

// Quick-filter genre chips per scope (canonical SC keys)
export const QUICK_GENRES: Record<MediaType | 'all', readonly string[]> = {
  all: ['日常', '校园', '恋爱', '奇幻', '悬疑', '科幻', '音乐', '喜剧', '战斗', '冒险', '百合', '机战', '运动', '美食'],
  anime: ['日常', '校园', '恋爱', '奇幻', '悬疑', '科幻', '音乐', '喜剧', '战斗', '冒险', '百合', '机战', '萌系', '运动', '美食', '职场', '推理'],
  book: ['校园', '恋爱', '奇幻', '悬疑', '日常', '搞笑', '异世界', '推理', '科幻', '百合', '战斗', '冒险', '历史', '职场'],
  game: ['Galgame', 'ADV', 'RPG', 'JRPG', 'SLG', 'ACT', 'ARPG', 'AVG', 'VN', 'SRPG', 'STG', 'PUZ', 'SIM', 'Roguelike', '休闲'],
};

// Clean English label map for all official Bangumi taxonomy keys
export const EN_TAXONOMY_LABELS: Record<string, string> = {
  // Formats
  TV: 'TV',
  WEB: 'WEB',
  OVA: 'OVA',
  剧场版: 'Movie',
  动态漫画: 'Motion Comic',
  其他: 'Other',
  漫画: 'Manga',
  小说: 'Novel',
  轻小说: 'Light Novel',
  画集: 'Artbook',
  绘本: 'Picture Book',
  公式书: 'Guidebook',
  写真: 'Photobook',
  系列: 'Series',
  单行本: 'One-Shot',
  // Genres
  科幻: 'Sci-Fi',
  喜剧: 'Comedy',
  搞笑: 'Comedy',
  同人: 'Doujin',
  百合: 'Yuri',
  校园: 'School',
  惊悚: 'Thriller',
  后宫: 'Harem',
  机战: 'Mecha',
  悬疑: 'Mystery',
  恋爱: 'Romance',
  爱情: 'Love',
  言情: 'Romance',
  奇幻: 'Fantasy',
  推理: 'Detective',
  运动: 'Sports',
  耽美: 'BL / Danmei',
  音乐: 'Music',
  战斗: 'Action',
  冒险: 'Adventure',
  萌系: 'Cute / Moe',
  穿越: 'Time Travel / Isekai',
  异世界: 'Isekai',
  玄幻: 'Eastern Fantasy',
  仙侠: 'Xianxia',
  乙女: 'Otome',
  恐怖: 'Horror',
  历史: 'Historical',
  日常: 'Slice of Life',
  剧情: 'Drama',
  武侠: 'Wuxia',
  短片集: 'Anthology Shorts',
  美食: 'Gourmet',
  职场: 'Workplace',
  游戏: 'Gaming',
  现实: 'Realism',
  军事: 'Military',
  都市: 'Urban',
  无限: 'Infinite Flow',
  休闲: 'Casual',
  // Sources
  原创: 'Original',
  漫画改: 'Manga Adapt.',
  游戏改: 'Game Adapt.',
  小说改: 'Novel Adapt.',
  动画改: 'Anime Adapt.',
  影视改: 'Live-Action Adapt.',
  // Audiences
  BL: 'BL',
  GL: 'GL',
  子供向: 'Kids',
  儿童: 'Children',
  女性向: 'Josei / Female',
  女性: 'Female',
  少女向: 'Shoujo',
  少女: 'Shoujo',
  少年向: 'Shounen',
  少年: 'Shounen',
  青年向: 'Seinen',
  青年: 'Seinen',
  无cp: 'No Romance',
  一般向: 'General',
  名著: 'Classic',
  TL: 'TL',
  Galgame: 'Galgame',
  // Serial statuses
  已完结: 'Completed',
  连载中: 'Ongoing',
  停载: 'Hiatus',
  // Infobox / Relation common keys
  中文名: 'Chinese Title',
  别名: 'Alias',
  话数: 'Episodes',
  放送开始: 'Start Date',
  播放结束: 'End Date',
  放送星期: 'Broadcast Day',
  官方网站: 'Official Site',
  播放电视台: 'Network',
  动画制作: 'Animation Studio',
  导演: 'Director',
  监督: 'Director',
  系列构成: 'Series Composition',
  脚本: 'Script',
  分镜: 'Storyboard',
  演出: 'Episode Director',
  人物设定: 'Character Design',
  总作画监督: 'Chief Animation Dir.',
  作画监督: 'Animation Director',
  美术监督: 'Art Director',
  色彩设计: 'Color Design',
  摄影监督: 'Photography Dir.',
  剪辑: 'Editing',
  音响监督: 'Sound Director',
  音乐制作: 'Music Production',
  制作: 'Production',
  製作: 'Production',
  声优: 'Voice Actor',
  原作: 'Original Work',
  作者: 'Author',
  插图: 'Illustration',
  出版社: 'Publisher',
  连载杂志: 'Magazine',
  开发: 'Developer',
  发行: 'Publisher',
  平台: 'Platform',
  游戏类型: 'Genre',
  发行日期: 'Release Date',
  发售日: 'Release Date',
  发售日期: 'Release Date',
  剧本: 'Scenario',
  原画: 'Original Art',
  主题歌作词: 'Theme Lyrics',
  主题歌作曲: 'Theme Composition',
  主题歌编曲: 'Theme Arrangement',
  主题歌演出: 'Theme Vocals',
  插入歌演出: 'Insert Song Vocals',
  片头曲: 'Opening',
  片尾曲: 'Ending',
  续集: 'Sequel',
  前传: 'Prequel',
  总集篇: 'Recap',
  番外篇: 'Side Story',
  衍生: 'Spin-off',
  书籍: 'Book',
  原声集: 'Soundtrack',
  角色歌: 'Character Song',
  插入歌: 'Insert Song',
  印象曲: 'Image Song',
  角色出演: 'Character Crossover',
  主线故事: 'Main Story',
  不同世界观: 'Alternate World',
  相同世界观: 'Shared World',
  主角: 'Main',
  配角: 'Supporting',
  客串: 'Cameo',
  闲角: 'Minor',
};

export function localizeTaxonomyLabel(key: string, locale: LocaleMode): string {
  if (!key) return '';
  if (locale === 'en') return EN_TAXONOMY_LABELS[key] || key;
  return convertZh(key, locale);
}

export function extractTaxonomy(
  subject: Pick<BgmSubject, 'type' | 'platform' | 'meta_tags' | 'tags' | 'infobox'>,
  mediaType: MediaType,
): {
  format: string;
  subFormat?: string;
  seriesType?: string;
  serialStatus?: string;
  genres: string[];
  source: string[];
  audience: string[];
  rawTags: string[];
} {
  // Rule 1: Deduplicate meta_tags
  const metaSet = new Set(Array.from(new Set(subject.meta_tags || [])));
  const rawTags = Array.from(new Set((subject.tags || []).map((t) => t.name).filter(Boolean)));
  const rawTagSet = new Set(rawTags);

  const pickMatches = (whitelist: readonly string[], includeRawFallback = true): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const k of whitelist) {
      if (metaSet.has(k) && !seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
    if (includeRawFallback && out.length === 0) {
      for (const k of whitelist) {
        if (rawTagSet.has(k) && !seen.has(k)) {
          seen.add(k);
          out.push(k);
        }
      }
    } else if (includeRawFallback) {
      // Also pick any official whitelist items present in raw tags not yet added
      for (const k of whitelist) {
        if (rawTagSet.has(k) && !seen.has(k)) {
          seen.add(k);
          out.push(k);
        }
      }
    }
    return out;
  };

  if (mediaType === 'anime') {
    const formatFromPlatform = (subject.platform || '').trim();
    const matchedFormats = pickMatches(ANIME_FORMATS);
    let format = 'TV';
    if (ANIME_FORMATS.includes(formatFromPlatform as (typeof ANIME_FORMATS)[number])) {
      format = formatFromPlatform;
    } else if (formatFromPlatform === '剧场版' || metaSet.has('剧场版')) {
      format = '剧场版';
    } else if (matchedFormats.length > 0) {
      format = matchedFormats[0];
    }
    return {
      format,
      genres: pickMatches(ANIME_GENRES),
      source: pickMatches(ANIME_SOURCES),
      audience: pickMatches(ANIME_AUDIENCES),
      rawTags,
    };
  }

  if (mediaType === 'book') {
    const matchedFormats = pickMatches(BOOK_FORMATS);
    let format = matchedFormats[0] || '';
    if (!format) {
      const p = (subject.platform || '').trim();
      if (p.includes('漫画')) format = '漫画';
      else if (p.includes('小说')) format = '小说';
      else if (p.includes('画集')) format = '画集';
      else if (p.includes('绘本')) format = '绘本';
      else if (p.includes('公式')) format = '公式书';
      else if (p.includes('写真')) format = '写真';
      else format = '其他';
    }
    const isLightNovel =
      format === '小说' && (metaSet.has('轻小说') || rawTagSet.has('轻小说') || (subject.platform || '').includes('轻小说'));
    const seriesMatches = pickMatches(BOOK_SERIES_TYPES);
    const serialMatches = pickMatches(BOOK_SERIAL_STATUSES);

    return {
      format,
      subFormat: isLightNovel ? '轻小说' : undefined,
      seriesType: seriesMatches[0] || ((subject.platform || '').includes('系列') ? '系列' : undefined),
      serialStatus: serialMatches[0],
      genres: pickMatches(BOOK_GENRES),
      source: pickMatches(BOOK_SOURCES),
      audience: pickMatches(BOOK_AUDIENCES),
      rawTags,
    };
  }

  // Games / Galgames
  const audience = pickMatches(GAME_AUDIENCES);
  const genres = pickMatches(GAME_GENRES);
  const format = audience.includes('Galgame') || metaSet.has('Galgame') || rawTagSet.has('Galgame') ? 'Galgame' : '游戏';
  return {
    format,
    genres,
    source: [],
    audience,
    rawTags,
  };
}
