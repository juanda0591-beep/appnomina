import { useState } from 'react'
import { FocusTrap, Menu } from '@mantine/core'
import { useFocusReturn } from '@mantine/hooks'
import { Package, PackageCheck, TriangleAlert, Plus, Search, MoreHorizontal, Pencil,
  History, ClipboardCheck, Sparkles, Trash2, ChevronLeft, ChevronRight, HelpCircle, X } from 'lucide-react'
import { useLocalData, http } from '../hooks/useLocalData.js'
import { useData } from '../context/DataContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { formatCOP, formatFecha } from '../utils/format.js'
import { notify, confirmar } from '../utils/notify.js'
import Vacio from '../components/Vacio.jsx'
import AsistenteProducto from '../components/AsistenteProducto.jsx'
import { formularioDesdeProductoIA, errorRecetaIA } from '../utils/productoIA.js'
import AsistenteCopyProducto from '../components/AsistenteCopyProducto.jsx'
import InventarioInicial from '../components/InventarioInicial.jsx'
import './Productos.css'

const NUEVO_PROCESO = '__nuevo__'
const emptyProceso = () => ({ nombre: '', pago: '', materiales: [], piezas: [] })
const emptyRecetaFila = () => ({ materialId: '', cantidad: '', porColor: false, familia: '' })
const emptyPiezaFila = () => ({ nombre: '', cantidad: '' })
const TIPO_MOV_LABEL = { apertura: 'Apertura', entrada: 'Compra', produccion: 'Producción' }
const emptyDatos = () => ({
  descripcion: '', valorVenta: '', valorCompra: '', stockApertura: '', stockMinimo: '',
})

// Un producto tiene stock bajo si su stock actual no supera el mínimo de alerta (>0)
const stockBajo = (p) => p.stockMinimo > 0 && p.stock <= p.stockMinimo

export default function Productos() {
  // Carga local de datos
  const { data: productos, cargando: cargandoProductos, recargar: recargarProductos } = useLocalData('/productos')
  const { data: materiales, cargando: cargandoMateriales } = useLocalData('/materiales')

  // Funciones de mutación y datos globales del context
  const {
    procesosGlobales, colores, addProducto, updateProducto, deleteProducto, addProcesoGlobal,
    getProductoMovimientos, addVariante, updateVariante, deleteVariante
  } = useData()
  const { puede } = useAuth()
  const puedeCrear = puede('productos', 'crear')
  const puedeEditar = puede('productos', 'editar')
  const puedeEliminar = puede('productos', 'eliminar')
  const puedeApertura = puede('productos', 'apertura')
  const [productoApertura, setProductoApertura] = useState(null)
  const [abrirAperturaAlCrear, setAbrirAperturaAlCrear] = useState(false)

  const [nombre, setNombre] = useState('')
  const [datos, setDatos] = useState(emptyDatos())
  const [procesos, setProcesos] = useState([emptyProceso()])
  const [editId, setEditId] = useState(null)
  const [copyProducto, setCopyProducto] = useState(null)
  const [guardandoCopy, setGuardandoCopy] = useState(false)
  const [formAbierto, setFormAbierto] = useState(false)
  const [desdeIA, setDesdeIA] = useState(false)
  useFocusReturn({ opened: formAbierto })

  // Buscador (por nombre, código o descripción)
  const [busqueda, setBusqueda] = useState('')
  const [filtroStock, setFiltroStock] = useState('todos')
  const [pagina, setPagina] = useState(1)
  const porPagina = 15

  // Fila que está creando un proceso nuevo en el catálogo global (índice o null)
  const [filaNuevoProceso, setFilaNuevoProceso] = useState(null)
  const [nombreNuevoProceso, setNombreNuevoProceso] = useState('')

  // Producto cuyo detalle se muestra en el modal (id o null)
  const [detalleId, setDetalleId] = useState(null)
  const productoDetalle = productos.find((p) => p.id === detalleId)

  // Alta de variante (color) dentro del modal de detalle
  const [nuevaVarColor, setNuevaVarColor] = useState('')
  const agregarVariante = async () => {
    if (!nuevaVarColor) { notify.error('Elige un color'); return }
    try {
      await addVariante(detalleId, { colorId: Number(nuevaVarColor), stockApertura: 0, stockMinimo: 0 })
      await recargarProductos()
      setNuevaVarColor('')
      notify.ok('Color agregado al producto')
    } catch (err) {
      notify.error('Error: ' + err.message)
    }
  }
  const guardarVariante = async (v, cambios) => {
    try {
      await updateVariante(detalleId, v.id, {
        stockMinimo: cambios.stockMinimo != null ? cambios.stockMinimo : v.stockMinimo,
      })
      await recargarProductos()
      notify.ok('Variante actualizada')
    } catch (err) {
      notify.error('Error: ' + err.message)
    }
  }
  const quitarVariante = async (v) => {
    if (!(await confirmar(`¿Quitar el color "${v.colorNombre || 'sin color'}" de este producto?`))) return
    try {
      await deleteVariante(detalleId, v.id)
      await recargarProductos()
      notify.ok('Color quitado')
    } catch (err) {
      notify.error('Error: ' + err.message)
    }
  }

  // Movimientos (compra/producción) — en su propio modal
  const [movimientos, setMovimientos] = useState([])
  const [movimientosProd, setMovimientosProd] = useState(null) // producto cuyos movimientos se ven

  const setDato = (campo, val) => setDatos((d) => ({ ...d, [campo]: val }))

  const abrirDetalle = (prod) => setDetalleId(prod.id)
  const abrirMovimientos = async (prod) => {
    setMovimientosProd(prod); setMovimientos([])
    try { setMovimientos(await getProductoMovimientos(prod.id)) }
    catch (err) { notify.error('Error al cargar movimientos: ' + err.message) }
  }
  const cerrarMovimientos = () => { setMovimientosProd(null); setMovimientos([]) }

  const resetForm = () => {
    setAbrirAperturaAlCrear(false)
    setDesdeIA(false)
    setNombre('')
    setDatos(emptyDatos())
    setProcesos([emptyProceso()])
    setEditId(null)
    setFilaNuevoProceso(null)
    setNombreNuevoProceso('')
    setFormAbierto(false)
  }

  const setProcesoField = (i, field, val) => {
    setProcesos((ps) => ps.map((p, idx) => (idx === i ? { ...p, [field]: val } : p)))
  }

  const addProcesoRow = () => setProcesos((ps) => [...ps, emptyProceso()])
  const removeProcesoRow = (i) => {
    setProcesos((ps) => (ps.length === 1 ? ps : ps.filter((_, idx) => idx !== i)))
    if (filaNuevoProceso === i) {
      setFilaNuevoProceso(null)
      setNombreNuevoProceso('')
    }
  }

  const handleSelectProceso = (i, val) => {
    if (val === NUEVO_PROCESO) {
      setFilaNuevoProceso(i)
      setNombreNuevoProceso('')
      return
    }
    setProcesoField(i, 'nombre', val)
  }

  const guardarNuevoProceso = async (i) => {
    if (!nombreNuevoProceso.trim()) { notify.error('Escribe el nombre del proceso'); return }
    try {
      const creado = await addProcesoGlobal(nombreNuevoProceso)
      setProcesoField(i, 'nombre', creado.nombre)
      setFilaNuevoProceso(null)
      setNombreNuevoProceso('')
      notify.ok('Proceso agregado al catálogo')
    } catch (err) {
      notify.error('Error al crear el proceso: ' + err.message)
    }
  }

  const cancelarNuevoProceso = () => {
    setFilaNuevoProceso(null)
    setNombreNuevoProceso('')
  }

  // ---------- Receta de materiales por proceso (dentro del formulario) ----------
  const setRecetaFila = (procesoIdx, filaIdx, field, val) => {
    setProcesos((ps) =>
      ps.map((p, idx) => {
        if (idx !== procesoIdx) return p
        const nuevasMateriales = p.materiales.map((m, mi) => (mi === filaIdx ? { ...m, [field]: val } : m))
        return { ...p, materiales: nuevasMateriales }
      })
    )
  }
  const addRecetaFila = (procesoIdx) => {
    setProcesos((ps) =>
      ps.map((p, idx) => (idx === procesoIdx ? { ...p, materiales: [...p.materiales, emptyRecetaFila()] } : p))
    )
  }
  const removeRecetaFila = (procesoIdx, filaIdx) => {
    setProcesos((ps) =>
      ps.map((p, idx) =>
        idx === procesoIdx ? { ...p, materiales: p.materiales.filter((_, mi) => mi !== filaIdx) } : p
      )
    )
  }
  const unidadDeMaterial = (materialId) => materiales.find((m) => String(m.id) === String(materialId))?.unidad || ''

  // ---------- Checklist de piezas a verificar por proceso (control de calidad) ----------
  const setPiezaFila = (procesoIdx, filaIdx, field, val) => {
    setProcesos((ps) =>
      ps.map((p, idx) => {
        if (idx !== procesoIdx) return p
        const nuevasPiezas = (p.piezas || []).map((pz, pi) => (pi === filaIdx ? { ...pz, [field]: val } : pz))
        return { ...p, piezas: nuevasPiezas }
      })
    )
  }
  const addPiezaFila = (procesoIdx) => {
    setProcesos((ps) =>
      ps.map((p, idx) => (idx === procesoIdx ? { ...p, piezas: [...(p.piezas || []), emptyPiezaFila()] } : p))
    )
  }
  const removePiezaFila = (procesoIdx, filaIdx) => {
    setProcesos((ps) =>
      ps.map((p, idx) =>
        idx === procesoIdx ? { ...p, piezas: (p.piezas || []).filter((_, pi) => pi !== filaIdx) } : p
      )
    )
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!nombre.trim()) { notify.error('Escribe el nombre del producto'); return }
    if (desdeIA) {
      const error = errorRecetaIA(procesos, materiales)
      if (error) { notify.error(error); return }
    }
    const validos = procesos
      .filter((p) => p.nombre.trim())
      .map((p) => ({
        ...p,
        materiales: p.materiales.filter((m) =>
          Number(m.cantidad) > 0 && (m.porColor ? !!m.familia : !!m.materialId)
        ),
        piezas: (p.piezas || []).filter((pz) => pz.nombre.trim() && Number(pz.cantidad) > 0),
      }))
    if (validos.length === 0) { notify.error('Agrega al menos un proceso'); return }

    const editando = Boolean(editId)
    const ok = await confirmar(
      editando
        ? `¿Guardar los cambios de "${nombre.trim()}"?`
        : `¿Crear el producto "${nombre.trim()}" con ${validos.length} proceso(s)?`,
      { titulo: editando ? 'Guardar producto' : 'Crear producto', textoOk: editando ? 'Sí, guardar' : 'Sí, crear', peligro: false }
    )
    if (!ok) return

    const payload = {
      nombre: nombre.trim(),
      procesos: validos,
      descripcion: datos.descripcion,
      valorVenta: datos.valorVenta,
      valorCompra: datos.valorCompra,
      ...(!editando ? { stockApertura: 0 } : {}),
      stockMinimo: datos.stockMinimo,
    }
    try {
      if (editando) {
        await updateProducto(editId, payload)
        await recargarProductos()
        notify.ok('Producto actualizado')
      } else {
        const creado = await addProducto(payload)
        await recargarProductos()
        notify.ok('Producto creado')
        if (abrirAperturaAlCrear && puedeApertura) setProductoApertura(creado)
      }
      resetForm()
    } catch (err) {
      notify.error('Error al guardar el producto: ' + err.message)
    }
  }

  const startEdit = (prod) => {
    setDesdeIA(false)
    setEditId(prod.id)
    setNombre(prod.nombre)
    setDatos({
      descripcion: prod.descripcion || '',
      valorVenta: prod.valorVenta ? String(prod.valorVenta) : '',
      valorCompra: prod.valorCompra ? String(prod.valorCompra) : '',
      stockApertura: prod.stockApertura ? String(prod.stockApertura) : '',
      stockMinimo: prod.stockMinimo ? String(prod.stockMinimo) : '',
    })
    setProcesos(
      prod.procesos.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        pago: p.pago,
        materiales: (p.materiales || []).map((m) => ({
          materialId: m.materialId ? String(m.materialId) : '',
          cantidad: String(m.cantidad),
          porColor: !!m.porColor,
          familia: m.familia || '',
        })),
        piezas: (p.piezas || []).map((pz) => ({
          nombre: pz.nombre,
          cantidad: String(pz.cantidad),
        })),
      }))
    )
    setFilaNuevoProceso(null)
    setNombreNuevoProceso('')
    setFormAbierto(true)
  }

  // Valor del stock inicial = stock de apertura × valor de compra (se muestra en vivo)
  const valorStockInicial = (Number(datos.stockApertura) || 0) * (Number(datos.valorCompra) || 0)

  // Opciones del desplegable: catálogo global + (por robustez) el nombre actual
  // de la fila si por algún motivo no está en el catálogo, para no perder el dato.
  const opcionesProceso = (nombreActual) => {
    const nombres = procesosGlobales.map((p) => p.nombre)
    if (nombreActual && !nombres.some((n) => n.toLowerCase() === nombreActual.toLowerCase())) {
      nombres.push(nombreActual)
    }
    return [...nombres].sort((a, b) => a.localeCompare(b))
  }

  const materialesOrdenados = [...materiales].sort((a, b) => a.nombre.localeCompare(b.nombre))

  // Familias de material con color definido (para las líneas de receta "por color")
  const familiasDisponibles = [...new Set(
    materiales.filter((m) => m.familia && m.colorId).map((m) => m.familia)
  )].sort((a, b) => a.localeCompare(b))
  // Unidad de una familia = la del primer material de esa familia
  const unidadDeFamilia = (fam) => materiales.find((m) => m.familia === fam)?.unidad || ''

  // Filtra los productos por nombre, código o descripción (búsqueda insensible a mayúsculas)
  const q = busqueda.trim().toLowerCase()
  const productosFiltrados = productos.filter((p) => {
    const coincide = !q || (
        (p.nombre || '').toLowerCase().includes(q) ||
        (p.codigo || '').toLowerCase().includes(q) ||
        (p.descripcion || '').toLowerCase().includes(q)
      )
    return coincide && (filtroStock === 'todos'
      || (filtroStock === 'disponibles' && p.stock > 0)
      || (filtroStock === 'bajo' && stockBajo(p)))
  })
  const totalPaginas = Math.max(1, Math.ceil(productosFiltrados.length / porPagina))
  const paginaActual = Math.min(pagina, totalPaginas)
  const inicioPagina = (paginaActual - 1) * porPagina
  const productosPagina = productosFiltrados.slice(inicioPagina, inicioPagina + porPagina)
  const elegirFiltro = (filtro) => { setFiltroStock(filtro); setPagina(1) }

  const cargando = cargandoProductos || cargandoMateriales

  if (cargando) {
    return (
      <div>
        <h2>Productos</h2>
        <div className="banner">Cargando productos...</div>
      </div>
    )
  }

  if (!productos || !materiales) {
    return (
      <div>
        <h2>Productos</h2>
        <div className="banner error">No se pudieron cargar los datos necesarios</div>
      </div>
    )
  }

  return (
    <div className="productos-page">
      <div className="erp-page-header">
        <div>
          <span className="erp-eyebrow">CATÁLOGO E INVENTARIO</span>
          <h2>Productos</h2>
          <p className="muted">Administra tus productos, existencias y procesos de fabricación.</p>
        </div>
        <div className="product-header-actions">{puedeCrear && <button type="button" className="btn-primary" onClick={() => { resetForm(); setFormAbierto(true) }}><Plus size={18} aria-hidden="true" />Nuevo producto</button>}</div>
      </div>
      <p className="product-manufacturing-note">Inventario de fábrica: las nuevas unidades ingresan al terminar la producción. Las compras de materiales se gestionan en Materiales.</p>
      {productoApertura && puedeApertura && <InventarioInicial producto={productoApertura} onCerrar={() => setProductoApertura(null)} onActualizar={recargarProductos} />}

      <div className="product-overview" aria-label="Resumen del inventario">
        <div className="product-stat"><span className="product-stat-icon"><Package size={21} aria-hidden="true" /></span><div><span>Productos registrados</span><strong>{productos.length}</strong></div></div>
        <div className="product-stat"><span className="product-stat-icon stock"><PackageCheck size={21} aria-hidden="true" /></span><div><span>Con existencias</span><strong>{productos.filter((p) => p.stock > 0).length}</strong></div></div>
        <div className="product-stat"><span className="product-stat-icon warning"><TriangleAlert size={21} aria-hidden="true" /></span><div><span>En mínimo o por debajo</span><strong>{productos.filter(stockBajo).length}</strong></div></div>
      </div>

      {formAbierto && (puedeCrear || (editId && puedeEditar)) && (
      <>
      <div className="overlay" onClick={resetForm} />
      <FocusTrap><form className="card modal modal-lg" role="dialog" aria-modal="true" aria-labelledby="product-form-title" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); resetForm() } }} onSubmit={handleSubmit}>
        <div className="product-modal-heading"><h3 id="product-form-title">{editId ? 'Editar producto' : 'Nuevo producto'}</h3><button type="button" aria-label="Cerrar formulario" onClick={resetForm}><X size={18} aria-hidden="true" /></button></div>
        {!editId && puedeCrear && puede('productos', 'ver') && puede('materiales', 'ver') && (
          <AsistenteProducto onAplicar={async (borrador) => {
            const hayDatos = nombre.trim() || Object.values(datos).some((v) => v !== '')
              || procesos.some((p) => p.nombre || p.pago !== '' || p.materiales.length || p.piezas.length)
            if (hayDatos && !await confirmar('Se reemplazarán los campos, procesos y recetas actuales con el borrador de IA. ¿Continuar?', {
              titulo: 'Aplicar borrador de producto', textoOk: 'Sí, aplicar', peligro: false,
            })) return false
            const form = formularioDesdeProductoIA(borrador)
            setNombre(form.nombre)
            setDatos(form.datos)
            setProcesos(form.procesos.length ? form.procesos : [emptyProceso()])
            setFilaNuevoProceso(null)
            setNombreNuevoProceso('')
            setDesdeIA(true)
            return true
          }} />
        )}
        {editId && (
          <p className="muted small">Código: <strong>{productos.find((p) => p.id === editId)?.codigo || '—'}</strong> (se asigna automáticamente)</p>
        )}

        <div className="row">
          <div style={{ flex: 2 }}>
            <label>Nombre del producto</label>
            <input
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Ej: Armario 3 cuerpos"
            />
          </div>
        </div>

        <label htmlFor="producto-descripcion">Descripción</label>
        <textarea id="producto-descripcion" rows={3}
          value={datos.descripcion}
          onChange={(e) => setDato('descripcion', e.target.value)}
          placeholder="Ej: Armario de 3 cuerpos en MDF, puertas corredizas"
        />
        {puede('productos', editId ? 'editar' : 'crear') && <AsistenteCopyProducto key={editId || 'nuevo'} nombre={nombre} descripcion={datos.descripcion} procesos={procesos}
          disabled={!nombre.trim()} onAplicar={(copy) => setDato('descripcion', copy)} />}

        <div className="row">
          <div style={{ flex: 1 }}>
            <label>Valor de venta</label>
            <input
              type="number" min="0" step="any"
              value={datos.valorVenta}
              onChange={(e) => setDato('valorVenta', e.target.value)}
              placeholder="0"
            />
          </div>
          <div style={{ flex: 1 }}>
            <label>Valor de compra</label>
            <input
              type="number" min="0" step="any"
              value={datos.valorCompra}
              onChange={(e) => setDato('valorCompra', e.target.value)}
              placeholder="0"
            />
          </div>
        </div>

        <div className="row">
          <div style={{ flex: 1 }}>
            <label htmlFor="producto-apertura">Stock de apertura{editId ? ' (histórico)' : ''}</label>
            <output id="producto-apertura" className="product-opening-value">{editId ? Number(datos.stockApertura) : 0}</output>
          </div>
          <div style={{ flex: 1 }}>
            <label>Mínimo de alerta</label>
            <input
              type="number" min="0" step="any"
              value={datos.stockMinimo}
              onChange={(e) => setDato('stockMinimo', e.target.value)}
              placeholder="0"
            />
          </div>
        </div>
        <p className="muted small">
          Valor del stock inicial (apertura × valor de compra): <strong>{formatCOP(valorStockInicial)}</strong>.
          {' '}El producto se crea en cero. Usa Apertura para registrar las existencias iniciales por color; las unidades nuevas ingresan desde producción terminada.
        </p>

        <label>Procesos</label>
        {procesos.map((p, i) => (
          <div className="proceso-block" key={i}>
            {filaNuevoProceso === i ? (
              <div className="row">
                <input
                  style={{ flex: 2 }}
                  autoFocus
                  value={nombreNuevoProceso}
                  onChange={(e) => setNombreNuevoProceso(e.target.value)}
                  placeholder="Nombre del proceso nuevo (ej: Tapizado)"
                />
                <button type="button" className="btn-primary" onClick={() => guardarNuevoProceso(i)}>
                  Guardar
                </button>
                <button type="button" className="btn-secondary" onClick={cancelarNuevoProceso}>
                  Cancelar
                </button>
              </div>
            ) : (
              <>
                <div className="row">
                  <select
                    style={{ flex: 2 }}
                    value={p.nombre}
                    onChange={(e) => handleSelectProceso(i, e.target.value)}
                  >
                    <option value="">— Selecciona un proceso —</option>
                    {opcionesProceso(p.nombre).map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                    <option value={NUEVO_PROCESO}>+ Agregar proceso nuevo…</option>
                  </select>
                  <input
                    style={{ flex: 1 }}
                    type="number"
                    min="0"
                    step="any"
                    value={p.pago}
                    onChange={(e) => setProcesoField(i, 'pago', e.target.value)}
                    placeholder="Pago x unidad"
                  />
                  <button type="button" className="btn-icon danger" title="Quitar proceso" aria-label="Quitar proceso" onClick={() => removeProcesoRow(i)}>
                    ✕
                  </button>
                </div>

                <div className="receta-materiales">
                  <span className="muted small">Materiales que consume este proceso</span>
                  {p.materiales.map((m, mi) => (
                    <div key={mi} style={{ borderBottom: '1px dashed #e5e7eb', paddingBottom: 6, marginBottom: 6 }}>
                      {m.nombreSugerido && !m.materialId && !m.porColor && (
                        <p className="muted small">Material pendiente: {m.nombreSugerido}</p>
                      )}
                      <div className="row">
                        {m.porColor ? (
                          <select
                            style={{ flex: 2 }}
                            value={m.familia}
                            onChange={(e) => setRecetaFila(i, mi, 'familia', e.target.value)}
                          >
                            <option value="">— Familia (según color) —</option>
                            {familiasDisponibles.map((f) => (
                              <option key={f} value={f}>{f} (según color)</option>
                            ))}
                          </select>
                        ) : (
                          <select
                            style={{ flex: 2 }}
                            value={m.materialId}
                            onChange={(e) => setRecetaFila(i, mi, 'materialId', e.target.value)}
                          >
                            <option value="">— Material —</option>
                            {materialesOrdenados.map((mat) => (
                              <option key={mat.id} value={mat.id}>{mat.nombre}</option>
                            ))}
                          </select>
                        )}
                        <input
                          style={{ flex: 1 }}
                          type="number"
                          min="0"
                          step="any"
                          value={m.cantidad}
                          onChange={(e) => setRecetaFila(i, mi, 'cantidad', e.target.value)}
                          placeholder="Cantidad"
                        />
                        <span className="muted small" style={{ flex: 1 }}>
                          {m.porColor ? unidadDeFamilia(m.familia) : unidadDeMaterial(m.materialId)}
                        </span>
                        <button type="button" className="btn-icon danger" title="Quitar material" aria-label="Quitar material" onClick={() => removeRecetaFila(i, mi)}>
                          ✕
                        </button>
                      </div>
                      <label className="muted small" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                        <input
                          type="checkbox"
                          checked={!!m.porColor}
                          onChange={(e) => setRecetaFila(i, mi, 'porColor', e.target.checked)}
                          style={{ width: 'auto', margin: 0 }}
                        />
                        Depende del color (ej: vinilo/laca del color de la variante)
                      </label>
                    </div>
                  ))}
                  <button type="button" className="btn-secondary" onClick={() => addRecetaFila(i)}>
                    + Agregar material
                  </button>
                  {familiasDisponibles.length === 0 && (
                    <p className="muted small" style={{ marginTop: 4 }}>
                      Para usar materiales "según color", primero crea materiales con familia y color en 🧱 Materiales.
                    </p>
                  )}
                </div>

                <div className="receta-materiales">
                  <span className="muted small">Piezas a verificar al terminar este proceso (control de calidad)</span>
                  {(p.piezas || []).map((pz, pi) => (
                    <div key={pi} className="row" style={{ marginBottom: 6 }}>
                      <input
                        style={{ flex: 2 }}
                        value={pz.nombre}
                        onChange={(e) => setPiezaFila(i, pi, 'nombre', e.target.value)}
                        placeholder="Pieza (ej: Lateral, Techo, Puerta)"
                      />
                      <input
                        style={{ flex: 1 }}
                        type="number"
                        min="0"
                        step="any"
                        value={pz.cantidad}
                        onChange={(e) => setPiezaFila(i, pi, 'cantidad', e.target.value)}
                        placeholder="Cantidad"
                      />
                      <button type="button" className="btn-icon danger" title="Quitar pieza" aria-label="Quitar pieza" onClick={() => removePiezaFila(i, pi)}>
                        ✕
                      </button>
                    </div>
                  ))}
                  <button type="button" className="btn-secondary" onClick={() => addPiezaFila(i)}>
                    + Agregar pieza
                  </button>
                </div>
              </>
            )}
          </div>
        ))}
        <button type="button" className="btn-secondary" onClick={addProcesoRow}>
          + Agregar proceso
        </button>

        {!editId && puedeApertura && <div className="opening-create-option"><button type="button" className="btn-secondary" aria-pressed={abrirAperturaAlCrear} onClick={() => setAbrirAperturaAlCrear((v) => !v)}><ClipboardCheck size={17} aria-hidden="true" />Apertura{abrirAperturaAlCrear ? ' activada' : ''}</button><p className="muted small">{abrirAperturaAlCrear ? 'Al crear el producto se abrirá la hoja de colores y cantidades iniciales.' : 'Activa esta opción para registrar el inventario inicial al crear el producto.'}</p></div>}
        <div className="form-actions product-modal-actions">
          <button type="submit" className="btn-primary">
            {editId ? 'Guardar cambios' : abrirAperturaAlCrear ? 'Crear producto y abrir apertura' : 'Crear producto'}
          </button>
          <button type="button" className="btn-secondary" onClick={resetForm}>
            Cancelar
          </button>
        </div>
      </form></FocusTrap>
      </>
      )}

      <section className="card product-catalog" aria-labelledby="product-catalog-title">
        <div className="product-catalog-head"><div><h3 id="product-catalog-title">Catálogo de productos <span className="product-count">{productos.length}</span></h3><p className="muted small">Consulta precios, revisa el stock y accede al detalle de cada producto.</p></div></div>
        <div className="product-toolbar">
          <div className="product-filters" role="group" aria-label="Filtrar por existencias">
            <button type="button" aria-pressed={filtroStock === 'todos'} onClick={() => elegirFiltro('todos')}>Todos</button>
            <button type="button" aria-pressed={filtroStock === 'disponibles'} onClick={() => elegirFiltro('disponibles')}>Con existencias</button>
            <button type="button" aria-pressed={filtroStock === 'bajo'} onClick={() => elegirFiltro('bajo')}>Stock bajo</button>
          </div>
          <div className="product-search"><Search size={17} aria-hidden="true" /><input type="search" aria-label="Buscar productos" value={busqueda} onChange={(e) => { setBusqueda(e.target.value); setPagina(1) }} placeholder="Buscar nombre, código o descripción…" /></div>
        </div>
        <p className="sr-only" role="status">{productosFiltrados.length} productos encontrados. Página {paginaActual} de {totalPaginas}.</p>

        {productos.length === 0 && (
          <Vacio icono={<Package size={30} aria-hidden="true" />} titulo="Aún no hay productos">
            Crea el primero para empezar a fabricar y cotizar.
          </Vacio>
        )}
        {productos.length > 0 && productosFiltrados.length === 0 && (
          <div className="product-no-results"><Search size={25} aria-hidden="true" /><h3>No encontramos productos</h3><p className="muted">Prueba otro nombre o cambia el filtro de existencias.</p><button type="button" className="btn-secondary" onClick={() => { setBusqueda(''); elegirFiltro('todos') }}>Limpiar filtros</button></div>
        )}

        {productosFiltrados.length > 0 && (
          <div className="table-wrap product-table-wrap">
            <table className="table product-table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th className="product-name-column">Producto</th>
                  <th className="num">Compra</th>
                  <th className="num">Venta</th>
                  <th className="num">Stock</th>
                  <th className="num">Mínimo</th>
                  <th className="num">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {productosPagina.map((prod) => (
                  <tr
                    key={prod.id}
                  >
                    <td data-label="Código" className="product-code">{prod.codigo}</td>
                    <td className="product-name-cell">
                      <button type="button" className="product-name" onClick={() => abrirDetalle(prod)}>{prod.nombre}</button>
                      {prod.descripcion && <div className="product-description" title={prod.descripcion}>{prod.descripcion}</div>}
                    </td>
                    <td data-label="Compra" className="num">{formatCOP(prod.valorCompra)}</td>
                    <td data-label="Venta" className="num product-price">{formatCOP(prod.valorVenta)}</td>
                    <td data-label="Stock" className="num">
                      <span className={stockBajo(prod) ? 'product-stock low' : 'product-stock'}>{prod.stock}{stockBajo(prod) && <><TriangleAlert size={13} aria-hidden="true" /><span>Bajo</span></>}</span>
                    </td>
                    <td data-label="Mínimo" className="num product-minimum">{prod.stockMinimo}</td>
                    <td className="num product-actions-cell">
                      <div className="product-row-actions">
                        {puedeApertura && <button type="button" className="btn-secondary btn-sm product-edit" aria-label={`Apertura de ${prod.nombre}`} onClick={() => setProductoApertura(prod)}><ClipboardCheck size={14} aria-hidden="true" /><span>Apertura</span></button>}
                        {puedeEditar && <button type="button" className="btn-secondary btn-sm product-edit" aria-label={`Editar ${prod.nombre}`} onClick={() => startEdit(prod)}><Pencil size={14} aria-hidden="true" /><span>Editar</span></button>}
                        <Menu position="bottom-end" withinPortal shadow="md" radius="md" width={235}>
                          <Menu.Target><button type="button" className="product-more" aria-label={`Más opciones de ${prod.nombre}`}><MoreHorizontal size={19} aria-hidden="true" /></button></Menu.Target>
                          <Menu.Dropdown>
                            <Menu.Label>Opciones del producto</Menu.Label>
                            <Menu.Item leftSection={<Package size={16} />} onClick={() => abrirDetalle(prod)}>Ver detalle</Menu.Item>
                            <Menu.Item leftSection={<History size={16} />} onClick={() => abrirMovimientos(prod)}>Movimientos</Menu.Item>
                            {puedeEditar && <Menu.Item leftSection={<Sparkles size={16} />} onClick={() => setCopyProducto(prod)}>Generar descripción con IA</Menu.Item>}
                            {puedeEliminar && <><Menu.Divider /><Menu.Item color="red" leftSection={<Trash2 size={16} />} onClick={async () => { if (await confirmar(`¿Eliminar "${prod.nombre}"?`)) deleteProducto(prod.id) }}>Eliminar producto</Menu.Item></>}
                          </Menu.Dropdown>
                        </Menu>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {productosFiltrados.length > 0 && <div className="product-pagination"><span>Mostrando <strong>{inicioPagina + 1}–{Math.min(inicioPagina + porPagina, productosFiltrados.length)}</strong> de {productosFiltrados.length} productos</span><div><button type="button" className="product-page-button" aria-label="Página anterior" disabled={paginaActual === 1} onClick={() => setPagina(paginaActual - 1)}><ChevronLeft size={17} /></button><span>{paginaActual} / {totalPaginas}</span><button type="button" className="product-page-button" aria-label="Página siguiente" disabled={paginaActual === totalPaginas} onClick={() => setPagina(paginaActual + 1)}><ChevronRight size={17} /></button></div></div>}
      </section>
      <details className="product-help"><summary><HelpCircle size={16} aria-hidden="true" />Cómo configurar productos y procesos</summary><p>Define los procesos de cada producto, como pintura o armado, y su pago por unidad realizada. Si un proceso consume materiales, agrégalos a su receta. Los mínimos de stock permiten identificar qué productos necesitan reposición.</p></details>

      {copyProducto && <>
        <div className="overlay" onClick={() => { if (!guardandoCopy) setCopyProducto(null) }} />
        <div className="card modal" role="dialog" aria-modal="true" aria-label={`Descripción de ${copyProducto.nombre}`}>
          <h3>Descripción de {copyProducto.nombre}</h3>
          <AsistenteCopyProducto key={copyProducto.id} nombre={copyProducto.nombre} descripcion={copyProducto.descripcion || ''}
            procesos={copyProducto.procesos || []} autoGenerar onAplicar={async (copy) => {
              setGuardandoCopy(true)
              try {
                await http(`/productos/${copyProducto.id}/descripcion`, { method: 'PATCH', body: JSON.stringify({ descripcion: copy }) })
                await recargarProductos()
                setCopyProducto(null)
                notify.ok('Descripción del producto actualizada')
              } finally { setGuardandoCopy(false) }
            }} />
          <div className="form-actions"><button type="button" className="btn-secondary" disabled={guardandoCopy} onClick={() => setCopyProducto(null)}>Cancelar</button></div>
        </div>
      </>}

      {/* Modal: detalle del producto (stock, procesos y receta) */}
      {productoDetalle && (
        <>
          <div className="overlay" onClick={() => setDetalleId(null)} />
          <div className="modal">
            <h3>{productoDetalle.codigo} — {productoDetalle.nombre}</h3>
            {productoDetalle.descripcion && (
              <p className="muted small" style={{ marginTop: 0 }}>{productoDetalle.descripcion}</p>
            )}

            {/* Variantes por color: el stock del inventario vive por variante */}
            <p className="muted small" style={{ marginTop: 8, marginBottom: 4 }}>
              <strong>Colores y stock</strong>
            </p>
            <div className="table-wrap">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Color</th>
                    <th className="num">Stock</th>
                      <th className="num">Apertura histórica</th>
                    <th className="num">Mínimo</th>
                    {puedeEditar && <th className="num">Acción</th>}
                  </tr>
                </thead>
                <tbody>
                  {(productoDetalle.variantes || []).map((v) => (
                    <tr key={v.id} className={v.stockMinimo > 0 && v.stock <= v.stockMinimo ? 'fila-alerta' : ''}>
                      <td>
                        {v.colorHex && (
                          <span style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 4, background: v.colorHex, border: '1px solid #d1d5db', marginRight: 6, verticalAlign: 'middle' }} />
                        )}
                        {v.colorNombre || <span className="muted">Sin color</span>}
                      </td>
                      <td className="num"><strong>{v.stock}</strong></td>
                      <td className="num">{v.stockApertura}</td>
                      <td className="num">
                        {puedeEditar ? (
                          <input
                            type="number" min="0" step="any" defaultValue={v.stockMinimo} aria-label={`Mínimo de ${v.colorNombre || 'Sin color'}`}
                            style={{ width: 70, textAlign: 'right' }}
                            onBlur={(e) => { const nv = Number(e.target.value) || 0; if (nv !== v.stockMinimo) guardarVariante(v, { stockMinimo: nv }) }}
                          />
                        ) : (v.stockMinimo || <span className="muted">—</span>)}
                      </td>
                      {puedeEditar && (
                        <td className="num">
                          {(productoDetalle.variantes || []).length > 1
                            ? <button className="btn-danger btn-sm" disabled={v.stock !== 0} title={v.stock !== 0 ? 'No se puede quitar un color con existencias' : 'Quitar color sin existencias'} onClick={() => quitarVariante(v)}>Quitar</button>
                            : <span className="muted small">—</span>}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {puedeEditar && (
              <div className="row" style={{ marginTop: 6, alignItems: 'flex-end' }}>
                <div style={{ flex: 2 }}>
                  <label className="muted small">Agregar color</label>
                  <select value={nuevaVarColor} onChange={(e) => setNuevaVarColor(e.target.value)}>
                    <option value="">— Elige un color —</option>
                    {colores
                      .filter((c) => !(productoDetalle.variantes || []).some((v) => v.colorId === c.id))
                      .map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                  </select>
                </div>
                <button type="button" className="btn-secondary" onClick={agregarVariante}>+ Agregar</button>
              </div>
            )}
            <p className="muted small" style={{ marginTop: 4 }}>
              La apertura es histórica y no se puede cambiar. El mínimo solo configura la alerta. Las personas con permiso Apertura de inventario pueden registrar una apertura por producto; después las nuevas unidades ingresan desde producción terminada.
            </p>

            <p className="muted small" style={{ marginTop: 8, marginBottom: 4 }}>
              <strong>Procesos y materiales</strong>
            </p>
            {productoDetalle.procesos.length === 0 && (
              <p className="muted small">Este producto no tiene procesos.</p>
            )}
            {productoDetalle.procesos.length > 0 && (
              <div className="table-wrap">
                <table className="table compact">
                  <thead>
                    <tr>
                      <th>Proceso</th>
                      <th className="num">Mano de obra</th>
                      <th>Materiales configurados</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productoDetalle.procesos.map((p) => (
                      <tr key={p.id}>
                        <td><strong>{p.nombre}</strong></td>
                        <td className="num">{formatCOP(p.pago)}</td>
                        <td>
                          {(!p.materiales || p.materiales.length === 0) ? (
                            <span className="muted small">Sin materiales</span>
                          ) : (
                            <div className="chips">
                              {p.materiales.map((m) => (
                                <span className="chip" key={m.id}>
                                  {m.materialNombre}: {m.cantidad} {m.unidad}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="form-actions">
              {puedeApertura && <button type="button" className="btn-secondary" onClick={() => { setProductoApertura(productoDetalle); setDetalleId(null) }}><ClipboardCheck size={16} aria-hidden="true" />Apertura</button>}
              <button className="btn-secondary" onClick={() => { const p = productoDetalle; setDetalleId(null); abrirMovimientos(p) }}>
                🕑 Movimientos
              </button>
              {puedeEditar && (
                <button className="btn-primary" onClick={() => { const p = productoDetalle; setDetalleId(null); startEdit(p) }}>
                  Editar
                </button>
              )}
              <button className="btn-secondary" onClick={() => setDetalleId(null)}>Cerrar</button>
            </div>
          </div>
        </>
      )}

      {/* Modal: movimientos de stock del producto (compras y producción) */}
      {movimientosProd && (
        <>
          <div className="overlay" onClick={cerrarMovimientos} />
          <div className="modal">
            <h3>Movimientos de "{movimientosProd.nombre}"</h3>
            <p className="muted small" style={{ marginTop: 0 }}>Inventario inicial y abastecimiento por producción. Se conservan las compras antiguas como historial; no se pueden registrar nuevas entradas por compra.</p>
            {movimientos.length === 0 && (
              <Vacio icono="🕑" titulo="Sin movimientos registrados" />
            )}
            {movimientos.length > 0 && (
              <div className="table-wrap">
                <table className="table compact">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Tipo</th>
                      <th>Color</th>
                      <th className="num">Cantidad</th>
                      <th>Responsable</th>
                      <th>Detalle</th>
                    </tr>
                  </thead>
                  <tbody>
                    {movimientos.map((m) => (
                      <tr key={m.id}>
                        <td>{formatFecha(m.fecha)}</td>
                        <td>
                          <span className={`chip ${m.tipo === 'entrada' ? 'ok' : ''}`}>
                            {TIPO_MOV_LABEL[m.tipo] || m.tipo}
                          </span>
                        </td>
                        <td>{m.colorNombre}</td>
                        <td className={`num ${m.cantidad < 0 ? 'texto-salida' : 'texto-entrada'}`}>
                          {m.cantidad < 0 ? '' : '+'}{m.cantidad}
                        </td>
                        <td>{m.responsable || 'Histórico sin registro'}{m.registradoEn && <div className="muted small">{new Date(m.registradoEn).toLocaleString('es-CO')}</div>}</td>
                        <td className="muted small">{m.descripcion}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="form-actions">
              <button className="btn-secondary" onClick={cerrarMovimientos}>Cerrar</button>
            </div>
          </div>
        </>
      )}

    </div>
  )
}
