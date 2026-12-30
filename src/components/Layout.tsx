import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { BarChart3, Compass, Library, Settings } from 'lucide-react';
import { useI18n } from '../i18n';
import { BrandMark } from './BrandMark';

const DETAIL_PREFIXES = ['/subject/', '/item/', '/character/', '/person/'];

export function Layout({ children }: { children: React.ReactNode }) {
  const { t, locale, updatePrefs } = useI18n();
  const location = useLocation();
  const isDetailRoute = DETAIL_PREFIXES.some((p) => location.pathname.startsWith(p));

  const navItems = [
    { to: '/', label: t.nav.library, icon: Library, end: true },
    { to: '/discover', label: t.nav.discover, icon: Compass, end: false },
    { to: '/stats', label: t.nav.stats, icon: BarChart3, end: false },
    { to: '/settings', label: t.nav.settings, icon: Settings, end: false },
  ];

  const toggleQuickLang = () => {
    updatePrefs({ locale: locale === 'en' ? 'zh-TW' : 'en' });
  };

  return (
    <div className="min-h-dvh flex flex-col md:flex-row bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Desktop / Tablet Slim Sidebar (>= 768px) */}
      <aside className="hidden md:flex md:flex-col md:w-52 lg:w-56 md:shrink-0 sticky top-0 h-dvh border-r border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 backdrop-blur-xl px-3 py-5 z-30">
        <div className="flex items-center gap-3 px-2.5 mb-7">
          <BrandMark size={32} />
          <div className="min-w-0">
            <div className="font-semibold text-[16px] leading-tight tracking-tight">{t.appName}</div>
            <div className="text-[11px] text-[var(--text-muted)] leading-tight mt-0.5">{t.appSub}</div>
          </div>
        </div>

        <nav className="flex flex-col gap-1.5 flex-1">
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-[14px] font-medium transition-all ${
                  isActive
                    ? 'bg-[var(--accent-sage-soft)] text-[var(--accent-sage)] border border-[var(--accent-sage-border)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-pill)] hover:text-[var(--text-primary)] border border-transparent'
                }`
              }
            >
              <Icon className="w-[18px] h-[18px] shrink-0" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="pt-4 border-t border-[var(--border-subtle)] flex items-center justify-between px-2">
          <button
            type="button"
            onClick={toggleQuickLang}
            className="kiroku-pill px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {locale === 'en' ? 'EN · 切換繁中' : '繁中 · EN'}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact mobile top bar for non-detail routes */}
        {!isDetailRoute && (
          <header className="md:hidden sticky top-0 z-20 flex items-center justify-between px-4 h-13 bg-[var(--bg-app)]/85 backdrop-blur-xl border-b border-[var(--border-subtle)]/70">
            <div className="flex items-center gap-2.5">
              <BrandMark size={26} />
              <span className="font-semibold text-[15px] tracking-tight">{t.appName}</span>
              <span className="text-[11px] text-[var(--text-muted)]">{t.appSub}</span>
            </div>
            <button
              type="button"
              onClick={toggleQuickLang}
              className="kiroku-pill px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] cursor-pointer min-h-[30px]"
            >
              {locale === 'en' ? 'EN' : '繁中'}
            </button>
          </header>
        )}

        <main
          className={`flex-1 min-w-0 ${
            isDetailRoute
              ? 'pb-10'
              : 'pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-12'
          }`}
        >
          {children}
        </main>
      </div>

      {/* Floating Frosted-Glass Pill Bottom Nav (Phone < 768px, hidden on detail routes) */}
      {!isDetailRoute && (
        <nav
          aria-label="Primary"
          className="md:hidden fixed bottom-0 inset-x-0 z-40 pointer-events-none flex justify-center px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
        >
          <div className="pointer-events-auto flex items-center gap-1 p-1.5 rounded-full bg-[var(--surface-nav)] backdrop-blur-2xl border border-[var(--border-strong)] shadow-[0_12px_40px_rgba(0,0,0,0.55)] max-w-[360px] w-full justify-between">
            {navItems.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center flex-1 min-h-[46px] px-2 py-1.5 rounded-full transition-all ${
                    isActive
                      ? 'bg-[var(--accent-sage-soft)] text-[var(--accent-sage)]'
                      : 'text-[var(--text-secondary)]'
                  }`
                }
              >
                <Icon className="w-[18px] h-[18px]" />
                <span className="text-[10px] font-medium mt-0.5 leading-none truncate max-w-full">{label}</span>
              </NavLink>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}
