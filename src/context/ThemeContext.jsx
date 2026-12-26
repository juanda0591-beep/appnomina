import { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react'
import { MantineProvider } from '@mantine/core'
import { useAuth } from './AuthContext.jsx'
import { claveTema, leerTema, resolverTema, temaValido } from '../utils/tema.js'

const ThemeContext = createContext(null)

export function ThemeProvider({ children }) {
  const { usuario } = useAuth()
  const clave = claveTema(usuario)
  const [seleccion, setSeleccion] = useState(() => ({ clave, valor: leerTema(usuario, window.localStorage) }))
  const [sistemaOscuro, setSistemaOscuro] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  const preferencia = seleccion.clave === clave ? seleccion.valor : leerTema(usuario, window.localStorage)
  const tema = resolverTema(preferencia, sistemaOscuro)

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const actualizar = () => setSistemaOscuro(media.matches)
    actualizar()
    media.addEventListener('change', actualizar)
    return () => media.removeEventListener('change', actualizar)
  }, [])

  useEffect(() => {
    const sincronizar = (evento) => {
      if (evento.key === clave || evento.key === null) setSeleccion({ clave, valor: leerTema(usuario, window.localStorage) })
    }
    window.addEventListener('storage', sincronizar)
    return () => window.removeEventListener('storage', sincronizar)
  }, [clave, usuario])

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = tema
    document.documentElement.style.colorScheme = tema
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tema === 'dark' ? '#0b1220' : '#2563eb')
  }, [tema])

  const cambiarTema = (valor) => {
    const nueva = temaValido(valor)
    try { window.localStorage.setItem(clave, nueva) } catch { /* La selección sigue funcionando sin almacenamiento. */ }
    setSeleccion({ clave, valor: nueva })
  }

  return <ThemeContext.Provider value={{ preferencia, tema, cambiarTema }}>
    <MantineProvider forceColorScheme={tema}>{children}</MantineProvider>
  </ThemeContext.Provider>
}

export const useTheme = () => useContext(ThemeContext)
