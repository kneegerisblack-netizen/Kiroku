import { useState } from 'react';
import { Film } from 'lucide-react';

interface PosterImageProps {
  src?: string;
  alt: string;
  className?: string;
  aspect?: string;
  rounded?: string;
  objectPosition?: string;
}

export function PosterImage({
  src,
  alt,
  className = '',
  aspect = 'aspect-[2/3]',
  rounded = 'rounded-2xl',
  objectPosition = 'object-top',
}: PosterImageProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`${aspect} ${rounded} w-full bg-[var(--surface-card-2)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-muted)] ${className}`}
      >
        <Film className="w-6 h-6 opacity-40" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => {
        console.error('[Kiroku Image] Failed to load poster:', src);
        setFailed(true);
      }}
      className={`${aspect} ${rounded} w-full object-cover ${objectPosition} bg-[var(--surface-card-2)] ${className}`}
    />
  );
}

export function AvatarImage({
  src,
  alt,
  size = 'w-14 h-14',
}: {
  src?: string;
  alt: string;
  size?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div
        className={`${size} rounded-full bg-[var(--surface-card-2)] border border-[var(--border-subtle)] flex items-center justify-center text-[13px] font-semibold text-[var(--text-muted)] shrink-0`}
      >
        {(alt || '?').slice(0, 1)}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => {
        console.error('[Kiroku Image] Failed to load avatar:', src);
        setFailed(true);
      }}
      className={`${size} rounded-full object-cover object-top bg-[var(--surface-card-2)] border border-[var(--border-subtle)] shrink-0`}
    />
  );
}
