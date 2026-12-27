import type { ReactNode } from 'react'

// Bottom-bar icons (#447). Decorative: the visible label beside each one names the link.
function NavIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="mobile-nav-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export function HomeIcon() {
  return (
    <NavIcon>
      <path d="M3 11 12 3l9 8" />
      <path d="M5 9.5V21h14V9.5" />
      <path d="M10 21v-6h4v6" />
    </NavIcon>
  )
}

export function DiscoverIcon() {
  return (
    <NavIcon>
      <circle cx="12" cy="12" r="9" />
      <path d="m15.5 8.5-2 5-5 2 2-5z" />
    </NavIcon>
  )
}

export function LibraryIcon() {
  return (
    <NavIcon>
      <path d="M5 4v16" />
      <path d="M10 4v16" />
      <path d="m15 4.5 4 15" />
    </NavIcon>
  )
}

export function StatsIcon() {
  return (
    <NavIcon>
      <path d="M5 20v-7" />
      <path d="M12 20V4" />
      <path d="M19 20V9" />
    </NavIcon>
  )
}

export function ProfileIcon() {
  return (
    <NavIcon>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" />
    </NavIcon>
  )
}
