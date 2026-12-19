interface AppLogoProps {
  size?: 'sm' | 'md' | 'lg' | number;
  variant?: 'color' | 'mono';
  className?: string;
}

const SIZE_MAP = {
  sm: 20,
  md: 28,
  lg: 48,
};

export default function AppLogo({
  size = 'sm',
  variant = 'color',
  className = '',
}: AppLogoProps) {
  const px = typeof size === 'number' ? size : SIZE_MAP[size];
  const primary = variant === 'mono' ? 'currentColor' : '#0F172A';
  const accent = variant === 'mono' ? 'currentColor' : '#1D4ED8';

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 256 256"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <path
        d="M24 68C24 43.699 43.699 24 68 24H136C151.464 24 164 36.536 164 52C164 67.464 151.464 80 136 80H80V136C80 151.464 67.464 164 52 164C36.536 164 24 151.464 24 136V68Z"
        fill={primary}
      />
      <path
        d="M232 188C232 212.301 212.301 232 188 232H120C104.536 232 92 219.464 92 204C92 188.536 104.536 176 120 176H176V120C176 104.536 188.536 92 204 92C219.464 92 232 104.536 232 120V188Z"
        fill={accent}
      />
      <path
        d="M120.2 100.2C124.5 95.9 131.5 95.9 135.8 100.2L155.8 120.2C160.1 124.5 160.1 131.5 155.8 135.8L135.8 155.8C131.5 160.1 124.5 160.1 120.2 155.8L100.2 135.8C95.9 131.5 95.9 124.5 100.2 120.2Z"
        fill={accent}
      />
    </svg>
  );
}
