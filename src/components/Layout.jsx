/**
 * App shell: sidebar navigation, top bar (campaign, clock, dice mode, combat
 * status), the routed page, the dice tray and toasts.
 */
import { lazy, Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  BookOpen,
  Castle,
  ChevronDown,
  CloudOff,
  Coins,
  Dices,
  Feather,
  Flag,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  Settings,
  SlidersHorizontal,
  Shield,
  Skull,
  Swords,
  Users,
  UserRound,
  CalendarDays,
  Plus,
  Check,
  Sun,
  Moon,
  Map as MapIcon,
} from 'lucide-react'
import { useAuth } from '../state/AuthContext'
import { useCampaign } from '../state/CampaignContext'
import { useLibrary } from '../state/LibraryContext'
import { useUi } from '../state/UiContext'
import { formatClock, toGameDate } from '../lib/calendar'
import { useHotkeys } from '../lib/hooks'
import { cx } from '../lib/util'
import DiceTray from './DiceTray'
import RollPopover from './RollPopover'
import Toasts from './Toasts'
import { WeatherChip } from './Weather'
import ErrorBoundary from './ErrorBoundary'

// The details panel (stat blocks, items, spells…) loads the first time it's opened.
const DetailsHost = lazy(() => import('./Details'))

const NAV = [
  {
    group: 'At the table',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/combat', label: 'Combat', icon: Swords },
      { to: '/encounters', label: 'Encounters', icon: Castle },
    ],
  },
  {
    group: 'Your world',
    items: [
      { to: '/party', label: 'Party', icon: Users },
      { to: '/npcs', label: 'NPCs', icon: UserRound },
      { to: '/locations', label: 'Locations', icon: MapIcon },
      { to: '/factions', label: 'Factions', icon: Flag },
      { to: '/journal', label: 'Journal', icon: Feather },
      { to: '/loot', label: 'Loot', icon: Coins },
    ],
  },
  {
    group: 'Compendium',
    items: [
      { to: '/stat-blocks', label: 'Stat Blocks', icon: Skull },
      { to: '/items', label: 'Items', icon: Shield },
      { to: '/reference', label: 'Reference', icon: BookOpen },
    ],
  },
]

function CampaignSwitcher() {
  const { campaign, campaigns, switchCampaign, createCampaign } = useCampaign()
  const { promptText, toast, confirmLeave } = useUi()
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    if (!open) return undefined
    const close = (e) => !e.target.closest('.campaign-switcher') && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  return (
    <div className="campaign-switcher">
      <button className="campaign-switcher__button" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="campaign-switcher__label">Campaign</span>
        <span className="campaign-switcher__name">{campaign.name}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && (
        <div className="menu" role="menu">
          {campaigns.map((c) => (
            <button
              key={c.id}
              className="menu__item"
              role="menuitem"
              onClick={async () => {
                setOpen(false)
                if (c.id !== campaign.id && (await confirmLeave())) switchCampaign(c.id)
              }}
            >
              <span>{c.name}</span>
              {c.id === campaign.id && <Check size={15} />}
            </button>
          ))}
          <div className="menu__divider" />
          <button
            className="menu__item"
            role="menuitem"
            onClick={async () => {
              setOpen(false)
              if (!(await confirmLeave())) return
              const name = await promptText({
                title: 'New campaign',
                message: 'Each campaign keeps its own party, encounters, NPCs, loot, journal and calendar.',
                label: 'Campaign name',
                placeholder: 'e.g. The Sunken Crown',
                confirmLabel: 'Create campaign',
              })
              if (name && (await createCampaign(name))) {
                toast(`Started “${name}”`, { tone: 'success' })
                navigate('/campaign-settings') // a new campaign starts on its settings
              }
            }}
          >
            <span>New campaign</span>
            <Plus size={15} />
          </button>
          <button
            className="menu__item"
            role="menuitem"
            onClick={() => {
              navigate('/campaign-settings')
              setOpen(false)
            }}
          >
            <span>Campaign settings</span>
            <SlidersHorizontal size={15} />
          </button>
          <button
            className="menu__item"
            role="menuitem"
            onClick={() => {
              navigate('/settings')
              setOpen(false)
            }}
          >
            <span>Manage campaigns</span>
            <Settings size={15} />
          </button>
        </div>
      )}
    </div>
  )
}

function Sidebar({ open, onNavigate }) {
  const { campaign } = useCampaign()
  const combatActive = campaign.combat.active
  return (
    <aside className={cx('sidebar', open && 'is-open')}>
      <div className="brand">
        <div className="brand__mark" aria-hidden="true">
          <ScrollText size={20} />
        </div>
        <div>
          <span className="brand__name">Campaign Codex</span>
          <span className="brand__tag">Dungeon Master’s toolkit</span>
        </div>
      </div>

      <CampaignSwitcher />

      <nav className="nav" aria-label="Main">
        {NAV.map((section) => (
          <div key={section.group} className="nav__group">
            <p className="nav__heading">{section.group}</p>
            {section.items.map(({ to, label, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => cx('nav__link', isActive && 'is-active')} onClick={onNavigate}>
                <Icon size={18} aria-hidden="true" />
                <span>{label}</span>
                {to === '/combat' && combatActive && <span className="nav__live" title="Combat in progress" />}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      <div className="sidebar__footer">
        <NavLink to="/campaign-settings" className={({ isActive }) => cx('nav__link', isActive && 'is-active')} onClick={onNavigate}>
          <SlidersHorizontal size={18} aria-hidden="true" />
          <span>Campaign settings</span>
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => cx('nav__link', isActive && 'is-active')} onClick={onNavigate}>
          <Settings size={18} aria-hidden="true" />
          <span>App settings</span>
        </NavLink>
        <AccountRow />
        <p className="sidebar__credit">SRD 5.1 content via dnd5eapi.co</p>
      </div>
    </aside>
  )
}

/** The signed-in user, with a sign-out button. Unsaved work (an NPC draft) is checked first. */
function AccountRow() {
  const { user, signOut } = useAuth()
  const { confirmLeave } = useUi()
  const initials = (user.name || user.email)
    .split(/\s+/)
    .map((word) => word[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

  return (
    <div className="sidebar__account">
      {user.image ? (
        <img className="sidebar__avatar" src={user.image} alt="" referrerPolicy="no-referrer" />
      ) : (
        <span className="sidebar__avatar" aria-hidden="true">
          {initials}
        </span>
      )}
      <div className="sidebar__account-text">
        <strong>{user.name}</strong>
        <span>{user.email}</span>
      </div>
      <button
        className="btn btn--ghost btn--icon"
        title="Sign out"
        aria-label="Sign out"
        onClick={async () => {
          if (await confirmLeave()) signOut()
        }}
      >
        <LogOut size={16} />
      </button>
    </div>
  )
}

function Topbar({ onMenu }) {
  const { campaign, saveState: campaignSave } = useCampaign()
  const { saveState: librarySave } = useLibrary()
  const saveState = campaignSave === 'error' || librarySave === 'error' ? 'error' : campaignSave
  const { setTrayOpen, trayOpen, theme, setThemePreference } = useUi()
  const navigate = useNavigate()
  const date = toGameDate(campaign.calendar.now, campaign.calendar.config)
  const { combat } = campaign
  const current = combat.combatants.find((c) => c.id === combat.turnId)

  return (
    <header className="topbar">
      <button className="btn btn--icon btn--ghost topbar__menu" onClick={onMenu} aria-label="Open navigation">
        <Menu size={20} />
      </button>

      <button className="clock-chip" onClick={() => navigate('/journal')} title="In-game date and time — open the journal">
        <CalendarDays size={16} aria-hidden="true" />
        <span className="clock-chip__date">
          {date.day} {date.monthName}
        </span>
        <span className="clock-chip__time">{formatClock(date)}</span>
      </button>

      <WeatherChip />

      {combat.active && (
        <button className="combat-pill" onClick={() => navigate('/combat')}>
          <span className="combat-pill__pulse" aria-hidden="true" />
          {combat.round > 0 ? `Round ${combat.round}` : 'Rolling initiative'}
          {current && <span className="combat-pill__turn">· {current.name}</span>}
        </button>
      )}

      <div className="topbar__spacer" />

      {saveState === 'error' && (
        <span className="save-error" role="status" title="Changes are kept in this tab and saved as soon as the server can be reached.">
          <CloudOff size={15} aria-hidden="true" /> Not saved yet. Retrying…
        </span>
      )}

      <button
        className="btn btn--subtle btn--icon"
        onClick={() => setThemePreference(theme === 'dark' ? 'light' : 'dark')}
        title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
      </button>

      <button className={cx('btn btn--gold topbar__dice', trayOpen && 'is-active')} onClick={() => setTrayOpen(!trayOpen)} title="Dice tray (R)">
        <Dices size={18} />
        <span>Dice</span>
        <kbd>R</kbd>
      </button>
    </header>
  )
}

export default function Layout() {
  const [menuOpen, setMenuOpen] = useState(false)
  const { setTrayOpen, trayOpen, details } = useUi()
  const location = useLocation()
  const [detailsReady, setDetailsReady] = useState(false)

  useEffect(() => {
    if (details) setDetailsReady(true)
  }, [details])

  useHotkeys({ r: () => setTrayOpen(!trayOpen) })

  // Scroll to top and close the mobile menu on navigation.
  useEffect(() => {
    window.scrollTo({ top: 0 })
    setMenuOpen(false)
  }, [location.pathname])

  return (
    <div className="app">
      <Sidebar open={menuOpen} onNavigate={() => setMenuOpen(false)} />
      {menuOpen && <div className="sidebar-scrim" onClick={() => setMenuOpen(false)} />}
      <div className="main">
        <Topbar onMenu={() => setMenuOpen(true)} />
        <main className="content" id="main">
          <ErrorBoundary resetKey={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
      <DiceTray />
      {detailsReady && (
        <ErrorBoundary resetKey={location.pathname}>
          <Suspense fallback={null}>
            <DetailsHost />
          </Suspense>
        </ErrorBoundary>
      )}
      <Toasts />
      <RollPopover />
    </div>
  )
}
