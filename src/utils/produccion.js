export function limiteColor(filas, indice, disponible) {
  const usado = filas.reduce((total, fila, i) => total + (i === indice ? 0 : Math.max(0, Number(fila.cantidad) || 0)), 0)
  return Math.max(0, Math.floor(disponible - usado))
}

export function limitarCantidadColor(valor, maximo) {
  if (valor === '') return ''
  const cantidad = Number(valor)
  if (!Number.isFinite(cantidad)) return ''
  return String(Math.min(Math.max(0, Math.floor(cantidad)), maximo))
}

// Resume el frente más avanzado sin ocultar unidades pendientes en otras etapas.
export function procesoActualDe(orden) {
  const tareas = orden.tareas || []
  if (orden.seguimientoVersion !== 2) {
    if (!tareas.length) return { texto: 'Sin procesos asignados', clase: '' }
    const actual = tareas.find((t) => t.estado !== 'terminada')
    return actual ? { texto: actual.procesoNombre, clase: actual.estado === 'en_progreso' ? 'warn' : '' }
      : { texto: '✓ Todos los procesos terminados', clase: 'ok' }
  }
  if (orden.estado === 'cancelada') return { texto: 'Orden cancelada', clase: '' }
  const clave = (s) => String(s || '').trim().toLocaleLowerCase('es')
  const pendientes = []
  let disponibles = orden.cantidad || 0
  for (const p of orden.procesosPlan || []) {
    const etapa = tareas.filter((t) => clave(t.procesoNombre) === clave(p.nombre))
    const recibidas = etapa.reduce((n, t) => n + (t.cantidadEntrada || 0), 0)
    const porProcesar = etapa.reduce((n, t) => n + Math.max(0, (t.cantidadEntrada || 0) - (t.cantidad || 0) - (t.cantidadRechazada || 0)), 0)
    const porRecibir = Math.max(0, disponibles - recibidas)
    if (porProcesar + porRecibir > 0) pendientes.push({ nombre: p.nombre, porProcesar, porRecibir })
    disponibles = etapa.reduce((n, t) => n + (t.cantidad || 0), 0)
  }
  const porInventariar = Math.max(0, disponibles - (orden.stockAbastecido || 0))
  const anteriores = porInventariar ? pendientes : pendientes.slice(0, -1)
  const detalle = anteriores.length ? `También pendiente: ${anteriores.map((p) => `${p.nombre}: ${p.porProcesar + p.porRecibir}`).join(' · ')}` : ''
  if (porInventariar) return { texto: `Recibir terminados — ${porInventariar}`, clase: 'warn', detalle }
  const actual = pendientes.at(-1)
  if (actual) return { texto: `${actual.nombre} — ${actual.porProcesar + actual.porRecibir} ${actual.porProcesar ? 'pendientes' : 'por recibir'}`, clase: 'warn', detalle }
  if (tareas.some((t) => t.materialesTaller?.some((m) => m.saldoTaller > 0.000001))) return { texto: 'Conciliar materiales de taller', clase: 'warn' }
  return { texto: 'Procesos completados', clase: 'ok' }
}
