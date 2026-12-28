import { useEffect, useRef } from 'react'
import { useTheme } from '../context/ThemeContext'

export default function RookBooks() {
  const { theme } = useTheme()
  const frame = useRef(null)
  const currentTheme = theme === 'light' ? 'light' : 'dark'
  const src = `${import.meta.env.BASE_URL}rookbooks/index.html?erp=1`

  useEffect(() => {
    frame.current?.contentWindow?.postMessage(
      { type: 'rookie-erp-theme', theme: currentTheme },
      window.location.origin,
    )
  }, [currentTheme])

  return (
    <div className="erp-integrated-module">
      <iframe
        ref={frame}
        title="RookBooks"
        src={src}
        onLoad={() => frame.current?.contentWindow?.postMessage(
          { type: 'rookie-erp-theme', theme: currentTheme },
          window.location.origin,
        )}
        className="erp-integrated-frame"
      />
    </div>
  )
}
