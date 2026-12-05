/**
 * A free-text autocomplete: suggestions from a list, but anything can be typed
 * (homebrew races, made-up occupations…). Used for NPC race / occupation and
 * party race / class, where the old dropdowns had a "Custom…" option.
 *
 * - `groups`: [{ label?, options: [string] }]; a label adds a heading in the list.
 * - `variant`: "pill" (inline, inside the NPC card's headline pills) or
 *   "field" (a full-width form control).
 */
import { useMemo } from 'react'
import Autocomplete from './Autocomplete'

export default function ComboField({ label, value, onChange, groups, minSize = 4, disabled = false, variant = 'pill' }) {
  const options = useMemo(() => groups.flatMap((g) => g.options.map((o) => ({ value: o, label: o, group: g.label }))), [groups])
  return (
    <Autocomplete
      allowCustom
      variant={variant}
      label={label}
      value={value || ''}
      onChange={onChange}
      options={options}
      readOnly={disabled}
      minSize={minSize}
      placeholder={variant === 'pill' ? `${label}…` : `Choose or type a ${label.toLowerCase()}`}
    />
  )
}
