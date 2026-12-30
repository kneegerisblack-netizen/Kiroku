import { useMemo, useState } from 'react';
import { Dices, Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Sheet } from './ui/Sheet';
import { PosterImage } from './PosterCard';
import { useI18n } from '../i18n';
import type { LibraryItem } from '../types';

export function SpinWheelModal({
  open,
  onClose,
  planItems,
  allItems,
}: {
  open: boolean;
  onClose: () => void;
  planItems: LibraryItem[];
  allItems: LibraryItem[];
}) {
  const { t, zh, tax, fmt } = useI18n();
  const navigate = useNavigate();
  const [usePriority, setUsePriority] = useState(true);
  const [useLeastGenre, setUseLeastGenre] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [picked, setPicked] = useState<LibraryItem | null>(null);

  const genreCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of allItems) {
      if (item.status === 'completed') {
        for (const g of item.genres) map.set(g, (map.get(g) || 0) + 1);
      }
    }
    return map;
  }, [allItems]);

  const handleSpin = () => {
    if (planItems.length === 0) return;
    setSpinning(true);
    setPicked(null);

    const pool: LibraryItem[] = [];
    for (const item of planItems) {
      let weight = 1;
      if (usePriority) weight *= Math.max(1, item.priority || 3);
      if (useLeastGenre && item.genres.length > 0) {
        const minCount = Math.min(...item.genres.map((g) => genreCounts.get(g) || 0));
        weight *= Math.max(1, 5 - Math.min(4, minCount));
      }
      for (let i = 0; i < Math.round(weight); i++) pool.push(item);
    }

    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks++;
      setPicked(pool[Math.floor(Math.random() * pool.length)]);
      if (ticks >= 12) {
        window.clearInterval(timer);
        setSpinning(false);
      }
    }, 90);
  };

  return (
    <Sheet open={open} onClose={onClose} title={t.library.spinTitle} maxWidth="max-w-md">
      {planItems.length === 0 ? (
        <div className="py-10 text-center text-[var(--text-muted)] text-[14px]">{t.library.spinEmpty}</div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setUsePriority((v) => !v)}
              className={`px-3.5 py-2 text-[13px] cursor-pointer ${usePriority ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'}`}
            >
              {t.library.spinPriorityWeight}
            </button>
            <button
              type="button"
              onClick={() => setUseLeastGenre((v) => !v)}
              className={`px-3.5 py-2 text-[13px] cursor-pointer ${useLeastGenre ? 'kiroku-pill-active' : 'kiroku-pill text-[var(--text-secondary)]'}`}
            >
              {t.library.spinLeastGenre}
            </button>
          </div>

          <div className="p-5 rounded-2xl bg-[var(--surface-card-2)] border border-[var(--border-subtle)] flex flex-col items-center text-center min-h-[240px] justify-center">
            {picked ? (
              <div className={`flex flex-col items-center transition-transform ${spinning ? 'scale-95 opacity-80' : 'scale-100'}`}>
                {!spinning && (
                  <div className="inline-flex items-center gap-1.5 text-[12px] text-[var(--accent-sage)] mb-2.5 font-medium">
                    <Sparkles className="w-3.5 h-3.5" />
                    {t.library.spinResult}
                  </div>
                )}
                <div className="w-28 mb-3">
                  <PosterImage src={picked.imageUrl} alt={picked.title} rounded="rounded-2xl" />
                </div>
                <div className="font-semibold text-[16px] leading-snug">{zh(picked.title)}</div>
                <div className="flex flex-wrap justify-center gap-1.5 mt-2">
                  {picked.genres.slice(0, 3).map((g) => (
                    <span key={g} className="kiroku-pill px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                      {tax(g)}
                    </span>
                  ))}
                </div>
                {!spinning && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate(picked.bangumiId ? `/subject/${picked.bangumiId}` : `/item/${picked.id}`);
                    }}
                    className="mt-4 kiroku-pill-active px-4 py-2 text-[13px] font-medium cursor-pointer"
                  >
                    {t.openLink}
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center text-[var(--text-muted)] gap-2">
                <Dices className="w-10 h-10 opacity-50" />
                <span className="text-[13px]">{fmt(t.library.itemsCount, { n: planItems.length })}</span>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleSpin}
            disabled={spinning}
            className="w-full h-11 rounded-full bg-[var(--accent-sage)] text-[#081008] font-semibold text-[14px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Dices className="w-4 h-4" />
            {spinning ? t.loading : t.library.spinAction}
          </button>
        </div>
      )}
    </Sheet>
  );
}
