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

interface CompareJob {
  worker: Electron.UtilityProcess
  sender: WebContents
  cancelRequested: boolean
}

/** 送出取消後等待 worker 自行結束的時間，逾時則強制終止並通知 renderer */
const CANCEL_TIMEOUT_MS = 1500

const jobs = new Map<string, CompareJob>()

/** 深度驗證在主要行程執行，僅在使用者按下驗證時觸發 */
export { verifyCompareTargets } from './compare-engine'

function sendTo(sender: WebContents, channel: string, payload: unknown): void {
  if (!sender.isDestroyed()) sender.send(channel, payload)
}

export function startCompare(sender: WebContents, request: CompareRequest, cachePath: string): string {
  const jobId = randomUUID()
  const worker = utilityProcess.fork(join(__dirname, 'compare-worker.js'), [], { serviceName: 'db-cleaner-compare' })
  const job: CompareJob = { worker, sender, cancelRequested: false }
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
    const current = jobs.get(jobId)
    if (!current) return
    jobs.delete(jobId)
    // 使用者已請求取消時，程式結束屬於預期行為，不可回報為錯誤
    if (current.cancelRequested) send('compare:cancelled', jobId)
    else send('compare:error', { jobId, message: '比對程序意外結束' })
  })

  worker.postMessage({ type: 'compare', request: { ...request, jobId, cachePath } })
  return jobId
}

export function cancelCompare(jobId: string): boolean {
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
    // 強制終止後仍須讓 renderer 離開「比對中」，否則 UI 會卡在 running
    sendTo(current.sender, 'compare:cancelled', jobId)
  }, CANCEL_TIMEOUT_MS)
  return true
}

export function cancelAllCompares(): void {
  for (const job of jobs.values()) job.worker.kill()
  jobs.clear()
}
