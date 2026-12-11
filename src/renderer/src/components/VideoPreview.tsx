import { useEffect, useState, type ReactElement } from 'react'
import type { FileEntry } from '../../../shared/types'
import { isSupportedVideo, unsupportedVideoMessage } from '../../../shared/media'
import { useI18n } from '../i18n'

function readableError(error: unknown): string {
  return (error as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

/** Inspector 內的影片預覽，直接串流本機檔案並支援拖曳進度 */
export function VideoPreview({ entry }: { entry: FileEntry }): ReactElement {
  const [source, setSource] = useState('')
  const [error, setError] = useState('')
  const [audioOnly, setAudioOnly] = useState(false)
  const { t } = useI18n()

  useEffect(() => {
    let cancelled = false
    setSource('')
    setError('')
    setAudioOnly(false)

    if (!isSupportedVideo(entry.ext)) {
      const unsupported = unsupportedVideoMessage(entry.ext)
      setError(
        unsupported
          ? t('videoUnsupportedHint', { ext: entry.ext.toUpperCase() })
          : t('previewUnsupported')
      )
      return
    }

    void window.api
      .mediaSource({ path: entry.path, kind: 'video' })
      .then((media) => {
        if (!cancelled) setSource(media.url)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(readableError(reason))
      })

    return () => {
      cancelled = true
    }
  }, [entry.path, entry.size, entry.mtime, entry.ext])

  if (error) {
    return (
      <div className="preview-box">
        <span>{error}</span>
      </div>
    )
  }

  return (
    <>
      {audioOnly ? <div className="video-audio-only">{t('videoAudioOnly')}</div> : null}
      <video
        className="inspect-video"
        src={source || undefined}
        controls
        preload="metadata"
        onLoadedMetadata={(event) => {
          const element = event.currentTarget
          // 沒有影像軌的 MP4（例如只有 AAC 音訊）不會有畫面尺寸，播放時必然黑屏
          setAudioOnly(element.videoWidth === 0 && element.videoHeight === 0)
        }}
        onPlay={() => void window.api.setMediaPlayback(true)}
        onPause={() => void window.api.setMediaPlayback(false)}
        onEnded={() => void window.api.setMediaPlayback(false)}
        onError={() => {
          if (!source) return
          setError(t('videoLoadFailed'))
          void window.api.setMediaPlayback(false)
        }}
      />
    </>
  )
}
