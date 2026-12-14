import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { utilityProcess, type WebContents } from 'electron'
import type { CompareRequest, CompareResult } from '../shared/types'

interface QuickCleanMessage {
  type: 'progress' | 'done' | 'cancelled' | 'error'
  jobId: string
  message?: string
  result?: CompareResult
  [key: string]: unknown
}

interface QuickCleanJob {
  worker: Electron.UtilityProcess
  sender: WebContents
  cancelRequested: boolean
}

/** 送出取消後等待 worker 自行結束的時間，逾時則強制終止並通知 renderer */
const CANCEL_TIMEOUT_MS = 1500

const jobs = new Map<string, QuickCleanJob>()

function sendTo(sender: WebContents, channel: string, payload: unknown): void {
  if (!sender.isDestroyed()) sender.send(channel, payload)
}

export function startQuickClean(sender: WebContents, request: CompareRequest, cachePath: string): string {
  const jobId = randomUUID()
  const worker = utilityProcess.fork(join(__dirname, 'compare-worker.js'), [], {
    serviceName: 'db-cleaner-quick-clean'
  })
  const job: QuickCleanJob = { worker, sender, cancelRequested: false }
  jobs.set(jobId, job)

  const finish = () => {
    jobs.delete(jobId)
    try {
      worker.kill()
    } catch {
      // 已結束的程序無需再終止
    }
  }
  const send = (channel: string, payload: unknown) => sendTo(sender, channel, payload)

  worker.on('message', (message: QuickCleanMessage) => {
    if (!message || message.jobId !== jobId) return
    if (message.type === 'progress') {
      send('quick-clean:progress', message)
    } else if (message.type === 'done') {
      send('quick-clean:done', message.result)
      finish()
    } else if (message.type === 'cancelled') {
      send('quick-clean:cancelled', jobId)
      finish()
    } else {
      send('quick-clean:error', { jobId, message: message.message ?? '快速清理失敗' })
      finish()
    }
  })

  worker.on('exit', () => {
    const current = jobs.get(jobId)
    if (!current) return
    jobs.delete(jobId)
    // 使用者已請求取消時，程式結束屬於預期行為，不可回報為錯誤
    if (current.cancelRequested) send('quick-clean:cancelled', jobId)
    else send('quick-clean:error', { jobId, message: '快速清理程序意外結束' })
  })

  worker.postMessage({ type: 'compare', request: { ...request, jobId, cachePath } })
  return jobId
}

export function cancelQuickClean(jobId: string): boolean {
  const job = jobs.get(jobId)
  if (!job) return false
  if (!job.cancelRequested) {
    job.cancelRequested = true
    job.worker.postMessage({ type: 'cancel' })
  }
  setTimeout(() => {
    const current = jobs.get(jobId)
    if (!current) return
    jobs.delete(jobId)
    try {
      current.worker.kill()
    } catch {
      // 已結束的程序無需再終止
    }
    // 強制終止後仍須讓 renderer 離開「快速清理中」，否則 UI 會卡在 running
    sendTo(current.sender, 'quick-clean:cancelled', jobId)
  }, CANCEL_TIMEOUT_MS)
  return true
}

export function cancelAllQuickCleans(): void {
  for (const job of jobs.values()) job.worker.kill()
  jobs.clear()
}
