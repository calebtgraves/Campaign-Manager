/**
 * Detail views for anything the app lists — stat blocks, items, spells,
 * conditions and loot treasure — plus the app-wide details panel.
 *
 * Any page can call `openDetails(target)` from useUi() to show one:
 *   { type: 'monster', index, name }
 *   { type: 'item', source: 'magic' | 'mundane', index, name }   (SRD item)
 *   { type: 'item', item }                                       (item summary, e.g. homebrew)
 *   { type: 'spell', index, name }
 *   { type: 'condition', index, name }
 *   { type: 'loot', entry }                                      (a loot-pile entry)
 *   { type: 'npc', id } · { type: 'pile', id } · { type: 'encounter', id }   (campaign records)
 *   { type: 'combat', entry }                                    (a finished combat from the journal)
 *   { type: 'location', id } · { type: 'weather' }               (a place; today's weather where the party is)
 *   { type: 'faction', id }                                      (a faction or subfaction)
 */
import { lazy, Suspense, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Castle, MapPin, Pencil } from 'lucide-react'
import { getConditions, getItemDetail, getItemList, getSpell } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { COINS, pileValue } from '../lib/loot'
import { NPC_FIELDS } from '../lib/npc'
import { itemSubtitle } from '../lib/itemParser'
import { formatCR } from '../lib/rules'
import { formatGameDate } from '../lib/calendar'
import { capitalCity, childrenOf, descendantIds, findPlace, LOCATION_FIELDS, placePath, placeTagline } from '../lib/location'
import { CLIMATES } from '../lib/weather'
import { childFactions, FACTION_FIELDS, factionTagline, findFaction, leaderOf, standingLabel, standingOf } from '../lib/faction'
import { WeatherPanel } from './Weather'
import { useCampaign } from '../state/CampaignContext'
import { useLibrary } from '../state/LibraryContext'
import { listedClasses, spellClassesOf } from '../lib/library'
import { useUi } from '../state/UiContext'
import { featDetails } from '../lib/characterOptions'
import Markdown from './Markdown'
import StatBlock from './StatBlock'
import { MonsterThumb } from './Pickers'
import { Drawer, ErrorState, LoadingState, OpenTarget, RarityBadge } from './ui'

const LEVEL_LABELS = ['Cantrip', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th']
const VALUABLE_LABELS = {
  gem: 'Gemstone',
  art: 'Art object',
  trinket: 'Trinket',
}

function FactGrid({ facts }) {
  const shown = facts.filter(([, v]) => v !== null && v !== undefined && v !== '')
  if (!shown.length) return null
  return (
    <dl className="fact-grid">
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Full detail for an item summary (SRD equipment, SRD magic item, or homebrew). */
export function ItemDetail({ item }) {
  const { openDetails } = useUi()
  const isCustom = item.source === 'custom' || item.custom
  const homebrewCategory = item.homebrewCategory || item.category
  const { data, error, loading, reload } = useAsync(() => (isCustom ? Promise.resolve(item) : getItemDetail(item)), [item.id || item.index])
  if (loading) return <LoadingState label="Unrolling the scroll…" />
  if (error) return <ErrorState error={error} onRetry={reload} />

  const desc = isCustom ? item.desc : item.source === 'magic' ? data.desc?.slice(1) : data.desc
  const variants = data.variants || []

  return (
    <div className="item-detail">
      <FactGrid
        facts={[
          ['Category', isCustom ? `Homebrew${homebrewCategory && !['Other', 'Homebrew'].includes(homebrewCategory) ? ` · ${homebrewCategory}` : ''}` : item.category],
          ['Type', isCustom ? itemSubtitle({ ...item, category: homebrewCategory }) : item.subtitle],
          ['Rarity', item.rarity],
          ['Attunement', item.source === 'magic' || item.kind === 'magic' ? (item.attunement ? `Required${item.attunementNote ? ` ${item.attunementNote}` : ''}` : 'Not required') : null],
          ['Cost', item.cost || (item.valueGp ? `${item.valueGp} gp` : null)],
          ['Weight', item.weight ? `${item.weight} lb.` : null],
          ['Damage', item.damage],
          ['Armor Class', item.armorClass],
          ['Stealth', item.stealthDisadvantage ? 'Disadvantage' : null],
          ['Properties', item.properties?.length ? item.properties.join(', ') : null],
        ]}
      />
      {desc?.length ? <Markdown>{desc}</Markdown> : data.contents?.length ? null : <p className="muted">{isCustom ? 'No description yet.' : 'No description in the SRD for this item.'}</p>}
      {data.special?.length > 0 && <Markdown>{data.special}</Markdown>}
      {data.contents?.length > 0 && (
        <div className="item-detail__variants">
          <h3 className="eyebrow">Contents</h3>
          <div className="chip-group">
            {data.contents.map((c) => (
              <button
                key={c.item.index}
                className="chip"
                onClick={() =>
                  openDetails({
                    type: 'item',
                    source: 'mundane',
                    index: c.item.index,
                    name: c.item.name,
                  })
                }
              >
                {c.quantity > 1 ? `${c.quantity} × ` : ''}
                {c.item.name}
              </button>
            ))}
          </div>
        </div>
      )}
      {variants.length > 0 && (
        <div className="item-detail__variants">
          <h3 className="eyebrow">Variants</h3>
          <div className="chip-group">
            {variants.map((v) => (
              <button
                key={v.index}
                className="chip"
                onClick={() =>
                  openDetails({
                    type: 'item',
                    source: 'magic',
                    index: v.index,
                    name: v.name,
                  })
                }
              >
                {v.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** Looks up an SRD item summary by source + index, then shows it. */
function SrdItemDetail({ source, index }) {
  const { data: items, error, loading, reload } = useAsync(getItemList, [])
  if (loading) return <LoadingState label="Unrolling the scroll…" />
  if (error) return <ErrorState error={error} onRetry={reload} />
  const item = items.find((i) => i.source === source && i.index === index)
  if (!item) return <p className="muted">This item isn’t in the SRD list.</p>
  return <ItemDetail item={item} />
}

/** A spell by index (SRD, or homebrew "hb-…" from the library), or a `spell` object (editor preview). */
export function SpellDetail({ index, spell = null }) {
  const { library } = useLibrary()
  const homebrew = !spell && String(index || '').startsWith('hb-')
  const remote = useAsync(() => (spell || homebrew ? null : getSpell(index)), [index, !!spell, homebrew])
  const data = spell || (homebrew ? library.spells.find((s) => s.index === index) : remote.data)
  if (homebrew && !data) return <p className="muted">This homebrew spell has been deleted.</p>
  if (!spell && !homebrew) {
    if (remote.loading) return <LoadingState />
    if (remote.error) return <ErrorState error={remote.error} onRetry={remote.reload} />
  }
  if (!data) return null
  // Classes whose lists the library adds this spell to (Tasha's expanded lists) are named apart.
  const { classes, expanded } = spellClassesOf(data, listedClasses(library))
  return (
    <div className="item-detail">
      {data.homebrew && <span className="badge badge--gold">Homebrew</span>}
      <FactGrid
        facts={[
          ['Level', data.level === 0 ? `${data.school.name} cantrip` : `${LEVEL_LABELS[data.level]}-level ${data.school.name.toLowerCase()}`],
          ['Casting time', data.casting_time + (data.ritual ? ' (ritual)' : '')],
          ['Range', data.range],
          ['Components', `${data.components.join(', ')}${data.material ? ` (${data.material})` : ''}`],
          ['Duration', `${data.concentration ? 'Concentration, ' : ''}${data.duration}`],
          ['Classes', classes.join(', ') || '—'],
          ...(expanded.length ? [['Expanded spell for', expanded.join(', ')]] : []),
        ]}
      />
      <Markdown>{data.desc}</Markdown>
      {data.higher_level?.length > 0 && (
        <div>
          <h3 className="eyebrow">At higher levels</h3>
          <Markdown>{data.higher_level}</Markdown>
        </div>
      )}
    </div>
  )
}

export function ConditionDetail({ index }) {
  const { data, error, loading, reload } = useAsync(getConditions, [])
  if (loading) return <LoadingState />
  if (error) return <ErrorState error={error} onRetry={reload} />
  if (index === 'concentrating') {
    return (
      <Markdown>
        {[
          'Some spells require you to maintain concentration in order to keep their magic active.',
          '- Casting another spell that requires concentration ends it.',
          '- Taking damage requires a Constitution saving throw: DC 10 or half the damage taken, whichever is higher.',
          '- Being incapacitated or killed ends it.',
        ]}
      </Markdown>
    )
  }
  const condition = data.find((c) => c.index === index)
  if (!condition) return <p className="muted">No SRD description for this condition.</p>
  return <Markdown>{condition.desc}</Markdown>
}

/** A loot-pile entry: SRD items show full detail; gems, art, trinkets and homebrew show what we know. */
/** The spell a spell scroll holds, opening that spell's details. */
function ScrollSpellSection({ spell }) {
  const { openDetails } = useUi()
  return (
    <div className="detail-section">
      <h3 className="eyebrow">Spell on this scroll</h3>
      <OpenTarget onClick={() => openDetails({ type: 'spell', index: spell.index, name: spell.name })} title={`View ${spell.name}`}>
        <span className="grow">
          <span className="open-target__title">{spell.name}</span>
          <span className="open-target__meta">{spell.level === 0 ? 'Cantrip' : `Level ${spell.level}`}</span>
        </span>
      </OpenTarget>
    </div>
  )
}

function LootEntryDetail({ entry }) {
  const { library } = useLibrary()
  if (entry.ref)
    return (
      <>
        {entry.spell && <ScrollSpellSection spell={entry.spell} />}
        <SrdItemDetail source={entry.ref.source} index={entry.ref.index} />
      </>
    )
  const custom = entry.customId && library.items.find((c) => c.id === entry.customId)
  if (custom)
    return (
      <ItemDetail
        item={{
          ...custom,
          id: `custom:${custom.id}`,
          source: 'custom',
          custom: true,
        }}
      />
    )
  return (
    <div className="item-detail">
      <FactGrid
        facts={[
          ['Kind', VALUABLE_LABELS[entry.kind] || 'Treasure'],
          ['Value', entry.valueGp ? `${entry.valueGp.toLocaleString()} gp each` : 'No set value'],
          ['Quantity', entry.quantity > 1 ? entry.quantity : null],
          ['Total', entry.valueGp && entry.quantity > 1 ? `${(entry.valueGp * entry.quantity).toLocaleString()} gp` : null],
        ]}
      />
      <p className="muted">
        {entry.kind === 'gem'
          ? 'A gemstone from the treasure tables. Its value is what a jeweler or merchant would typically pay.'
          : entry.kind === 'art'
            ? 'An art object from the treasure tables. Its value is what a collector or merchant would typically pay.'
            : entry.kind === 'trinket'
              ? 'A curious trinket — no real value, but a great hook for a story.'
              : 'A custom treasure entry.'}
      </p>
    </div>
  )
}

/** Shown when a linked thing has since been deleted. */
function Gone({ what }) {
  return <p className="muted">This {what} is no longer in your campaign — it may have been deleted.</p>
}

/** A saved NPC (read-only here, with a jump to edit it on the NPCs page). */
function NpcDetail({ id }) {
  const { campaign } = useCampaign()
  const { openDetails, closeDetails } = useUi()
  const navigate = useNavigate()
  const npc = campaign.npcs.find((n) => n.id === id)
  if (!npc) return <Gone what="NPC" />
  const traits = NPC_FIELDS.filter(([field]) => !['name', 'race', 'gender', 'age', 'occupation', 'alignment'].includes(field))
  return (
    <div className="item-detail">
      <FactGrid
        facts={[
          ['Race', npc.race],
          ['Gender', npc.gender ? npc.gender.charAt(0).toUpperCase() + npc.gender.slice(1) : null],
          ['Age', npc.age ? `${npc.age} years` : null],
          ['Occupation', npc.occupation],
          ['Alignment', npc.alignment?.replace(/\b\w/g, (c) => c.toUpperCase())],
          ['Status', npc.dead ? `Dead${npc.diedAt != null ? ` (died ${formatGameDate(npc.diedAt, campaign.calendar.config, { withTime: false })})` : ''}` : null],
        ]}
      />
      <dl className="detail-list">
        {traits
          .filter(([field]) => npc[field])
          .map(([field, label]) => (
            <div key={field}>
              <dt>{label}</dt>
              <dd>{npc[field]}</dd>
            </div>
          ))}
        {npc.notes && (
          <div>
            <dt>Your notes</dt>
            <dd className="detail-list__notes">{npc.notes}</dd>
          </div>
        )}
      </dl>
      <FactionLinks
        title="Factions"
        links={(campaign.factions || [])
          .filter((f) => (f.members || []).includes(npc.id) || leaderOf(f)?.npcId === npc.id)
          .map((f) => ({
            faction: f,
            role: leaderOf(f)?.npcId === npc.id ? 'Leader' : 'Member',
          }))}
      />
      {npc.statBlock && (
        <div className="detail-section">
          <h3 className="eyebrow">Stat block</h3>
          <OpenTarget
            onClick={() =>
              openDetails({
                type: 'monster',
                index: npc.statBlock,
                name: npc.name,
              })
            }
            title="View stat block"
          >
            <span className="grow open-target__title">{npc.statBlock.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}</span>
          </OpenTarget>
        </div>
      )}
      <div className="row">
        <button
          className="btn btn--subtle"
          onClick={() => {
            closeDetails()
            navigate('/npcs', { state: { openNpc: npc.id } })
          }}
        >
          <Pencil size={15} /> Edit on the NPCs page
        </button>
      </div>
    </div>
  )
}

/** A saved or awarded loot pile; each entry opens its own details. */
function PileDetail({ id }) {
  const { campaign } = useCampaign()
  const { openDetails } = useUi()
  const pile = campaign.loot.piles.find((p) => p.id === id)
  if (!pile) return <Gone what="loot pile" />
  const coins = COINS.filter((c) => pile.coins[c]).map((c) => `${pile.coins[c].toLocaleString()} ${c}`)
  return (
    <div className="item-detail">
      <FactGrid
        facts={[
          ['Total value', `${Math.round(pileValue(pile)).toLocaleString()} gp`],
          ['Coins', coins.length ? coins.join(', ') : 'None'],
          ['Awarded', pile.awardedAt ? new Date(pile.awardedAt).toLocaleDateString() : 'Not yet'],
        ]}
      />
      {pile.items.length > 0 && (
        <div className="detail-section">
          <h3 className="eyebrow">Items</h3>
          <ul className="detail-entries">
            {pile.items.map((item) => (
              <li key={item.id}>
                <OpenTarget onClick={() => openDetails({ type: 'loot', entry: item })} title={`View ${item.name}`}>
                  <span className="grow">
                    <span className="open-target__title">
                      {item.quantity > 1 ? `${item.quantity}× ` : ''}
                      {item.name}
                      {item.spell ? ` · ${item.spell.name}` : ''}
                    </span>
                    <span className="open-target__meta">{item.rarity || (item.valueGp ? `${item.valueGp} gp each` : item.kind)}</span>
                  </span>
                </OpenTarget>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** A planned encounter: its creatures, each opening its stat block. */
function EncounterDetail({ id }) {
  const { campaign, update } = useCampaign()
  const { openDetails, closeDetails } = useUi()
  const navigate = useNavigate()
  const encounter = campaign.encounters.find((e) => e.id === id)
  if (!encounter) return <Gone what="encounter" />
  return (
    <div className="item-detail">
      {encounter.monsters.length === 0 ? (
        <p className="muted">No creatures in this encounter.</p>
      ) : (
        <ul className="detail-entries">
          {encounter.monsters.map((m) => (
            <li key={m.index}>
              <OpenTarget onClick={() => openDetails({ type: 'monster', index: m.index, name: m.name })} title={`View the ${m.name} stat block`}>
                <MonsterThumb monster={m} />
                <span className="grow">
                  <span className="open-target__title">
                    {m.count}× {m.name}
                  </span>
                  <span className="open-target__meta">
                    CR {formatCR(m.cr)} · AC {m.ac} · HP {m.hp}
                  </span>
                </span>
              </OpenTarget>
            </li>
          ))}
        </ul>
      )}
      {encounter.notes && <p className="detail-list__notes">{encounter.notes}</p>}
      <div className="row">
        <button
          className="btn btn--subtle"
          onClick={() => {
            update((c) => ({ ...c, activeEncounterId: encounter.id }))
            closeDetails()
            navigate('/encounters')
          }}
        >
          <Castle size={15} /> Open in the encounter builder
        </button>
      </div>
    </div>
  )
}

/** Summary of a finished combat from the journal. */
function CombatDetail({ entry }) {
  const { openDetails } = useUi()
  return (
    <div className="item-detail">
      <FactGrid
        facts={[
          ['Rounds', entry.rounds],
          ['XP earned', entry.xp !== undefined ? entry.xp.toLocaleString() : null],
          ['Defeated', entry.defeated?.length],
        ]}
      />
      {entry.defeated?.length > 0 && (
        <div className="detail-section">
          <h3 className="eyebrow">Defeated</h3>
          <ul className="detail-entries">
            {entry.defeated.map((d, i) =>
              d.index ? (
                <li key={i}>
                  <OpenTarget
                    onClick={() =>
                      openDetails({
                        type: 'monster',
                        index: d.index,
                        name: d.name,
                      })
                    }
                    title={`View the ${d.name} stat block`}
                  >
                    <span className="grow open-target__title">{d.name}</span>
                  </OpenTarget>
                </li>
              ) : (
                <li key={i} className="detail-entries__plain">
                  {d.name}
                </li>
              ),
            )}
          </ul>
        </div>
      )}
    </div>
  )
}

/** A place from the Locations page (read-only here, with a jump to edit it). */
function LocationDetail({ id }) {
  const { campaign } = useCampaign()
  const { openDetails, closeDetails } = useUi()
  const navigate = useNavigate()
  const place = findPlace(campaign, id)
  if (!place) return <Gone what="place" />
  const parent = place.parentId ? findPlace(campaign, place.parentId) : null
  const here = childrenOf(campaign, place.id)
  const capital =
    place.type === 'country'
      ? capitalCity(
          place,
          descendantIds(campaign, place.id).map((pid) => findPlace(campaign, pid)),
        )
      : null
  return (
    <div className="item-detail">
      <p className="muted small">
        {placeTagline(place)}
        {campaign.locations.partyAt === place.id && (
          <>
            {' · '}
            <MapPin size={13} className="gold" /> the party is here
          </>
        )}
      </p>
      {parent && (
        <div className="detail-section">
          <h3 className="eyebrow">Inside</h3>
          <OpenTarget
            onClick={() =>
              openDetails({
                type: 'location',
                id: parent.id,
                name: parent.name,
              })
            }
            title={`View ${parent.name}`}
          >
            <span className="grow">
              <span className="open-target__title">{placePath(campaign, parent)}</span>
            </span>
          </OpenTarget>
        </div>
      )}
      <dl className="detail-list">
        {LOCATION_FIELDS[place.type]
          .filter(([field]) => field !== 'name' && String(place[field] ?? '').trim())
          .map(([field, label]) => (
            <div key={field}>
              <dt>{label}</dt>
              <dd>
                {field === 'capital' && capital ? (
                  <OpenTarget
                    onClick={() =>
                      openDetails({
                        type: 'location',
                        id: capital.id,
                        name: capital.name,
                      })
                    }
                    title={`View ${capital.name}`}
                  >
                    <span className="grow">
                      <span className="open-target__title">{capital.name}</span>
                    </span>
                  </OpenTarget>
                ) : typeof place[field] === 'number' ? (
                  place[field].toLocaleString()
                ) : (
                  place[field]
                )}
              </dd>
            </div>
          ))}
        {place.type === 'region' && place.weather && (
          <div>
            <dt>Climate</dt>
            <dd>{CLIMATES[place.weather.climate]?.label || place.weather.climate}</dd>
          </div>
        )}
        {place.notes && (
          <div>
            <dt>Your notes</dt>
            <dd className="detail-list__notes">{place.notes}</dd>
          </div>
        )}
      </dl>
      <FactionLinks
        title="Factions here"
        links={(campaign.factions || [])
          .filter((f) => f.headquarters === place.id || (f.activeIn || []).includes(place.id))
          .map((f) => ({
            faction: f,
            role: f.headquarters === place.id ? 'Headquarters' : 'Active here',
          }))}
      />
      {here.length > 0 && (
        <div className="detail-section">
          <h3 className="eyebrow">Places here</h3>
          <ul className="detail-entries">
            {here.map((p) => (
              <li key={p.id}>
                <OpenTarget onClick={() => openDetails({ type: 'location', id: p.id, name: p.name })} title={`View ${p.name}`}>
                  <span className="grow">
                    <span className="open-target__title">{p.name || `Unnamed ${p.type}`}</span>
                    <span className="open-target__meta">{placeTagline(p)}</span>
                  </span>
                </OpenTarget>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="row">
        <button
          className="btn btn--subtle"
          onClick={() => {
            closeDetails()
            navigate('/locations', { state: { openLocation: place.id } })
          }}
        >
          <Pencil size={15} /> Edit on the Locations page
        </button>
      </div>
    </div>
  )
}

/** Factions linked to something (an NPC, a place), each opening its own details. */
function FactionLinks({ title, links }) {
  const { openDetails } = useUi()
  if (!links.length) return null
  return (
    <div className="detail-section">
      <h3 className="eyebrow">{title}</h3>
      <ul className="detail-entries">
        {links.map(({ faction, role }) => (
          <li key={faction.id}>
            <OpenTarget
              onClick={() =>
                openDetails({
                  type: 'faction',
                  id: faction.id,
                  name: faction.name,
                })
              }
              title={`View ${faction.name}`}
            >
              <span className="grow">
                <span className="open-target__title">{faction.name || 'Unnamed faction'}</span>
                <span className="open-target__meta">{[faction.kind, role].filter(Boolean).join(' · ')}</span>
              </span>
            </OpenTarget>
          </li>
        ))}
      </ul>
    </div>
  )
}

const signed = (n) => (n > 0 ? `+${n}` : String(n))

/** A faction from the Factions page (read-only here, with a jump to edit it). */
function FactionDetail({ id }) {
  const { campaign } = useCampaign()
  const { openDetails, closeDetails } = useUi()
  const navigate = useNavigate()
  const faction = findFaction(campaign, id)
  if (!faction) return <Gone what="faction" />
  const parent = faction.parentId ? findFaction(campaign, faction.parentId) : null
  const subs = childFactions(campaign, faction.id)
  const leader = leaderOf(faction)
  const leaderNpc = leader?.npcId && campaign.npcs.find((n) => n.id === leader.npcId)
  const members = (faction.members || []).map((nid) => campaign.npcs.find((n) => n.id === nid)).filter(Boolean)
  const places = [faction.headquarters, ...(faction.activeIn || []).filter((p) => p !== faction.headquarters)].map((pid) => findPlace(campaign, pid)).filter(Boolean)
  const related = (kind) =>
    (faction.relations || [])
      .filter((r) => r.kind === kind)
      .map((r) => findFaction(campaign, r.id))
      .filter(Boolean)
  const characters = campaign.party
  const party = standingOf(faction, 'party', campaign.party)
  return (
    <div className="item-detail">
      <p className="muted small">{factionTagline(faction)}</p>
      <FactGrid
        facts={[
          [characters.length ? 'Party standing (average)' : 'Party standing', `${signed(party)} (${standingLabel(party)})`],
          ...characters.map((m) => [m.name, `${signed(standingOf(faction, m.id))} (${standingLabel(standingOf(faction, m.id))})`]),
        ]}
      />
      {parent && <FactionLinks title="Part of" links={[{ faction: parent }]} />}
      <dl className="detail-list">
        {FACTION_FIELDS.filter(([field]) => !['name', 'kind'].includes(field) && String(faction[field] ?? '').trim()).map(([field, label]) => (
          <div key={field}>
            <dt>{label}</dt>
            <dd>
              {field === 'leader' && leaderNpc ? (
                <OpenTarget
                  onClick={() =>
                    openDetails({
                      type: 'npc',
                      id: leaderNpc.id,
                      name: leaderNpc.name,
                    })
                  }
                  title={`View ${leaderNpc.name}`}
                >
                  <span className="grow">
                    <span className="open-target__title">{faction.leader}</span>
                  </span>
                </OpenTarget>
              ) : (
                faction[field]
              )}
            </dd>
          </div>
        ))}
        {faction.notes && (
          <div>
            <dt>Your notes</dt>
            <dd className="detail-list__notes">{faction.notes}</dd>
          </div>
        )}
      </dl>
      {places.length > 0 && (
        <div className="detail-section">
          <h3 className="eyebrow">Where</h3>
          <ul className="detail-entries">
            {places.map((p) => (
              <li key={p.id}>
                <OpenTarget onClick={() => openDetails({ type: 'location', id: p.id, name: p.name })} title={`View ${p.name}`}>
                  <span className="grow">
                    <span className="open-target__title">{p.name || `Unnamed ${p.type}`}</span>
                    <span className="open-target__meta">
                      {p.id === faction.headquarters ? 'Headquarters' : 'Active here'} · {placePath(campaign, p)}
                    </span>
                  </span>
                </OpenTarget>
              </li>
            ))}
          </ul>
        </div>
      )}
      {members.length > 0 && (
        <div className="detail-section">
          <h3 className="eyebrow">Members</h3>
          <ul className="detail-entries">
            {members.map((n) => (
              <li key={n.id}>
                <OpenTarget onClick={() => openDetails({ type: 'npc', id: n.id, name: n.name })} title={`View ${n.name}`}>
                  <span className="grow">
                    <span className="open-target__title">{n.name}</span>
                    <span className="open-target__meta">{n.id === leaderNpc?.id ? 'Leader' : n.occupation}</span>
                  </span>
                </OpenTarget>
              </li>
            ))}
          </ul>
        </div>
      )}
      <FactionLinks title="Allies" links={related('ally').map((f) => ({ faction: f }))} />
      <FactionLinks title="Rivals" links={related('rival').map((f) => ({ faction: f }))} />
      <FactionLinks title="Subfactions" links={subs.map((f) => ({ faction: f }))} />
      <div className="row">
        <button
          className="btn btn--subtle"
          onClick={() => {
            closeDetails()
            navigate('/factions', { state: { openFaction: faction.id } })
          }}
        >
          <Pencil size={15} /> Edit on the Factions page
        </button>
      </div>
    </div>
  )
}

/**
 * Plain rules text: a race, class, trait, feature, background or feat from the character
 * builder. target: { name, subtitle?, desc (markdown), facts?: [[label, value]], sections?: [{ name, meta?, desc }] }
 */
export function TextDetail({ target }) {
  return (
    <div className="detail-stack">
      {target.subtitle && <p className="eyebrow">{target.subtitle}</p>}
      {target.facts?.length > 0 && (
        <dl className="detail-facts">
          {target.facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {target.desc && <Markdown>{target.desc}</Markdown>}
      {target.sections?.map((section) => (
        <div key={section.name} className="detail-section">
          <h3 className="eyebrow">
            {section.name}
            {section.meta && <span className="detail-section__meta"> · {section.meta}</span>}
          </h3>
          <Markdown>{section.desc}</Markdown>
        </div>
      ))}
    </div>
  )
}

// Loaded when first needed (it's big, and it imports this file for its preview)
const HomebrewOptionEditor = lazy(() => import('./HomebrewOptionEditor'))

function DetailBody({ target, onEditHomebrew }) {
  switch (target.type) {
    case 'text':
      return (
        <>
          <TextDetail target={target} />
          {target.homebrew && (
            <div className="row">
              <button type="button" className="btn btn--subtle" onClick={() => onEditHomebrew(target.homebrew)}>
                <Pencil size={15} /> Edit feat
              </button>
            </div>
          )}
        </>
      )
    case 'faction':
      return <FactionDetail id={target.id} />
    case 'location':
      return <LocationDetail id={target.id} />
    case 'weather':
      return <WeatherPanel />
    case 'npc':
      return <NpcDetail id={target.id} />
    case 'pile':
      return <PileDetail id={target.id} />
    case 'encounter':
      return <EncounterDetail id={target.id} />
    case 'combat':
      return <CombatDetail entry={target.entry} />
    case 'monster':
      return <StatBlock index={target.index} />
    case 'item':
      return target.item ? <ItemDetail item={target.item} /> : <SrdItemDetail source={target.source} index={target.index} />
    case 'spell':
      return <SpellDetail index={target.index} spell={target.spell || null} />
    case 'condition':
      return <ConditionDetail index={target.index} />
    case 'loot':
      return <LootEntryDetail entry={target.entry} />
    default:
      return null
  }
}

function titleFor(target) {
  if (!target) return ''
  if (target.name) return target.name
  if (target.item) return target.item.name
  if (target.entry) return target.entry.name
  return ''
}

/** The single app-wide details panel. It sits above dialogs so it can open from inside one. */
export default function DetailsHost() {
  const { details, closeDetails, openDetails } = useUi()
  const { library } = useLibrary()
  // A homebrew entry being edited from the panel: { kind, entry }. The panel sits above dialogs,
  // so it closes while the editor is open and comes back with the saved entry.
  const [editing, setEditing] = useState(null)
  const editHomebrew = ({ kind, index }) => {
    const entry = (library[kind] || []).find((e) => e.index === index)
    if (!entry || entry.shared) return // a DM's shared homebrew is theirs to edit
    closeDetails()
    setEditing({ kind, entry })
  }
  const rarity = details?.item?.rarity || details?.entry?.rarity
  return (
    <>
      <Drawer open={!!details} onClose={closeDetails} title={titleFor(details)} top actions={rarity ? <RarityBadge rarity={rarity} /> : null}>
        {details && <DetailBody key={`${details.type}:${details.index || details.id || details.item?.id || details.entry?.id}`} target={details} onEditHomebrew={editHomebrew} />}
      </Drawer>
      {editing && (
        <Suspense fallback={null}>
          <HomebrewOptionEditor
            key={editing.kind}
            kind={editing.kind}
            open
            editing={editing.entry}
            onClose={() => setEditing(null)}
            onSaved={(entry) => {
              setEditing(null)
              if (editing.kind === 'feats') openDetails(featDetails(entry))
            }}
          />
        </Suspense>
      )}
    </>
  )
}
