import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { DEFAULT_PREFS, type AppPreferences, type ItemStatus, type LocaleMode, type MediaType } from '../types';
import { zhTW, type TranslationDict } from './zh-TW';
import { en } from './en';
import { convertZh } from '../lib/opencc';
import { localizeTaxonomyLabel } from '../lib/taxonomy';
import type { ApiConfig } from '../lib/bangumi';

const PREFS_KEY = 'kiroku-prefs-v1';

function detectInitialLocale(): LocaleMode {
  const nav = (typeof navigator !== 'undefined' ? navigator.language : '').toLowerCase();
  if (nav.startsWith('zh-hk') || nav.startsWith('zh-mo')) return 'zh-HK';
  if (nav.startsWith('en')) return 'en';
  return 'zh-TW';
}

function loadPrefs(): AppPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS, locale: detectInitialLocale() };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_PREFS, ...parsed };
  } catch {
    return { ...DEFAULT_PREFS, locale: detectInitialLocale() };
  }
}

interface AppContextValue {
  prefs: AppPreferences;
  updatePrefs: (patch: Partial<AppPreferences>) => void;
  locale: LocaleMode;
  isEn: boolean;
  t: TranslationDict;
  fmt: (template: string, vars: Record<string, string | number>) => string;
  zh: (text: string | undefined | null) => string;
  tax: (key: string) => string;
  statusLabel: (status: ItemStatus | 'all', mediaType?: MediaType | 'all') => string;
  apiConfig: ApiConfig;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefs] = useState<AppPreferences>(loadPrefs);

  const updatePrefs = (patch: Partial<AppPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage issues
      }
      return next;
    });
  };

  useEffect(() => {
    const root = document.documentElement;
    if (prefs.theme === 'light') {
      root.classList.add('light');
      root.classList.remove('dark');
    } else {
      root.classList.remove('light');
      root.classList.add('dark');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', prefs.theme === 'light' ? '#f6f6f2' : '#080a08');
  }, [prefs.theme]);

  useEffect(() => {
    document.documentElement.lang =
      prefs.locale === 'en' ? 'en' : prefs.locale === 'zh-CN' ? 'zh-Hans' : 'zh-Hant';
  }, [prefs.locale]);

  const value = useMemo<AppContextValue>(() => {
    const isEn = prefs.locale === 'en';
    const t = isEn ? en : zhTW;
    const fmt = (template: string, vars: Record<string, string | number>) =>
      template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
    const zh = (text: string | undefined | null) => convertZh(text, prefs.locale);
    const tax = (key: string) => localizeTaxonomyLabel(key, prefs.locale);
    const statusLabel = (status: ItemStatus | 'all', mediaType?: MediaType | 'all') => {
      if (status === 'all') return t.status.all;
      if (status === 'watching') {
        if (mediaType === 'book') return t.status.watchingBook;
        if (mediaType === 'game') return t.status.watchingGame;
        return t.status.watching;
      }
      if (status === 'completed') {
        if (mediaType === 'book') return t.status.completedBook;
        if (mediaType === 'game') return t.status.completedGame;
        return t.status.completed;
      }
      if (status === 'plan') {
        if (mediaType === 'book') return t.status.planBook;
        if (mediaType === 'game') return t.status.planGame;
        return t.status.plan;
      }
      if (status === 'on_hold') return t.status.on_hold;
      return t.status.dropped;
    };
    const apiConfig: ApiConfig = {
      proxyBaseUrl: prefs.proxyBaseUrl,
      anitabiProxyUrl: prefs.anitabiProxyUrl,
      token: prefs.bgmToken,
    };
    return { prefs, updatePrefs, locale: prefs.locale, isEn, t, fmt, zh, tax, statusLabel, apiConfig };
  }, [prefs]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useI18n(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useI18n must be used within AppProvider');
  return ctx;
}
