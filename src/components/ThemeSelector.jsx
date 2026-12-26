import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from '../context/ThemeContext.jsx'

export default function ThemeSelector({ compact = false }) {
  const { preferencia, cambiarTema, tema } = useTheme()
  const Icono = preferencia === 'auto' ? Monitor : tema === 'dark' ? Moon : Sun
  return <label className={`theme-selector${compact ? ' compact' : ''}`}>
    <Icono size={17} aria-hidden="true" />
    <span className={compact ? 'theme-sr-only' : ''}>Apariencia</span>
    <select aria-label="Apariencia" value={preferencia} onChange={(e) => cambiarTema(e.target.value)}>
      <option value="light">Claro</option><option value="dark">Oscuro</option><option value="auto">Según el dispositivo</option>
    </select>
  </label>
}
