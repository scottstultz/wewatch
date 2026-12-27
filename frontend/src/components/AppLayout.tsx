import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useReturningNotifications } from '../contexts/ReturningNotificationsContext'
import { DiscoverIcon, HomeIcon, LibraryIcon, ProfileIcon, StatsIcon } from './NavIcons'
import TmdbAttribution from './TmdbAttribution'
import WeWatchLogo from './WeWatchLogo'

// Drives both the desktop sidebar and the mobile bottom bar. The bottom bar's column
// count is hard-coded in index.css (.mobile-nav) — keep the two in step. Only the bottom
// bar shows the icons (#447).
const navigationItems = [
  { to: '/home', label: 'Home', Icon: HomeIcon },
  { to: '/discover', label: 'Discover', Icon: DiscoverIcon },
  { to: '/library', label: 'Library', Icon: LibraryIcon },
  { to: '/stats', label: 'Stats', Icon: StatsIcon },
  { to: '/profile', label: 'Profile', Icon: ProfileIcon },
]

function AppLayout() {
  const { user, signOut } = useAuth()
  const { unseenCount } = useReturningNotifications()

  // Only the Home entry carries the "Returning this week" unseen badge (#360). The leading
  // space keeps the label and count apart in the link's accessible name; it isn't visible.
  const badgeFor = (to: string) =>
    to === '/home' && unseenCount > 0 ? (
      <>
        {' '}
        <span className="nav-badge" aria-label={`${unseenCount} returning this week`}>
          {unseenCount}
        </span>
      </>
    ) : null

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Primary">
        <div className="sidebar-top">
          <div className="brand-block">
            <WeWatchLogo onDark height={48} />
          </div>
          <nav className="nav-stack">
            {navigationItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  isActive ? 'nav-link nav-link-active' : 'nav-link'
                }
              >
                {item.label}
                {badgeFor(item.to)}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="sidebar-bottom">
          <div className="sidebar-user">
            <span className="sidebar-user-name">{user?.name}</span>
            <button className="sign-out-btn" onClick={signOut}>Sign out</button>
          </div>
          <TmdbAttribution />
        </div>
      </aside>

      <div className="shell-main">
        <header className="mobile-header">
          <WeWatchLogo onDark height={36} />
          <button className="sign-out-btn sign-out-btn-mobile" onClick={signOut}>Sign out</button>
        </header>

        <main className="page-frame">
          <Outlet />
          <div className="tmdb-page-footer-mobile">
            <TmdbAttribution />
          </div>
        </main>

        <nav className="mobile-nav" aria-label="Primary">
          {navigationItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                isActive ? 'mobile-nav-link mobile-nav-link-active' : 'mobile-nav-link'
              }
            >
              <item.Icon />
              <span className="mobile-nav-label">{item.label}</span>
              {badgeFor(item.to)}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  )
}

export default AppLayout
