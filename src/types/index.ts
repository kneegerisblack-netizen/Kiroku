export type MediaType = 'anime' | 'book' | 'game';
export type ItemStatus = 'watching' | 'completed' | 'on_hold' | 'dropped' | 'plan';
export type LocaleMode = 'zh-TW' | 'zh-HK' | 'en' | 'zh-CN';
export type ThemeMode = 'dark' | 'light';
export type LibraryViewMode = 'grid' | 'wall' | 'list' | 'compact';

export interface SubRatings {
  story?: number;
  art?: number;
  music?: number;
  enjoyment?: number;
}

export interface LibraryItem {
  id: string;
  bangumiId?: number;
  mediaType: MediaType;
  format: string;
  subFormat?: string;
  seriesType?: string;
  serialStatus?: string;
  title: string;
  altTitle: string;
  franchiseName?: string;
  seasonNumber?: number;
  genres: string[];
  source: string[];
  audience: string[];
  rawTags: string[];
  status: ItemStatus;
  priority: number; // 1-5
  totalEpisodes?: number;
  watchedEpisodes?: number;
  durationMin?: number;
  totalVolumes?: number;
  readVolumes?: number;
  totalChapters?: number;
  readChapters?: number;
  readingHours?: number;
  playtimeHours?: number;
  routesCleared?: number;
  totalRoutes?: number;
  platform?: string;
  studioOrDev?: string;
  authorOrIllustrator?: string;
  publisher?: string;
  releaseYear?: number;
  airDate?: string;
  endDate?: string;
  startDate?: string;
  completionDate?: string;
  rating?: number; // 0.0 - 10.0, step 0.5
  subRatings?: SubRatings;
  bangumiScore?: number;
  bangumiRank?: number;
  bangumiVoteCount?: number;
  bangumiCollectCount?: number;
  bangumiTotalCollections?: number;
  imageUrl: string;
  summary: string;
  notes: string;
  dropReason?: string;
  isFavorite?: boolean;
  checkedSpIds?: number[];
  checkedEpIds?: number[];
  createdAt: string;
  updatedAt: string;
}

export interface SessionLog {
  id: string;
  itemId: string;
  date: string; // YYYY-MM-DD
  episodesWatched?: number;
  episodeFrom?: number;
  episodeTo?: number;
  volumesRead?: number;
  volumeFrom?: number;
  volumeTo?: number;
  chaptersRead?: number;
  chapterFrom?: number;
  chapterTo?: number;
  hoursLogged?: number;
  isRewatchOrReplay: boolean;
  runNumber?: number;
  note?: string;
}

export interface MetaCacheEntry {
  key: string;
  payload: unknown;
  fetchedAt: number;
  expiresAt: number;
}

// Bangumi API v0 types
export interface BgmImages {
  large?: string;
  common?: string;
  medium?: string;
  small?: string;
  grid?: string;
}

export interface BgmTag {
  name: string;
  count: number;
}

export interface BgmInfoboxItem {
  key: string;
  value: string | Array<{ k?: string; v: string }>;
}

export interface BgmCollection {
  wish: number;
  collect: number;
  doing: number;
  on_hold: number;
  dropped: number;
}

export interface BgmRating {
  rank: number;
  total: number;
  count: Record<string, number>;
  score: number;
}

export interface BgmSubject {
  id: number;
  type: number; // 1 Book, 2 Anime, 3 Music, 4 Game, 6 Real
  name: string;
  name_cn: string;
  summary: string;
  date?: string;
  platform?: string;
  images?: BgmImages;
  image?: string;
  infobox?: BgmInfoboxItem[];
  volumes?: number;
  eps?: number;
  total_episodes?: number;
  rating?: BgmRating;
  rank?: number;
  score?: number;
  collection?: BgmCollection;
  tags?: BgmTag[];
  meta_tags?: string[];
  nsfw?: boolean;
  locked?: boolean;
}

export interface BgmActor {
  id: number;
  name: string;
  type: number;
  career: string[];
  images?: BgmImages;
  short_summary?: string;
  locked?: boolean;
}

export interface BgmRelatedCharacter {
  id: number;
  name: string;
  type: number;
  images?: BgmImages;
  relation: string;
  summary?: string;
  actors?: BgmActor[];
}

export interface BgmRelatedPerson {
  id: number;
  name: string;
  type: number;
  career: string[];
  images?: BgmImages;
  relation: string;
  eps?: string;
}

export interface BgmRelatedSubject {
  id: number;
  type: number;
  name: string;
  name_cn: string;
  images?: BgmImages;
  relation: string;
}

export interface BgmEpisode {
  id: number;
  type: number; // 0 = mainline, 1 = SP, 2 = OP, 3 = ED, 4 = trailer, 5 = MAD, 6 = other
  name: string;
  name_cn: string;
  sort: number;
  ep?: number;
  airdate?: string;
  comment: number;
  duration: string;
  duration_seconds?: number;
  desc?: string;
}

export interface BgmCharacterDetail {
  id: number;
  name: string;
  type: number;
  images?: BgmImages;
  summary: string;
  infobox?: BgmInfoboxItem[];
  gender?: string;
  blood_type?: number;
  birth_year?: number;
  birth_mon?: number;
  birth_day?: number;
  stat: {
    comments: number;
    collects: number;
  };
}

export interface BgmCharacterSubject {
  id: number;
  name: string;
  name_cn: string;
  type: number;
  image?: string;
  staff: string;
}

export interface BgmCharacterPerson {
  id: number;
  name: string;
  type: number;
  career: string[];
  images?: BgmImages;
  subject_id: number;
  subject_type: number;
  subject_name: string;
  subject_name_cn: string;
  staff?: string;
}

export interface BgmPersonDetail {
  id: number;
  name: string;
  type: number;
  career: string[];
  images?: BgmImages;
  summary: string;
  infobox?: BgmInfoboxItem[];
  stat: {
    comments: number;
    collects: number;
  };
}

export interface BgmPersonCharacter {
  id: number;
  name: string;
  type: number;
  images?: BgmImages;
  subject_id: number;
  subject_type: number;
  subject_name: string;
  subject_name_cn: string;
  staff: string;
}

export interface BgmPersonSubject {
  id: number;
  name: string;
  name_cn: string;
  type: number;
  image?: string;
  staff: string;
}

export interface BgmCalendarItem {
  weekday: {
    en: string;
    cn: string;
    ja: string;
    id: number; // 1 = Mon ... 7 = Sun
  };
  items: Array<{
    id: number;
    url: string;
    type: number;
    name: string;
    name_cn: string;
    summary: string;
    air_date: string;
    air_weekday: number;
    rating?: BgmRating;
    rank?: number;
    images?: BgmImages;
    collection?: BgmCollection;
  }>;
}

export interface BgmSearchResponse<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface BgmUserLite {
  id: number;
  username: string;
  nickname: string;
  avatar?: BgmImages;
  sign?: string;
}

export interface BgmSubjectComment {
  id: number;
  user: BgmUserLite;
  type: number; // 1 wish, 2 collect, 3 doing, 4 on_hold, 5 dropped
  rate: number;
  comment: string;
  updatedAt: number;
}

export interface BgmSubjectReview {
  id: number;
  user: BgmUserLite;
  entry: {
    id: number;
    type: number;
    uid: number;
    title: string;
    icon?: string;
    summary: string;
    replies: number;
    public: boolean;
    createdAt: number;
    updatedAt: number;
  };
}

export interface BgmBlogDetail {
  id: number;
  type: number;
  uid: number;
  user: BgmUserLite;
  title: string;
  icon?: string;
  content: string;
  tags?: string[];
  views?: number;
  replies: number;
  createdAt: number;
  updatedAt: number;
}

export interface BgmSubjectStaffEntry {
  staff: {
    id: number;
    name: string;
    nameCN?: string;
    type: number;
    images?: BgmImages;
  };
  positions: Array<{
    type: {
      id: number;
      en: string;
      cn: string;
      jp: string;
    };
    summary?: string;
    appearEps?: string;
  }>;
}

export interface BgmSubjectTopic {
  id: number;
  title: string;
  creatorID: number;
  parentID: number;
  replyCount: number;
  createdAt: number;
  updatedAt: number;
  creator?: BgmUserLite;
}

export interface BgmEpisodeComment {
  id: number;
  mainID: number;
  creatorID: number;
  relatedID: number;
  createdAt: number;
  content: string;
  state: number;
  replies?: BgmEpisodeComment[];
  user: BgmUserLite;
}

export interface AnitabiLite {
  id: number;
  cn?: string;
  title?: string;
  city?: string;
  pointsLength?: number;
  imagesLength?: number;
  cover?: string;
}

export interface AppPreferences {
  locale: LocaleMode;
  theme: ThemeMode;
  proxyBaseUrl: string;
  anitabiProxyUrl: string;
  bgmUsername: string;
  bgmToken: string;
  libraryView: LibraryViewMode;
  collectSortMode: 'collect' | 'total';
  showNsfw: boolean;
}

export const DEFAULT_PREFS: AppPreferences = {
  locale: 'zh-TW',
  theme: 'dark',
  proxyBaseUrl: '/bgm-api',
  anitabiProxyUrl: '/anitabi-api',
  bgmUsername: '',
  bgmToken: '',
  libraryView: 'grid',
  collectSortMode: 'collect',
  showNsfw: false,
};

export const STATUS_ORDER: ItemStatus[] = ['watching', 'completed', 'plan', 'on_hold', 'dropped'];
