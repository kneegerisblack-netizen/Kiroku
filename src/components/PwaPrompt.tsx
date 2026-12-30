import { RefreshCw } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useI18n } from '../i18n';

export function PwaPrompt() {
  const { t } = useI18n();
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh) return null;

  return (
    <div className="fixed bottom-20 md:bottom-6 right-4 z-50 flex items-center gap-3 px-4 py-2.5 rounded-full bg-[var(--surface-card)] border border-[var(--accent-sage-border)] shadow-xl">
      <span className="text-[13px] font-medium">{t.settings.pwaUpdateTitle}</span>
      <button
        type="button"
        onClick={() => updateServiceWorker(true)}
        className="kiroku-pill-active px-3 py-1 text-[12px] font-semibold flex items-center gap-1 cursor-pointer"
      >
        <RefreshCw className="w-3 h-3" />
        {t.settings.pwaReload}
      </button>
    </div>
  );
}
