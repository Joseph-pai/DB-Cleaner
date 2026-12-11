import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { FileEntry } from '../../../shared/types'
import { formatPlaybackTime, isSupportedAudio, unsupportedAudioMessage } from '../../../shared/media'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

const VOLUME_KEY = 'db-cleaner:volume'

function initialVolume(): number {
  const stored = Number(localStorage.getItem(VOLUME_KEY))
  return Number.isFinite(stored) && stored >= 0 && stored <= 1 ? stored : 0.8
}

function readableError(error: unknown): string {
  return (error as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function AudioPlayer({
  track,
  playlist,
  collapsed,
  autoplay,
  onToggle,
  onClose,
  onChangeTrack
}: {
  track: FileEntry
  playlist: FileEntry[]
  collapsed: boolean
  autoplay: boolean
  onToggle: () => void
  onClose: () => void
  onChangeTrack: (entry: FileEntry) => void
}): ReactElement {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [source, setSource] = useState('')
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [volume, setVolume] = useState(initialVolume)
  const [error, setError] = useState('')
  const { t } = useI18n()
  const autoplayRef = useRef(autoplay)
  autoplayRef.current = autoplay

  const currentIndex = useMemo(() => playlist.findIndex((entry) => entry.path === track.path), [playlist, track.path])
  const previous = currentIndex > 0 ? playlist[currentIndex - 1] : null
  const next = currentIndex >= 0 && currentIndex < playlist.length - 1 ? playlist[currentIndex + 1] : null

  useEffect(() => {
    let cancelled = false
    const audio = audioRef.current
    audio?.pause()
    void window.api.setMediaPlayback(false)
    setSource('')
    setPlaying(false)
    setDuration(0)
    setCurrentTime(0)
    setError('')

    const unsupported = unsupportedAudioMessage(track.ext)
    if (!isSupportedAudio(track.ext)) {
      setError(
        unsupported
          ? t('audioUnsupportedHint', { ext: track.ext.toUpperCase() })
          : t('unsupportedAudioFormat', { ext: track.ext.toUpperCase() || t('thisLabel') })
      )
      return
    }

    void window.api
      .mediaSource({ path: track.path, kind: 'audio' })
      .then((media) => {
        if (!cancelled) setSource(media.url)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(readableError(reason))
      })
    return () => {
      cancelled = true
    }
  }, [track.path, track.size, track.mtime, track.ext])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !source) return
    audio.volume = volume
    if (!autoplayRef.current) return
    void audio.play().catch((reason: unknown) => {
      setPlaying(false)
      setError(t('playerAutoplayFailed', { message: readableError(reason) }))
    })
  }, [source])

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume
    localStorage.setItem(VOLUME_KEY, String(volume))
  }, [volume])

  useEffect(() => {
    return () => {
      void window.api.setMediaPlayback(false)
    }
  }, [])

  const togglePlayback = () => {
    const audio = audioRef.current
    if (!audio || !source) return
    if (!audio.paused) {
      audio.pause()
      return
    }
    setError('')
    void audio.play().catch((reason: unknown) => setError(t('playerPlayFailed', { message: readableError(reason) })))
  }

  const seek = (value: number) => {
    if (!audioRef.current || !Number.isFinite(value)) return
    audioRef.current.currentTime = value
    setCurrentTime(value)
  }

  const audio = (
    <audio
      ref={audioRef}
      src={source || undefined}
      preload="auto"
      onPlay={() => {
        setPlaying(true)
        setError('')
        void window.api.setMediaPlayback(true)
      }}
      onPause={() => {
        setPlaying(false)
        void window.api.setMediaPlayback(false)
      }}
      onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
      onLoadedMetadata={(event) => {
        setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)
        setError('')
      }}
      onEnded={() => {
        setPlaying(false)
        void window.api.setMediaPlayback(false)
        if (next) onChangeTrack(next)
      }}
      onError={() => {
        if (!source) return
        setPlaying(false)
        setError(t('playerLoadFailed'))
        void window.api.setMediaPlayback(false)
      }}
    />
  )

  if (collapsed) {
    return (
      <div className="player-bar collapsed">
        {audio}
        <div className="player-info">
          <span className="player-cover"><Icon name="music" /></span>
          <div className="player-title">
            <strong>{track.name}</strong>
            <span className={error ? 'player-error' : ''}>
              {error || (playing ? t('playerPlaying') : t('playerPaused'))}
            </span>
          </div>
        </div>
        <button
          className="icon-btn"
          onClick={togglePlayback}
          disabled={!source}
          title={playing ? t('pause') : t('play')}
        >
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <button className="icon-btn" onClick={onToggle} title={t('playerExpand')}>
          <Icon name="collapseUp" className="sm" />
        </button>
        <button className="icon-btn" onClick={onClose} title={t('playerClose')}>
          <Icon name="x" className="sm" />
        </button>
      </div>
    )
  }

  return (
    <div className="player-bar">
      {audio}
      <div className="player-info">
        <span className="player-cover"><Icon name="music" /></span>
        <div className="player-title">
          <strong title={track.path}>{track.name}</strong>
          <span className={error ? 'player-error' : ''} title={error || track.path}>
            {error || `${currentIndex >= 0 ? `${currentIndex + 1} / ${playlist.length} · ` : ''}${track.path}`}
          </span>
        </div>
      </div>
      <div className="player-controls">
        <button className="icon-btn" onClick={() => previous && onChangeTrack(previous)} disabled={!previous} title={t('playerPrev')}>
          <Icon name="prev" />
        </button>
        <button
          className="icon-btn primary"
          onClick={togglePlayback}
          disabled={!source}
          title={playing ? t('pause') : t('play')}
        >
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <button className="icon-btn" onClick={() => next && onChangeTrack(next)} disabled={!next} title={t('playerNext')}>
          <Icon name="next" />
        </button>
      </div>
      <div className="player-track">
        <span className="player-time">{formatPlaybackTime(currentTime)}</span>
        <input
          className="player-range"
          type="range"
          min={0}
          max={duration || 0}
          step={0.1}
          value={Math.min(currentTime, duration || 0)}
          onChange={(event) => seek(Number(event.target.value))}
          disabled={!source || duration <= 0}
          aria-label={t('playerProgress')}
        />
        <span className="player-time">{formatPlaybackTime(duration)}</span>
      </div>
      <div className="player-volume">
        <Icon name="volume" className="sm" />
        <input
          className="player-range"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          onChange={(event) => setVolume(Number(event.target.value))}
          aria-label={t('playerVolume')}
        />
      </div>
      <button className="icon-btn" onClick={onToggle} title={t('playerCollapse')}>
        <Icon name="collapseDown" className="sm" />
      </button>
      <button className="icon-btn" onClick={onClose} title={t('playerClose')}>
        <Icon name="x" className="sm" />
      </button>
    </div>
  )
}
