import { Converter } from 'opencc-js';
import type { LocaleMode } from '../types';

const toTW = Converter({ from: 'cn', to: 'tw' });
const toHK = Converter({ from: 'cn', to: 'hk' });

const twCache = new Map<string, string>();
const hkCache = new Map<string, string>();

const MAX_CACHE = 4000;

function trimCache(cache: Map<string, string>) {
  if (cache.size > MAX_CACHE) {
    const keys = Array.from(cache.keys()).slice(0, 1000);
    for (const k of keys) cache.delete(k);
  }
}

export function convertZh(text: string | undefined | null, locale: LocaleMode): string {
  if (!text) return '';
  if (locale === 'zh-CN' || locale === 'en') return text;
  if (locale === 'zh-TW') {
    const cached = twCache.get(text);
    if (cached !== undefined) return cached;
    const out = toTW(text);
    trimCache(twCache);
    twCache.set(text, out);
    return out;
  }
  if (locale === 'zh-HK') {
    const cached = hkCache.get(text);
    if (cached !== undefined) return cached;
    const out = toHK(text);
    trimCache(hkCache);
    hkCache.set(text, out);
    return out;
  }
  return text;
}

export function displayTitle(
  nameCn: string | undefined,
  nameOrig: string | undefined,
  locale: LocaleMode,
): { primary: string; secondary: string } {
  const cn = (nameCn || '').trim();
  const orig = (nameOrig || '').trim();

  if (locale === 'en') {
    if (orig && cn && orig !== cn) return { primary: orig, secondary: cn };
    return { primary: orig || cn || 'Untitled', secondary: '' };
  }

  if (cn) {
    const converted = convertZh(cn, locale);
    return {
      primary: converted,
      secondary: orig && orig !== cn ? orig : '',
    };
  }
  return { primary: orig || 'Untitled', secondary: '' };
}
