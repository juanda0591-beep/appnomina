import { useMemo, useRef, useState } from 'react'
import { Receipt, UserRound, CircleCheck, Plus, X, Save, FileText, ChevronDown, Wallet } from 'lucide-react'
import { useMediaQuery } from '@mantine/hooks'
import { useLocalData } from '../hooks/useLocalData.js'
import { useData } from '../context/DataContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { formatCOP, hoyISO } from '../utils/format.js'
import { generarPdfNomina } from '../utils/pdf.js'
import { notify, confirmar } from '../utils/notify.js'
import Vacio from '../components/Vacio.jsx'
import './Nomina.css'

const nuevoItem = () => ({ key: Math.random().toString(36).slice(2), productoId: '', procesoId: '', cantidad: '' })
const dinero = (n) => Math.round((n + Number.EPSILON) * 100) / 100

export default function Nomina() {
  const resumenLateral = useMediaQuery('(min-width: 1200px)')
  const { puede } = useAuth()
  const puedePagar = puede('nomina', 'crear')
  // Carga local de datos
  const { data: empleados, cargando: cargandoEmpleados } = useLocalData('/empleados')
  const { data: productos, cargando: cargandoProductos } = useLocalData('/productos')
  const { data: prestamos, cargando: cargandoPrestamos, recargar: recargarPrestamos } = useLocalData('/prestamos')
  const { data: tareas, cargando: cargandoTareas, recargar: recargarTareas } = useLocalData('/tareas')

  // Funciones de mutación y datos globales del context
  const { empresa, addNomina, getTareaFotos } = useData()

  // Helpers locales
  const getEmpleado = (id) => empleados?.find((e) => String(e.id) === String(id))
  const getProducto = (id) => productos?.find((p) => String(p.id) === String(id))
  const prestamosDeEmpleado = (empleadoId) =>
    prestamos?.filter((p) => String(p.empleado_id) === String(empleadoId) && p.saldo > 0) || []
  const tareasTerminadasDeEmpleado = (empleadoId) =>
    tareas?.filter((t) => String(t.empleadoId) === String(empleadoId) && t.estado === 'terminada') || []

  const hoy = hoyISO()
  const [empleadoId, setEmpleadoId] = useState('')
  const [fecha, setFecha] = useState(hoy)
  const [items, setItems] = useState([nuevoItem()])
  const [descuentos, setDescuentos] = useState({}) // { prestamoId: monto }
  const [extraMonto, setExtraMonto] = useState('')
  const [extraDetalle, setExtraDetalle] = useState('')
  const [descTrabajoMonto, setDescTrabajoMonto] = useState('')
  const [descTrabajoDetalle, setDescTrabajoDetalle] = useState('')
  const [comentario, setComentario] = useState('')
  const intentoPago = useRef(null)
  const pagoEnCurso = useRef(false)
  const [modalTareas, setModalTareas] = useState(null) // tareas candidatas a cargar, o null
  const [fotosTareas, setFotosTareas] = useState([]) // fotos (con imagen) de las tareas cargadas, para el PDF

  const prestamosEmpleado = empleadoId ? prestamosDeEmpleado(empleadoId) : []

  const setItemField = (key, field, val) => {
    setItems((its) =>
      its.map((it) => {
        if (it.key !== key) return it
        const next = { ...it, [field]: val }
        // si cambia el producto, reiniciar el proceso
        if (field === 'productoId') next.procesoId = ''
        return next
      })
    )
  }

  const addItemRow = () => setItems((its) => [...its, nuevoItem()])
  const removeItemRow = (key) =>
    setItems((its) => (its.length === 1 ? [nuevoItem()] : its.filter((it) => it.key !== key)))

  // Al elegir un empleado: si tiene tareas terminadas sin pagar, ofrecer cargarlas
  const handleEmpleadoChange = (id) => {
    setEmpleadoId(id)
    setDescuentos({})
    setItems([nuevoItem()])
    setExtraMonto('')
    setExtraDetalle('')
    setDescTrabajoMonto('')
    setDescTrabajoDetalle('')
    setComentario('')
    setFotosTareas([])
    const terminadas = id ? tareasTerminadasDeEmpleado(id) : []
    if (terminadas.length > 0) setModalTareas(terminadas)
    else setModalTareas(null)
  }

  // Convierte una tarea terminada en una fila de item (buscando el producto/proceso vigente).
  // Se busca el proceso por NOMBRE, no por id: al editar un producto en Productos, el backend
  // borra y reinserta todos sus procesos (reemplazo completo), así que el id cambia aunque el
  // proceso siga siendo "el mismo" para el usuario. El nombre es lo estable.
  const tareaAItem = (t) => {
    const producto = getProducto(t.productoId)
    const proceso = producto?.procesos.find(
      (p) => p.nombre.toLowerCase() === (t.procesoNombre || '').toLowerCase()
    )
    return {
      key: Math.random().toString(36).slice(2),
      tareaId: t.id,
      // si el producto/proceso siguen existiendo, se enlazan; si no, quedan vacíos
      productoId: producto ? String(t.productoId) : '',
      procesoId: producto && proceso ? String(proceso.id) : '',
      cantidad: String(t.cantidad),
    }
  }

  // Confirma el modal: carga las tareas terminadas como filas de trabajo
  const confirmarCargarTareas = async () => {
    if (!modalTareas) return
    const tareas = modalTareas
    const filas = tareas.map(tareaAItem)
    setModalTareas(null)
    // reemplaza las filas vacías iniciales; si ya hay trabajos, los conserva
    setItems((its) => {
      const conDatos = its.filter((it) => it.productoId || it.procesoId || it.cantidad)
      return [...conDatos, ...filas.filter((f) => !conDatos.some((it) => it.tareaId === f.tareaId))]
    })

    // Trae las fotos (con imagen) de todas las tareas cargadas, para incluirlas en el PDF
    try {
      const listas = await Promise.all(tareas.map(async (t) =>
        (await getTareaFotos(t.id, true)).map((f) => ({ ...f, tareaId: t.id }))))
      setFotosTareas(listas.flat())
    } catch {
      setFotosTareas([]) // si fallan las fotos, el pago sigue sin ellas
    }

  }

  // Calcula cada línea con su valor
  const lineas = useMemo(() => {
    return items.map((it) => {
      const producto = getProducto(it.productoId)
      const proceso = producto?.procesos.find((p) => String(p.id) === String(it.procesoId))
      const pago = proceso?.pago || 0
      const cantidad = Number(it.cantidad) || 0
      return {
        ...it,
        productoNombre: producto?.nombre || '',
        procesoNombre: proceso?.nombre || '',
        pago,
        cantidad,
        subtotal: dinero(pago * cantidad),
      }
    })
  }, [items, productos])

  const subtotal = dinero(lineas.reduce((s, l) => s + l.subtotal, 0))

  const totalDescuentos = useMemo(() => {
    return dinero(prestamosEmpleado.reduce((s, p) => {
      const m = Number(descuentos[p.id]) || 0
      return s + dinero(Math.min(m, p.saldo))
    }, 0))
  }, [descuentos, prestamosEmpleado])

  const extra = dinero(Math.max(0, Number(extraMonto) || 0))
  const descuentoTrabajo = dinero(Math.max(0, Number(descTrabajoMonto) || 0))

  const total = dinero(subtotal - totalDescuentos + extra - descuentoTrabajo)

  const setDescuento = (prestamoId, monto, saldo) => {
    const val = Math.max(0, Math.min(Number(monto) || 0, saldo))
    setDescuentos((d) => ({ ...d, [prestamoId]: monto === '' ? '' : val }))
  }

  const resetForm = () => {
    setEmpleadoId('')
    setItems([nuevoItem()])
    setDescuentos({})
    setExtraMonto('')
    setExtraDetalle('')
    setDescTrabajoMonto('')
    setDescTrabajoDetalle('')
    setComentario('')
    setFecha(hoy)
    intentoPago.current = null
    setModalTareas(null)
    setFotosTareas([])
  }

  const construirPayload = () => {
    const empleado = getEmpleado(empleadoId)
    const itemsValidos = lineas
      .filter((l) => l.productoId && l.procesoId && l.cantidad > 0)
      .map((l) => ({
        productoId: l.productoId,
        tareaId: l.tareaId ?? null,
        productoNombre: l.productoNombre,
        procesoId: l.procesoId,
        procesoNombre: l.procesoNombre,
        cantidad: l.cantidad,
        pago: l.pago,
        subtotal: l.subtotal,
      }))

    const descuentosArr = prestamosEmpleado
      .map((p) => {
        const m = dinero(Math.min(Number(descuentos[p.id]) || 0, p.saldo))
        return m > 0
          ? { prestamoId: p.id, monto: m, descripcion: p.descripcion || 'Préstamo' }
          : null
      })
      .filter(Boolean)

    // Estado de los préstamos del empleado (para mostrar el saldo en el PDF)
    const prestamosParaPdf = prestamosEmpleado.map((p) => {
      const descontado = dinero(Math.min(Number(descuentos[p.id]) || 0, p.saldo))
      return {
        descripcion: p.descripcion || 'Préstamo',
        saldoAnterior: p.saldo,
        descontado,
        saldoNuevo: dinero(p.saldo - descontado),
      }
    })

    return {
      empleado,
      empleadoId,
      fecha,
      comentario,
      tareaIds: itemsValidos.filter((it) => it.tareaId != null).map((it) => it.tareaId),
      fotos: fotosTareas.filter((f) => itemsValidos.some((it) => it.tareaId === f.tareaId)),
      items: itemsValidos,
      descuentos: descuentosArr,
      prestamosEmpleado: prestamosParaPdf,
      extra,
      extraDetalle: extra > 0 ? extraDetalle.trim() : '',
      descuentoTrabajo,
      descuentoTrabajoDetalle: descuentoTrabajo > 0 ? descTrabajoDetalle.trim() : '',
      subtotal: dinero(itemsValidos.reduce((s, i) => s + i.subtotal, 0)),
      totalDescuentos: dinero(descuentosArr.reduce((s, d) => s + d.monto, 0)),
    }
  }

  const validar = (payload) => {
    if (!empleadoId) {
      notify.error('Selecciona un empleado')
      return false
    }
    if (payload.items.length === 0) {
      notify.error('Agrega al menos un trabajo (producto, proceso y cantidad)')
      return false
    }
    if (lineas.some((l) => (l.tareaId || l.productoId || l.procesoId || l.cantidad)
      && (!l.productoNombre || !l.procesoNombre || !Number.isFinite(l.cantidad) || l.cantidad <= 0))) {
      notify.error('Completa o quita los trabajos pendientes antes de pagar')
      return false
    }
    if (!fecha || !Number.isFinite(total) || total < 0) {
      notify.error('Revisa la fecha y los descuentos: el total no puede ser negativo')
      return false
    }
    return true
  }

  const [guardando, setGuardando] = useState(false)

  const handlePagar = async () => {
    if (pagoEnCurso.current) return
    const payload = construirPayload()
    if (!validar(payload)) return
    pagoEnCurso.current = true
    setGuardando(true)
    try {
      const total = dinero(payload.subtotal - payload.totalDescuentos + payload.extra - payload.descuentoTrabajo)
      const ok = await confirmar(
        `Se pagará ${formatCOP(total)} a ${payload.empleado?.nombre || 'el empleado'} y se generará el PDF. ¿Continuar?`,
        { titulo: 'Confirmar pago de nómina', textoOk: 'Sí, pagar', peligro: false }
      )
      if (!ok) return
      const solicitud = { ...payload, empleado: undefined, fotos: undefined, prestamosEmpleado: undefined, total }
      const firma = JSON.stringify(solicitud)
      if (intentoPago.current?.firma !== firma) {
        // getRandomValues funciona tambien al acceder por HTTP desde la red local.
        const clave = Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, '0')).join('')
        intentoPago.current = { firma, clave }
      }
      const creada = await addNomina({ ...solicitud, solicitudId: intentoPago.current.clave })
      resetForm()
      await Promise.all([recargarPrestamos(), recargarTareas()])
      try {
        generarPdfNomina({ ...payload, ...creada, empresa })
        notify.ok('Pago registrado y PDF generado')
      } catch {
        notify.error('El pago quedó registrado. No vuelvas a pagarlo; reimprime el comprobante desde Historial.')
      }
    } catch (e) {
      notify.error('Error al registrar el pago: ' + e.message)
    } finally {
      pagoEnCurso.current = false
      setGuardando(false)
    }
  }

  const handleVistaPrevia = () => {
    const payload = construirPayload()
    if (!validar(payload)) return
    generarPdfNomina({ ...payload, empresa, total: dinero(payload.subtotal - payload.totalDescuentos + payload.extra - payload.descuentoTrabajo) })
  }

  const cargando = cargandoEmpleados || cargandoProductos || cargandoPrestamos || cargandoTareas

  if (cargando) {
    return (
      <div>
        <h2>Pago de nómina</h2>
        <div className="banner">Cargando datos de nómina...</div>
      </div>
    )
  }

  if (!empleados || !productos || !prestamos || !tareas) {
    return (
      <div>
        <h2>Pago de nómina</h2>
        <div className="banner error">No se pudieron cargar los datos necesarios</div>
      </div>
    )
  }

  return (
    <fieldset disabled={guardando} className="nomina-page">
      <div className="erp-page-header"><div><span className="erp-eyebrow">NÓMINA Y EQUIPO</span><h2>Pago de nómina</h2><p className="muted">Revisa los trabajos realizados, aplica descuentos y prepara el pago.</p></div><span className="nomina-header-note"><Receipt size={18} aria-hidden="true" />Pago por trabajo realizado</span></div>
      <div className="nomina-layout">
      <div className="nomina-fields">
      <section className="card" aria-labelledby="nomina-empleado-title">
        <h3 id="nomina-empleado-title" className="nomina-section-title"><span>1</span>Empleado y fecha</h3>
        <div className="row">
          <div style={{ flex: 2 }}>
            <label htmlFor="nomina-empleado">Empleado</label>
            <select
              id="nomina-empleado"
              value={empleadoId}
              onChange={(e) => handleEmpleadoChange(e.target.value)}
            >
              <option value="">— Seleccionar —</option>
              {empleados.filter((e) => e.activo).map((emp) => (
                <option key={emp.id} value={emp.id}>{emp.nombre}</option>
              ))}
            </select>
          </div>
          <div style={{ flex: 1 }}>
            <label htmlFor="nomina-fecha">Fecha del pago</label>
            <input id="nomina-fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </div>
        </div>
        {empleados.length === 0 && (
          <p className="muted small">Primero agrega empleados y productos.</p>
        )}
      </section>

      {/* Trabajos realizados */}
      <section className="card" aria-labelledby="nomina-trabajos-title">
        <div className="nomina-section-head"><h3 id="nomina-trabajos-title" className="nomina-section-title"><span>2</span>Trabajos realizados</h3><span className="nomina-count">{items.filter((it) => it.productoId).length} trabajo(s)</span></div>
        <p className="muted small">Los trabajos cargados desde Gestión de trabajo conservan sus cantidades y tarifas.</p>
        <div className="table-wrap nomina-work-wrap">
        <table className="table nomina-work-table">
          <thead>
            <tr>
              <th style={{ width: '28%' }}>Producto</th>
              <th style={{ width: '28%' }}>Proceso</th>
              <th style={{ width: '14%' }} className="num">Cantidad</th>
              <th style={{ width: '14%' }} className="num">Pago x und</th>
              <th style={{ width: '14%' }} className="num">Subtotal</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((it, index) => {
              const producto = getProducto(it.productoId)
              const linea = lineas.find((l) => l.key === it.key)
              return (
                <tr key={it.key}>
                  <td data-label="Producto">
                    <select aria-label={`Producto del trabajo ${index + 1}`} disabled={!!it.tareaId} value={it.productoId} onChange={(e) => setItemField(it.key, 'productoId', e.target.value)}>
                      <option value="">— Producto —</option>
                      {productos.map((p) => (
                        <option key={p.id} value={p.id}>{p.nombre}</option>
                      ))}
                    </select>
                  </td>
                  <td data-label="Proceso">
                    <select
                      aria-label={`Proceso del trabajo ${index + 1}`}
                      value={it.procesoId}
                      disabled={!producto || !!it.tareaId}
                      onChange={(e) => setItemField(it.key, 'procesoId', e.target.value)}
                    >
                      <option value="">— Proceso —</option>
                      {producto?.procesos.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nombre} ({formatCOP(p.pago)})
                        </option>
                      ))}
                    </select>
                  </td>
                  <td data-label="Cantidad" className="num">
                    <input
                      aria-label={`Cantidad del trabajo ${index + 1}`}
                      type="number"
                      min="0"
                      step="any"
                      value={it.cantidad}
                      disabled={!!it.tareaId}
                      onChange={(e) => setItemField(it.key, 'cantidad', e.target.value)}
                      placeholder="0"
                    />
                  </td>
                  <td data-label="Pago por unidad" className="num">{formatCOP(linea?.pago || 0)}</td>
                  <td data-label="Subtotal" className="num"><strong>{formatCOP(linea?.subtotal || 0)}</strong></td>
                  <td className="nomina-remove-cell">
                    <button type="button" className="btn-icon danger" title="Quitar" aria-label={`Quitar trabajo ${index + 1}`} onClick={() => removeItemRow(it.key)}><X size={16} aria-hidden="true" /></button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        </div>
        <button type="button" className="btn-secondary nomina-add-work" onClick={addItemRow}><Plus size={16} aria-hidden="true" />Agregar trabajo</button>
        <div className="totals-row" style={{ marginTop: 12 }}>
          <span>Subtotal trabajos: <strong>{formatCOP(subtotal)}</strong></span>
        </div>
      </section>

      {/* Descuentos de préstamos */}
      <section className="card nomina-loans" aria-labelledby="nomina-prestamos-title">
        <h3 id="nomina-prestamos-title" className="nomina-section-title"><span>3</span>Descuentos de préstamos</h3>
        {!empleadoId && (
          <Vacio icono={<UserRound size={25} aria-hidden="true" />} titulo="Selecciona un empleado">
            Elige un empleado arriba para ver sus préstamos.
          </Vacio>
        )}
        {empleadoId && prestamosEmpleado.length === 0 && (
          <Vacio icono={<CircleCheck size={25} aria-hidden="true" />} titulo="Sin préstamos pendientes" />
        )}
        {prestamosEmpleado.map((p) => (
          <div className="row prestamo-row" key={p.id}>
            <div style={{ flex: 2 }}>
              <strong>{p.descripcion || 'Préstamo'}</strong>
              <div className="muted small">Saldo: {formatCOP(p.saldo)}</div>
            </div>
            <div style={{ flex: 1 }}>
              <label className="small" htmlFor={`nomina-prestamo-${p.id}`}>A descontar</label>
              <input
                id={`nomina-prestamo-${p.id}`}
                type="number"
                min="0"
                max={p.saldo}
                step="any"
                value={descuentos[p.id] ?? ''}
                onChange={(e) => setDescuento(p.id, e.target.value, p.saldo)}
                placeholder="0"
              />
            </div>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setDescuento(p.id, p.saldo, p.saldo)}
            >
              Todo
            </button>
          </div>
        ))}
        {prestamosEmpleado.length > 0 && (
          <div className="totals-row" style={{ marginTop: 12 }}>
            <span>Total descuentos: <strong className="danger-text">-{formatCOP(totalDescuentos)}</strong></span>
          </div>
        )}
      </section>

      {/* Pago extra (opcional) */}
      <details className="card nomina-optional">
        <summary>Pago extra <span>{extra > 0 ? `+${formatCOP(extra)}` : 'Opcional'}</span><ChevronDown size={16} aria-hidden="true" /></summary>
        <div className="row">
          <div style={{ flex: 1 }}>
            <label className="small" htmlFor="nomina-extra">Valor del pago extra</label>
            <input
              id="nomina-extra"
              type="number"
              min="0"
              step="any"
              value={extraMonto}
              onChange={(e) => setExtraMonto(e.target.value)}
              placeholder="0"
            />
          </div>
          <div style={{ flex: 2 }}>
            <label className="small" htmlFor="nomina-extra-detalle">Detalle del pago extra</label>
            <input
              id="nomina-extra-detalle"
              type="text"
              value={extraDetalle}
              onChange={(e) => setExtraDetalle(e.target.value)}
              placeholder="Ej: bonificación, horas extra…"
            />
          </div>
        </div>
        {extra > 0 && (
          <div className="totals-row" style={{ marginTop: 12 }}>
            <span>Pago extra: <strong>+{formatCOP(extra)}</strong></span>
          </div>
        )}
      </details>

      {/* Descuento por trabajo incompleto (opcional) */}
      <details className="card nomina-optional">
        <summary>Descuento por trabajo <span>{descuentoTrabajo > 0 ? `−${formatCOP(descuentoTrabajo)}` : 'Opcional'}</span><ChevronDown size={16} aria-hidden="true" /></summary>
        <div className="row">
          <div style={{ flex: 1 }}>
            <label className="small" htmlFor="nomina-descuento">Valor del descuento</label>
            <input
              id="nomina-descuento"
              type="number"
              min="0"
              step="any"
              value={descTrabajoMonto}
              onChange={(e) => setDescTrabajoMonto(e.target.value)}
              placeholder="0"
            />
          </div>
          <div style={{ flex: 2 }}>
            <label className="small" htmlFor="nomina-descuento-motivo">Motivo del descuento</label>
            <input
              id="nomina-descuento-motivo"
              type="text"
              value={descTrabajoDetalle}
              onChange={(e) => setDescTrabajoDetalle(e.target.value)}
              placeholder="Ej: trabajo incompleto, faltó terminar…"
            />
          </div>
        </div>
        {descuentoTrabajo > 0 && (
          <div className="totals-row" style={{ marginTop: 12 }}>
            <span>Descuento por trabajo: <strong className="danger-text">-{formatCOP(descuentoTrabajo)}</strong></span>
          </div>
        )}
      </details>

      {/* Comentario / observaciones */}
      <details className="card nomina-optional">
        <summary>Comentario <span>{comentario.trim() ? 'Añadido' : 'Opcional'}</span><ChevronDown size={16} aria-hidden="true" /></summary>
        <label htmlFor="nomina-comentario" className="sr-only">Comentario del pago</label>
        <textarea
          id="nomina-comentario"
          value={comentario}
          onChange={(e) => setComentario(e.target.value)}
          placeholder="Observaciones que aparecerán en el PDF"
          rows={3}
          style={{ width: '100%' }}
        />
      </details>
      </div>

      {/* Resumen y acciones */}
      <aside className="card resumen nomina-summary" aria-label="Resumen del pago">
        <h3><Wallet size={18} aria-hidden="true" />Resumen del pago</h3>
        <div className="nomina-summary-employee"><UserRound size={16} aria-hidden="true" /><span>{getEmpleado(empleadoId)?.nombre || 'Selecciona un empleado'}</span></div>
        <details className="nomina-breakdown" open={resumenLateral}>
        <summary>Desglose del pago<ChevronDown size={15} aria-hidden="true" /></summary>
        <div className="resumen-line"><span>Subtotal trabajos</span><span>{formatCOP(subtotal)}</span></div>
        <div className="resumen-line"><span>Descuentos préstamos</span><span className="danger-text">-{formatCOP(totalDescuentos)}</span></div>
        {extra > 0 && (
          <div className="resumen-line"><span>Pago extra{extraDetalle.trim() ? ` (${extraDetalle.trim()})` : ''}</span><span>+{formatCOP(extra)}</span></div>
        )}
        {descuentoTrabajo > 0 && (
          <div className="resumen-line"><span>Descuento por trabajo{descTrabajoDetalle.trim() ? ` (${descTrabajoDetalle.trim()})` : ''}</span><span className="danger-text">-{formatCOP(descuentoTrabajo)}</span></div>
        )}
        </details>
        <div className="resumen-line total"><span>Total a pagar</span><output aria-label="Total a pagar">{formatCOP(total)}</output></div>

        <div className="form-actions">
          {puedePagar && <button className="btn-primary" onClick={handlePagar} disabled={guardando}>
            <Save size={16} aria-hidden="true" />{guardando ? 'Guardando…' : 'Pagar y generar PDF'}
          </button>}
          <button className="btn-secondary" onClick={handleVistaPrevia}><FileText size={16} aria-hidden="true" />Solo ver PDF</button>
        </div>
        <p className="muted small">
          {puedePagar ? 'El pago se registra en Historial y aplica los descuentos. Solo ver PDF permite revisar el documento antes de guardar.' : 'Tu usuario puede consultar y generar la vista previa. Registrar pagos requiere el permiso Crear en Nómina.'}
        </p>
      </aside>
      </div>

      {/* Modal: tareas terminadas del empleado */}
      {modalTareas && (
        <>
          <div className="overlay" onClick={() => setModalTareas(null)} />
          <div className="modal">
            <h3>Tareas terminadas de {getEmpleado(empleadoId)?.nombre || 'este empleado'}</h3>
            <p className="muted">¿Desea agregar estos productos para pago de nómina?</p>
            <div className="table-wrap">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th>Proceso</th>
                    <th className="num">Cantidad</th>
                    <th className="num">Pago x und</th>
                    <th className="num">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {modalTareas.map((t) => (
                    <tr key={t.id}>
                      <td>{t.productoNombre}</td>
                      <td>{t.procesoNombre}</td>
                      <td className="num">{t.cantidad}</td>
                      <td className="num">{formatCOP(t.pago)}</td>
                      <td className="num">{formatCOP(t.pago * t.cantidad)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="form-actions">
              <button className="btn-primary" onClick={confirmarCargarTareas}>✓ Confirmar</button>
              <button className="btn-secondary" onClick={() => setModalTareas(null)}>Cancelar</button>
            </div>
          </div>
        </>
      )}
    </fieldset>
  )
}
