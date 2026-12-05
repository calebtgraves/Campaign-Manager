/**
 * Reads a campaign backup file exported from Settings.
 * Throws a readable error if the file isn't a Campaign Codex backup.
 */
export async function readBackup(file) {
  let data
  try {
    data = JSON.parse(await file.text())
  } catch {
    throw new Error('That file isn’t valid JSON')
  }
  if (!data || typeof data !== 'object' || typeof data.name !== 'string' || !Array.isArray(data.party)) {
    throw new Error('That isn’t a Campaign Codex backup')
  }
  return data
}
