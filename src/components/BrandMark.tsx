export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="64" height="64" rx="16" fill="#0d110d" />
      <rect x="1.5" y="1.5" width="61" height="61" rx="14.5" stroke="#74ba6f" strokeOpacity="0.32" strokeWidth="1.5" />
      <path
        d="M18 16h28a4 4 0 0 1 4 4v24a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V20a4 4 0 0 1 4-4Z"
        stroke="#74ba6f"
        strokeWidth="3.2"
        fill="#74ba6f"
        fillOpacity="0.12"
      />
      <path d="M24 16v32" stroke="#74ba6f" strokeWidth="2.6" strokeOpacity="0.6" />
      <path d="M31 27h12M31 35h8" stroke="#e8efe8" strokeWidth="2.8" strokeLinecap="round" />
      <circle cx="43" cy="35" r="2.4" fill="#74ba6f" />
    </svg>
  );
}
