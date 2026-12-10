import type { ScanRequest } from '../shared/types'
import { ScanCancelledError, scanRoots } from './scan-engine'

interface WorkerRequest extends ScanRequest {
  jobId: string
}

interface WorkerPort {
  on(event: 'message', listener: (event: { data: unknown }) => void): void
  postMessage(message: unknown): void
}

const port = (process as unknown as { parentPort: WorkerPort }).parentPort
let cancelled = false
let mediaPlaying = false

port.on('message', (event: { data: unknown }) => {
  const message = event.data as { type?: string; request?: WorkerRequest; active?: boolean }

  if (message?.type === 'cancel') {
    cancelled = true
    return
  }
  if (message?.type === 'media-playback') {
    mediaPlaying = Boolean(message.active)
    return
  }
  if (message?.type !== 'scan' || !message.request) return

  const request = message.request
  const startedAt = Date.now()

  void (async () => {
    try {
      const summary = await scanRoots(request.roots, {
        exclusions: request.exclusions,
        includeHidden: request.includeHidden,
        shouldCancel: () => cancelled,
        shouldYieldToMedia: () => mediaPlaying,
        onProgress: (progress) => {
          port.postMessage({
            type: 'progress',
            jobId: request.jobId,
            root: request.roots[0] ?? '',
            currentPath: progress.currentPath,
            files: progress.files,
            folders: progress.folders,
            bytes: progress.bytes
          })
        }
      })
      port.postMessage({
        type: 'done',
        jobId: request.jobId,
        result: {
          jobId: request.jobId,
          roots: request.roots,
          files: summary.files,
          folders: summary.folders,
          bytes: summary.bytes,
          skipped: summary.skipped,
          folderSizes: summary.folderSizes,
          durationMs: Date.now() - startedAt
        }
      })
    } catch (error) {
      if (error instanceof ScanCancelledError) {
        port.postMessage({ type: 'cancelled', jobId: request.jobId })
        return
      }
      port.postMessage({ type: 'error', jobId: request.jobId, message: (error as Error).message })
    }
  })()
})
