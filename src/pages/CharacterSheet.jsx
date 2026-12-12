/**
 * One character (player side, /play/characters/:id): the sheet, which is also the builder.
 * Each part opens its build step in a dialog, and parts still to choose are outlined.
 * The numbers come from lib/characterRules.js (derive), worked out on every change.
 * A character playing in a campaign has that campaign beside the sheet (date, weather,
 * initiative order in combat), and keeps its `summary` up to date for the DM's party.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Compass, PanelRightClose, PanelRightOpen, UserRound } from 'lucide-react'
import { characterSummary } from '../lib/character'
import { derive } from '../lib/characterRules'
import { useStickyPanel } from '../lib/useStickyPanel'
import { usePlayerView } from '../state/usePlay'
import PlayCampaignPanel from '../components/PlayCampaignPanel'
import { PartyLootProvider, PlayerPartyLoot } from '../components/PartyLoot'
import { cx } from '../lib/util'

/** Whether the campaign column beside the sheet is open (per browser; open unless closed). */
const PANEL_KEY = 'codex:sheet:campaign-open'
function usePanelOpen() {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(PANEL_KEY) !== '0'
    } catch {
      return true
    }
  })
  const set = (next) => {
    setOpen(next)
    try {
      localStorage.setItem(PANEL_KEY, next ? '1' : '0')
    } catch {
      // storage unavailable: just this visit
    }
  }
  return [open, set]
}
import { useCharacters } from '../state/CharacterContext'
import { useCharacterRules } from '../state/useCharacterRules'
import { EmptyState, ErrorState, LoadingState } from '../components/ui'
import SheetView from './character/SheetView'
import '../styles/characters.css'

/**
 * The campaign the character plays in, in a sticky column beside the sheet. It can be closed
 * to a slim rail (remembered per browser), which still shows when combat is on.
 */
function CampaignSide({ view, status, room, reload, open, setOpen }) {
  const ref = useRef(null)
  useStickyPanel(ref)
  if (status === 'gone') return null
  const fighting = !!view?.combat.active
  const needsInitiative = fighting && view.combat.combatants.some((c) => c.mine && (c.initiative === null || c.initiative === undefined))
  if (!open) {
    return (
      <aside ref={ref} className="sheet-with-campaign__side sheet-with-campaign__side--closed">
        <button type="button" className={cx('sheet-rail', fighting && 'is-fighting')} onClick={() => setOpen(true)} title={`Show ${view?.name || 'the campaign'}`} aria-label={`Show ${view?.name || 'the campaign'}`}>
          <PanelRightOpen size={17} aria-hidden="true" />
          <Compass size={17} aria-hidden="true" />
          <span className="sheet-rail__label">{needsInitiative ? 'Initiative!' : fighting ? 'Combat' : view?.name || 'Campaign'}</span>
          {fighting && <span className="sheet-rail__pulse" aria-hidden="true" />}
        </button>
      </aside>
    )
  }
  const close = (
    <button type="button" className="btn btn--ghost btn--icon btn--sm" onClick={() => setOpen(false)} title="Hide the campaign" aria-label="Hide the campaign">
      <PanelRightClose size={16} />
    </button>
  )
  return (
    <aside ref={ref} className="sheet-with-campaign__side">
      <div className="card card--pad">
        {view ? (
          <PlayCampaignPanel view={view} room={room} reload={reload} actions={close} loot={false} />
        ) : (
          <div className="play-panel__title-row">
            <p className="faint small">{status === 'error' ? 'Couldn’t load the campaign.' : 'Loading the campaign…'}</p>
            {close}
          </div>
        )}
      </div>
      {/* Party loot: its own card under the campaign, closing with it. */}
      {view?.partyLoot && (
        <div className="card card--pad sheet-with-campaign__loot">
          <PlayerPartyLoot view={view} />
        </div>
      )}
    </aside>
  )
}

function CharacterPage({ character, rules, update }) {
  const sheet = useMemo(() => derive(character, rules), [character, rules])
  const [panelOpen, setPanelOpenNow] = usePanelOpen()
  const { refresh: refreshCharacters } = useCharacters()
  // The live room's nudges also refresh the character (the DM's rest or conditions, loot from another player).
  const play = usePlayerView(character.campaignId, { onChanged: refreshCharacters })
  // The player's homebrew the DM declined (worker/domain/homebrewReview.js): the sheet marks it in red.
  const declined = useMemo(() => (play.view?.homebrew || []).filter((h) => h.status === 'declined' && (!h.characterId || h.characterId === character.id)), [play.view, character.id])
  // Opening and closing animate (styles/play.css), but not what the page opens with.
  const [animated, setAnimated] = useState(false)
  const setPanelOpen = (open) => {
    setAnimated(true)
    setPanelOpenNow(open)
  }

  // The DM's party shows these numbers without working the sheet out: keep them current.
  const summary = useMemo(() => characterSummary(sheet), [sheet])
  useEffect(() => {
    if (JSON.stringify(summary) !== JSON.stringify(character.summary)) update((c) => ({ ...c, summary }))
  }, [summary, character.summary, update])

  const page = (
    <div className="character-sheet">
      <Link className="btn btn--ghost btn--sm character-sheet__back" to="/play/characters">
        <ArrowLeft size={15} /> Characters
      </Link>
      <SheetView character={character} sheet={sheet} rules={rules} update={update} declined={declined} dmName={play.view?.dmName} />
    </div>
  )
  if (!character.campaignId) return page
  return (
    <PartyLootProvider view={play.view} reload={play.reload}>
      <div className="sheet-page">
        <div className={cx('sheet-with-campaign', !panelOpen && 'is-closed', animated && 'is-animated')}>
          {page}
          <CampaignSide view={play.view} status={play.status} room={play.room} reload={play.reload} open={panelOpen} setOpen={setPanelOpen} />
        </div>
      </div>
    </PartyLootProvider>
  )
}

export default function CharacterSheet() {
  const { id } = useParams()
  const { characters, status, loadError, reload, update } = useCharacters()
  const rules = useCharacterRules()
  const character = characters.find((c) => c.id === id)
  const updateThis = useMemo(() => (patch) => update(id, patch), [update, id])

  if (status === 'loading' || rules.loading) return <LoadingState label="Opening the sheet…" />
  if (status === 'error') return <ErrorState error={loadError} onRetry={reload} />
  if (rules.error) return <ErrorState error={rules.error} onRetry={rules.reload} />
  if (!character) {
    return (
      <EmptyState
        icon={UserRound}
        title="Character not found"
        action={
          <Link className="btn btn--primary" to="/play/characters">
            Back to your characters
          </Link>
        }
      >
        They may have been deleted.
      </EmptyState>
    )
  }
  return <CharacterPage key={character.id} character={character} rules={rules.rules} update={updateThis} />
}
