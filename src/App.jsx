import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import Welcome from './pages/Welcome'
import { useCampaign } from './state/CampaignContext'
import { useLibrary } from './state/LibraryContext'
import { CharacterProvider } from './state/CharacterContext'
import { PLAYER_HOME, useSide } from './state/useSide'
import { ErrorState, LoadingState } from './components/ui'

// Each page is its own chunk so the first load stays small.
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Combat = lazy(() => import('./pages/Combat'))
const Encounters = lazy(() => import('./pages/Encounters'))
const Party = lazy(() => import('./pages/Party'))
const Npcs = lazy(() => import('./pages/Npcs'))
const Locations = lazy(() => import('./pages/Locations'))
const Factions = lazy(() => import('./pages/Factions'))
const Journal = lazy(() => import('./pages/Journal'))
const Loot = lazy(() => import('./pages/Loot'))
const Monsters = lazy(() => import('./pages/Monsters'))
const Items = lazy(() => import('./pages/Items'))
const Reference = lazy(() => import('./pages/Reference'))
const CharacterOptions = lazy(() => import('./pages/CharacterOptions'))
const SettingsPage = lazy(() => import('./pages/Settings'))
const CampaignSettings = lazy(() => import('./pages/CampaignSettings'))
const WorldSettings = lazy(() => import('./pages/WorldSettings'))
const NotFound = lazy(() => import('./pages/NotFound'))
// The player side (/play/…)
const Characters = lazy(() => import('./pages/Characters'))
const CharacterSheet = lazy(() => import('./pages/CharacterSheet'))
const PlayerSettings = lazy(() => import('./pages/PlayerSettings'))
const PlayCampaigns = lazy(() => import('./pages/PlayCampaigns'))
const JoinCampaign = lazy(() => import('./pages/JoinCampaign'))

const page = (Component) => (
  <Suspense fallback={<LoadingState label="Turning the page…" />}>
    <Component />
  </Suspense>
)

export default function App() {
  const { campaign, status, loadError, reload } = useCampaign()
  const library = useLibrary()
  const side = useSide()

  // Campaigns and homebrew load quickly; show the plain themed page rather than flashing a loader.
  if (status === 'loading' || library.status === 'loading') return null
  if (status === 'error' || library.status === 'error') {
    return (
      <div className="app-error">
        <ErrorState error={status === 'error' ? loadError : library.loadError} onRetry={status === 'error' ? reload : library.reload} />
      </div>
    )
  }

  // The player side doesn't need a campaign.
  if (side === 'player') {
    return (
      <CharacterProvider>
        <Routes>
          <Route path="play" element={<Layout side="player" />}>
            <Route index element={<Navigate to={PLAYER_HOME} replace />} />
            <Route path="characters" element={page(Characters)} />
            <Route path="characters/:id" element={page(CharacterSheet)} />
            <Route path="campaigns" element={page(PlayCampaigns)} />
            <Route path="join/:code" element={page(JoinCampaign)} />
            <Route path="character-options" element={page(CharacterOptions)} />
            <Route path="reference" element={page(Reference)} />
            <Route path="settings" element={page(PlayerSettings)} />
            <Route path="*" element={page(NotFound)} />
          </Route>
        </Routes>
      </CharacterProvider>
    )
  }

  // No campaigns yet (first visit, or the last one was deleted).
  if (!campaign) return <Welcome />

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={page(Dashboard)} />
        <Route path="combat" element={page(Combat)} />
        <Route path="encounters" element={page(Encounters)} />
        <Route path="party" element={page(Party)} />
        <Route path="npcs" element={page(Npcs)} />
        <Route path="locations" element={page(Locations)} />
        <Route path="factions" element={page(Factions)} />
        <Route path="journal" element={page(Journal)} />
        <Route path="loot" element={page(Loot)} />
        <Route path="stat-blocks" element={page(Monsters)} />
        <Route path="monsters" element={<Navigate to="/stat-blocks" replace />} />
        <Route path="items" element={page(Items)} />
        <Route path="character-options" element={page(CharacterOptions)} />
        <Route path="reference" element={page(Reference)} />
        <Route path="campaign-settings" element={page(CampaignSettings)} />
        <Route path="world-settings" element={page(WorldSettings)} />
        <Route path="settings" element={page(SettingsPage)} />
        <Route path="*" element={page(NotFound)} />
      </Route>
    </Routes>
  )
}
