import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { utilityProcess, type WebContents } from 'electron'
import type { ScanRequest, ScanResult } from '../shared/types'

interface ScanMessage {
  type: 'progress' | 'done' | 'cancelled' | 'error'
  jobId: string
  message?: string
  result?: ScanResult
  [key: string]: unknown
}

const jobs = new Map<string, Electron.UtilityProcess>()
let mediaPlaying = false

export function setMediaPlayback(active: boolean): void {
  mediaPlaying = active
  for (const worker of jobs.values()) worker.postMessage({ type: 'media-playback', active })
}

export function startScan(sender: WebContents, request: ScanRequest): string {
  const jobId = randomUUID()
  const worker = utilityProcess.fork(join(__dirname, 'scan-worker.js'), [], { serviceName: 'db-cleaner-scan' })
  jobs.set(jobId, worker)

  const finish = () => {
    jobs.delete(jobId)
    try {
      worker.kill()
    } catch {
      // 已結束的程序無需再終止
    }
  }

  worker.on('message', (message: ScanMessage) => {
    if (!message || message.jobId !== jobId) return
    switch (message.type) {
      case 'progress':
        sender.send('scan:progress', message)
        break
      case 'done':
        sender.send('scan:done', message.result)
        finish()
        break
      case 'cancelled':
        sender.send('scan:cancelled', jobId)
        finish()
        break
      case 'error':
        sender.send('scan:error', { jobId, message: message.message ?? '掃描失敗' })
        finish()
        break
    }
  })

  worker.on('exit', () => {
    if (jobs.has(jobId)) {
      jobs.delete(jobId)
      if (!sender.isDestroyed()) sender.send('scan:error', { jobId, message: '掃描程序意外結束' })
    }
  })

  worker.postMessage({ type: 'scan', request: { ...request, jobId } })
  if (mediaPlaying) worker.postMessage({ type: 'media-playback', active: true })
  return jobId
}

export function cancelScan(jobId: string): boolean {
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

export function cancelAllScans(): void {
  for (const worker of jobs.values()) {
    worker.kill()
  }
  jobs.clear()
}
