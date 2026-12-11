/**
 * Player settings (/play/settings): preferences for the player side, kept per browser.
 */
import { FlaskConical, Monitor, Moon, Palette, ScrollText, Settings as SettingsIcon, Sun } from 'lucide-react'
import { useLibrary } from '../state/LibraryContext'
import { useUi } from '../state/UiContext'
import { useBigNumber } from '../state/usePlayerSettings'
import { Field, PageHeader, Segmented, Toggle } from '../components/ui'
import '../styles/settings.css'

export default function PlayerSettings() {
  const { themePreference, setThemePreference } = useUi()
  const [big, setBig] = useBigNumber()
  const { shared, useShared, setUseShared } = useLibrary()
  const sharedCount = Object.values(shared?.sections || {}).reduce((n, list) => n + list.length, 0)
  const dms = [...new Set(Object.values(shared?.sections || {}).flatMap((list) => list.map((e) => e.shared?.dm || 'your DM')))]
  return (
    <div className="settings">
      <PageHeader icon={SettingsIcon} title="Player settings" subtitle="How the player side looks and what it offers. Saved for this browser." />
      <div className="settings__grid">
        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <ScrollText size={18} /> Character sheet
          </h2>
          <Field label="Ability scores" hint="Which number is shown big in each ability box: the score (as on the paper sheet) or its modifier.">
            <Segmented
              label="Big number on ability scores"
              value={big}
              onChange={setBig}
              options={[
                { value: 'score', label: 'Big score' },
                { value: 'mod', label: 'Big modifier' },
              ]}
            />
          </Field>
        </section>
        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <FlaskConical size={18} /> Homebrew
          </h2>
          <Toggle
            checked={useShared}
            onChange={setUseShared}
            label="Use my DMs’ homebrew"
            description={
              sharedCount
                ? `${sharedCount} homebrew ${sharedCount === 1 ? 'entry' : 'entries'} shared by ${dms.join(' and ')}, in your builder and lists, marked “DM homebrew”.`
                : 'Homebrew your DMs share shows in your builder and lists, marked “DM homebrew”. None is shared with you yet.'
            }
          />
          <p className="faint small">Turned off, characters built with your DMs’ homebrew can’t work out what it gave them.</p>
        </section>
        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <Palette size={18} /> Appearance
          </h2>
          <Field label="Theme" hint="“System” follows your device’s light/dark setting.">
            <Segmented
              value={themePreference}
              onChange={setThemePreference}
              label="Theme"
              options={[
                { value: 'light', label: 'Light', icon: Sun },
                { value: 'dark', label: 'Dark', icon: Moon },
                { value: 'system', label: 'System', icon: Monitor },
              ]}
            />
          </Field>
        </section>
      </div>
    </div>
  )
}
