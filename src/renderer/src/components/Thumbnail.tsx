import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { FileEntry } from '../../../shared/types'
import type { ThumbnailSize } from '../../../shared/media'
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
            setError('圖片載入失敗，可能已移動、離線或格式不受系統支援')
          }}
        />
      ) : (
        <div className="thumbnail-placeholder">
          <Icon name="image" className="lg" />
          {visible && !error ? <span>縮圖中…</span> : null}
          {error ? <span className="thumbnail-error">{error}</span> : null}
        </div>
      )}
    </div>
  )
}
