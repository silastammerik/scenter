import type { ReactNode, SVGProps } from 'react';

interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'fill' | 'stroke' | 'd'> {
  d: string | ReactNode;
  size?: number;
  stroke?: number;
  fill?: string;
}

export function Icon({ d, size = 16, stroke = 1.6, fill = 'none', ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      {typeof d === 'string' ? <path d={d} /> : d}
    </svg>
  );
}

export type IconCmpProps = Omit<IconProps, 'd'>;

export const I = {
  Search: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </>
      }
    />
  ),
  Server: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <rect x="3" y="4" width="18" height="7" rx="1.5" />
          <rect x="3" y="13" width="18" height="7" rx="1.5" />
          <circle cx="7" cy="7.5" r=".7" fill="currentColor" />
          <circle cx="7" cy="16.5" r=".7" fill="currentColor" />
        </>
      }
    />
  ),
  Dashboard: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <rect x="3" y="3" width="8" height="8" rx="1.5" />
          <rect x="13" y="3" width="8" height="5" rx="1.5" />
          <rect x="13" y="10" width="8" height="11" rx="1.5" />
          <rect x="3" y="13" width="8" height="8" rx="1.5" />
        </>
      }
    />
  ),
  Users: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <circle cx="9" cy="8" r="3.2" />
          <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
          <path d="M16.5 4.5a3.2 3.2 0 0 1 0 6" />
          <path d="M21 20c0-3-2-5.6-4.7-5.9" />
        </>
      }
    />
  ),
  Database: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <ellipse cx="12" cy="5" rx="8" ry="3" />
          <path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
          <path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
        </>
      }
    />
  ),
  Shield: (p: IconCmpProps) => <Icon {...p} d="M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6l-8-3Z" />,
  Bell: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6" />
          <path d="M10 19a2 2 0 0 0 4 0" />
        </>
      }
    />
  ),
  Box: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="m3 7 9-4 9 4-9 4-9-4Z" />
          <path d="m3 7 9 4 9-4" />
          <path d="M3 7v10l9 4 9-4V7" />
          <path d="M12 11v10" />
        </>
      }
    />
  ),
  Settings: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3 1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8 1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
        </>
      }
    />
  ),
  Plus: (p: IconCmpProps) => <Icon {...p} d="M12 5v14M5 12h14" />,
  Check: (p: IconCmpProps) => <Icon {...p} d="m5 12 4 4 10-10" />,
  X: (p: IconCmpProps) => <Icon {...p} d="M6 6 18 18M18 6 6 18" />,
  Menu: (p: IconCmpProps) => <Icon {...p} d="M4 6h16M4 12h16M4 18h16" />,
  ChevronR: (p: IconCmpProps) => <Icon {...p} d="m9 6 6 6-6 6" />,
  ChevronL: (p: IconCmpProps) => <Icon {...p} d="m15 6-6 6 6 6" />,
  ChevronD: (p: IconCmpProps) => <Icon {...p} d="m6 9 6 6 6-6" />,
  External: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="M14 4h6v6" />
          <path d="M10 14 20 4" />
          <path d="M19 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h6" />
        </>
      }
    />
  ),
  Cmd: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="M9 6V4.5A2.5 2.5 0 1 0 6.5 7H9" />
          <path d="M9 18v1.5A2.5 2.5 0 1 1 6.5 17H9" />
          <path d="M15 6V4.5A2.5 2.5 0 1 1 17.5 7H15" />
          <path d="M15 18v1.5a2.5 2.5 0 1 0 2.5-2.5H15" />
          <rect x="9" y="7" width="6" height="10" />
        </>
      }
    />
  ),
  Lock: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <rect x="4" y="11" width="16" height="9" rx="1.5" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </>
      }
    />
  ),
  Eye: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="2.6" />
        </>
      }
    />
  ),
  Activity: (p: IconCmpProps) => <Icon {...p} d="M3 12h4l3-8 4 16 3-8h4" />,
  CreditCard: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <path d="M2 10h20" />
        </>
      }
    />
  ),
  CloudUp: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="M7 18a5 5 0 0 1-1-9.9A6 6 0 0 1 18 8a4.5 4.5 0 0 1-.5 9" />
          <path d="M12 12v9" />
          <path d="m9 15 3-3 3 3" />
        </>
      }
    />
  ),
  Globe: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18" />
          <path d="M12 3a14 14 0 0 1 0 18" />
          <path d="M12 3a14 14 0 0 0 0 18" />
        </>
      }
    />
  ),
  Filter: (p: IconCmpProps) => <Icon {...p} d="M3 5h18l-7 9v6l-4-2v-4L3 5Z" />,
  Refresh: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="M3 12a9 9 0 0 1 15.5-6.3L21 8" />
          <path d="M21 3v5h-5" />
          <path d="M21 12a9 9 0 0 1-15.5 6.3L3 16" />
          <path d="M3 21v-5h5" />
        </>
      }
    />
  ),
  Copy: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <rect x="8" y="8" width="13" height="13" rx="1.5" />
          <path d="M16 8V5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h3" />
        </>
      }
    />
  ),
  Terminal: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <rect x="3" y="4" width="18" height="16" rx="1.5" />
          <path d="m7 9 3 3-3 3" />
          <path d="M13 15h4" />
        </>
      }
    />
  ),
  Zap: (p: IconCmpProps) => <Icon {...p} d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />,
  Sun: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5" />
        </>
      }
    />
  ),
  Moon: (p: IconCmpProps) => <Icon {...p} d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />,
  ArrowR: (p: IconCmpProps) => <Icon {...p} d="M5 12h14M13 5l7 7-7 7" />,
  Dot: (p: IconCmpProps) => <Icon {...p} d={<circle cx="12" cy="12" r="3" fill="currentColor" />} />,
  AlertTri: (p: IconCmpProps) => <Icon {...p} d="M12 3 2 21h20L12 3Zm0 6v6m0 3v.01" />,
  Cycle: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="M3 7h13a4 4 0 0 1 0 8H7" />
          <path d="m7 11-4 4 4 4" />
        </>
      }
    />
  ),
  Sparkles: (p: IconCmpProps) => (
    <Icon
      {...p}
      d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"
    />
  ),
  Layers: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="m12 3 9 5-9 5-9-5 9-5Z" />
          <path d="m3 13 9 5 9-5" />
          <path d="m3 18 9 5 9-5" />
        </>
      }
    />
  ),
  Tag: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="M20.5 12.5 12 4H4v8l8.5 8.5a2 2 0 0 0 2.8 0l5.2-5.2a2 2 0 0 0 0-2.8Z" />
          <circle cx="8" cy="8" r="1.2" fill="currentColor" />
        </>
      }
    />
  ),
  Map: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="M9 5 4 7v12l5-2 6 2 5-2V5l-5 2-6-2Z" />
          <path d="M9 5v12" />
          <path d="M15 7v12" />
        </>
      }
    />
  ),
  ChevronU: (p: IconCmpProps) => <Icon {...p} d="m6 15 6-6 6 6" />,
  Pencil: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="m4 20 1-4L16.5 4.5a2.12 2.12 0 0 1 3 3L8 19l-4 1Z" />
          <path d="m13.5 6.5 4 4" />
        </>
      }
    />
  ),
  Trash: (p: IconCmpProps) => (
    <Icon
      {...p}
      d={
        <>
          <path d="M4 7h16" />
          <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
          <path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" />
          <path d="M10 11v6M14 11v6" />
        </>
      }
    />
  ),
};
