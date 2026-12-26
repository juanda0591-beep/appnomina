import { useEffect, useState, lazy, Suspense } from 'react'
import { NavLink, Route, Routes, useLocation, Navigate } from 'react-router-dom'
import { useFocusReturn, useFocusTrap, useMediaQuery } from '@mantine/hooks'
import { LayoutDashboard, Receipt, ClipboardList, Users, HandCoins, Package, Factory, Layers,
  Palette, Scissors, ChartNoAxesCombined, ShoppingBag, ContactRound, ShoppingCart, CreditCard,
  Wallet, History, ChartColumn, Calculator, Building2, Settings, ShieldCheck, Store, UserRound,
  Menu, PanelLeftClose, ChevronDown, ChevronRight, LogOut, X } from 'lucide-react'
import Dashboard from './pages/Dashboard.jsx'
import Productos from './pages/Productos.jsx'
import Materiales from './pages/Materiales.jsx'
import Colores from './pages/Colores.jsx'
import Empleados from './pages/Empleados.jsx'
import Prestamos from './pages/Prestamos.jsx'
import Nomina from './pages/Nomina.jsx'
import GestionNomina from './pages/GestionNomina.jsx'
import GestionProduccion from './pages/GestionProduccion.jsx'
import ProduccionDashboard from './pages/ProduccionDashboard.jsx'
import ControlDinero from './pages/ControlDinero.jsx'
import Historial from './pages/Historial.jsx'
import Reportes from './pages/Reportes.jsx'
import Costos from './pages/Costos.jsx'
import Clientes from './pages/Clientes.jsx'
import Pedidos from './pages/Pedidos.jsx'
import Ventas from './pages/Ventas.jsx'
import HistorialPagos from './pages/HistorialPagos.jsx'
import Empresa from './pages/Empresa.jsx'
import Usuarios from './pages/Usuarios.jsx'
import Cuenta from './pages/Cuenta.jsx'
import Administracion from './pages/Administracion.jsx'
const PortalMayorista = lazy(() => import('./pages/PortalMayorista.jsx'))
// Carga perezosa: Konva/react-konva solo pesan al entrar a esta ruta.
const CortesPlanos = lazy(() => import('./pages/CortesPlanos.jsx'))
import { useData } from './context/DataContext.jsx'
import { useAuth } from './context/AuthContext.jsx'
import MarcaLuxarma from './components/MarcaLuxarma.jsx'
import ThemeSelector from './components/ThemeSelector.jsx'

// Enlaces del menú. `pagina` se cruza con los permisos del usuario (puede(pagina,'ver')).
// `solo` marca enlaces de regla fija: 'admin' (gestión de usuarios) o 'todos' (Mi cuenta).
const links = [
  { to: '/inicio', label: 'Inicio', icon: LayoutDashboard, pagina: 'inicio' },
  { to: '/productos', label: 'Productos', icon: Package, pagina: 'productos' },
  {
    group: 'comercial', label: 'Comercial', icon: ShoppingBag,
    items: [
      { to: '/clientes', label: 'Clientes', icon: ContactRound, pagina: 'clientes' },
      { to: '/pedidos', label: 'Pedidos', icon: ClipboardList, pagina: 'pedidos' },
      { to: '/ventas', label: 'Ventas', icon: ShoppingCart, pagina: 'ventas' },
      { to: '/historial-pagos', label: 'Historial de pagos', icon: CreditCard, pagina: 'ventas' },
      { to: '/portal-mayorista', label: 'Portal mayorista', icon: Store, solo: 'admin' },
    ],
  },
  {
    group: 'gestion-nomina-grupo',
    label: 'Nómina y equipo', icon: Users,
    items: [
      { to: '/nomina', label: 'Pago de nómina', icon: Receipt, pagina: 'nomina' },
      { to: '/gestion-nomina', label: 'Gestión de trabajo', icon: ClipboardList, pagina: 'gestion-nomina' },
      { to: '/empleados', label: 'Empleados', icon: Users, pagina: 'empleados' },
      { to: '/prestamos', label: 'Préstamos', icon: HandCoins, pagina: 'prestamos' },
      { to: '/historial', label: 'Historial de nómina', icon: History, pagina: 'historial' },
    ],
  },
  {
    group: 'fabricacion',
    label: 'Producción', icon: Factory,
    items: [
      { to: '/materiales', label: 'Materiales', icon: Layers, pagina: 'materiales' },
      { to: '/gestion-produccion', label: 'Gestión de producción', icon: Factory, pagina: 'gestion-produccion' },
      { to: '/produccion-dashboard', label: 'Panel de producción', icon: ChartNoAxesCombined, pagina: 'produccion-dashboard' },
      { to: '/colores', label: 'Colores', icon: Palette, pagina: 'colores' },
      { to: '/cortes-planos', label: 'Cortes y planos', icon: Scissors, pagina: 'cortes-planos' },
    ],
  },
  {
    group: 'finanzas', label: 'Finanzas', icon: Wallet,
    items: [
      { to: '/control-dinero', label: 'Control de dinero', icon: Wallet, pagina: 'control-dinero' },
      { to: '/reportes', label: 'Reportes', icon: ChartColumn, pagina: 'reportes' },
      { to: '/costos', label: 'Costos', icon: Calculator, pagina: 'costos' },
    ],
  },
  {
    group: 'configuracion', label: 'Configuración', icon: Settings,
    items: [
      { to: '/empresa', label: 'Empresa', icon: Building2, pagina: 'empresa' },
      { to: '/usuarios', label: 'Usuarios', icon: Users, solo: 'admin' },
      { to: '/administracion', label: 'Administración', icon: ShieldCheck, solo: 'admin' },
      { to: '/cuenta', label: 'Mi cuenta', icon: UserRound, solo: 'todos' },
    ],
  },
]

function NavIcon({ icon: Icon }) {
  return <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
}

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false) // cajón deslizante en móvil
  // Sidebar colapsado en escritorio (se recuerda entre sesiones)
  const [colapsado, setColapsado] = useState(() => localStorage.getItem('sidebarColapsado') === '1')
  const { usuario, rol, puede, logout } = useAuth()
  const location = useLocation()
  const esMovil = useMediaQuery('(max-width: 720px)')
  const menuRef = useFocusTrap(esMovil && menuOpen)
  useFocusReturn({ opened: esMovil && menuOpen })

  // cerrar el menú al cambiar de página (móvil)
  const closeMenu = () => setMenuOpen(false)

  useEffect(() => { setMenuOpen(false) }, [location.pathname])
  useEffect(() => {
    if (!menuOpen) return
    const cerrar = (e) => { if (e.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('keydown', cerrar)
    return () => document.removeEventListener('keydown', cerrar)
  }, [menuOpen])
  useEffect(() => {
    if (!esMovil || !menuOpen) return
    const anterior = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = anterior }
  }, [esMovil, menuOpen])

  const toggleColapsado = () => {
    setColapsado((c) => {
      const next = !c
      localStorage.setItem('sidebarColapsado', next ? '1' : '0')
      return next
    })
  }

  const esAdmin = rol === 'admin'

  const puedeVer = (l) => {
    if (l.solo === 'admin') return esAdmin
    if (l.solo === 'todos') return true
    return puede(l.pagina, 'ver')
  }

  // Filtra el menú: enlaces sueltos por su propia regla; grupos se muestran si
  // al menos uno de sus items es visible, y solo esos items visibles se listan.
  const visibles = links
    .map((l) => {
      if (!l.group) return puedeVer(l) ? l : null
      const itemsVisibles = l.items.filter(puedeVer)
      return itemsVisibles.length > 0 ? { ...l, items: itemsVisibles } : null
    })
    .filter(Boolean)

  const primeraRuta = (l) => (l.group ? l.items[0]?.to : l.to)
  const rutaInicio = primeraRuta(visibles[0]) || '/cuenta'
  const grupoActual = visibles.find((l) => l.items?.some((it) => it.to === location.pathname))
  const paginaActual = grupoActual?.items.find((it) => it.to === location.pathname)
    || visibles.find((l) => l.to === location.pathname)

  // Grupos abiertos/cerrados en el menú. Se recuerda entre sesiones (localStorage);
  // si no hay preferencia guardada, un grupo nace abierto si la ruta actual pertenece
  // a él, para que no se oculte lo que se está viendo.
  const [gruposAbiertos, setGruposAbiertos] = useState(() => {
    let guardado = null
    try { guardado = JSON.parse(localStorage.getItem('gruposAbiertos') || 'null') } catch { /* ignorar json inválido */ }
    const abiertos = {}
    for (const l of links) {
      if (!l.group) continue
      abiertos[l.group] = guardado && l.group in guardado
        ? guardado[l.group]
        : l.items.some((it) => it.to === location.pathname)
    }
    return abiertos
  })
  const toggleGrupo = (group) =>
    setGruposAbiertos((g) => {
      const next = { ...g, [group]: !g[group] }
      localStorage.setItem('gruposAbiertos', JSON.stringify(next))
      return next
    })

  // Envuelve una página: si el usuario no puede verla, redirige al inicio.
  const protegida = (pagina, elemento) =>
    puede(pagina, 'ver') ? elemento : <Navigate to={rutaInicio} replace />

  return (
    <div className={`app ${colapsado ? 'sidebar-colapsado' : ''}`}>
      {/* Barra superior solo visible en móvil */}
      <header className="topbar">
        <button className="hamburger" onClick={() => setMenuOpen((o) => !o)} aria-label="Abrir menú" aria-expanded={menuOpen} aria-controls="menu-principal">
          <Menu size={23} aria-hidden="true" />
        </button>
        <span className="topbar-title"><MarcaLuxarma className="marca-luxarma-movil"/></span>
        <ThemeSelector compact />
      </header>

      {menuOpen && <div className="overlay" onClick={closeMenu} />}

      {/* Botón flotante para reabrir el menú en escritorio cuando está colapsado */}
      {colapsado && (
        <button className="sidebar-reabrir" onClick={toggleColapsado} aria-label="Mostrar menú" title="Mostrar menú">
          <Menu size={21} aria-hidden="true" />
        </button>
      )}

      <aside ref={menuRef} inert={esMovil && !menuOpen ? '' : undefined} id="menu-principal" className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="sidebar-top">
          <h1 className="logo logo-luxarma"><MarcaLuxarma className="marca-luxarma-menu"/></h1>
          <button
            className="sidebar-toggle"
            onClick={toggleColapsado}
            aria-label="Ocultar menú"
            title="Ocultar menú"
          >
            <PanelLeftClose size={17} aria-hidden="true" />
          </button>
          <button className="sidebar-close" onClick={closeMenu} aria-label="Cerrar menú"><X size={21} aria-hidden="true" /></button>
        </div>
        <div className="sidebar-caption">ESPACIO DE TRABAJO</div>
        <nav aria-label="Navegación principal">
          {visibles.map((l) =>
            l.group ? (
              <div key={l.group}>
                <button
                  type="button"
                  className={`nav-group-header ${grupoActual?.group === l.group ? 'current' : ''}`}
                  onClick={() => toggleGrupo(l.group)}
                  aria-expanded={!!gruposAbiertos[l.group]}
                  aria-controls={`nav-${l.group}`}
                >
                  <span className="nav-label"><NavIcon icon={l.icon} />{l.label}</span>
                  <ChevronDown size={15} className={gruposAbiertos[l.group] ? 'nav-chevron open' : 'nav-chevron'} aria-hidden="true" />
                </button>
                {gruposAbiertos[l.group] && (
                  <div className="nav-group-items" id={`nav-${l.group}`}>
                    {l.items.map((it) => (
                      <NavLink key={it.to} to={it.to} className="navlink" onClick={closeMenu}>
                        <NavIcon icon={it.icon} /><span>{it.label}</span>
                      </NavLink>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <NavLink key={l.to} to={l.to} className="navlink" onClick={closeMenu}>
                <NavIcon icon={l.icon} /><span>{l.label}</span>
              </NavLink>
            )
          )}
        </nav>
        <div className="sidebar-footer">
          <NavLink to="/cuenta" className="sidebar-profile" onClick={closeMenu}>
            <span className="user-avatar">{usuario?.slice(0, 2).toUpperCase()}</span>
            <span><strong>{usuario}</strong><small>{esAdmin ? 'Administrador' : 'Mi cuenta'}</small></span>
          </NavLink>
          <button className="btn-logout" onClick={logout}><LogOut size={16} aria-hidden="true" />Cerrar sesión</button>
        </div>
      </aside>

      <main className="content">
        <div className="workspace-bar">
          <div className="workspace-breadcrumb"><span>Gestión empresarial</span><ChevronRight size={14} aria-hidden="true" />{grupoActual && <><span>{grupoActual.label}</span><ChevronRight size={14} aria-hidden="true" /></>}<strong>{paginaActual?.label || 'LUXARMA'}</strong></div>
          <div className="workspace-preferences"><ThemeSelector compact /><span className="workspace-account"><UserRound size={15} aria-hidden="true" />{usuario}</span></div>
        </div>
        <Routes location={location}>
          <Route path="/" element={<Navigate to={rutaInicio} replace />} />
          <Route path="/inicio" element={protegida('inicio', <Dashboard />)} />
          <Route path="/nomina" element={protegida('nomina', <Nomina />)} />
          <Route path="/gestion-nomina" element={protegida('gestion-nomina', <GestionNomina />)} />
          <Route path="/productos" element={protegida('productos', <Productos />)} />
          <Route path="/clientes" element={protegida('clientes', <Clientes />)} />
          <Route path="/pedidos" element={protegida('pedidos', <Pedidos />)} />
          <Route path="/ventas" element={protegida('ventas', <Ventas />)} />
          <Route path="/historial-pagos" element={protegida('ventas', <HistorialPagos />)} />
          <Route path="/materiales" element={protegida('materiales', <Materiales />)} />
          <Route path="/colores" element={protegida('colores', <Colores />)} />
          <Route path="/cortes-planos" element={protegida('cortes-planos', (
            <Suspense fallback={<div className="banner">Cargando módulo…</div>}>
              <CortesPlanos />
            </Suspense>
          ))} />
          <Route path="/gestion-produccion" element={protegida('gestion-produccion', <GestionProduccion />)} />
          <Route path="/produccion-dashboard" element={protegida('produccion-dashboard', <ProduccionDashboard />)} />
          <Route path="/empleados" element={protegida('empleados', <Empleados />)} />
          <Route path="/prestamos" element={protegida('prestamos', <Prestamos />)} />
          <Route path="/control-dinero" element={protegida('control-dinero', <ControlDinero />)} />
          <Route path="/historial" element={protegida('historial', <Historial />)} />
          <Route path="/reportes" element={protegida('reportes', <Reportes />)} />
          <Route path="/costos" element={protegida('costos', <Costos />)} />
          <Route path="/empresa" element={protegida('empresa', <Empresa />)} />
          <Route path="/usuarios" element={esAdmin ? <Usuarios /> : <Navigate to={rutaInicio} replace />} />
          <Route path="/administracion" element={esAdmin ? <Administracion /> : <Navigate to={rutaInicio} replace />} />
          <Route path="/portal-mayorista" element={esAdmin ? <Suspense fallback={<p>Cargando portal…</p>}><PortalMayorista /></Suspense> : <Navigate to={rutaInicio} replace />} />
          <Route path="/cuenta" element={<Cuenta />} />
        </Routes>
      </main>
    </div>
  )
}
