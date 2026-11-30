import { useEffect, useRef, useState } from 'react'
import { icons as I } from '../components/icons'

/**
 * Borderless OBS/browser-source output. The Live Studio popup attaches to the
 * canvas and paints only sanitized frames, so this route never reads a camera.
 */
export function BroadcastOutputPage() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [live, setLive] = useState(false)

  useEffect(() => {
    document.title = 'AirGap Shield · Broadcast Output'
    document.body.classList.add('output-body')
    const ready = () => window.opener?.postMessage({ type: 'airgap-output-ready' }, window.location.origin)
    ready()
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      if ((event.data as { type?: string } | null)?.type === 'airgap-output-live') setLive(true)
    }
    window.addEventListener('message', onMessage)
    return () => {
      document.body.classList.remove('output-body')
      window.removeEventListener('message', onMessage)
    }
  }, [])

  return <main className="output-stage">
    <canvas ref={canvas} data-airgap-output width={960} height={540}
      aria-label="AirGap Shield sanitized broadcast output"/>
    {!live && <div className="output-standby" role="status">
      <I.Shield/><span>Waiting for Live Studio output</span>
    </div>}
  </main>
}
