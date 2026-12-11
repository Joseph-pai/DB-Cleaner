import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { FileEntry } from '../../../shared/types'
import type { ThumbnailSize } from '../../../shared/media'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

function readableError(error: unknown): string {
  return (error as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function Thumbnail({
  entry,
  size,
  eager = false,
  className = ''
}: {
  entry: FileEntry
  size: ThumbnailSize
  eager?: boolean
  className?: string
}): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(eager)
  const [url, setUrl] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const { t } = useI18n()

  useEffect(() => {
    if (eager || visible) return
    const element = containerRef.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (observations) => {
        if (!observations.some((observation) => observation.isIntersecting)) return
        setVisible(true)
        observer.disconnect()
      },
      { rootMargin: '240px 0px' }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [eager, visible])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    setUrl('')
    setLoaded(false)
    setError('')
    void window.api
      .mediaSource({ path: entry.path, kind: 'thumbnail', size })
      .then((source) => {
        if (!cancelled) setUrl(source.url)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(readableError(reason))
      })
    return () => {
      cancelled = true
    }
  }, [entry.path, entry.size, entry.mtime, size, visible])

  return (
    <div ref={containerRef} className={`thumbnail ${loaded ? 'loaded' : ''} ${className}`} title={error || entry.path}>
      {url && !error ? (
        <img
          src={url}
          alt={entry.name}
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => {
            setUrl('')
            setLoaded(false)
            setError(t('thumbnailError'))
          }}
        />
      ) : (
        <div className="thumbnail-placeholder">
          <Icon name="image" className="lg" />
          {visible && !error ? <span>{t('thumbnailLoading')}</span> : null}
          {error ? <span className="thumbnail-error">{error}</span> : null}
        </div>
      )}
    </div>
  )
}
