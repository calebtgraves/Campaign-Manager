/**
 * Switches between the DM's side of the app and the player's (state/useSide.js).
 * Each side opens on its start page. Used at the top of the sidebar and on the
 * Welcome screen (which the DM side shows when there are no campaigns), where onChange
 * replaces navigating so the screen can show the player's first steps in place.
 */
import { useNavigate } from 'react-router-dom'
import { ScrollText, Swords } from 'lucide-react'
import { PLAYER_HOME } from '../state/useSide'
import { Segmented } from './ui'

export default function SideSwitch({ side, onNavigate, onChange, className }) {
  const navigate = useNavigate()
  return (
    <div className={className ? `side-switch ${className}` : 'side-switch'}>
      <Segmented
        label="Side of the table"
        value={side}
        options={[
          { value: 'dm', label: 'DM', icon: ScrollText, title: 'Run your campaigns' },
          { value: 'player', label: 'Player', icon: Swords, title: 'Your characters' },
        ]}
        onChange={(next) => {
          if (next === side) return
          if (onChange) return onChange(next)
          navigate(next === 'player' ? PLAYER_HOME : '/', next === 'dm' ? { state: { chosen: true } } : undefined) // chosen: Welcome won't send them back
          onNavigate?.()
        }}
      />
    </div>
  )
}
