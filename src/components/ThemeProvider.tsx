'use client'

import { createContext, useContext, useEffect, useState } from 'react'

export type ThemeMode = 'light' | 'dark' | 'system'

const STORAGE_KEY = 'vozit_theme'

type ThemeContextType = {
  mode: ThemeMode
  setMode: (mode: ThemeMode) => void
}

const ThemeContext = createContext<ThemeContextType>({
  mode: 'system',
  setMode: () => {},
})

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('system')

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY)
      if (stored === 'light' || stored === 'dark' || stored === 'system') {
        setModeState(stored)
      }
    } catch {}
  }, [])

  function setMode(next: ThemeMode) {
    setModeState(next)
    try {
      if (next === 'system') {
        localStorage.removeItem(STORAGE_KEY)
        document.documentElement.removeAttribute('data-theme')
      } else {
        localStorage.setItem(STORAGE_KEY, next)
        document.documentElement.setAttribute('data-theme', next)
      }
    } catch {}
  }

  return <ThemeContext.Provider value={{ mode, setMode }}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  return useContext(ThemeContext)
}
