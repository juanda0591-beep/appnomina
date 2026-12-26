import { useEffect, useRef, useState } from 'react'
import { Plus, Truck, PackageCheck, ClipboardCheck, Undo2, X } from 'lucide-react'
import { http } from '../hooks/useLocalData.js'
import { useAuth } from '../context/AuthContext.jsx'
import { notify, confirmar, alertar } from '../utils/notify.js'
import { formatCOP } from '../utils/format.js'
import { limiteColor, limitarCantidadColor } from '../utils/produccion.js'
import CostoOrden from './CostoOrden.jsx'
import './ControlLote.css'

const nombreConCargo = (empleado) => empleado ? `${empleado.nombre}${empleado.cargo ? ` (${empleado.cargo})` : ''}` : 'Responsable registrado'

function MaterialesProceso({ materiales, proceso }) {
  const [busqueda, setBusqueda] = useState('')
  const pendientes = materiales.filter((m) => m.pendienteEntregar > 0.000001).length
  const sobrantes = materiales.filter((m) => m.saldoTaller > 0.000001).length
  const faltantes = materiales.filter((m) => m.pendienteEntregar > 0.000001 && (m.stockAlmacen ?? 0) < m.pendienteEntregar).length
  const visibles = materiales.filter((m) => m.materialNombre.toLocaleLowerCase('es').includes(busqueda.trim().toLocaleLowerCase('es')))
  return <details className="lot-materials">
    <summary><span>Materiales ({materiales.length})</span><span className="lot-material-summary">{faltantes > 0 ? `${faltantes} sin stock suficiente · ` : ''}{pendientes > 0 ? `${pendientes} por entregar` : 'Entrega al día'}{sobrantes > 0 ? ` · ${sobrantes} con saldo en taller` : ''}</span></summary>
    <div className="lot-material-body">
      {materiales.length > 8 && <label className="lot-material-search">Buscar material<input type="search" aria-label={`Buscar material en ${proceso}`} value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Nombre del material…" /></label>}
      <div className="table-wrap lot-scroll-table" tabIndex={0} role="region" aria-label={`Materiales de ${proceso}`}>
        <table className="table compact"><thead><tr><th>Material</th><th>Almacén</th><th>Entregado</th><th>Consumido</th><th>Devuelto</th><th>En taller</th></tr></thead><tbody>{visibles.map((m) => <tr key={m.materialId}><td>{m.materialNombre}<small className="muted"> · {m.unidad}</small></td><td>{m.stockAlmacen ?? 'No disponible'}</td><td>{m.entregado}</td><td>{m.consumido}</td><td>{m.devuelto}</td><td><strong>{m.saldoTaller}</strong></td></tr>)}</tbody></table>
        {visibles.length === 0 && <p className="muted small">No hay materiales que coincidan con la búsqueda.</p>}
      </div>
    </div>
  </details>
}

function TablaPiezas({ piezas, unidades, checks, onCheck, disabled = false }) {
  return <div className="table-wrap lot-scroll-table lot-pieces-table" tabIndex={0} role="region" aria-label="Lista de piezas del proceso">
    <table className="table compact"><thead><tr><th>Pieza</th><th>Por unidad</th><th>Esperadas en la tanda</th><th>Entrega completa</th></tr></thead><tbody>{piezas.map((p) => <tr key={p.id}>
      <td>{p.nombre}</td><td>{p.porUnidad ?? p.cantidad}</td><td>{p.esperadas ?? (unidades > 0 ? Math.round(p.cantidad * unidades * 1e6) / 1e6 : '—')}</td>
      <td>{onCheck ? <label className="lot-piece-check"><input type="checkbox" aria-label={`Entrega completa de ${p.nombre}`} checked={!!checks[p.id]} disabled={disabled || !(unidades > 0)} onChange={(e) => onCheck(p.id, e.target.checked)} />{checks[p.id] ? 'Completa' : 'Pendiente'}</label> : p.completa == null ? 'Sin verificación' : p.completa ? 'Completa' : 'Pendiente'}</td>
    </tr>)}</tbody></table>
  </div>
}

function FichaProceso({ nombre, tarea, disponible, children }) {
  const terminado = !!tarea && tarea.pendienteProcesar === 0 && disponible === 0
  const [expandido, setExpandido] = useState(!terminado)
  useEffect(() => { setExpandido(!terminado) }, [terminado])
  const saldos = tarea?.materialesTaller?.filter((m) => m.saldoTaller > 0.000001).length || 0
  return <details className={`lot-step lot-process${terminado ? ' lot-process-done' : ''}`} open={expandido} onToggle={(e) => setExpandido(e.currentTarget.open)}>
    <summary className="lot-process-summary"><h4>{nombre}</h4><span className="lot-process-badges">
      {terminado && <span className="chip ok">✓ Terminado</span>}
      <span className="chip">{tarea ? `${tarea.cantidad} buenas` : 'Sin asignar'}</span>
      {terminado && saldos > 0 && <span className="chip warn">Material por conciliar</span>}
    </span></summary>
    <div className="lot-process-body">{children}</div>
  </details>
}

export default function ControlLote({ ordenId, onActualizar }) {
  const { puede } = useAuth()
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [accion, setAccion] = useState(null)
  const [cantidad, setCantidad] = useState(''), [rechazadas, setRechazadas] = useState('0'), [empleado, setEmpleado] = useState('')
  const [material, setMaterial] = useState(''), [motivo, setMotivo] = useState(''), [consumos, setConsumos] = useState({}), [manual, setManual] = useState(false)
  const [filasColor, setFilasColor] = useState([{ colorId: '', cantidad: '' }]), [variante, setVariante] = useState('')
  const [avisoColor, setAvisoColor] = useState('')
  const [piezasChecks, setPiezasChecks] = useState({})
  const intento = useRef(null), enviando = useRef(false)
  const formulario = useRef(null)
  const campoMotivo = useRef(null)
  useEffect(() => { if (accion) formulario.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [accion])
  const cargar = async () => setData(await http(`/ordenes-produccion/${ordenId}/control`))
  useEffect(() => {
    const c = new AbortController()
    http(`/ordenes-produccion/${ordenId}/control`, { signal: c.signal }).then(setData).catch((e) => { if (!c.signal.aborted) setError(e.message) })
    return () => c.abort()
  }, [ordenId])
  const abrir = (tipo, tarea = null, paso = null) => {
    setAccion({ tipo, tarea, paso }); setError(''); setCantidad(''); setRechazadas('0'); setEmpleado(''); setMotivo(''); setManual(false); setConsumos({}); intento.current = null
    setMaterial(tarea?.materialesTaller?.[0] ? String(tarea.materialesTaller[0].materialId) : '')
    setFilasColor([{ colorId: '', cantidad: '' }]); setVariante(String(data?.pendientesColor?.find((c) => c.pendiente > 0)?.varianteId || ''))
    setAvisoColor('')
    setPiezasChecks({})
  }
  const cambiarCantidadColor = (indice, valor) => {
    const maximo = limiteColor(filasColor, indice, data.disponibleColor)
    const limitada = limitarCantidadColor(valor, maximo)
    setAvisoColor(valor !== '' && Number(valor) > maximo ? `Solo quedan ${maximo} unidades para este color. La cantidad se ajustó al máximo disponible.` : '')
    setFilasColor((filas) => filas.map((fila, i) => i === indice ? { ...fila, cantidad: limitada } : fila))
  }
  const ejecutar = async () => {
    if (enviando.current || !accion) return
    const distribucion = accion.tipo === 'distribuir'
    const entrega = accion.tipo === 'entrega'
    const entregaCalculada = entrega ? accion.tarea.materialesTaller.filter((m) => m.pendienteEntregar > 0.000001) : []
    const n = distribucion ? filasColor.reduce((s, f) => s + Number(f.cantidad), 0) : Number(cantidad), r = Number(rechazadas)
    if (!entrega && ((!distribucion && cantidad.trim() === '') || !Number.isFinite(n) || n < 0 || (accion.tipo !== 'avance' && n <= 0)
      || (!['consumo', 'devolucion'].includes(accion.tipo) && !Number.isSafeInteger(n)) || (accion.tipo === 'avance' && (!Number.isSafeInteger(r) || r < 0 || n + r === 0)))) {
      await alertar('Revisa las cantidades. Las unidades de producto deben ser enteras.'); return
    }
    if (distribucion && (filasColor.some((f) => !f.colorId || !Number.isSafeInteger(Number(f.cantidad)) || Number(f.cantidad) <= 0) || new Set(filasColor.map((f) => f.colorId)).size !== filasColor.length || n > data.disponibleColor)) { await alertar('Selecciona colores sin repetir, cantidades enteras positivas y un total dentro de las unidades disponibles.'); return }
    if (accion.tipo === 'asignar' && !empleado) { await alertar('Selecciona un responsable.'); return }
    if (accion.tipo !== 'asignar' && (motivo.trim().length < 3 || motivo.trim().length > 500)) {
      await alertar('Indica una referencia o motivo de 3 a 500 caracteres.')
      campoMotivo.current?.focus()
      return
    }
    let path, body
    if (entrega) {
      if (!entregaCalculada.length || entregaCalculada.some((m) => m.stockAlmacen == null || m.stockAlmacen + 0.000001 < m.pendienteEntregar)) { await alertar('No hay una entrega disponible o falta material en almacén.'); return }
      path = `/tareas-produccion/${accion.tarea.id}/aprobar-entrega`
      body = { materiales: entregaCalculada.map((m) => ({ materialId: m.materialId, cantidad: m.pendienteEntregar })), motivo: motivo.trim() }
    } else if (distribucion) {
      path = `/ordenes-produccion/${ordenId}/colores`; body = { colores: filasColor.map((f) => ({ colorId: Number(f.colorId), cantidad: Number(f.cantidad) })), motivo: motivo.trim() }
    } else if (accion.tipo === 'asignar') {
      path = '/tareas-produccion'; body = { ordenProduccionId: ordenId, productoId: data.productoId, procesoId: accion.paso.id, varianteId: accion.paso.varianteId, empleadoId: Number(empleado), cantidad: n }
    } else if (accion.tipo === 'recibir') {
      path = `/tareas-produccion/${accion.tarea.id}/recibir`; body = { cantidad: n, motivo: motivo.trim() }
    } else if (accion.tipo === 'recepcion') {
      path = `/ordenes-produccion/${ordenId}/recepciones`; body = { cantidad: n, varianteId: Number(variante), motivo: motivo.trim() }
    } else if (accion.tipo === 'avance') {
      path = `/tareas-produccion/${accion.tarea.id}/avances`; body = { buenas: n, rechazadas: r, motivo: motivo.trim() }
      if (accion.tarea.piezas?.length) body.piezas = accion.tarea.piezas.map((p) => ({ id: p.id, completa: !!piezasChecks[p.id] }))
      if (manual) {
        const valores = accion.tarea.materialesTaller.map((m) => ({ materialId: m.materialId, cantidad: Number(consumos[m.materialId] ?? '') }))
        if (valores.some((v) => consumos[v.materialId] == null || consumos[v.materialId] === '' || !Number.isFinite(v.cantidad) || v.cantidad < 0)) { await alertar('Completa el consumo real de cada material, incluido cero cuando corresponda.'); return }
        body.consumos = valores
      }
    } else {
      path = `/tareas-produccion/${accion.tarea.id}/materiales`; body = { tipo: accion.tipo, cantidad: n, materialId: Number(material), motivo: motivo.trim() }
    }
    enviando.current = true; setBusy(true)
    try {
      const pendientesPiezas = accion.tipo === 'avance' && n > 0 ? (body.piezas || []).filter((p) => !p.completa).length : 0
      if (!await confirmar(`Se registrará ${entrega ? 'la entrega calculada por receta: ' + entregaCalculada.map((m) => `${m.materialNombre}: ${m.pendienteEntregar} ${m.unidad}`).join('; ') : distribucion ? `la distribución de ${n} unidades por color` : accion.tipo === 'avance' ? `un avance de ${n} buenas y ${r} rechazadas` : `${n} ${accion.tipo === 'asignar' || accion.tipo === 'recibir' || accion.tipo === 'recepcion' ? 'unidades' : 'unidades de material'}`} en la orden #${ordenId}.${pendientesPiezas ? ` Hay ${pendientesPiezas} tipos de pieza pendientes de verificar; quedarán registrados como pendientes.` : ''} Revisa los datos antes de guardar.`, { titulo: entrega ? 'Aprobar entrega calculada' : 'Confirmar movimiento de producción', textoOk: entrega ? 'Aprobar entrega' : 'Registrar', peligro: pendientesPiezas > 0 })) return
      const firma = JSON.stringify({ path, body })
      if (intento.current?.firma !== firma) intento.current = { firma, id: crypto.randomUUID() }
      await http(path, { method: 'POST', body: JSON.stringify({ ...body, solicitudId: intento.current.id }) })
      setAccion(null); intento.current = null; await cargar(); await onActualizar(); notify.ok('Movimiento de producción registrado')
    } catch (e) { await alertar(e.message, { titulo: 'No se pudo registrar el movimiento', tipo: 'error' }) } finally { enviando.current = false; setBusy(false) }
  }
  if (!data) return <p className={error ? 'banner error' : 'muted'}>{error || 'Cargando control del lote…'}</p>
  const abierta = ['pendiente', 'en_progreso'].includes(data.estado)
  const totalColor = filasColor.reduce((n, f) => n + (Number(f.cantidad) || 0), 0)
  const distribucionInvalida = totalColor <= 0 || totalColor > data.disponibleColor
    || filasColor.some((f) => !f.colorId || !Number.isSafeInteger(Number(f.cantidad)) || Number(f.cantidad) <= 0)
    || new Set(filasColor.map((f) => f.colorId)).size !== filasColor.length
  const tarea = accion?.tarea, paso = accion?.paso
  const pendienteEntrega = tarea?.materialesTaller.filter((m) => m.pendienteEntregar > 0.000001) || []
  const entregaBloqueada = !pendienteEntrega.length || pendienteEntrega.some((m) => m.stockAlmacen == null || m.stockAlmacen + 0.000001 < m.pendienteEntregar)
  const titulo = { distribuir: 'Distribuir unidades por color', asignar: 'Asignar proceso y recibir unidades', recibir: 'Recibir más unidades del proceso anterior', avance: 'Registrar avance de producción', entrega: 'Aprobar entrega de materiales', consumo: 'Registrar consumo adicional', devolucion: 'Devolver material sobrante', recepcion: 'Recibir producto terminado' }
  const formularioAccion = accion && <section ref={formulario} className="lot-action" aria-label={titulo[accion.tipo]}>
      <div className="lot-action-head"><h4>{titulo[accion.tipo]}</h4><button type="button" className="btn-icon" aria-label="Cancelar movimiento" disabled={busy} onClick={() => setAccion(null)}><X size={17} /></button></div>
      {tarea && <p className="muted small">{tarea.procesoNombre}{tarea.colorNombre ? ` · ${tarea.colorNombre}` : ''}</p>}
      {accion.tipo === 'distribuir' && <><p className="muted small">Disponibles para distribuir: {data.disponibleColor}. Puedes distribuir una parte y dejar el resto pendiente. Elige del catálogo de colores; se vincularán al producto al guardar.</p>{data.coloresDisponibles.length === 0 && <p className="banner" role="status">No hay colores activos. Crea o activa un color en el catálogo Colores.</p>}<div className="table-wrap"><table className="table compact"><thead><tr><th>Color</th><th>Unidades</th><th></th></tr></thead><tbody>{filasColor.map((f, i) => <tr key={i}><td><select aria-label={`Color ${i + 1}`} value={f.colorId} disabled={busy} onChange={(e) => setFilasColor((fs) => fs.map((v, j) => j === i ? { ...v, colorId: e.target.value } : v))}><option value="">Seleccionar color…</option>{data.coloresDisponibles.map((v) => <option key={v.id} value={v.id}>{v.colorNombre}</option>)}</select></td><td><input aria-label={`Unidades color ${i + 1}`} type="number" min="1" max={limiteColor(filasColor, i, data.disponibleColor)} step="1" value={f.cantidad} disabled={busy} onChange={(e) => cambiarCantidadColor(i, e.target.value)} /></td><td><button type="button" className="btn-icon" aria-label={`Quitar color ${i + 1}`} disabled={busy || filasColor.length === 1} onClick={() => { setFilasColor((fs) => fs.filter((_, j) => i !== j)); setAvisoColor('') }}><X size={16} /></button></td></tr>)}</tbody></table></div><div className="form-actions"><button type="button" className="btn-secondary btn-sm" disabled={busy || totalColor >= data.disponibleColor} onClick={() => setFilasColor((fs) => [...fs, { colorId: '', cantidad: '' }])}><Plus size={14} />Agregar color</button><strong>Total: {totalColor} / {data.disponibleColor}</strong></div><p className="muted small" role="status">{avisoColor || `Quedan ${Math.max(0, data.disponibleColor - totalColor)} unidades por distribuir. Cada color está limitado al saldo disponible.`}</p></>}
      {accion.tipo === 'recepcion' && <label>Color a recibir<select aria-label="Color a recibir" value={variante} disabled={busy} onChange={(e) => setVariante(e.target.value)}>{data.pendientesColor.filter((c) => c.pendiente > 0).map((c) => <option key={c.varianteId} value={c.varianteId}>{c.colorNombre || 'Sin color'} · {c.pendiente} disponibles</option>)}</select></label>}
      {accion.tipo === 'asignar' && <label>Responsable<select aria-label="Responsable del proceso" value={empleado} onChange={(e) => setEmpleado(e.target.value)} disabled={busy}><option value="">Seleccionar empleado…</option>{data.empleados.map((e) => <option key={e.id} value={e.id}>{nombreConCargo(e)}</option>)}</select></label>}
      {accion.tipo === 'entrega' && <><p className="muted small">La receta y las {tarea.cantidadEntrada} unidades recibidas determinan la entrega. Se descuenta lo ya entregado y disponible en taller. Las cantidades no se pueden editar.</p><div className="table-wrap"><table className="table compact"><thead><tr><th>Material</th><th>Receta total</th><th>En taller</th><th>A entregar</th><th>Almacén</th></tr></thead><tbody>{tarea.materialesTaller.map((m) => <tr key={m.materialId}><td>{m.materialNombre}</td><td>{m.requeridoRecibido} {m.unidad}</td><td>{m.saldoTaller} {m.unidad}</td><td><strong>{m.pendienteEntregar} {m.unidad}</strong></td><td>{m.stockAlmacen ?? 'No disponible'} {m.unidad}</td></tr>)}</tbody></table></div>{entregaBloqueada && <p className="banner" role="status">{pendienteEntrega.length ? 'Falta material en almacén. La entrega se aprobará completa cuando haya existencias suficientes.' : 'El proceso ya tiene los materiales necesarios. No hay entrega pendiente.'}</p>}</>}
      {['consumo', 'devolucion'].includes(accion.tipo) && <label>Material<select aria-label="Material del movimiento" value={material} onChange={(e) => setMaterial(e.target.value)} disabled={busy}>{tarea.materialesTaller.map((m) => <option key={m.materialId} value={m.materialId}>{m.materialNombre} · {m.unidad}</option>)}</select></label>}
      {!['distribuir', 'entrega'].includes(accion.tipo) && <div className="lot-inputs"><label>{accion.tipo === 'avance' ? 'Unidades buenas de esta tanda' : 'Cantidad'}<input aria-label="Cantidad del movimiento" type="number" min="0" step={['consumo', 'devolucion'].includes(accion.tipo) ? 'any' : '1'} value={cantidad} onChange={(e) => { setCantidad(e.target.value); if (accion.tipo === 'avance') setPiezasChecks({}) }} disabled={busy} /></label>
        {accion.tipo === 'avance' && <label>Rechazadas de esta tanda<input aria-label="Unidades rechazadas" type="number" min="0" step="1" value={rechazadas} onChange={(e) => setRechazadas(e.target.value)} disabled={busy} /></label>}</div>}
      {accion.tipo === 'asignar' && <p className="muted small">Disponibles del paso anterior: {paso.disponibleRecibir}. Asignar no consume materiales.</p>}
      {accion.tipo === 'avance' && <>
        <p className="muted small">Pendientes de procesar: {tarea.pendienteProcesar}. Los rechazos también pueden consumir material.</p>
        {tarea.piezas?.length > 0 ? <section className="lot-pieces"><h4>Control de entrega de piezas</h4><p className="muted small">Verifica las piezas de las unidades buenas de esta tanda. Marca cada fila solo si se entrega completa. Sin marcar quedará pendiente de verificar.</p><TablaPiezas piezas={tarea.piezas} unidades={Number(cantidad)} checks={piezasChecks} onCheck={(id, completa) => setPiezasChecks((actual) => ({ ...actual, [id]: completa }))} disabled={busy} /><p className="muted small" role="status">{tarea.piezas.filter((p) => piezasChecks[p.id]).length} de {tarea.piezas.length} tipos de pieza verificados</p>{tarea.piezasOrigen !== 'plan_orden' && <p className="muted small">Lista incorporada desde la configuración disponible al actualizar o asignar el proceso. Los avances anteriores no tienen verificación de piezas.</p>}</section> : <p className="muted small">Este proceso no tiene una lista de piezas guardada. Configúrala en Productos para las nuevas órdenes.</p>}
        {tarea.materialesTaller.length > 0 && <><label className="switch-row"><input type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} disabled={busy} />Indicar consumo real de esta tanda</label>
          {tarea.materialesTaller.map((m) => <div className="lot-consumption" key={m.materialId}><span>{m.materialNombre}<small>En taller: {m.saldoTaller} {m.unidad}</small></span>{manual ? <input aria-label={`Consumo real de ${m.materialNombre}`} type="number" min="0" step="any" value={consumos[m.materialId] ?? ''} onChange={(e) => setConsumos((c) => ({ ...c, [m.materialId]: e.target.value }))} disabled={busy} /> : <strong>{Math.round(m.porUnidad * (Number(cantidad || 0) + Number(rechazadas || 0)) * 1e6) / 1e6} {m.unidad}</strong>}</div>)}
          <p className="muted small">El consumo por receta se aplica al registrar el avance. Solo puedes consumir material entregado al taller.</p></>}
      </>}
      {accion.tipo !== 'asignar' && <label>Motivo o referencia<input ref={campoMotivo} aria-label="Motivo del movimiento" maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} disabled={busy} placeholder="Ej: tanda terminada, entrega de almacén o sobrante" /></label>}
      <div className="form-actions"><button type="button" className="btn-primary" disabled={busy || (accion.tipo === 'distribuir' && distribucionInvalida) || (accion.tipo === 'entrega' && entregaBloqueada)} onClick={ejecutar}>{busy ? 'Registrando…' : accion.tipo === 'entrega' ? 'Aprobar entrega' : 'Registrar movimiento'}</button><button type="button" className="btn-secondary" disabled={busy} onClick={() => setAccion(null)}>Cancelar</button></div>
    </section>
  const renderPaso = (p) => {
      const t = data.tareas.find((t) => t.id === p.tareaId)
      return <FichaProceso key={`${p.id}-${p.varianteId || 'comun'}`} nombre={`${p.nombre}${p.colorNombre ? ` · ${p.colorNombre}` : data.procesoColorId ? ' · Lote común' : ''}`} tarea={t} disponible={p.disponibleRecibir}>
        {t ? <>
          <div className="lot-quantities"><span>Recibidas: <strong>{t.cantidadEntrada}</strong></span><span>Buenas: <strong>{t.cantidad}</strong></span><span>Rechazadas: <strong>{t.cantidadRechazada}</strong></span><span>Pendientes: <strong>{t.pendienteProcesar}</strong></span></div>
          <p className="muted small">{nombreConCargo(data.empleados.find((e) => e.id === t.empleadoId))} · Tarifa guardada: {formatCOP(t.pagoUnitario)}</p>
          {abierta && <div className="form-actions">
            {puede('gestion-produccion', 'editar') && <><button type="button" className="btn-secondary btn-sm" disabled={busy || p.disponibleRecibir <= 0} onClick={() => abrir('recibir', t, p)}><Plus size={14} />Recibir unidades ({p.disponibleRecibir})</button><button type="button" className="btn-primary btn-sm" disabled={busy || t.pendienteProcesar <= 0} onClick={() => abrir('avance', t, p)}><ClipboardCheck size={14} />Registrar avance</button></>}
            {puede('gestion-produccion', 'materiales') && t.materialesTaller.length > 0 && <><button type="button" className="btn-secondary btn-sm" disabled={busy || !t.materialesTaller.some((m) => m.pendienteEntregar > 0.000001)} onClick={() => abrir('entrega', t, p)}><Truck size={14} />Aprobar entrega</button><button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => abrir('consumo', t, p)}>Consumo adicional</button><button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => abrir('devolucion', t, p)}><Undo2 size={14} />Devolver sobrante</button></>}
          </div>}
          {t.materialesTaller.length > 0 && <MaterialesProceso materiales={t.materialesTaller} proceso={`${p.nombre}${p.colorNombre ? ` · ${p.colorNombre}` : ''}`} />}
          {t.piezas?.length > 0 && <details className="lot-materials"><summary>Piezas del proceso ({t.piezas.length})</summary><div className="lot-material-body"><p className="muted small">Lista guardada para este proceso. Consulta las verificaciones de cada tanda en Partes de avance.</p><TablaPiezas piezas={t.piezas} unidades={0} /></div></details>}
          <details className="lot-history"><summary>Partes de avance ({t.avances.length})</summary>{t.avances.length ? t.avances.map((v) => <div className="lot-progress-entry" key={v.id}><p><strong>+{v.buenas} buenas · {v.rechazadas} rechazadas</strong><br />{v.motivo}<br /><small>{v.usuario} · {new Date(v.fecha).toLocaleString('es-CO')}</small></p>{v.piezas?.length ? <details><summary>Piezas: {v.piezas.filter((p) => p.completa).length}/{v.piezas.length} verificadas</summary><TablaPiezas piezas={v.piezas} /></details> : <p className="muted small">Sin verificación de piezas registrada.</p>}</div>) : <p>Sin avances registrados.</p>}</details>
          <details className="lot-history"><summary>Movimientos de materiales ({t.movimientosTaller?.length || 0})</summary>{t.movimientosTaller?.map((m) => <p key={m.id}><strong>{m.tipo} · {m.nombre}: {m.cantidad} {m.unidad}</strong><br />{m.motivo}<br /><small>{m.usuario} · {new Date(m.fecha).toLocaleString('es-CO')}</small></p>)}</details>
        </> : <>{abierta && puede('gestion-produccion', 'crear') && <button type="button" className="btn-secondary" disabled={busy || p.disponibleRecibir <= 0} onClick={() => abrir('asignar', null, p)}><Plus size={15} />Asignar proceso ({p.disponibleRecibir} disponibles)</button>}</>}
      </FichaProceso>
    }
  return <div className="lot-control">
    <p className="muted small">Cada avance acumula unidades buenas y rechazadas. El siguiente proceso puede comenzar con las buenas disponibles, sin esperar todo el lote.</p>
    <div className="lot-kpis"><div><span>Planificadas</span><strong>{data.cantidad}</strong></div><div><span>Recibidas en inventario</span><strong>{data.stockAbastecido}</strong></div><div><span>Buenas por recibir</span><strong>{data.pendienteRecibir}</strong></div></div>
    <CostoOrden orden={data} />
    {error && <p className="banner error" role="alert">{error}</p>}
    {accion?.tipo !== 'distribuir' && formularioAccion}
    {data.procesosPlan.map((p) => {
      const ramas = data.pasos.filter((paso) => paso.id === p.id)
      if (p.id !== data.procesoColorId) return ramas.map(renderPaso)
      return <section className="lot-step lot-color-process" key={`color-${p.id}`} aria-label={`Proceso ${p.nombre}`}>
        <div className="lot-action-head"><h4>{p.nombre}</h4><span className="chip">{data.disponibleColor > 0 ? `${data.disponibleColor} por distribuir` : data.colores.length ? 'Colores distribuidos' : 'Pendiente de unidades'}</span></div>
        <p className="muted small">Distribuye las unidades buenas disponibles para iniciar este proceso por color.</p>
        {data.colores.length > 0 && <div className="lot-quantities">{data.colores.map((c) => <span key={c.varianteId}>{c.colorNombre}: <strong>{c.cantidad}</strong></span>)}</div>}
        {abierta && puede('gestion-produccion', 'editar') && <div className="form-actions"><button type="button" className="btn-primary btn-sm" disabled={busy || data.disponibleColor <= 0} onClick={() => abrir('distribuir', null, p)}>Distribuir colores</button></div>}
        {accion?.tipo === 'distribuir' && formularioAccion}
        {data.distribuciones.length > 0 && <details className="lot-history"><summary>Historial de distribución</summary>{data.distribuciones.map((d) => <p key={d.id}><strong>{d.cantidad} · {d.colorNombre}</strong> · {d.motivo}<br /><small>{d.usuario} · {new Date(d.fecha).toLocaleString('es-CO')}</small></p>)}</details>}
        {ramas.map(renderPaso)}
      </section>
    })}
    <section className="lot-receipts"><div className="lot-action-head"><h4>Recepción de producto terminado</h4>{abierta && puede('gestion-produccion', 'recepcionar') && <button type="button" className="btn-primary btn-sm" disabled={busy || data.pendienteRecibir <= 0} onClick={() => abrir('recepcion')}><PackageCheck size={15} />Recibir terminados</button>}</div><p className="muted small">Solo las unidades buenas del último proceso pueden ingresar al stock. Las recepciones parciales no cierran la orden.</p>
      {data.recepciones.map((r) => <p key={r.id} className={r.anulada ? 'muted' : ''}><strong>{r.cantidad} unidades{r.colorNombre ? ` · ${r.colorNombre}` : ''}{r.anulada ? ' · Anulada' : ''}</strong> · {r.motivo}<br /><small>{r.usuario} · {new Date(r.fecha).toLocaleString('es-CO')}</small></p>)}
    </section>
  </div>
}
