import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { utilityProcess, type WebContents } from 'electron'
import type { CompareRequest, CompareResult } from '../shared/types'

interface CompareMessage {
  type: 'progress' | 'done' | 'cancelled' | 'error'
  jobId: string
  message?: string
  result?: CompareResult
  [key: string]: unknown
}

const jobs = new Map<string, Electron.UtilityProcess>()

export function startCompare(sender: WebContents, request: CompareRequest, cachePath: string): string {
  const jobId = randomUUID()
  const worker = utilityProcess.fork(join(__dirname, 'compare-worker.js'), [], { serviceName: 'db-cleaner-compare' })
  jobs.set(jobId, worker)

  const finish = () => {
    jobs.delete(jobId)
    try {
      worker.kill()
    } catch {
      // 已結束的程序無需再終止
    }
  }
  const send = (channel: string, payload: unknown) => {
    if (!sender.isDestroyed()) sender.send(channel, payload)
  }

  worker.on('message', (message: CompareMessage) => {
    if (!message || message.jobId !== jobId) return
    if (message.type === 'progress') {
      send('compare:progress', message)
    } else if (message.type === 'done') {
      send('compare:done', message.result)
      finish()
    } else if (message.type === 'cancelled') {
      send('compare:cancelled', jobId)
      finish()
    } else {
      send('compare:error', { jobId, message: message.message ?? '比對失敗' })
      finish()
    }
  })

  worker.on('exit', () => {
    if (jobs.has(jobId)) {
      jobs.delete(jobId)
      send('compare:error', { jobId, message: '比對程序意外結束' })
    }
  })

  worker.postMessage({ type: 'compare', request: { ...request, jobId, cachePath } })
  return jobId
}

export function cancelCompare(jobId: string): boolean {
  const worker = jobs.get(jobId)
  if (!worker) return false
  worker.postMessage({ type: 'cancel' })
  setTimeout(() => {
    if (jobs.has(jobId)) {
      worker.kill()
      jobs.delete(jobId)
    }
  }, 1500)
  return true
}

export function cancelAllCompares(): void {
  for (const worker of jobs.values()) worker.kill()
  jobs.clear()
}
