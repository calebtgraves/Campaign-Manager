/**
 * Choose which coins this campaign uses (e.g. gold only, or no electrum).
 * Stored per campaign; the loot generator converts unused coins into used ones.
 */
import { COINS } from '../lib/loot'
import { cx } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'

export const COIN_NAMES = { cp: 'Copper', sp: 'Silver', ep: 'Electrum', gp: 'Gold', pp: 'Platinum' }

/** Coin types enabled for a campaign (all five if never set). */
export function enabledCoins(campaign) {
  const coins = campaign.settings.coins
  return Array.isArray(coins) && coins.length ? coins : COINS
}

export default function CoinTypes() {
  const { campaign, update } = useCampaign()
  const enabled = enabledCoins(campaign)

  const toggle = (coin) => {
    const next = enabled.includes(coin) ? enabled.filter((c) => c !== coin) : COINS.filter((c) => c === coin || enabled.includes(c))
    if (!next.length) return // keep at least one coin
    update((c) => ({ ...c, settings: { ...c.settings, coins: next } }))
  }

  return (
    <div className="coin-types" role="group" aria-label="Coin types used in this campaign">
      {COINS.map((coin) => {
        const on = enabled.includes(coin)
        const last = on && enabled.length === 1
        return (
          <button
            key={coin}
            type="button"
            className={cx('coin-type', `coin--${coin}`, on && 'is-on')}
            aria-pressed={on}
            onClick={() => toggle(coin)}
            disabled={last}
            title={last ? 'At least one coin type is needed' : on ? `Stop using ${COIN_NAMES[coin].toLowerCase()}` : `Use ${COIN_NAMES[coin].toLowerCase()}`}
          >
            <span className="coin__face">{coin}</span>
            <span>{COIN_NAMES[coin]}</span>
          </button>
        )
      })}
    </div>
  )
}
