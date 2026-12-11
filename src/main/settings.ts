import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import { sanitizeSettings, type AppSettings } from '../shared/settings'

let cached: AppSettings | null = null

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

export async function loadSettings(): Promise<AppSettings> {
  if (cached) return cached
  try {
    const parsed = JSON.parse(await readFile(settingsPath(), 'utf8')) as Partial<AppSettings>
    cached = sanitizeSettings(parsed)
  } catch {
    cached = sanitizeSettings(null)
  }
  return cached
}

export async function updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const next = sanitizeSettings({ ...(await loadSettings()), ...patch })
  cached = next
  const path = settingsPath()
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.tmp`
  await writeFile(temporary, JSON.stringify(next, null, 2), 'utf8')
  await rename(temporary, path)
  return next
}
