// Catálogo central de páginas y acciones. Es la única fuente de verdad de los
// permisos: el front lo usa para pintar el menú, proteger rutas y ocultar botones,
// y el editor de Usuarios lo recorre para armar la matriz de checkboxes.
//
// Reglas fijas (no aparecen aquí porque no se configuran):
//  - 'admin' tiene TODO permitido siempre.
//  - 'usuarios' (gestión de cuentas) sigue siendo solo admin.
//  - 'cuenta' (Mi cuenta) está siempre disponible para el propio usuario.

export const PAGINAS = [
  { id: 'inicio', label: '🏠 Inicio', to: '/inicio', acciones: ['ver'] },
  { id: 'nomina', label: '🧾 Pago de Nómina', to: '/nomina', acciones: ['ver', 'crear'] },
  { id: 'gestion-nomina', label: '📋 Gestión de Nómina', to: '/gestion-nomina', acciones: ['ver', 'crear', 'editar', 'eliminar'] },
  { id: 'productos', label: '📦 Productos', to: '/productos', acciones: ['ver', 'crear', 'editar', 'eliminar', 'apertura'] },
  { id: 'materiales', label: '🧱 Materiales', to: '/materiales', acciones: ['ver', 'crear', 'editar', 'eliminar'] },
  { id: 'colores', label: '🎨 Colores', to: '/colores', acciones: ['ver', 'crear', 'editar', 'eliminar'] },
  { id: 'cortes-planos', label: '✂️ Cortes y Planos', to: '/cortes-planos', acciones: ['ver', 'crear', 'editar', 'eliminar'] },
  { id: 'gestion-produccion', label: '🏭 Gestión de Producción', to: '/gestion-produccion', acciones: ['ver', 'crear', 'editar', 'eliminar', 'materiales', 'recepcionar'] },
  { id: 'produccion-dashboard', label: '📈 Dashboard Producción', to: '/produccion-dashboard', acciones: ['ver'] },
  { id: 'empleados', label: '👷 Empleados', to: '/empleados', acciones: ['ver', 'crear', 'editar', 'eliminar'] },
  { id: 'prestamos', label: '💵 Préstamos', to: '/prestamos', acciones: ['ver', 'crear', 'eliminar'] },
  { id: 'control-dinero', label: '💰 Control de Dinero', to: '/control-dinero', acciones: ['ver', 'crear', 'eliminar'] },
  { id: 'historial', label: '📚 Historial', to: '/historial', acciones: ['ver', 'eliminar', 'exportar'] },
  { id: 'reportes', label: '📊 Reportes', to: '/reportes', acciones: ['ver', 'exportar'] },
  { id: 'costos', label: '💲 Costos', to: '/costos', acciones: ['ver', 'crear', 'editar', 'eliminar', 'exportar'] },
  { id: 'clientes', label: '🧑‍🤝‍🧑 Clientes', to: '/clientes', acciones: ['ver', 'crear', 'editar', 'eliminar'] },
  { id: 'pedidos', label: '📝 Pedidos', to: '/pedidos', acciones: ['ver', 'crear', 'editar', 'eliminar'] },
  { id: 'ventas', label: '🛒 Ventas', to: '/ventas', acciones: ['ver', 'crear', 'eliminar'] },
  { id: 'empresa', label: '🏢 Empresa', to: '/empresa', acciones: ['ver', 'editar'] },
]

// Etiquetas legibles para las acciones (encabezados de la matriz)
export const ACCION_LABEL = {
  ver: 'Ver',
  crear: 'Crear',
  editar: 'Editar',
  eliminar: 'Eliminar',
  exportar: 'Exportar',
  apertura: 'Apertura de inventario',
  materiales: 'Materiales de taller',
  recepcionar: 'Recibir terminados',
}

// Todas las acciones posibles, en orden, para las columnas de la matriz
export const TODAS_ACCIONES = ['ver', 'crear', 'editar', 'eliminar', 'exportar', 'apertura', 'materiales', 'recepcionar']

// Objeto de permisos con TODO permitido (lo que recibe un usuario "con acceso amplio")
export function permisosCompletos() {
  const p = {}
  for (const pag of PAGINAS) {
    p[pag.id] = {}
    for (const a of pag.acciones) p[pag.id][a] = true
  }
  return p
}

// Objeto de permisos mínimo: solo ver el inicio (lo que recibe un usuario nuevo)
export function permisosVacios() {
  const p = {}
  for (const pag of PAGINAS) {
    p[pag.id] = {}
    for (const a of pag.acciones) p[pag.id][a] = false
  }
  p.inicio.ver = true
  return p
}

// Consulta segura: ¿el objeto de permisos permite (pagina, accion)?
// Si permisos es null/undefined se interpreta como "acceso amplio" (compatibilidad
// con usuarios creados antes de esta función).
export function puedeEn(permisos, pagina, accion) {
  if (pagina === 'inicio' && accion === 'ver') return true
  if (pagina === 'productos' && accion === 'apertura') return permisos?.productos?.apertura === true
  if (pagina === 'gestion-produccion' && ['materiales', 'recepcionar'].includes(accion)) return permisos?.[pagina]?.[accion] === true
  if (pagina === 'productos' && accion === 'inventario') return false // Permiso antiguo retirado.
  if (!permisos) return true
  return !!(permisos[pagina] && permisos[pagina][accion])
}
