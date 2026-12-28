import { useEffect, useRef, useState } from 'react'
import { useTheme } from '../context/ThemeContext'

export default function CajasFunko() {
  const { theme } = useTheme()
  const frame = useRef(null)
  const currentTheme = theme === 'light' ? 'light' : 'dark'
  const [initialTheme] = useState(currentTheme)
  const src = `${import.meta.env.BASE_URL}cajas-funko/index.html?erp=1&theme=${initialTheme}`

  const syncTheme = () => {
    frame.current?.contentWindow?.postMessage(
      { type: 'rookie-erp-theme', theme: currentTheme },
      window.location.origin,
    )
  }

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
        title="Cajas Funko"
        src={src}
        onLoad={syncTheme}
        className="erp-integrated-frame"
      />
    </div>
  )
}
