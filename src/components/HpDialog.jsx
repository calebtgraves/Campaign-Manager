/**
 * The damage / heal / temp HP dialog: a NumberWheel amount and Temp, Heal and Damage
 * buttons (Enter applies damage). Used by the combat tracker and the player's sheet, so
 * hit points change the same way on both sides. onApply(mode, value): mode is 'damage',
 * 'heal' or 'temp'. children go under the wheel (combat's damage type and area-effect targets);
 * a function child gets the amount, for previews. damageLabel names the Damage button.
 */
import { useEffect, useState } from 'react'
import { Heart, HeartCrack, ShieldPlus } from 'lucide-react'
import { Modal } from './ui'
import NumberWheel from './NumberWheel'

export default function HpDialog({ open, onClose, title, aside, onApply, children, size = 'sm', damageLabel = 'Damage', amount: controlled, onAmountChange }) {
  // The amount can be held by the caller (combat's split damage types set it to their total).
  const [own, setOwn] = useState('')
  useEffect(() => {
    if (open) setOwn('')
  }, [open])
  const amount = controlled ?? own
  const setAmount = onAmountChange ?? setOwn

  const value = Math.max(0, Math.floor(Number(amount) || 0))
  const apply = (mode) => {
    if (!value && mode !== 'temp') return
    onApply(mode, value)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size={size}
      aside={aside}
      footer={
        <>
          <button className="btn btn--subtle" onClick={() => apply('temp')} title="Set temporary hit points">
            <ShieldPlus size={16} /> Temp
          </button>
          <button className="btn btn--success" onClick={() => apply('heal')}>
            <Heart size={16} /> Heal
          </button>
          <button className="btn btn--danger" onClick={() => apply('damage')}>
            <HeartCrack size={16} /> {damageLabel}
          </button>
        </>
      }
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          apply('damage')
        }}
      >
        <NumberWheel value={amount} onChange={setAmount} label="Amount" max={999} autoFocus />
        <p className="small faint">
          <span className="kbd-hint">Scroll or drag the number (Shift for 10s), or type it. Enter applies damage. </span>
          <span className="touch-hint">Drag the number or tap it to type. </span>
          Temp HP replaces the current temp HP.
        </p>
        {typeof children === 'function' ? children(value) : children}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
