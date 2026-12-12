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

interface ScanJob {
  jobId: string
  worker: Electron.UtilityProcess
  sender: WebContents
  cancelled: boolean
  notified: boolean
}

const jobs = new Map<string, ScanJob>()
let mediaPlaying = false

export function setMediaPlayback(active: boolean): void {
  mediaPlaying = active
  for (const { worker } of jobs.values()) worker.postMessage({ type: 'media-playback', active })
}

export function startScan(sender: WebContents, request: ScanRequest): string {
  const jobId = randomUUID()
  const worker = utilityProcess.fork(join(__dirname, 'scan-worker.js'), [], { serviceName: 'db-cleaner-scan' })
  const job: ScanJob = { jobId, worker, sender, cancelled: false, notified: false }
  jobs.set(jobId, job)

  const finish = () => {
    jobs.delete(jobId)
    try {
      worker.kill()
    } catch {
      // 已結束的程序無需再終止
    }
  }

  /** 取消必定回報，避免 worker 被強制終止時介面卡在掃描中 */
  const notifyCancelled = () => {
    if (job.notified) return
    job.notified = true
    if (!sender.isDestroyed()) sender.send('scan:cancelled', jobId)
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
        notifyCancelled()
        finish()
        break
      case 'error':
        sender.send('scan:error', { jobId, message: message.message ?? '掃描失敗' })
        finish()
        break
    }
  })

  worker.on('exit', () => {
    if (!jobs.has(jobId)) return
    jobs.delete(jobId)
    if (job.cancelled) {
      notifyCancelled()
      return
    }
    if (!sender.isDestroyed()) sender.send('scan:error', { jobId, message: '掃描程序意外結束' })
  })

  worker.postMessage({ type: 'scan', request: { ...request, jobId } })
  if (mediaPlaying) worker.postMessage({ type: 'media-playback', active: true })
  return jobId
}

export function cancelScan(jobId: string): boolean {
  const job = jobs.get(jobId)
  if (!job) return false
  job.cancelled = true
  job.worker.postMessage({ type: 'cancel' })
  setTimeout(() => {
    if (!jobs.has(jobId)) return
    try {
      job.worker.kill()
    } catch {
      // 已結束的程序無需再終止
    }
    jobs.delete(jobId)
    notifyCancelledAfterKill(job)
  }, 1500)
  return true
}

/** 強制終止後 exit 事件可能不再觸發，直接補送取消事件 */
function notifyCancelledAfterKill(job: ScanJob): void {
  if (job.notified) return
  job.notified = true
  if (!job.sender.isDestroyed()) job.sender.send('scan:cancelled', job.jobId)
}

export function cancelAllScans(): void {
  for (const { worker } of jobs.values()) {
    worker.kill()
  }
  jobs.clear()
}
