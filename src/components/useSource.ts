import { useEffect, useRef, useState } from 'react'
import type { Source } from '../store/session'

export function useSource() {
  const [source, setSource] = useState<Source>('mock')
  const [video, setVideo] = useState<HTMLVideoElement | null>(null)
  const [notice, setNotice] = useState('')
  const current = useRef(0)
  const stream = useRef<MediaStream | null>(null)
  const playerRef = useRef<HTMLVideoElement | null>(null)
  function release() {
    if (playerRef.current) {
      playerRef.current.pause()
      playerRef.current.srcObject = null
      playerRef.current = null
    }
    for (const track of stream.current?.getTracks() ?? []) { track.onended = null; track.stop() }
    stream.current = null
  }
  useEffect(() => () => { ++current.current; release() }, [])
  async function select(next: Source) {
    const id = ++current.current
    release()
    setVideo(null); setSource(next); setNotice('')
    if (next === 'mock') return
    try {
      const media = navigator.mediaDevices
      if (!media || (next === 'screen' && !media.getDisplayMedia)) throw new Error('This browser does not support the selected capture source on this origin.')
      const captured = next === 'webcam'
        ? await media.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false })
        : await media.getDisplayMedia({ video: true, audio: false })
      if (id !== current.current) { captured.getTracks().forEach(t => t.stop()); return }
      stream.current = captured
      const player = document.createElement('video')
      playerRef.current = player
      player.muted = true; player.playsInline = true; player.srcObject = captured
      captured.getVideoTracks()[0].onended = () => {
        if (id === current.current) { void select('mock'); setNotice('Capture ended. Mock demo resumed.') }
      }
      await player.play()
      if (id === current.current) setVideo(player)
    } catch (err) {
      if (id !== current.current) return
      release(); setSource('mock')
      setNotice((err instanceof Error ? err.message : 'Capture unavailable.') + ' Mock demo resumed.')
    }
  }
  return { source, video, notice, select }
}
