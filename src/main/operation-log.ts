import { app } from 'electron'
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { OperationLogEntry } from '../shared/types'

function logDirectory(): string {
  return app.getPath('userData')
}

export function quarantineRoot(): string {
  return join(logDirectory(), 'quarantine')
}

function logFile(): string {
  return join(logDirectory(), 'operations.ndjson')
}

export async function appendOperationLogs(entries: OperationLogEntry[]): Promise<void> {
  if (entries.length === 0) return
  await mkdir(logDirectory(), { recursive: true })
  const lines = entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n'
  await appendFile(logFile(), lines, 'utf8')
}

export async function listOperationLogs(): Promise<OperationLogEntry[]> {
  try {
    const content = await readFile(logFile(), 'utf8')
    return content
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as OperationLogEntry]
        } catch {
          return []
        }
      })
      .sort((a, b) => b.timestamp - a.timestamp)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

export async function updateOperationLog(id: string, updates: Partial<OperationLogEntry>): Promise<void> {
  const entries = await listOperationLogs()
  const updated = entries.map((entry) => (entry.id === id ? { ...entry, ...updates } : entry))
  await mkdir(logDirectory(), { recursive: true })
  const temporary = `${logFile()}.tmp`
  await writeFile(temporary, updated.map((entry) => JSON.stringify(entry)).join('\n') + '\n', 'utf8')
  await rename(temporary, logFile())
}
