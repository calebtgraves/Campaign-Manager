/**
 * Homebrew of the player's own that the campaign's DM declined (worker/domain/homebrewReview.js).
 * It still counts, as on paper, but the sheet and its build steps mark everything from it in red.
 * SheetView provides it; is("section:key"): an entry the DM declined; spell(s): a spell from a
 * declined spell or spell list addition; dm: the DM's name.
 */
import { createContext, useContext } from 'react'
import { Ban } from 'lucide-react'

export const DeclinedContext = createContext({ is: () => false, spell: () => false, dm: '', list: [] })
export const useDeclined = () => useContext(DeclinedContext)

/** The red mark beside something from declined homebrew. */
export function DeclinedMark() {
  const { dm } = useDeclined()
  return (
    <span className="ps-declined-mark" title={`Homebrew ${dm || 'your DM'} didn’t approve`} aria-label="Not approved by your DM">
      <Ban size={12} aria-hidden="true" />
    </span>
  )
}
