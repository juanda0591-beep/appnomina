import { useEffect, useMemo, useState } from 'react'
import { FocusTrap, Menu } from '@mantine/core'
import { useFocusReturn } from '@mantine/hooks'
import { Factory, Plus, Table2, Columns3, Search, ClipboardList, Clock3, CircleCheck, TriangleAlert,
  MoreHorizontal, Eye, Ban, Trash2, Tags, RotateCcw, X } from 'lucide-react'
import { useLocalData } from '../hooks/useLocalData.js'
import { useData } from '../context/DataContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { formatCOP, formatFecha, formatDuracion, hoyISO } from '../utils/format.js'
import { notify, confirmar, preguntarTexto } from '../utils/notify.js'
import { generarPdfPegatinas } from '../utils/pdf.js'
import { procesoActualDe } from '../utils/produccion.js'
import Vacio from '../components/Vacio.jsx'
import { NumeroAnimado } from '../components/dashboardWidgets.jsx'
import './Produccion.css'
import ControlLote from '../components/ControlLote.jsx'

// Etiquetas de estado, compartidas entre órdenes y tareas (mismos valores).
// 'cancelada' solo existe en órdenes, las tareas nunca la usan.
const ESTADO_LABEL = {
  pendiente: 'Pendiente',
  en_progreso: 'En progreso',
  terminada: 'Terminada',
  cancelada: 'Cancelada',
}

// Clase de color para la barra según el progreso
function claseProgreso(p) {
  if (p < 30) return 'bajo'
  if (p <= 70) return 'medio'
  return 'alto'
}

// Barra de progreso visual reutilizable
function BarraProgreso({ valor }) {
  return (
    <div className="progress">
      <div className={`progress-fill ${claseProgreso(valor)}`} style={{ width: `${valor}%` }}>
        <span className="progress-label">{valor}%</span>
      </div>
    </div>
  )
}

// Una orden está atrasada si tiene fecha de entrega pasada y no está terminada.
function estaAtrasada(orden) {
  if (!orden.fechaEntrega || orden.estado === 'terminada' || orden.estado === 'cancelada') return false
  return orden.fechaEntrega.slice(0, 10) < hoyISO()
}

// Aviso visual del chequeo de material (MRP). Muestra faltantes o "alcanza".
function AvisoMaterial({ mrp }) {
  if (!mrp || !mrp.items || mrp.items.length === 0) return null
  if (!mrp.hayFaltantes) {
    return <p className="chip ok" style={{ display: 'inline-block', marginTop: 8 }}>✓ Hay material suficiente en stock</p>
  }
  const faltantes = mrp.items.filter((i) => i.faltante > 0)
  return (
    <div className="card card-alerta" style={{ marginTop: 10, marginBottom: 0 }}>
      <strong className="texto-salida">⚠️ Material insuficiente en stock</strong>
      <p className="muted small" style={{ margin: '4px 0 0' }}>
        No se puede asignar el proceso hasta registrar el material faltante:
      </p>
      <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
        {faltantes.map((i) => (
          <li key={i.materialId}>
            <strong>{i.materialNombre}</strong>: faltan {i.faltante} {i.unidad} (necesita {i.requerido}, hay {i.stockActual})
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function GestionProduccion() {
  // Carga local de datos
  const { data: empleados, cargando: cargandoEmpleados } = useLocalData('/empleados')
  const { data: productos, cargando: cargandoProductos } = useLocalData('/productos')
  const { data: tareasProduccion, cargando: cargandoTareas, recargar: recargarTareas } = useLocalData('/tareas-produccion')
  const { data: ordenesProduccion, cargando: cargandoOrdenes, recargar: recargarOrdenes } = useLocalData('/ordenes-produccion')

  // Funciones de mutación y datos globales del context
  const {
    empresa,
    addTareaProduccion, updateTareaProduccion, terminarTareaProduccion,
    getTareaProduccionHistorial,
    addOrdenProduccion, terminarOrdenProduccion, deleteOrdenProduccion,
    cambiarEstadoOrden, cancelarOrdenProduccion, reabrirOrdenProduccion, chequearMaterialOrden,
    getUnidadesOrden, setGarantiaOrden,
  } = useData()
  const { puede, rol } = useAuth()

  // Helper local para obtener empleado
  const getEmpleado = (id) => empleados?.find((e) => String(e.id) === String(id))

  const puedeCrear = puede('gestion-produccion', 'crear')
  const puedeEditar = puede('gestion-produccion', 'editar')
  const puedeEliminar = puede('gestion-produccion', 'eliminar')

  // Vista tabla o tablero Kanban (se recuerda en localStorage, como el sidebar)
  const [vista, setVista] = useState(() => localStorage.getItem('produccion_vista') || 'tabla')
  const cambiarVista = (v) => { setVista(v); localStorage.setItem('produccion_vista', v) }

  // --- Formulario: nueva orden de producción ---
  const [formOrdenAbierto, setFormOrdenAbierto] = useState(false)
  const [ordenProductoId, setOrdenProductoId] = useState('')
  const [ordenVarianteId, setOrdenVarianteId] = useState('')
  const [ordenProcesoColor, setOrdenProcesoColor] = useState('')
  const [ordenCantidad, setOrdenCantidad] = useState('')
  const [ordenComentario, setOrdenComentario] = useState('')
  const [ordenFechaEntrega, setOrdenFechaEntrega] = useState('')
  const [mrpOrden, setMrpOrden] = useState(null) // chequeo de material para la nueva orden
  const [mrpCargando, setMrpCargando] = useState(false), [mrpError, setMrpError] = useState('')
  const [guardandoOrden, setGuardandoOrden] = useState(false)

  // --- Formulario: agregar proceso (tarea) a una orden ---
  const [tareaFormOrdenId, setTareaFormOrdenId] = useState(null)
  const [taEmpleadoId, setTaEmpleadoId] = useState('')
  const [taProcesoId, setTaProcesoId] = useState('')
  const [taCantidad, setTaCantidad] = useState('')
  const [taComentario, setTaComentario] = useState('')
  const [mrpTarea, setMrpTarea] = useState(null) // chequeo de material al agregar proceso
  const [guardandoTarea, setGuardandoTarea] = useState(false)

  // --- Filtros de órdenes ---
  const [filtroEstado, setFiltroEstado] = useState('')
  const [filtroProductoId, setFiltroProductoId] = useState('')
  const [busquedaOrden, setBusquedaOrden] = useState('')
  const [soloAtrasadas, setSoloAtrasadas] = useState(false)
  useFocusReturn({ opened: formOrdenAbierto })

  // --- Modal de seguimiento de una orden (tabla de sus procesos) ---
  const [ordenDetalleId, setOrdenDetalleId] = useState(null)
  const [procesoExpandidoId, setProcesoExpandidoId] = useState(null)

  // --- Modal de pegatinas QR de garantía ---
  const [pegatinasOrden, setPegatinasOrden] = useState(null) // orden seleccionada
  const [pegUnidades, setPegUnidades] = useState([])
  const [pegMeses, setPegMeses] = useState(6)
  const [pegCargando, setPegCargando] = useState(false)
  const [pegGenerando, setPegGenerando] = useState(false)

  // --- Modal de detalle de un proceso sin orden ---
  const [tareaDetalleId, setTareaDetalleId] = useState(null)

  // --- Edición en línea de tareas (borradores de progreso/comentario) ---
  const [borradores, setBorradores] = useState({}) // { tareaId: { progreso, comentario } }
  const [historialAbierto, setHistorialAbierto] = useState(null) // tareaId
  const [historial, setHistorial] = useState([])

  const nombreEmpleado = (id) => getEmpleado(id)?.nombre || '— (eliminado)'
  const ordenSel = ordenesProduccion.find((o) => o.id === tareaFormOrdenId)
  const productoDeOrdenSel = productos.find((p) => String(p.id) === String(ordenSel?.productoId))
  const ordenDetalle = ordenesProduccion.find((o) => o.id === ordenDetalleId)

  // Consolida todos los materiales consumidos por los procesos de una orden, sumando
  // cantidades del mismo material (para la tabla "materiales de esta orden").
  const materialesDeOrden = (orden) => {
    const map = {}
    for (const t of orden?.tareas || []) {
      for (const m of t.materialesConsumidos || []) {
        if (!map[m.materialId]) {
          map[m.materialId] = { ...m, cantidad: 0, costoTotal: 0 }
        }
        map[m.materialId].cantidad += m.cantidad
        map[m.materialId].costoTotal += m.cantidad * (m.costoUnitario || 0)
      }
    }
    return Object.values(map).sort((a, b) => a.materialNombre.localeCompare(b.materialNombre))
  }

  // Merma de la orden: cantidad con la que se inició (primer proceso) vs la del último
  // proceso. Las tareas vienen ordenadas por creación asc desde el backend.
  const mermaDeOrden = (orden) => {
    const tareas = orden?.tareas || []
    if (tareas.length < 2) return null
    const inicial = orden.seguimientoVersion === 2 ? tareas.filter((t) => t.procesoNombre === orden.procesosPlan?.[0]?.nombre).reduce((n, t) => n + t.cantidadEntrada, 0) : Number(tareas[0].cantidadEntrada ?? tareas[0].cantidad) || 0
    const final = orden.seguimientoVersion === 2 ? orden.costoReal.producidas : Number(tareas[tareas.length - 1].cantidad) || 0
    const merma = inicial - final
    const pct = inicial > 0 ? (merma / inicial) * 100 : 0
    return { inicial, final, merma, pct, procesoInicial: tareas[0].procesoNombre, procesoFinal: tareas[tareas.length - 1].procesoNombre }
  }

  // Evalúa si una orden está lista para terminar: debe tener TODOS los procesos que
  // se configuraron en el producto, y todos deben estar terminados. Devuelve el
  // motivo si no se puede (para avisar al usuario), o null si está lista.
  const motivoNoTerminar = (orden) => {
    if (orden.seguimientoVersion === 2) {
      return orden.motivoNoTerminar || null
    }
    const procesosProducto = orden.procesosPlan || []
    if (!procesosProducto.length) return 'La orden necesita un plan de fabricación'
    const nombresEnOrden = new Set(orden.tareas.map((t) => (t.procesoNombre || '').toLowerCase()))
    const faltantes = procesosProducto.filter((p) => !nombresEnOrden.has((p.nombre || '').toLowerCase()))
    if (faltantes.length > 0) {
      return `Faltan procesos del producto: ${faltantes.map((p) => p.nombre).join(', ')}`
    }
    const sinTerminar = orden.tareas.filter((t) => t.estado !== 'terminada')
    if (sinTerminar.length > 0) {
      return `Faltan procesos por terminar: ${sinTerminar.map((t) => t.procesoNombre).join(', ')}`
    }
    return null
  }

  // Procesos que la orden seleccionada ya tiene (por nombre, en minúsculas), para
  // no ofrecerlos de nuevo en el select: un proceso no se repite dentro de una orden.
  const procesosUsados = new Set(
    (ordenSel?.tareas || []).map((t) => (t.procesoNombre || '').toLowerCase())
  )
  // Procesos terminados de la orden (para saber si ya se puede pasar al siguiente
  // de la cronología del producto).
  const procesosTerminados = new Set(
    (ordenSel?.tareas || []).filter((t) => t.estado === 'terminada').map((t) => (t.procesoNombre || '').toLowerCase())
  )
  // Cronología del producto: sus procesos vienen del backend en el orden en que se
  // definieron (Corte → Reengrese → Armado → ...). Un proceso solo se puede agregar
  // si todos los anteriores en esa secuencia ya están terminados.
  const procesosSecuencia = ordenSel?.procesosPlan || []
  const procesosDisponibles = procesosSecuencia.filter((p, idx) => {
    if (procesosUsados.has((p.nombre || '').toLowerCase())) return false
    const anteriores = procesosSecuencia.slice(0, idx)
    return anteriores.every((ant) => procesosTerminados.has((ant.nombre || '').toLowerCase()))
  })
  // Siguiente proceso bloqueado (si el que sigue en la secuencia no se puede agregar
  // aún), para mostrar al usuario qué falta terminar antes.
  const procesoBloqueado = procesosSecuencia.find((p, idx) => {
    if (procesosUsados.has((p.nombre || '').toLowerCase())) return false
    const anteriores = procesosSecuencia.slice(0, idx)
    return !anteriores.every((ant) => procesosTerminados.has((ant.nombre || '').toLowerCase()))
  })
  const procesoBloqueadoFaltantes = procesoBloqueado
    ? procesosSecuencia
        .slice(0, procesosSecuencia.indexOf(procesoBloqueado))
        .filter((ant) => !procesosTerminados.has((ant.nombre || '').toLowerCase()))
    : []

  const ordenesFiltradas = useMemo(() => {
    return ordenesProduccion.filter((o) => {
      if (filtroEstado && o.estado !== filtroEstado) return false
      if (filtroProductoId && String(o.productoId) !== String(filtroProductoId)) return false
      if (soloAtrasadas && !estaAtrasada(o)) return false
      const q = busquedaOrden.trim().toLocaleLowerCase('es')
      if (q && !`#${o.id} ${o.productoNombre} ${o.colorNombre || ''}`.toLocaleLowerCase('es').includes(q)) return false
      return true
    })
  }, [ordenesProduccion, filtroEstado, filtroProductoId, busquedaOrden, soloAtrasadas])

  const tareasSinOrden = useMemo(
    () => tareasProduccion.filter((t) => !t.ordenProduccionId),
    [tareasProduccion]
  )
  const tareaDetalle = tareasSinOrden.find((t) => t.id === tareaDetalleId)

  // ---------- Orden de producción ----------
  const resetOrdenForm = () => {
    setOrdenProductoId('')
    setOrdenVarianteId('')
    setOrdenProcesoColor('')
    setOrdenCantidad('')
    setOrdenComentario('')
    setOrdenFechaEntrega('')
    setMrpOrden(null)
    setFormOrdenAbierto(false)
  }

  const handleCrearOrden = async () => {
    if (!ordenProductoId) { notify.error('Selecciona un producto'); return }
    if (!(Number(ordenCantidad) > 0)) { notify.error('Indica una cantidad mayor a 0'); return }
    setGuardandoOrden(true)
    try {
      await addOrdenProduccion({
        productoId: ordenProductoId,
        varianteId: ordenVarianteId ? Number(ordenVarianteId) : null,
        colorDiferido: !ordenVarianteId,
        procesoColorId: Number(ordenProcesoColor),
        cantidad: Number(ordenCantidad),
        comentario: ordenComentario,
        fechaEntrega: ordenFechaEntrega || null,
      })
      await recargarOrdenes()
      resetOrdenForm()
      notify.ok('Orden de producción creada')
    } catch (e) {
      notify.error('Error al crear la orden: ' + e.message)
    } finally {
      setGuardandoOrden(false)
    }
  }

  const handleCambiarEstado = async (orden, estado) => {
    // Al pasar a terminada respeta la misma validación de etapas completas
    if (estado === 'terminada') {
      const motivo = motivoNoTerminar(orden)
      if (motivo) { notify.error(`No se puede terminar la orden. ${motivo}.`); return }
      if (!(await confirmar('¿Marcar esta orden como terminada? Se sumará al stock del producto.', { titulo: 'Terminar orden', textoOk: 'Sí, terminar', peligro: false }))) return
    }
    try {
      if (estado === 'terminada') await terminarOrdenProduccion(orden.id)
      else await cambiarEstadoOrden(orden.id, estado)
      await recargarOrdenes()
    } catch (e) {
      notify.error('Error: ' + e.message)
    }
  }

  const handleTerminarOrden = async (orden) => {
    // El producto debe pasar por todas sus etapas antes de darse por terminado
    const motivo = motivoNoTerminar(orden)
    if (motivo) {
      notify.error(`No se puede terminar la orden. ${motivo}.`)
      return
    }
    if (!(await confirmar('¿Marcar esta orden como terminada? Se sumará al stock del producto.', { titulo: 'Terminar orden', textoOk: 'Sí, terminar', peligro: false }))) return
    try {
      await terminarOrdenProduccion(orden.id)
      await recargarOrdenes()
    } catch (e) {
      notify.error('Error: ' + e.message)
    }
  }

  // Abre el modal de pegatinas: carga las unidades (folios) de la orden.
  const abrirPegatinas = async (orden) => {
    setPegatinasOrden(orden)
    setPegCargando(true)
    setPegUnidades([])
    try {
      const data = await getUnidadesOrden(orden.id)
      setPegUnidades(data.unidades || [])
      setPegMeses(data.unidades?.[0]?.garantiaMeses ?? 6)
    } catch (e) {
      notify.error('Error al cargar unidades: ' + e.message)
      setPegatinasOrden(null)
    } finally {
      setPegCargando(false)
    }
  }

  const cerrarPegatinas = () => { setPegatinasOrden(null); setPegUnidades([]) }

  // Genera el PDF de pegatinas. Si cambió la garantía, la guarda antes.
  const imprimirPegatinas = async () => {
    if (!pegatinasOrden || pegUnidades.length === 0) return
    setPegGenerando(true)
    try {
      let unidades = pegUnidades
      const mesesActual = pegUnidades[0]?.garantiaMeses ?? 6
      if (Number(pegMeses) !== mesesActual) {
        const data = await setGarantiaOrden(pegatinasOrden.id, Number(pegMeses))
        unidades = data.unidades || unidades
        setPegUnidades(unidades)
      }
      // Nombres de los procesos por los que pasó el producto (para el QR)
      const procesos = (pegatinasOrden.tareas || []).map((t) => t.procesoNombre).filter(Boolean)
      await generarPdfPegatinas({
        empresa,
        ordenId: pegatinasOrden.id,
        productoNombre: pegatinasOrden.productoNombre,
        colorNombre: pegatinasOrden.colorNombre,
        unidades,
        procesos,
      })
    } catch (e) {
      notify.error('Error al generar pegatinas: ' + e.message)
    } finally {
      setPegGenerando(false)
    }
  }

  const handleEliminarOrden = async (orden) => {
    // Una orden con procesos ya descontó materiales del inventario: no se elimina.
    if (orden.tareas.length > 0) {
      notify.error('No se puede eliminar: esta orden ya tiene procesos que descontaron materiales. Los procesos y sus consumos deben conservarse como historial.')
      return
    }
    if (!(await confirmar(`¿Eliminar la orden de "${orden.productoNombre}"?`, { titulo: 'Eliminar orden', textoOk: 'Sí, eliminar', peligro: true }))) return
    try {
      await deleteOrdenProduccion(orden.id)
      await recargarOrdenes()
      notify.ok('Orden eliminada')
    } catch (e) {
      notify.error('Error: ' + e.message)
    }
  }

  const handleCancelarOrden = async (orden) => {
    const aviso = orden.tareas.length > 0
      ? ' El material ya descontado por sus procesos no se repone automáticamente.'
      : ''
    const motivo = await preguntarTexto(`Indica por qué cancelas esta orden.${aviso}`, { titulo: 'Cancelar orden', textoOk: 'Registrar cancelación' })
    if (!motivo) return
    try {
      await cancelarOrdenProduccion(orden.id, motivo)
      await recargarOrdenes()
      notify.ok('Orden cancelada')
    } catch (e) {
      notify.error('Error: ' + e.message)
    }
  }

  // ---------- Agregar proceso (tarea) a una orden ----------
  const handleReabrirOrden = async (orden) => {
    const motivo = await preguntarTexto('Se retirará del stock lo incorporado por esta orden y se anularán sus etiquetas vigentes. Si hubo ventas posteriores, la reapertura puede bloquearse. Indica el motivo.', { titulo: `Reabrir orden #${orden.id}`, textoOk: 'Autorizar reapertura' })
    if (!motivo) return
    try { await reabrirOrdenProduccion(orden.id, motivo); await recargarOrdenes(); notify.ok('Orden reabierta; revisa los procesos antes de terminarla nuevamente') }
    catch (e) { notify.error(e.message) }
  }

  const abrirTareaForm = (orden) => {
    setTareaFormOrdenId(orden.id)
    setTaEmpleadoId('')
    setTaProcesoId('')
    setTaCantidad(String(orden.tareas.at(-1)?.cantidad ?? orden.cantidad))
    setTaComentario('')
  }

  const resetTareaForm = () => {
    setTareaFormOrdenId(null)
    setTaEmpleadoId('')
    setTaProcesoId('')
    setTaCantidad('')
    setTaComentario('')
  }

  const handleAgregarTarea = async () => {
    if (!ordenSel) return
    if (!taEmpleadoId) { notify.error('Selecciona un empleado'); return }
    if (!taProcesoId) { notify.error('Selecciona un proceso'); return }
    if (taCantidad === '' || !Number.isSafeInteger(Number(taCantidad)) || Number(taCantidad) < 0) { notify.error('Indica una cantidad entera mayor o igual a cero'); return }
    setGuardandoTarea(true)
    try {
      const creada = await addTareaProduccion({
        empleadoId: taEmpleadoId,
        productoId: ordenSel.productoId,
        procesoId: taProcesoId,
        cantidad: Number(taCantidad),
        comentario: taComentario,
        ordenProduccionId: ordenSel.id,
      })
      await recargarTareas()
      await recargarOrdenes()
      resetTareaForm()
      notify.ok('Proceso agregado a la orden')
      for (const aviso of creada?.avisos || []) {
        notify.error(`⚠️ ${aviso}`)
      }
    } catch (e) {
      notify.error('Error al agregar el proceso: ' + e.message)
    } finally {
      setGuardandoTarea(false)
    }
  }

  // ---------- Chequeo preventivo de materiales (MRP) ----------
  // Al elegir producto+cantidad en la nueva orden, consulta si el stock alcanza
  // para TODOS los procesos del producto (suma sus recetas × cantidad).
  useEffect(() => {
    const prod = productos.find((p) => String(p.id) === String(ordenProductoId))
    const cant = Number(ordenCantidad) || 0
    if (!formOrdenAbierto || !prod || !(cant > 0) || !(prod.procesos?.length)) {
      setMrpOrden(null)
      setMrpCargando(false)
      setMrpError('')
      return
    }
    const variante = (prod.variantes || []).find((v) => String(v.id) === String(ordenVarianteId))
    const colorId = variante?.colorId || null
    let cancelado = false
    setMrpOrden(null)
    setMrpCargando(true)
    setMrpError('')
    chequearMaterialOrden({ procesos: prod.procesos.map((p) => p.id), cantidad: cant, colorId, colorDiferido: !ordenVarianteId })
      .then((r) => { if (!cancelado) setMrpOrden(r) })
      .catch((e) => { if (!cancelado) setMrpError(e.message) })
      .finally(() => { if (!cancelado) setMrpCargando(false) })
    return () => { cancelado = true }
  }, [formOrdenAbierto, ordenProductoId, ordenVarianteId, ordenCantidad, productos])

  // Al elegir proceso+cantidad al agregar una tarea, consulta si el stock alcanza
  // para ese proceso (su receta × cantidad).
  useEffect(() => {
    const cant = Number(taCantidad) || 0
    if (!taProcesoId || !(cant > 0)) {
      setMrpTarea(null)
      return
    }
    let cancelado = false
    chequearMaterialOrden({ procesoId: taProcesoId, cantidad: cant, ordenId: ordenSel?.id })
      .then((r) => { if (!cancelado) setMrpTarea(r) })
      .catch(() => { if (!cancelado) setMrpTarea(null) })
    return () => { cancelado = true }
  }, [taProcesoId, taCantidad, ordenSel?.id])

  // ---------- Edición de tareas individuales ----------
  const valorProgreso = (t) => (borradores[t.id]?.progreso ?? t.progreso)
  const valorComentario = (t) => (borradores[t.id]?.comentario ?? t.comentario)
  const valorCantidad = (t) => (borradores[t.id]?.cantidad ?? t.cantidad)
  const valorMotivoMerma = (t) => (borradores[t.id]?.motivoMerma ?? (t.motivoMerma || ''))
  const valorEmpleadoId = (t) => (borradores[t.id]?.empleadoId ?? String(t.empleadoId || ''))

  const setBorrador = (id, campo, val) =>
    setBorradores((b) => ({ ...b, [id]: { ...b[id], [campo]: val } }))

  const guardarCambios = async (t) => {
    try {
      await updateTareaProduccion(t.id, {
        progreso: Number(valorProgreso(t)),
        comentario: valorComentario(t),
        cantidad: Number(valorCantidad(t)),
        motivoMerma: valorMotivoMerma(t),
        empleadoId: Number(valorEmpleadoId(t)),
      })
      await recargarTareas()
      await recargarOrdenes()
      setBorradores((b) => {
        const next = { ...b }
        delete next[t.id]
        return next
      })
    } catch (e) {
      notify.error('Error al guardar: ' + e.message)
    }
  }

  const handleTerminarTarea = async (t) => {
    if (hayBorrador(t)) { notify.error('Guarda primero los cambios de cantidad, merma o responsable antes de terminar el proceso.'); return }
    if (!(await confirmar('¿Marcar este proceso como terminado?', { titulo: 'Terminar proceso', textoOk: 'Sí, terminar', peligro: false }))) return
    try {
      await terminarTareaProduccion(t.id)
      await recargarTareas()
      await recargarOrdenes()
    } catch (e) {
      notify.error('Error: ' + e.message)
    }
  }

  const verHistorial = async (t) => {
    if (historialAbierto === t.id) {
      setHistorialAbierto(null)
      return
    }
    try {
      const h = await getTareaProduccionHistorial(t.id)
      setHistorial(h)
      setHistorialAbierto(t.id)
    } catch (e) {
      notify.error('Error al cargar el historial: ' + e.message)
    }
  }

  const hayBorrador = (t) =>
    borradores[t.id] &&
    (Number(valorProgreso(t)) !== t.progreso ||
      valorComentario(t) !== t.comentario ||
      Number(valorCantidad(t)) !== t.cantidad ||
      valorMotivoMerma(t) !== (t.motivoMerma || '') ||
      valorEmpleadoId(t) !== String(t.empleadoId || ''))

  const toggleProceso = (id) => setProcesoExpandidoId((actual) => (actual === id ? null : id))

  // Contenido de detalle de un proceso/tarea: edición de progreso/comentario,
  // materiales consumidos y su historial. Se usa tanto dentro de la fila
  // expandida del modal de una orden como en el modal de un proceso sin orden.
  const renderDetalleProceso = (t) => {
    const orden = ordenesProduccion.find((o) => o.id === t.ordenProduccionId)
    const bloqueada = !puedeEditar || !orden || ['terminada', 'cancelada'].includes(orden.estado)
    const progreso = Number(valorProgreso(t))
    return (
      <div>
        <BarraProgreso valor={progreso} />
        <p className="muted small">Entrada al proceso: <strong>{t.cantidadEntrada}</strong> · Unidades buenas: <strong>{t.cantidad}</strong> · Tarifa guardada: <strong>{formatCOP(t.pagoUnitario)}</strong></p>
        {bloqueada && puedeEditar && <p className="banner">La orden está cerrada o es un proceso histórico. Para corregir una orden cerrada, el administrador debe reabrirla con motivo.</p>}

        {!bloqueada && (
          <div className="row" style={{ marginTop: 10, alignItems: 'center' }}>
            <div style={{ flex: 2 }}>
              <label className="small">Progreso: {progreso}%</label>
              <input
                type="range" min="0" max="100" step="5"
                value={progreso}
                onChange={(e) => setBorrador(t.id, 'progreso', e.target.value)}
              />
            </div>
            <div style={{ flex: 3 }}>
              <label className="small">Comentario</label>
              <textarea
                rows={2}
                value={valorComentario(t)}
                onChange={(e) => setBorrador(t.id, 'comentario', e.target.value)}
                style={{ width: '100%' }}
              />
            </div>
          </div>
        )}

        {!bloqueada && (
          <div className="row" style={{ marginTop: 4 }}>
            <div style={{ flex: 1 }}>
              <label className="small">Empleado asignado</label>
              <select value={valorEmpleadoId(t)} onChange={(e) => setBorrador(t.id, 'empleadoId', e.target.value)}>
                {empleados.filter((emp) => emp.activo || String(emp.id) === valorEmpleadoId(t)).map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.nombre}{emp.cargo ? ` (${emp.cargo})` : ''}{!emp.activo ? ' (inactivo)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {!bloqueada && (
          <div className="row" style={{ marginTop: 4, alignItems: 'flex-end' }}>
            <div style={{ flex: 1 }}>
              <label className="small">Unidades buenas que salieron de este proceso</label>
              <input
                type="number" min="0" max={t.cantidadEntrada} step="1"
                value={valorCantidad(t)}
                onChange={(e) => setBorrador(t.id, 'cantidad', e.target.value)}
              />
            </div>
            <div style={{ flex: 3 }}>
              <label className="small">Motivo de merma o corrección de cantidad</label>
              <input
                type="text"
                value={valorMotivoMerma(t)}
                onChange={(e) => setBorrador(t.id, 'motivoMerma', e.target.value)}
                placeholder="Ej: material defectuoso, error de corte"
              />
            </div>
          </div>
        )}

        {bloqueada && t.comentario && (
          <p className="muted small" style={{ marginTop: 8 }}>💬 {t.comentario}</p>
        )}
        {t.motivoMerma && (
          <p className="muted small" style={{ marginTop: 8 }}>📉 Merma: {t.motivoMerma}</p>
        )}

        <p className="muted small" style={{ marginTop: 10, marginBottom: 4 }}>
          <strong>Materiales consumidos en este proceso</strong>
        </p>
        {(!t.materialesConsumidos || t.materialesConsumidos.length === 0) && (
          <p className="muted small">Este proceso no tiene receta de materiales.</p>
        )}
        {t.materialesConsumidos && t.materialesConsumidos.length > 0 && (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>Material</th>
                  <th className="num">Cantidad</th>
                  <th>Unidad</th>
                  <th className="num">Costo unitario</th>
                </tr>
              </thead>
              <tbody>
                {t.materialesConsumidos.map((m) => (
                  <tr key={m.materialId + '-' + m.cantidad}>
                    <td>{m.materialNombre}</td>
                    <td className="num texto-salida">-{m.cantidad}</td>
                    <td>{m.unidad}</td>
                    <td className="num">{formatCOP(m.costoUnitario)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="actions" style={{ marginTop: 10 }}>
          {!bloqueada && (
            <>
              <button className="btn-secondary btn-sm" onClick={() => guardarCambios(t)} disabled={!hayBorrador(t)}>
                💾 Guardar
              </button>
              {t.estado !== 'terminada' && (
                <button className="btn-primary btn-sm" onClick={() => handleTerminarTarea(t)}>✓ Marcar terminado</button>
              )}
            </>
          )}
          <button className="btn-secondary btn-sm" onClick={() => verHistorial(t)}>
            🕑 Historial
          </button>
          <span className="muted small">Los procesos y consumos se conservan como historial.</span>
        </div>

        {historialAbierto === t.id && (
          <div className="historial-box">
            {historial.length === 0 && <p className="muted small">Sin cambios registrados.</p>}
            {historial.map((h) => (
              <div key={h.id} className="small" style={{ padding: '4px 0', borderBottom: '1px solid var(--border)' }}>
                <span className="muted">{new Date(h.fecha).toLocaleString('es-CO')}</span>
                {' · '}<strong>{h.usuario || 'sistema'}</strong>
                {h.progresoAnterior !== h.progresoNuevo && (
                  <> · progreso {h.progresoAnterior}% → {h.progresoNuevo}%</>
                )}
                {h.comentario && <> · 💬 {h.comentario}</>}
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  const cerrarDetalleOrden = () => {
    setOrdenDetalleId(null)
    setProcesoExpandidoId(null)
    setHistorialAbierto(null)
  }
  const cerrarDetalleTarea = () => {
    setTareaDetalleId(null)
    setHistorialAbierto(null)
  }

  const cargando = cargandoEmpleados || cargandoProductos || cargandoTareas || cargandoOrdenes

  if (cargando) {
    return (
      <div>
        <h2>Gestión de producción</h2>
        <div className="banner">Cargando órdenes de producción...</div>
      </div>
    )
  }

  return (
    <div className="production-page">
      <div className="erp-page-header"><div><span className="erp-eyebrow">CONTROL DE FÁBRICA</span><h2>Gestión de producción</h2><p className="muted">Sigue cada lote, sus procesos y las unidades listas para inventario.</p></div>{puedeCrear && <button type="button" className="btn-primary" onClick={() => setFormOrdenAbierto(true)}><Plus size={18} aria-hidden="true" />Nueva orden</button>}</div>
      <div className="production-overview" aria-label="Resumen de órdenes">
        <div className="dash-card production-stat"><span className="production-stat-icon"><ClipboardList size={20} aria-hidden="true" /></span><div><span>Pendientes</span><strong><NumeroAnimado valor={ordenesProduccion.filter((o) => o.estado === 'pendiente').length} /></strong></div></div>
        <div className="dash-card production-stat"><span className="production-stat-icon blue"><Clock3 size={20} aria-hidden="true" /></span><div><span>En progreso</span><strong><NumeroAnimado valor={ordenesProduccion.filter((o) => o.estado === 'en_progreso').length} /></strong></div></div>
        <div className="dash-card production-stat"><span className="production-stat-icon green"><CircleCheck size={20} aria-hidden="true" /></span><div><span>Terminadas</span><strong><NumeroAnimado valor={ordenesProduccion.filter((o) => o.estado === 'terminada').length} /></strong></div></div>
        <div className="dash-card production-stat"><span className="production-stat-icon amber"><TriangleAlert size={20} aria-hidden="true" /></span><div><span>Atrasadas</span><strong><NumeroAnimado valor={ordenesProduccion.filter(estaAtrasada).length} /></strong></div></div>
      </div>
      <p className="production-inventory-note"><Factory size={16} aria-hidden="true" />Las órdenes nuevas permiten avances y recepciones parciales. Solo lo recibido como terminado aumenta el inventario; la apertura inicial se mantiene separada.</p>

      {puedeCrear && formOrdenAbierto && (
        <>
          <div className="overlay" onClick={() => { if (!guardandoOrden) resetOrdenForm() }} />
          <FocusTrap><div className="card modal production-new-order" role="dialog" aria-modal="true" aria-labelledby="production-new-title" onKeyDown={(e) => { if (e.key === 'Escape' && !guardandoOrden) resetOrdenForm() }}>
            <div className="production-modal-heading"><div><span className="erp-eyebrow">NUEVO LOTE</span><h3 id="production-new-title">Nueva orden de producción</h3></div><button type="button" className="btn-icon" disabled={guardandoOrden} aria-label="Cerrar nueva orden" onClick={resetOrdenForm}><X size={19} /></button></div>
            <p className="muted small">Crea el lote por referencia y cantidad. Puedes distribuir sus colores al llegar a vinilo o laca.</p>
            <div className="row">
              <div style={{ flex: 2 }}>
                <label htmlFor="production-new-product">Producto</label>
                <select
                  id="production-new-product"
                  value={ordenProductoId}
                  onChange={(e) => {
                    setOrdenProductoId(e.target.value)
                    // Selecciona por defecto la primera variante del producto elegido
                    const prod = productos.find((p) => String(p.id) === String(e.target.value))
                    setOrdenVarianteId('')
                    const primerColor = prod?.procesos?.find((p) => p.materiales?.some((m) => m.porColor))
                      || prod?.procesos?.find((p) => /vinil|laca/i.test(p.nombre)) || prod?.procesos?.at(-1)
                    setOrdenProcesoColor(primerColor ? String(primerColor.id) : '')
                  }}
                >
                  <option value="">— Producto —</option>
                  {(productos || []).map((p) => (
                    <option key={p.id} value={p.id}>{p.nombre}</option>
                  ))}
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label htmlFor="production-new-quantity">Cantidad a fabricar</label>
                <input
                  id="production-new-quantity"
                  type="number" min="1" step="1" placeholder="0"
                  value={ordenCantidad}
                  onChange={(e) => setOrdenCantidad(e.target.value)}
                />
              </div>
            </div>
            {/* Selector de color: solo si el producto tiene más de una variante */}
            {(() => {
              const prod = productos.find((p) => String(p.id) === String(ordenProductoId))
              const vars = prod?.variantes || []
              if (!prod) return null
              return (
                <div className="row" style={{ marginTop: 10 }}>
                  <div style={{ flex: 1 }}>
                    <label htmlFor="production-new-color">Definición de color</label>
                    <select id="production-new-color" value={ordenVarianteId} onChange={(e) => setOrdenVarianteId(e.target.value)}>
                      <option value="">Por definir durante la fabricación</option>
                      {vars.map((v) => (
                        <option key={v.id} value={v.id}>{v.colorNombre || 'Sin color'}</option>
                      ))}
                    </select>
                    {!ordenVarianteId && <><label htmlFor="production-color-stage">Distribuir colores desde</label><select id="production-color-stage" value={ordenProcesoColor} onChange={(e) => setOrdenProcesoColor(e.target.value)}>{(prod.procesos || []).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select><p className="muted small">Las etapas anteriores trabajan el lote completo sin color. En esta etapa asignarás cantidades por color según las unidades buenas disponibles.</p></>}
                  </div>
                </div>
              )
            })()}
            <div className="row" style={{ marginTop: 10 }}>
              <div style={{ flex: 1 }}>
                <label htmlFor="production-new-date">Fecha de entrega (opcional)</label>
                <input
                  id="production-new-date"
                  type="date"
                  value={ordenFechaEntrega}
                  onChange={(e) => setOrdenFechaEntrega(e.target.value)}
                />
              </div>
              <div style={{ flex: 2 }}>
                <label htmlFor="production-new-comment">Comentario (opcional)</label>
                <input
                  id="production-new-comment"
                  type="text" placeholder="Ej: entrega para el viernes"
                  value={ordenComentario}
                  onChange={(e) => setOrdenComentario(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            {/* Chequeo preventivo de materiales (MRP) para toda la orden */}
            {mrpCargando && <p className="muted small" role="status">Calculando materiales para la cantidad indicada…</p>}
            {mrpError && <p className="banner error" role="alert">No se pudo consultar los materiales: {mrpError}</p>}
            {mrpOrden && (
              <section className="card" aria-label="Materiales necesarios para la orden" style={{ background: 'var(--theme-bg-f8fafc, #f8fafc)', marginTop: 12, marginBottom: 0 }}>
                <strong className="small">
                  {mrpOrden.hayFaltantes ? '⚠️ Material insuficiente para esta orden' : mrpOrden.avisosColor?.length ? 'Revisa los materiales por color' : mrpOrden.pendientesColor?.length ? 'Materiales comunes disponibles · falta definir el color' : mrpOrden.items.length ? '✓ Hay material suficiente' : 'Este producto no tiene materiales configurados'}
                </strong>
                {(mrpOrden.items.length > 0 || mrpOrden.pendientesColor?.length > 0) && <>
                <div className="table-wrap" style={{ marginTop: 6 }}>
                  <table className="table compact">
                    <thead>
                      <tr>
                        <th>Material</th>
                        <th className="num">Necesita</th>
                        <th className="num">Stock</th>
                        <th className="num">Falta</th>
                      </tr>
                    </thead>
                    <tbody>
                      {mrpOrden.items.map((m) => (
                        <tr key={m.materialId} className={m.faltante > 0 ? 'fila-alerta' : ''}>
                          <td>{m.materialNombre}</td>
                          <td className="num">{m.requerido} {m.unidad}</td>
                          <td className="num">{m.stockActual}</td>
                          <td className="num">{m.faltante > 0 ? `-${m.faltante}` : '—'}</td>
                        </tr>
                      ))}
                      {(mrpOrden.pendientesColor || []).map((m) => <tr key={`color-${m.familia}`}><td>{m.materialNombre}</td><td className="num">{m.requerido} {m.unidad}</td><td className="num">Por definir</td><td className="num">Según color</td></tr>)}
                    </tbody>
                  </table>
                </div>
                </>}
                {(mrpOrden.avisosColor || []).map((aviso) => <p className="muted small" key={aviso}>{aviso}</p>)}
                {mrpOrden.pendientesColor?.length > 0 && <p className="muted small">El consumo por color se estima para todo el lote. Las existencias y faltantes de esos materiales se comprobarán cuando distribuyas los colores.</p>}
                <p className="muted small" style={{ marginBottom: 0 }}>
                  Cantidades estimadas según la receta y las unidades a fabricar. Crear la orden no descuenta material: se entrega al taller y se consume al registrar los avances.
                </p>
              </section>
            )}

            {productos.length === 0 && (
              <p className="muted small">Necesitas productos creados para abrir una orden.</p>
            )}
            <div className="form-actions production-modal-actions">
              <button className="btn-primary" onClick={handleCrearOrden} disabled={guardandoOrden}>
                <Plus size={16} aria-hidden="true" />{guardandoOrden ? 'Guardando…' : 'Crear orden'}
              </button>
              <button type="button" className="btn-secondary" disabled={guardandoOrden} onClick={resetOrdenForm}>
                Cancelar
              </button>
            </div>
          </div></FocusTrap>
        </>
      )}

      {/* Filtros */}
      <div className="card production-filters">
          <div className="production-search"><Search size={17} aria-hidden="true" /><input type="search" aria-label="Buscar orden, producto o color" value={busquedaOrden} onChange={(e) => setBusquedaOrden(e.target.value)} placeholder="Buscar orden, producto o color…" /></div>
          <div>
            <label className="small" htmlFor="production-filter-product">Producto</label>
            <select id="production-filter-product" value={filtroProductoId} onChange={(e) => setFiltroProductoId(e.target.value)}>
              <option value="">Todos</option>
              {productos.map((p) => (
                <option key={p.id} value={p.id}>{p.nombre}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="small" htmlFor="production-filter-status">Estado</label>
            <select id="production-filter-status" value={filtroEstado} onChange={(e) => setFiltroEstado(e.target.value)}>
              <option value="">Todos</option>
              {Object.entries(ESTADO_LABEL).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </div>
          <button type="button" className="production-overdue-filter" aria-pressed={soloAtrasadas} onClick={() => setSoloAtrasadas((v) => !v)}><TriangleAlert size={15} aria-hidden="true" />Solo atrasadas</button>
          {(filtroProductoId || filtroEstado || busquedaOrden || soloAtrasadas) && <button type="button" className="production-clear" onClick={() => { setFiltroProductoId(''); setFiltroEstado(''); setBusquedaOrden(''); setSoloAtrasadas(false) }}>Limpiar filtros</button>}
      </div>

      {/* Tabla de órdenes */}
      <div className="card production-orders">
        <div className="production-orders-heading"><div><h3>Órdenes de producción <span className="production-count">{ordenesFiltradas.length}</span></h3><p className="muted small">Abre una orden para revisar procesos, materiales y avances.</p></div><div className="production-view" role="group" aria-label="Vista de órdenes"><button type="button" aria-pressed={vista === 'tabla'} onClick={() => cambiarVista('tabla')}><Table2 size={16} aria-hidden="true" />Tabla</button><button type="button" aria-pressed={vista === 'kanban'} onClick={() => cambiarVista('kanban')}><Columns3 size={16} aria-hidden="true" />Tablero</button></div></div>
        <span className="sr-only" role="status">{ordenesFiltradas.length} órdenes encontradas</span>
        {ordenesFiltradas.length === 0 && (
          <Vacio icono={<Factory size={28} aria-hidden="true" />} titulo="No hay órdenes para mostrar">
            Crea una orden de producción o cambia los filtros.
          </Vacio>
        )}

        {ordenesFiltradas.length > 0 && vista === 'tabla' && (
          <div className="table-wrap production-table-wrap">
            <table className="table production-table">
              <thead>
                <tr>
                  <th>Orden</th>
                  <th>Inicio</th>
                  <th>Entrega</th>
                  <th>Producto</th>
                  <th className="num">Cantidad</th>
                  <th>Proceso actual</th>
                  <th>Estado</th>
                  <th className="num">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {ordenesFiltradas.map((orden) => {
                  const actual = procesoActualDe(orden)
                  const atrasada = estaAtrasada(orden)
                  return (
                    <tr
                      key={orden.id}
                      className={atrasada ? 'production-row-overdue' : ''}
                    >
                      <td data-label="Orden"><button type="button" className="production-order-link" onClick={() => setOrdenDetalleId(orden.id)}>#{orden.id}</button></td>
                      <td data-label="Inicio" className="muted small">{formatFecha(orden.creado)}</td>
                      <td data-label="Entrega" className="small">
                        {orden.fechaEntrega
                          ? <>{formatFecha(orden.fechaEntrega)}{atrasada && <span className="chip danger production-overdue-badge"><TriangleAlert size={11} aria-hidden="true" />Atrasada</span>}</>
                          : <span className="muted">—</span>}
                      </td>
                      <td data-label="Producto" className="production-product-cell">
                        <button type="button" className="production-product-link" onClick={() => setOrdenDetalleId(orden.id)}>{orden.productoNombre || '— eliminado'}</button>
                        {orden.colorNombre && <span className="chip" style={{ marginLeft: 6 }}>{orden.colorNombre}</span>}
                      </td>
                      <td data-label="Cantidad" className="num">{orden.cantidad}</td>
                      <td data-label="Proceso actual">
                        {actual.clase
                          ? <span className={`chip ${actual.clase}`}>{actual.texto}</span>
                          : <span className="muted small">{actual.texto}</span>}
                        {actual.detalle && <small className="production-process-pending">{actual.detalle}</small>}
                      </td>
                      <td data-label="Estado">
                        <span className={`chip ${orden.estado === 'terminada' ? 'ok' : orden.estado === 'en_progreso' ? 'warn' : orden.estado === 'cancelada' ? 'danger' : ''}`}>
                          {ESTADO_LABEL[orden.estado] || orden.estado}
                        </span>
                      </td>
                      <td className="num production-actions-cell">
                        <div className="production-row-actions">
                          {puedeCrear && orden.seguimientoVersion !== 2 && orden.estado !== 'terminada' && orden.estado !== 'cancelada' && (
                            <button className="btn-secondary btn-sm" onClick={() => abrirTareaForm(orden)}>
                              <Plus size={14} aria-hidden="true" />Proceso
                            </button>
                          )}
                          {puedeEditar && !['terminada', 'cancelada'].includes(orden.estado) && <button type="button" className="btn-primary btn-sm" disabled={!!motivoNoTerminar(orden)} title={motivoNoTerminar(orden) || 'Terminar orden y abastecer inventario'} onClick={() => handleTerminarOrden(orden)}><CircleCheck size={14} aria-hidden="true" />Terminar</button>}
                          <Menu position="bottom-end" withinPortal shadow="md" width={235}>
                            <Menu.Target><button type="button" className="production-more" aria-label={'Opciones de orden ' + orden.id}><MoreHorizontal size={18} aria-hidden="true" /></button></Menu.Target>
                            <Menu.Dropdown><Menu.Label>Orden #{orden.id}</Menu.Label><Menu.Item leftSection={<Eye size={15} />} onClick={() => setOrdenDetalleId(orden.id)}>Ver seguimiento</Menu.Item>
                              {orden.estado === 'terminada' && <Menu.Item leftSection={<Tags size={15} />} onClick={() => abrirPegatinas(orden)}>Pegatinas de garantía</Menu.Item>}
                              {rol === 'admin' && ['terminada', 'cancelada'].includes(orden.estado) && <Menu.Item leftSection={<RotateCcw size={15} />} onClick={() => handleReabrirOrden(orden)}>Reabrir con motivo</Menu.Item>}
                              {puedeEditar && !['terminada', 'cancelada'].includes(orden.estado) && <Menu.Item leftSection={<Ban size={15} />} onClick={() => handleCancelarOrden(orden)}>Cancelar orden</Menu.Item>}
                              {puedeEliminar && <><Menu.Divider /><Menu.Item color="red" disabled={orden.tareas.length > 0} leftSection={<Trash2 size={15} />} onClick={() => handleEliminarOrden(orden)}>Eliminar orden</Menu.Item>{orden.tareas.length > 0 && <Menu.Label>No se elimina una orden con procesos.</Menu.Label>}</>}
                            </Menu.Dropdown>
                          </Menu>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {ordenesFiltradas.length > 0 && vista === 'kanban' && (
          <div className="kanban">
            {['pendiente', 'en_progreso', 'terminada', 'cancelada'].map((estado) => {
              const enColumna = ordenesFiltradas.filter((o) => o.estado === estado)
              return (
                <div className={'kanban-col production-status-' + estado} key={estado}>
                  <div className="kanban-col-head">
                    <span>{ESTADO_LABEL[estado]}</span>
                    <span className="chip">{enColumna.length}</span>
                  </div>
                  {enColumna.length === 0 && <p className="muted small">Sin órdenes.</p>}
                  {enColumna.map((orden) => {
                    const actual = procesoActualDe(orden)
                    const atrasada = estaAtrasada(orden)
                    const motivo = motivoNoTerminar(orden)
                    return (
                      <div
                        className={`kanban-card${atrasada ? ' atrasada' : ''} chip-clicable`}
                        key={orden.id}
                        onClick={() => setOrdenDetalleId(orden.id)}
                      >
                        <div className="kanban-card-head">
                          <button type="button" className="production-product-link" onClick={(e) => { e.stopPropagation(); setOrdenDetalleId(orden.id) }}>#{orden.id} {orden.productoNombre || '— eliminado'}{orden.colorNombre ? ` · ${orden.colorNombre}` : ''}</button>
                          <span className="muted small">{orden.cantidad} und</span>
                        </div>
                        <div className="muted small">{actual.texto}</div>
                        {actual.detalle && <small className="production-process-pending">{actual.detalle}</small>}
                        {orden.fechaEntrega && (
                          <div className="small">
                            📅 {formatFecha(orden.fechaEntrega)}
                            {atrasada && <span className="chip danger" style={{ marginLeft: 6 }}>⚠️ Atrasada</span>}
                          </div>
                        )}
                        {orden.costoReal?.total > 0 && (
                          <div className="small muted">Costo real: {formatCOP(orden.costoReal.total)}</div>
                        )}
                        <div className="actions" style={{ marginTop: 8 }} onClick={(e) => e.stopPropagation()}>
                          {puedeEditar && estado === 'pendiente' && (
                            <button className="btn-primary btn-sm" onClick={() => handleCambiarEstado(orden, 'en_progreso')}>▶ Iniciar</button>
                          )}
                          {puedeEditar && estado === 'en_progreso' && (
                            <>
                              <button className="btn-secondary btn-sm" onClick={() => handleCambiarEstado(orden, 'pendiente')} title="Volver a pendiente" aria-label="Volver a pendiente">◀</button>
                              <button className="btn-primary btn-sm" disabled={!!motivo} title={motivo || 'Marcar terminada'} onClick={() => handleCambiarEstado(orden, 'terminada')}>✓ Terminar</button>
                            </>
                          )}
                          {estado === 'terminada' && (
                            <button className="btn-secondary btn-sm" onClick={() => abrirPegatinas(orden)} title="Imprimir pegatinas QR de garantía">🏷️</button>
                          )}
                          {rol === 'admin' && (estado === 'terminada' || estado === 'cancelada') && (
                            <button className="btn-secondary btn-sm" onClick={() => handleReabrirOrden(orden)} title="Reabrir con motivo">◀ Reabrir</button>
                          )}
                          {puedeEditar && (estado === 'pendiente' || estado === 'en_progreso') && (
                            <button className="btn-danger btn-sm" onClick={() => handleCancelarOrden(orden)} title="Cancelar orden" aria-label="Cancelar orden">✕</button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Modal: agregar proceso a una orden */}
      {ordenSel && (
        <>
          <div className="overlay" onClick={resetTareaForm} />
          <div className="card modal">
            <h3>Agregar proceso a "{ordenSel.productoNombre}"</h3>
            <div className="row">
              <div style={{ flex: 2 }}>
                <label>Empleado</label>
                <select value={taEmpleadoId} onChange={(e) => setTaEmpleadoId(e.target.value)}>
                  <option value="">— Seleccionar —</option>
                  {empleados.filter((emp) => emp.activo).map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.nombre}{emp.cargo ? ` (${emp.cargo})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ flex: 2 }}>
                <label>Proceso</label>
                <select value={taProcesoId} onChange={(e) => setTaProcesoId(e.target.value)}>
                  <option value="">— Proceso —</option>
                  {procesosDisponibles.map((p) => (
                    <option key={p.id} value={p.id}>{p.nombre}</option>
                  ))}
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label>Cantidad</label>
                <input
                  type="number" min="0" step="1" placeholder="0"
                  value={taCantidad}
                  onChange={(e) => setTaCantidad(e.target.value)}
                />
              </div>
            </div>
            <p className="muted small">
              Se reciben {ordenSel.tareas.at(-1)?.cantidad ?? ordenSel.cantidad} unidades del paso anterior. Registra aquí esa cantidad; las pérdidas se justifican en el detalle del proceso.
            </p>
            {mrpTarea && mrpTarea.items.length > 0 && (
              <div className={`banner ${mrpTarea.hayFaltantes ? 'error' : ''}`} style={{ marginTop: 6 }}>
                {mrpTarea.hayFaltantes ? (
                  <>
                    ⚠️ Con el stock actual no alcanza:
                    <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                      {mrpTarea.items.filter((i) => i.faltante > 0).map((i) => (
                        <li key={i.materialId}>
                          {i.materialNombre}: faltan {i.faltante} {i.unidad} (necesita {i.requerido}, hay {i.stockActual})
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <>✓ Hay stock suficiente para este proceso.</>
                )}
              </div>
            )}
            {productoDeOrdenSel && procesosDisponibles.length === 0 && procesosUsados.size >= procesosSecuencia.length && (
              <p className="muted small">
                ✓ Esta orden ya tiene todos los procesos del producto. No quedan procesos por agregar.
              </p>
            )}
            {procesoBloqueado && procesosDisponibles.length === 0 && (
              <p className="muted small">
                ⏳ El siguiente proceso es "{procesoBloqueado.nombre}", pero antes hay que terminar: {procesoBloqueadoFaltantes.map((p) => p.nombre).join(', ')}.
              </p>
            )}
            <div style={{ marginTop: 10 }}>
              <label>Comentario (opcional)</label>
              <input
                type="text" placeholder="Ej: entrega para el viernes"
                value={taComentario}
                onChange={(e) => setTaComentario(e.target.value)}
                style={{ width: '100%' }}
              />
            </div>
            {empleados.length === 0 && (
              <p className="muted small">Necesitas empleados creados para asignar el proceso.</p>
            )}
            <div className="form-actions">
              <button className="btn-primary" onClick={handleAgregarTarea} disabled={guardandoTarea}>
                {guardandoTarea ? 'Guardando…' : '+ Agregar proceso'}
              </button>
              <button type="button" className="btn-secondary" onClick={resetTareaForm}>
                Cancelar
              </button>
            </div>
          </div>
        </>
      )}

      {/* Modal: seguimiento de una orden (tabla de procesos, expandible) */}
      {ordenDetalle && (
        <>
          <div className="overlay" onClick={cerrarDetalleOrden} />
          <div className="modal" style={{ width: ordenDetalle.seguimientoVersion === 2 ? 'min(1000px, 94vw)' : 'min(820px, 92vw)' }}>
            <h3>Orden #{ordenDetalle.id} — {ordenDetalle.productoNombre}</h3>
            {ordenDetalle.planOrigen === 'migrado' && <p className="banner">Orden anterior a esta actualización: plan y tarifas conservados con los datos disponibles al migrar; no se reconstruyen valores históricos faltantes.</p>}
            {rol === 'admin' && ['terminada', 'cancelada'].includes(ordenDetalle.estado) && <button type="button" className="btn-secondary" onClick={() => handleReabrirOrden(ordenDetalle)}><RotateCcw size={15} />Reabrir con motivo</button>}
            <p className="muted small">
              Inicio: {formatFecha(ordenDetalle.creado)} · Cantidad: {ordenDetalle.cantidad} · Estado: {ESTADO_LABEL[ordenDetalle.estado] || ordenDetalle.estado}
              {ordenDetalle.comentario && <> · 💬 {ordenDetalle.comentario}</>}
            </p>

            {ordenDetalle.seguimientoVersion === 2 ? <ControlLote ordenId={ordenDetalle.id} onActualizar={recargarOrdenes} /> : <>
            {ordenDetalle.tareas.length === 0 && (
              <p className="muted">Esta orden todavía no tiene procesos asignados.</p>
            )}

            {ordenDetalle.tareas.length > 0 && (
              <div className="timeline">
                {ordenDetalle.tareas.map((t, idx) => {
                  // Merma respecto al proceso anterior (la cantidad que entró vs la que salió)
                  const prev = idx > 0 ? ordenDetalle.tareas[idx - 1] : null
                  const merma = Number(t.cantidadEntrada ?? prev?.cantidad ?? t.cantidad) - (Number(t.cantidad) || 0)
                  const esUltimo = idx === ordenDetalle.tareas.length - 1
                  // Duración real: si terminó, cuánto duró de inicio a fin; si va en curso,
                  // cuánto lleva desde que empezó; si no ha empezado, no hay nada que mostrar.
                  const duracion = t.inicioReal ? formatDuracion(t.inicioReal, t.finReal) : null
                  return (
                    <div className="timeline-step" key={t.id}>
                      <div className="timeline-rail">
                        <div className={`timeline-dot ${t.estado}`} />
                        {!esUltimo && <div className={`timeline-line ${t.estado === 'terminada' ? 'terminada' : ''}`} />}
                      </div>
                      <div className="timeline-content" onClick={() => toggleProceso(t.id)}>
                        <div className="timeline-head">
                          <strong>{procesoExpandidoId === t.id ? '▾' : '▸'} {t.procesoNombre}</strong>
                          <span className={`chip ${t.estado === 'terminada' ? 'ok' : t.estado === 'en_progreso' ? 'warn' : ''}`}>
                            {ESTADO_LABEL[t.estado] || t.estado}
                          </span>
                          {duracion && (
                            <span className={`timeline-duracion ${t.estado}`}>
                              {t.estado === 'terminada' ? `⏱ ${duracion}` : `⏳ en curso hace ${duracion}`}
                            </span>
                          )}
                        </div>
                        <p className="timeline-meta">
                          {nombreEmpleado(t.empleadoId)} · Cantidad: {t.cantidad}
                          {merma > 0 && <> · <span className="texto-salida">Merma: -{merma}</span></>}
                        </p>
                        {procesoExpandidoId !== t.id && <BarraProgreso valor={t.progreso} />}
                        {procesoExpandidoId === t.id && (
                          <div onClick={(e) => e.stopPropagation()}>{renderDetalleProceso(t)}</div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {/* Resumen de merma entre el primer y el último proceso */}
            {(() => {
              const m = mermaDeOrden(ordenDetalle)
              if (!m) return null
              return (
                <div className="card" style={{ background: 'var(--theme-bg-f8fafc, #f8fafc)', marginTop: 14, marginBottom: 0 }}>
                  <strong>📉 Merma de la orden</strong>
                  <p className="muted small" style={{ margin: '6px 0 0' }}>
                    Inició con <strong>{m.inicial}</strong> en "{m.procesoInicial}" y terminó con{' '}
                    <strong>{m.final}</strong> en "{m.procesoFinal}".{' '}
                    {m.merma > 0 ? (
                      <span className="texto-salida">Merma: {m.merma} unidad(es) ({m.pct.toFixed(1)}%)</span>
                    ) : (
                      <span className="texto-entrada">Sin merma.</span>
                    )}
                  </p>
                </div>
              )
            })()}

            {/* Materiales consumidos por toda la orden (consolidado) */}
            {(() => {
              const mats = materialesDeOrden(ordenDetalle)
              if (mats.length === 0) return null
              const totalOrden = mats.reduce((s, m) => s + m.costoTotal, 0)
              return (
                <>
                  <p className="muted small" style={{ marginTop: 14, marginBottom: 4 }}>
                    <strong>Materiales usados en esta orden</strong>
                  </p>
                  <div className="table-wrap">
                    <table className="table compact">
                      <thead>
                        <tr>
                          <th>Material</th>
                          <th className="num">Cantidad</th>
                          <th>Unidad</th>
                          <th className="num">Costo total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mats.map((m) => (
                          <tr key={m.materialId}>
                            <td>{m.materialNombre}</td>
                            <td className="num texto-salida">-{m.cantidad}</td>
                            <td>{m.unidad}</td>
                            <td className="num">{formatCOP(m.costoTotal)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td colSpan={3}><strong>Total en materiales</strong></td>
                          <td className="num"><strong>{formatCOP(totalOrden)}</strong></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </>
              )
            })()}

            {/* Costo real de la orden: materiales + mano de obra, vs estimado y venta */}
            {(() => {
              const cr = ordenDetalle.costoReal
              if (!cr || cr.total <= 0) return null
              const venta = Number(ordenDetalle.valorVenta) || 0
              const est = ordenDetalle.costoEstimadoUnit
              const gananciaUnit = venta > 0 ? venta - cr.unitario : null
              const margenPct = venta > 0 ? (gananciaUnit / venta) * 100 : null
              return (
                <div className="card" style={{ background: 'var(--theme-bg-f8fafc, #f8fafc)', marginTop: 14, marginBottom: 0 }}>
                  <strong>💰 Costo real de la orden</strong>
                  <div className="table-wrap" style={{ marginTop: 6 }}>
                    <table className="table compact">
                      <tbody>
                        <tr><td>Materiales</td><td className="num">{formatCOP(cr.materiales)}</td></tr>
                        <tr><td>Mano de obra</td><td className="num">{formatCOP(cr.manoObra)}</td></tr>
                        <tr><td><strong>Costo total</strong></td><td className="num"><strong>{formatCOP(cr.total)}</strong></td></tr>
                        <tr><td>Costo por unidad ({cr.producidas} und)</td><td className="num">{formatCOP(cr.unitario)}</td></tr>
                        {est != null && (
                          <tr>
                            <td>Costo estimado x und</td>
                            <td className="num">
                              {formatCOP(est)}
                              {cr.unitario > est
                                ? <span className="chip danger" style={{ marginLeft: 6 }}>+{formatCOP(cr.unitario - est)}</span>
                                : <span className="chip ok" style={{ marginLeft: 6 }}>ok</span>}
                            </td>
                          </tr>
                        )}
                        {venta > 0 && (
                          <>
                            <tr><td>Valor de venta x und</td><td className="num">{formatCOP(venta)}</td></tr>
                            <tr>
                              <td><strong>Ganancia x und</strong></td>
                              <td className="num">
                                <strong className={gananciaUnit >= 0 ? 'texto-entrada' : 'texto-salida'}>
                                  {formatCOP(gananciaUnit)} ({margenPct.toFixed(0)}%)
                                </strong>
                              </td>
                            </tr>
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>
                  {est == null && (
                    <p className="muted small" style={{ marginBottom: 0 }}>
                      Liga un costeo a este producto (en Costos) para comparar contra el costo estimado.
                    </p>
                  )}
                </div>
              )
            })()}

            </>}
            <div className="form-actions">
              <button className="btn-secondary" onClick={cerrarDetalleOrden}>Cerrar</button>
            </div>
          </div>
        </>
      )}

      {/* Modal: pegatinas QR de garantía */}
      {pegatinasOrden && (
        <>
          <div className="overlay" onClick={cerrarPegatinas} />
          <div className="card modal">
            <h3>🏷️ Pegatinas de garantía — Orden #{pegatinasOrden.id}</h3>
            <p className="muted small">
              {pegatinasOrden.productoNombre}{pegatinasOrden.colorNombre ? ` (${pegatinasOrden.colorNombre})` : ''}
            </p>

            {pegCargando ? (
              <p className="muted">Cargando unidades…</p>
            ) : pegUnidades.length === 0 ? (
              <p className="muted">Esta orden no generó unidades para etiquetar.</p>
            ) : (
              <>
                <p className="small">
                  Se imprimirá <strong>{pegUnidades.length}</strong> pegatina(s), una por unidad producida.
                  Cada una lleva un QR que muestra los datos de garantía sin necesidad de internet.
                </p>
                <div className="row" style={{ alignItems: 'flex-end' }}>
                  <div style={{ flex: 1 }}>
                    <label>Meses de garantía</label>
                    <input
                      type="number" min="0" step="1" value={pegMeses}
                      onChange={(e) => setPegMeses(e.target.value)}
                    />
                  </div>
                  <div style={{ flex: 2 }}>
                    <p className="muted small" style={{ margin: 0 }}>
                      Folios: {pegUnidades[0].folio} … {pegUnidades[pegUnidades.length - 1].folio}
                    </p>
                  </div>
                </div>
                <div className="form-actions">
                  <button className="btn-secondary" onClick={cerrarPegatinas}>Cancelar</button>
                  <button className="btn-primary" onClick={imprimirPegatinas} disabled={pegGenerando}>
                    {pegGenerando ? 'Generando…' : '🖨️ Generar PDF'}
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {/* Procesos creados antes de existir las órdenes (sin agrupar) */}
      {tareasSinOrden.length > 0 && (
        <div className="card">
          <h3>Procesos sin orden ({tareasSinOrden.length})</h3>
          <p className="muted small">Procesos asignados antes de agrupar por órdenes de producción.</p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Proceso</th>
                  <th>Empleado</th>
                  <th className="num">Cantidad</th>
                  <th>Estado</th>
                  <th className="num">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {tareasSinOrden.map((t) => (
                  <tr key={t.id}>
                    <td>{t.productoNombre}</td>
                    <td>{t.procesoNombre}</td>
                    <td>{nombreEmpleado(t.empleadoId)}</td>
                    <td className="num">{t.cantidad}</td>
                    <td>
                      <span className={`chip ${t.estado === 'terminada' ? 'ok' : t.estado === 'en_progreso' ? 'warn' : ''}`}>
                        {ESTADO_LABEL[t.estado] || t.estado}
                      </span>
                    </td>
                    <td className="num">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        <button className="btn-secondary btn-sm" onClick={() => setTareaDetalleId(t.id)}>
                          🔎 Ver detalle
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: detalle de un proceso sin orden */}
      {tareaDetalle && (
        <>
          <div className="overlay" onClick={cerrarDetalleTarea} />
          <div className="modal">
            <h3>{tareaDetalle.productoNombre} — {tareaDetalle.procesoNombre}</h3>
            <p className="muted small">Empleado: {nombreEmpleado(tareaDetalle.empleadoId)} · Cantidad: {tareaDetalle.cantidad}</p>
            {renderDetalleProceso(tareaDetalle)}
            <div className="form-actions">
              <button className="btn-secondary" onClick={cerrarDetalleTarea}>Cerrar</button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
