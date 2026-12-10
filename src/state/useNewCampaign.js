/**
 * Starting a new campaign, from the campaign switcher, App settings or the welcome
 * screen. With one world the campaign simply goes in it. With several, the dialog
 * also asks which world it's set in, with the option of a new world (which starts
 * with the real-world calendar and seasons).
 */
import { useCallback } from 'react'
import { useCampaign } from './CampaignContext'
import { useUi } from './UiContext'

const NEW_WORLD = '__new-world'

export function useNewCampaign() {
  const { worlds, world, createCampaign } = useCampaign()
  const { promptText } = useUi()

  /** presetName: a name already typed (the welcome screen). Resolves the new campaign's name, or null. */
  return useCallback(
    async (presetName) => {
      let name = presetName?.trim() || ''
      let worldId = worlds.length === 1 ? worlds[0].id : undefined

      if (worlds.length > 1) {
        const answer = await promptText({
          title: 'New campaign',
          message: 'Each campaign keeps its own party, encounters, NPCs, loot, journal and date. Its world sets the calendar and seasons.',
          label: 'Campaign name',
          placeholder: 'e.g. The Sunken Crown',
          defaultValue: name,
          hideText: !!name,
          confirmLabel: 'Create campaign',
          choice: {
            label: 'Set in world',
            value: (world && worlds.some((w) => w.id === world.id) ? world.id : worlds[0].id),
            options: [
              ...worlds.map((w) => ({ value: w.id, label: w.name, meta: `${w.campaigns.length} campaign${w.campaigns.length === 1 ? '' : 's'}` })),
              { value: NEW_WORLD, label: 'New world…', meta: 'real-world calendar' },
            ],
          },
        })
        if (!answer) return null
        name = name || answer.text
        worldId = answer.choice
      } else if (!name) {
        name = await promptText({
          title: 'New campaign',
          message: 'Each campaign keeps its own party, encounters, NPCs, loot, journal and date.',
          label: 'Campaign name',
          placeholder: 'e.g. The Sunken Crown',
          confirmLabel: 'Create campaign',
        })
        if (!name) return null
      }

      let newWorldName
      if (worldId === NEW_WORLD) {
        newWorldName = await promptText({
          title: 'New world',
          message: `“${name}” will be set in it. It starts with the real-world calendar and seasons; change them in World settings.`,
          label: 'World name',
          placeholder: 'e.g. Eberron',
          confirmLabel: 'Create world and campaign',
        })
        if (!newWorldName) return null
        worldId = undefined
      }
      return (await createCampaign(name, { worldId, newWorldName })) ? name : null
    },
    [worlds, world, promptText, createCampaign],
  )
}
