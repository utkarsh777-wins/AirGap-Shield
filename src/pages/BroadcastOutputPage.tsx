import { useEffect, useRef, useState } from 'react'
import { icons as I } from '../components/icons'
import { paintPrivacyScreen } from '../components/masks'

/**
 * Borderless OBS/browser-source output. The Live Studio popup attaches to the
 * canvas and paints only sanitized frames, so this route never reads a camera.
 */
export function BroadcastOutputPage() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [attached, setAttached] = useState(false)

  useEffect(() => {
    document.title = 'AirGap Shield · Broadcast Output'
    document.body.classList.add('output-body')
    const stage = canvas.current!
    const ctx = stage.getContext('2d', { alpha: false })!
    let timer = 0
    const update = () => {
      window.clearTimeout(timer)
      const remaining = Number(stage.dataset.protectedUntil ?? 0) - (performance.timeOrigin + performance.now())
      if (remaining > 0 && window.opener && !window.opener.closed) timer = window.setTimeout(update, remaining + 1)
      else paintPrivacyScreen(ctx)
    }
    const observer = new MutationObserver(update)
    observer.observe(stage, { attributes: true, attributeFilter: ['data-protected-until'] })
    update()
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.opener || event.origin !== window.location.origin) return
      if ((event.data as { type?: string } | null)?.type === 'airgap-output-attached') setAttached(true)
    }
    window.addEventListener('message', onMessage)
    window.opener?.postMessage({ type: 'airgap-output-ready' }, window.location.origin)
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
      document.body.classList.remove('output-body')
      window.removeEventListener('message', onMessage)
    }
  }, [])

  return <main className="output-stage">
    <canvas ref={canvas} data-airgap-output width={960} height={540}
      aria-label="AirGap Shield sanitized broadcast output"/>
    {!attached && <div className="output-standby" role="status">
      <I.Shield/><span>Waiting for Live Studio output</span>
    </div>}
  </main>
}
