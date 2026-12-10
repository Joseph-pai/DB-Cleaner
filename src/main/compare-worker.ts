import type { CompareRequest } from '../shared/types'
import { CompareCancelledError, compareRoots } from './compare-engine'

interface WorkerRequest extends CompareRequest {
  jobId: string
  cachePath: string
}

interface WorkerPort {
  on(event: 'message', listener: (event: { data: unknown }) => void): void
  postMessage(message: unknown): void
}

const port = (process as unknown as { parentPort: WorkerPort }).parentPort
let cancelled = false

port.on('message', (event: { data: unknown }) => {
  const message = event.data as { type?: string; request?: WorkerRequest }
  if (message?.type === 'cancel') {
    cancelled = true
    return
  }
  if (message?.type !== 'compare' || !message.request) return

  const request = message.request
  void (async () => {
    try {
      const result = await compareRoots(request.sources, {
        ...request,
        cachePath: request.cachePath,
        shouldCancel: () => cancelled,
        onProgress: (progress) => port.postMessage({ type: 'progress', jobId: request.jobId, ...progress })
      })
      port.postMessage({ type: 'done', jobId: request.jobId, result: { ...result, jobId: request.jobId } })
    } catch (error) {
      if (error instanceof CompareCancelledError) {
        port.postMessage({ type: 'cancelled', jobId: request.jobId })
        return
      }
      port.postMessage({ type: 'error', jobId: request.jobId, message: (error as Error).message })
    }
  })()
})
