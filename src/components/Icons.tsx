import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement> & { size?: number }

function Svg({ size = 16, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

export function SteelBallIcon({ size = 16, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" {...rest}>
      <defs>
        <radialGradient id="sb-grad" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="45%" stopColor="#f2d27a" />
          <stop offset="100%" stopColor="#9c721f" />
        </radialGradient>
      </defs>
      <circle cx="12" cy="12" r="9.5" fill="url(#sb-grad)" stroke="#f5d276" strokeWidth="1" />
    </svg>
  )
}

export function GemIcon({ size = 16, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path d="M6 3h12l4 6-10 12L2 9l4-6z" />
      <path d="M2 9h20" />
      <path d="M12 21L8.5 9 12 3l3.5 6L12 21z" />
    </Svg>
  )
}

export function CardsIcon({ size = 16, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <rect x="6" y="3" width="13" height="17" rx="2.2" />
      <path d="M6 7H4.5A1.5 1.5 0 0 0 3 8.5v11A1.5 1.5 0 0 0 4.5 21h10A1.5 1.5 0 0 0 16 19.5V20" />
      <path d="M12.5 9.5v4M10.5 11.5h4" />
    </Svg>
  )
}

export function TrophyIcon({ size = 16, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path d="M8 21h8M12 17v4" />
      <path d="M7 4h10v6a5 5 0 0 1-10 0V4z" />
      <path d="M7 6H4v2a3 3 0 0 0 3 3" />
      <path d="M17 6h3v2a3 3 0 0 1-3 3" />
    </Svg>
  )
}

export function SupplyIcon({ size = 16, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path d="M3 9h18v11a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 20V9z" />
      <path d="M2 9l2.4-4.5A1.5 1.5 0 0 1 5.7 3.7h12.6a1.5 1.5 0 0 1 1.3.8L22 9" />
      <path d="M12 9v12.5" />
    </Svg>
  )
}

export function SlidersIcon({ size = 16, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path d="M4 6h16M4 12h16M4 18h16" />
      <circle cx="9" cy="6" r="2" fill="currentColor" />
      <circle cx="15" cy="12" r="2" fill="currentColor" />
      <circle cx="10" cy="18" r="2" fill="currentColor" />
    </Svg>
  )
}

export function VolumeOnIcon({ size = 16, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path d="M11 5L6 9H3v6h3l5 4V5z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M18.5 5.5a9 9 0 0 1 0 13" />
    </Svg>
  )
}

export function VolumeOffIcon({ size = 16, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path d="M11 5L6 9H3v6h3l5 4V5z" />
      <path d="M22 9l-6 6M16 9l6 6" />
    </Svg>
  )
}

export function CloseIcon({ size = 16, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path d="M18 6L6 18M6 6l12 12" />
    </Svg>
  )
}

export function FlameIcon({ size = 15, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path d="M12 2c2.5 3.4 5 5.8 5 10a5 5 0 1 1-10 0c0-2.1.8-4.2 2.2-6 .2 1.7 1.2 2.8 2.4 3.2C11.4 6.5 11.7 4.1 12 2z" />
    </Svg>
  )
}

export function SparkleIcon({ size = 16, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path d="M12 3l2.1 5.9L20 11l-5.9 2.1L12 19l-2.1-5.9L4 11l5.9-2.1L12 3z" />
    </Svg>
  )
}

export function BoltIcon({ size = 16, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
    </Svg>
  )
}

export function PinballLogoIcon({ size = 18, ...rest }: IconProps) {
  return (
    <Svg size={size} {...rest}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="9" cy="9" r="1.5" fill="currentColor" />
      <circle cx="15" cy="9" r="1.5" fill="currentColor" />
      <circle cx="12" cy="14.5" r="2.2" fill="currentColor" />
    </Svg>
  )
}
