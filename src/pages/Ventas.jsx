import { PageHeader, ResponsiveTable, RowActions, FormDialog, ActionIcon } from '../components/erpUI.jsx'
import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useLocalData } from '../hooks/useLocalData.js'
import { useData } from '../context/DataContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { formatCOP, formatFecha, hoyISO } from '../utils/format.js'
import { notify, confirmar, confirmarAnulacion } from '../utils/notify.js'
import Vacio from '../components/Vacio.jsx'
import { generarPdfVenta, ventaPdfFile, imprimirVenta } from '../utils/pdf.js'
import { abrirWhatsApp, mensajeVenta } from '../utils/whatsapp.js'

const emptyItem = () => ({ productoId: '', varianteId: '', cantidad: '', precioUnitario: '', descuentoPct: '' })
const hoy = hoyISO

const ESTADO_PAGO = {
  pagado: { label: 'Pagado', chip: 'ok' },
  parcial: { label: 'Parcial', chip: 'warn' },
  pendiente: { label: 'Pendiente', chip: 'danger' },
  vencida: { label: 'Vencida', chip: 'danger' },
}

export default function Ventas() {
  // Carga local de datos
  const { data: ventas, cargando: cargandoVentas, recargar: recargarVentas } = useLocalData('/ventas')
  const { data: clientes, cargando: cargandoClientes } = useLocalData('/clientes')
  const { data: productos, cargando: cargandoProductos } = useLocalData('/productos')

  // Asegurar que siempre sean arrays
  const ventasSeguras = ventas || []
  const clientesSeguras = clientes || []
  const productosSeguras = productos || []

  // Funciones de mutación y datos globales del context
  const { empresa, colores, addVenta, updateVenta, deleteVenta, registrarPagoVenta, registrarAbonoGlobal, convertirPedido } = useData()
  const { puede } = useAuth()
  const puedeCrear = puede('ventas', 'crear')
  const puedeEditar = puede('ventas', 'editar')
  const puedeEliminar = puede('ventas', 'eliminar')
  const location = useLocation()
  const navigate = useNavigate()

  const [formAbierto, setFormAbierto] = useState(false)
  const [pedidoOrigenId, setPedidoOrigenId] = useState(null) // si la venta viene de convertir un pedido
  const [editandoId, setEditandoId] = useState(null) // id de la venta que se está editando (null = venta nueva)
  const [clienteId, setClienteId] = useState('')
  const [comentario, setComentario] = useState('')
  const [fechaVenta, setFechaVenta] = useState(hoy())
  const [fechaVencimiento, setFechaVencimiento] = useState('') // fecha límite de pago (ventas a crédito)
  const [items, setItems] = useState([emptyItem()])
  const [aplicarAnticipo, setAplicarAnticipo] = useState(false)
  const [ventaCredito, setVentaCredito] = useState(false) // si true, se cobra parcial (o nada) ahora
  const [pagoInicial, setPagoInicial] = useState('')       // cuánto paga ahora si es a crédito
  const [metodoPago, setMetodoPago] = useState('efectivo') // efectivo (entra a caja) | transferencia
  const [descuentoTipo, setDescuentoTipo] = useState('ninguno') // ninguno | global | producto
  const [descuentoGlobal, setDescuentoGlobal] = useState('')    // % sobre toda la venta
  const [guardando, setGuardando] = useState(false)
  const [detalleId, setDetalleId] = useState(null)

  useEffect(() => {
    const ventaId = Number(new URLSearchParams(location.search).get('ventaId'))
    if (Number.isSafeInteger(ventaId) && ventaId > 0) setDetalleId(ventaId)
  }, [location.search])

  // Filtros de la lista
  const [periodo, setPeriodo] = useState('mes')     // mes | anio | rango | todo
  const [mes, setMes] = useState(hoy().slice(0, 7))  // YYYY-MM
  const [anio, setAnio] = useState(hoy().slice(0, 4))
  const [desde, setDesde] = useState(hoy())
  const [hasta, setHasta] = useState(hoy())
  const [filtroEstado, setFiltroEstado] = useState('') // '' | pagado | parcial | pendiente
  const [busqueda, setBusqueda] = useState('')

  // Modal de abono
  const [pagoVentaId, setPagoVentaId] = useState(null)
  const [pagoMonto, setPagoMonto] = useState('')
  const [pagoFecha, setPagoFecha] = useState(hoy())
  const [pagoComentario, setPagoComentario] = useState('')
  const [pagoMetodo, setPagoMetodo] = useState('efectivo')
  const [guardandoPago, setGuardandoPago] = useState(false)

  // Modal de abono global (un pago que se reparte entre todas las facturas
  // pendientes de un cliente, empezando por las vencidas)
  const [abonoGlobalAbierto, setAbonoGlobalAbierto] = useState(false)
  const [agClienteId, setAgClienteId] = useState('')
  const [agMonto, setAgMonto] = useState('')
  const [agFecha, setAgFecha] = useState(hoy())
  const [agMetodo, setAgMetodo] = useState('efectivo')
  const [agComentario, setAgComentario] = useState('')
  const [guardandoAg, setGuardandoAg] = useState(false)

  const ventaDetalle = ventasSeguras.find((v) => v.id === detalleId)
  const ventaPago = ventasSeguras.find((v) => v.id === pagoVentaId)
  const ventaEditando = ventasSeguras.find((v) => v.id === editandoId)
  const clienteSel = clientesSeguras.find((c) => String(c.id) === String(clienteId))
  const saldoCliente = clienteSel?.saldoFavor || 0
  const clienteDeVenta = (v) => clientesSeguras.find((c) => String(c.id) === String(v?.clienteId)) || null
  // Nombre completo del cliente de una venta: se arma desde el cliente actual
  // (nombre + apellidos) y, si no existe, cae al nombre guardado en la venta.
  const nombreClienteVenta = (v) => {
    const c = clienteDeVenta(v)
    const completo = c ? `${c.nombre || ''} ${c.apellidos || ''}`.trim() : ''
    return completo || v?.clienteNombre || ''
  }

  const resetForm = () => {
    setClienteId(''); setComentario(''); setItems([emptyItem()])
    setAplicarAnticipo(false); setVentaCredito(false); setPagoInicial(''); setFormAbierto(false)
    setMetodoPago('efectivo'); setDescuentoTipo('ninguno'); setDescuentoGlobal(''); setPedidoOrigenId(null)
    setEditandoId(null); setFechaVenta(hoy()); setFechaVencimiento('')
  }

  // Abre el formulario cargado con los datos de una venta ya registrada para corregirlos.
  // No se pueden editar los abonos ya recibidos (evita descuadrar caja); solo cliente,
  // productos, fecha, vencimiento, comentario y descuento.
  const abrirEdicion = (v) => {
    setEditandoId(v.id)
    setPedidoOrigenId(null)
    setClienteId(v.clienteId ? String(v.clienteId) : '')
    setComentario(v.comentario || '')
    setFechaVenta((v.fecha || '').slice(0, 10) || hoy())
    setFechaVencimiento((v.fechaVencimiento || '').slice(0, 10) || '')
    setDescuentoTipo(v.descuentoPct > 0 ? 'global' : (v.items.some((it) => it.descuentoPct > 0) ? 'producto' : 'ninguno'))
    setDescuentoGlobal(v.descuentoPct > 0 ? String(v.descuentoPct) : '')
    setItems(v.items.map((it) => ({
      productoId: it.productoId ? String(it.productoId) : '',
      varianteId: it.varianteId ? String(it.varianteId) : '',
      cantidad: String(it.cantidad),
      precioUnitario: String(it.precioUnitario),
      descuentoPct: it.descuentoPct > 0 ? String(it.descuentoPct) : '',
    })))
    setAplicarAnticipo(false); setVentaCredito(false); setPagoInicial(''); setMetodoPago('efectivo')
    setFormAbierto(true)
  }

  // Cuando se llega desde Pedidos → "Convertir en venta": abre el formulario
  // prellenado con los datos del pedido para poder ajustar antes de confirmar.
  useEffect(() => {
    const ped = location.state?.convertirPedido
    if (!ped) return
    setPedidoOrigenId(ped.id)
    setClienteId(ped.clienteId ? String(ped.clienteId) : '')
    setComentario(ped.comentario || '')
    setItems((ped.items && ped.items.length ? ped.items : [{}]).map((it) => ({
      productoId: it.productoId ? String(it.productoId) : '',
      varianteId: it.varianteId ? String(it.varianteId) : '',
      cantidad: it.cantidad != null ? String(it.cantidad) : '',
      precioUnitario: it.precioUnitario != null ? String(it.precioUnitario) : '',
      descuentoPct: '',
    })))
    setFormAbierto(true)
    // Limpia el state de navegación para que no se reabra al refrescar/volver
    navigate(location.pathname, { replace: true, state: null })
  }, [location.state, location.pathname, navigate])

  const setItem = (idx, campo, val) => {
    setItems((its) => its.map((it, i) => {
      if (i !== idx) return it
      const next = { ...it, [campo]: val }
      if (campo === 'productoId') {
        const prod = productos.find((p) => String(p.id) === String(val))
        if (prod && !it.precioUnitario) next.precioUnitario = String(prod.valorVenta || '')
        // Selecciona por defecto la primera variante (color) del producto
        next.varianteId = prod?.variantes?.[0] ? String(prod.variantes[0].id) : ''
      }
      return next
    }))
  }
  const addItem = () => setItems((its) => [...its, emptyItem()])
  const removeItem = (idx) => setItems((its) => (its.length === 1 ? its : its.filter((_, i) => i !== idx)))

  // Subtotal bruto y subtotal con descuentos por línea (modo "por producto")
  const clamp = (n) => Math.max(0, Math.min(100, Number(n) || 0))
  const subtotalBruto = items.reduce((s, it) => s + (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0), 0)
  const subtotalConLinea = items.reduce((s, it) => {
    const base = (Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0)
    const pct = descuentoTipo === 'producto' ? clamp(it.descuentoPct) : 0
    return s + base * (1 - pct / 100)
  }, 0)
  const descGlobalPct = descuentoTipo === 'global' ? clamp(descuentoGlobal) : 0
  const totalForm = Math.round(subtotalConLinea * (1 - descGlobalPct / 100))
  const descuentoValor = subtotalBruto - totalForm
  const anticipoUsado = aplicarAnticipo ? Math.min(saldoCliente, totalForm) : 0
  const saldoTrasAnticipo = Math.max(0, totalForm - anticipoUsado)
  // Lo que paga ahora: todo (contado) o lo indicado (crédito)
  const pagaAhora = ventaCredito ? Math.min(Number(pagoInicial) || 0, saldoTrasAnticipo) : saldoTrasAnticipo
  const quedaDebiendo = Math.max(0, saldoTrasAnticipo - pagaAhora)

  const handleSubmit = async (e) => {
    e.preventDefault()
    const itemsValidos = items.filter((it) => it.productoId && Number(it.cantidad) > 0)
    if (itemsValidos.length === 0) { notify.error('Agrega al menos un producto'); return }
    if (!clienteId) { notify.error('Selecciona un cliente para la venta'); return }
    const itemsPayload = itemsValidos.map((it) => ({
      productoId: Number(it.productoId),
      varianteId: it.varianteId ? Number(it.varianteId) : null,
      cantidad: Number(it.cantidad),
      precioUnitario: Number(it.precioUnitario) || 0,
      descuentoPct: descuentoTipo === 'producto' ? clamp(it.descuentoPct) : 0,
    }))

    if (editandoId) {
      // Edición: no toca abonos, solo cliente/productos/fecha/comentario/descuento
      const okConfirm = await confirmar(
        `Total actualizado: ${formatCOP(totalForm)}. Los abonos ya recibidos no se modifican.`,
        { titulo: `Editar venta ${ventas.find((v) => v.id === editandoId)?.codigo || ''}`, textoOk: 'Sí, guardar', textoCancelar: 'Revisar', peligro: false }
      )
      if (!okConfirm) return
      setGuardando(true)
      try {
        const venta = await updateVenta(editandoId, {
          clienteId: clienteId || null,
          comentario,
          fecha: fechaVenta,
          fechaVencimiento: fechaVencimiento || null,
          descuentoTipo: descuentoTipo === 'ninguno' ? undefined : descuentoTipo,
          descuentoPct: descuentoTipo === 'global' ? clamp(descuentoGlobal) : undefined,
          items: itemsPayload,
        })
        await recargarVentas()
        notify.ok('Venta actualizada')
        for (const aviso of venta?.avisos || []) notify.error(`⚠️ ${aviso}`)
        resetForm()
      } catch (err) {
        notify.error('Error al actualizar la venta: ' + err.message)
      } finally {
        setGuardando(false)
      }
      return
    }

    // Confirmación con el resumen de la venta antes de registrarla
    const metodoTxt = metodoPago === 'transferencia' ? 'transferencia (no entra a caja)' : 'efectivo (entra a caja)'
    const partes = [`Total: ${formatCOP(totalForm)}`]
    if (descuentoValor > 0) partes.push(`Descuento: −${formatCOP(descuentoValor)}`)
    if (pagaAhora > 0) partes.push(`Paga ahora: ${formatCOP(pagaAhora)} en ${metodoTxt}`)
    if (quedaDebiendo > 0) partes.push(`Queda debiendo: ${formatCOP(quedaDebiendo)}`)
    const okConfirm = await confirmar(partes.join('\n'), {
      titulo: pedidoOrigenId ? `Convertir pedido #${pedidoOrigenId} en venta` : '¿Registrar esta venta?',
      textoOk: 'Sí, registrar', textoCancelar: 'Revisar', peligro: false,
    })
    if (!okConfirm) return
    setGuardando(true)
    try {
      const payloadVenta = {
        clienteId: clienteId || null,
        comentario,
        fecha: fechaVenta,
        fechaVencimiento: (ventaCredito && quedaDebiendo > 0) ? (fechaVencimiento || null) : null,
        aplicarAnticipo,
        // Si es contado, no mandamos pagoInicial (el backend salda todo por defecto)
        pagoInicial: ventaCredito ? pagaAhora : undefined,
        metodoPago,
        descuentoTipo: descuentoTipo === 'ninguno' ? undefined : descuentoTipo,
        descuentoPct: descuentoTipo === 'global' ? clamp(descuentoGlobal) : undefined,
        items: itemsPayload,
      }
      // Si viene de un pedido, se convierte (marca el pedido como entregado y lo liga);
      // si no, es una venta normal. Ambos comparten el mismo payload.
      const venta = pedidoOrigenId
        ? await convertirPedido(pedidoOrigenId, payloadVenta)
        : await addVenta(payloadVenta)
      await recargarVentas()
      notify.ok(pedidoOrigenId ? 'Pedido convertido en venta' : 'Venta registrada')
      for (const aviso of venta?.avisos || []) notify.error(`⚠️ ${aviso}`)
      resetForm()
    } catch (err) {
      notify.error('Error al registrar la venta: ' + err.message)
    } finally {
      setGuardando(false)
    }
  }

  const handleAnular = async (v) => {
    const motivo = await confirmarAnulacion(`Se anulará la venta ${v.codigo || '#' + v.id}, se devolverá el stock y se revertirá el ingreso a caja.`)
    if (!motivo) return
    try {
      await deleteVenta(v.id, motivo)
      await recargarVentas()
      notify.ok('Venta anulada')
    } catch (err) {
      notify.error('Error: ' + err.message)
    }
  }

  // --- Abono / registro de pago ---
  const abrirPago = (v) => {
    setPagoVentaId(v.id)
    setPagoMonto(String(v.saldo || ''))
    setPagoFecha(hoy())
    setPagoComentario('')
    setPagoMetodo('efectivo')
  }
  const cerrarPago = () => { setPagoVentaId(null); setPagoMonto(''); setPagoComentario('') }
  const handleRegistrarPago = async (e) => {
    e.preventDefault()
    const monto = Number(pagoMonto) || 0
    if (monto <= 0) { notify.error('Indica un monto mayor a 0'); return }
    // Confirmación del abono (monto, método y saldo que quedaría)
    const metodoTxt = pagoMetodo === 'transferencia' ? 'transferencia (no entra a caja)' : 'efectivo (entra a caja)'
    const saldoRestante = Math.max(0, (ventaPago?.saldo || 0) - monto)
    const okConfirm = await confirmar(
      `Abono: ${formatCOP(monto)} en ${metodoTxt}\nSaldo restante: ${formatCOP(saldoRestante)}`,
      { titulo: `Registrar abono · ${ventaPago?.codigo || '#' + pagoVentaId}`, textoOk: 'Sí, registrar', textoCancelar: 'Revisar', peligro: false }
    )
    if (!okConfirm) return
    setGuardandoPago(true)
    try {
      await registrarPagoVenta(pagoVentaId, { monto, fecha: pagoFecha, comentario: pagoComentario, metodo: pagoMetodo })
      await recargarVentas()
      notify.ok('Abono registrado')
      cerrarPago()
    } catch (err) {
      notify.error('Error al registrar el abono: ' + err.message)
    } finally {
      setGuardandoPago(false)
    }
  }

  // --- Abono global (reparte un pago entre todas las facturas pendientes de un cliente) ---
  // Mismo orden que usa el backend: vencidas primero (la más atrasada), luego el resto por fecha.
  const facturasPendientesCliente = (cId) => {
    if (!cId) return []
    return ventas
      .filter((v) => String(v.clienteId) === String(cId) && v.saldo > 0.009)
      .sort((a, b) => {
        const aVenc = a.estadoPago === 'vencida'
        const bVenc = b.estadoPago === 'vencida'
        if (aVenc && !bVenc) return -1
        if (bVenc && !aVenc) return 1
        if (aVenc && bVenc) return (a.fechaVencimiento || '').localeCompare(b.fechaVencimiento || '')
        return (a.fecha || '').localeCompare(b.fecha || '')
      })
  }
  const agFacturas = facturasPendientesCliente(agClienteId)
  const agDeudaTotal = agFacturas.reduce((s, v) => s + v.saldo, 0)
  // Vista previa del reparto: misma lógica que el backend, para mostrarla antes de confirmar
  const agPreview = useMemo(() => {
    let restante = Number(agMonto) || 0
    const filas = []
    for (const v of agFacturas) {
      if (restante <= 0.009) break
      const aplicado = Math.min(restante, v.saldo)
      filas.push({ venta: v, aplicado, saldoDespues: Math.max(0, v.saldo - aplicado) })
      restante -= aplicado
    }
    return { filas, sobrante: Math.max(0, restante) }
  }, [agFacturas, agMonto])

  const abrirAbonoGlobal = () => {
    setAgClienteId(''); setAgMonto(''); setAgFecha(hoy()); setAgMetodo('efectivo'); setAgComentario('')
    setAbonoGlobalAbierto(true)
  }
  const cerrarAbonoGlobal = () => setAbonoGlobalAbierto(false)
  const handleAbonoGlobal = async (e) => {
    e.preventDefault()
    const monto = Number(agMonto) || 0
    if (!agClienteId) { notify.error('Selecciona un cliente'); return }
    if (monto <= 0) { notify.error('Indica un monto mayor a 0'); return }
    const clienteNombre = clientes.find((c) => String(c.id) === String(agClienteId))
    const nombreTxt = clienteNombre ? `${clienteNombre.nombre} ${clienteNombre.apellidos || ''}`.trim() : ''
    const metodoTxt = agMetodo === 'transferencia' ? 'transferencia (no entra a caja)' : 'efectivo (entra a caja)'
    const partes = [`Cliente: ${nombreTxt}`, `Monto: ${formatCOP(monto)} en ${metodoTxt}`, `Facturas afectadas: ${agPreview.filas.length}`]
    if (agPreview.sobrante > 0.009) partes.push(`Sobrante como saldo a favor: ${formatCOP(agPreview.sobrante)}`)
    const okConfirm = await confirmar(partes.join('\n'), {
      titulo: 'Registrar abono global', textoOk: 'Sí, registrar', textoCancelar: 'Revisar', peligro: false,
    })
    if (!okConfirm) return
    setGuardandoAg(true)
    try {
      await registrarAbonoGlobal(agClienteId, { monto, fecha: agFecha, metodo: agMetodo, comentario: agComentario })
      await recargarVentas()
      notify.ok('Abono global registrado')
      cerrarAbonoGlobal()
    } catch (err) {
      notify.error('Error al registrar el abono global: ' + err.message)
    } finally {
      setGuardandoAg(false)
    }
  }

  // --- PDF / WhatsApp / Imprimir ---
  const handlePdf = (v) => {
    try { generarPdfVenta({ empresa, venta: v, cliente: clienteDeVenta(v) }) }
    catch (err) { notify.error('No se pudo generar el PDF: ' + err.message) }
  }
  const handleImprimir = (v) => {
    try { imprimirVenta({ empresa, venta: v, cliente: clienteDeVenta(v) }) }
    catch (err) { notify.error('No se pudo imprimir: ' + err.message) }
  }
  const handleWhatsApp = async (v) => {
    const cliente = clienteDeVenta(v)
    const texto = mensajeVenta({ venta: v, empresa })
    try {
      const file = ventaPdfFile({ empresa, venta: v, cliente })
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `Factura ${v.codigo || v.id}`, text: texto })
        return
      }
    } catch (err) {
      if (err?.name === 'AbortError') return
    }
    try { generarPdfVenta({ empresa, venta: v, cliente }) } catch { /* ignore */ }
    notify.info(cliente?.telefono
      ? 'Se abrió WhatsApp con el resumen. Adjunta el PDF que se descargó.'
      : 'Este cliente no tiene teléfono; elige el contacto en WhatsApp. El PDF se descargó para adjuntarlo.')
    abrirWhatsApp({ telefono: cliente?.telefono, texto })
  }

  // --- Filtrado de la lista (periodo + estado + búsqueda por cliente) ---
  const ventasFiltradas = useMemo(() => {
    const enPeriodo = (v) => {
      const f = (v.fecha || v.creado || '').slice(0, 10)
      if (!f) return periodo === 'todo'
      if (periodo === 'mes') return f.slice(0, 7) === mes
      if (periodo === 'anio') return f.slice(0, 4) === anio
      if (periodo === 'rango') return (!desde || f >= desde) && (!hasta || f <= hasta)
      return true // 'todo'
    }
    const q = busqueda.trim().toLowerCase()
    return ventas.filter((v) => {
      if (!enPeriodo(v)) return false
      if (filtroEstado && v.estadoPago !== filtroEstado) return false
      if (q && !nombreClienteVenta(v).toLowerCase().includes(q) && !(v.codigo || '').toLowerCase().includes(q)) return false
      return true
    })
  }, [ventas, clientes, periodo, mes, anio, desde, hasta, filtroEstado, busqueda])

  const totales = useMemo(() => ventasFiltradas.reduce((acc, v) => ({
    cantidad: acc.cantidad + 1,
    total: acc.total + (v.total || 0),
    pagado: acc.pagado + (v.pagado || 0),
    saldo: acc.saldo + (v.saldo || 0),
  }), { cantidad: 0, total: 0, pagado: 0, saldo: 0 }), [ventasFiltradas])

  const cargando = cargandoVentas || cargandoClientes || cargandoProductos

  if (cargando) {
    return (
      <div>
        <PageHeader title="Ventas" section="COMERCIAL" description="Consulta facturas, registra ventas y controla los saldos de tus clientes." />
        <div className="banner">Cargando ventas...</div>
      </div>
    )
  }

  return (
    <div className="module-shell module-ventas">
      <PageHeader title="Ventas" section="COMERCIAL" description="Consulta facturas, registra ventas y controla los saldos de tus clientes." actions={puedeCrear && (
        <div className="form-actions">
          <button type="button" className="btn-primary" onClick={() => { resetForm(); setFormAbierto(true) }}>
            + Nueva venta
          </button>
          {puedeEditar && (
            <button type="button" className="btn-secondary" onClick={abrirAbonoGlobal}>
              <ActionIcon name="money" /> Abono global por cliente</button>
          )}
        </div>
      )} />



      {/* Barra de filtros */}
      <div className="card erp-filter-panel" style={{ marginBottom: 12 }}>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <label htmlFor="field-ventas-1">Periodo</label>
            <select id="field-ventas-1" value={periodo} onChange={(e) => setPeriodo(e.target.value)}>
              <option value="mes">Por mes</option>
              <option value="anio">Por año</option>
              <option value="rango">Rango personalizado</option>
              <option value="todo">Todas</option>
            </select>
          </div>
          {periodo === 'mes' && (
            <div><label htmlFor="field-ventas-2">Mes</label><input id="field-ventas-2" type="month" value={mes} onChange={(e) => setMes(e.target.value)} /></div>
          )}
          {periodo === 'anio' && (
            <div><label htmlFor="field-ventas-3">Año</label><input id="field-ventas-3" type="number" min="2000" max="2100" value={anio} onChange={(e) => setAnio(e.target.value)} style={{ width: 100 }} /></div>
          )}
          {periodo === 'rango' && (
            <>
              <div><label htmlFor="field-ventas-4">Desde</label><input id="field-ventas-4" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></div>
              <div><label htmlFor="field-ventas-5">Hasta</label><input id="field-ventas-5" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></div>
            </>
          )}
          <div>
            <label htmlFor="field-ventas-6">Estado</label>
            <select id="field-ventas-6" value={filtroEstado} onChange={(e) => setFiltroEstado(e.target.value)}>
              <option value="">Todas las facturas</option>
              <option value="pagado">Pagadas</option>
              <option value="pendiente">Pendientes de pago</option>
              <option value="parcial">Abono parcial</option>
              <option value="vencida">Vencidas</option>
            </select>
          </div>
          <div style={{ flex: 1, minWidth: 180 }}>
            <label htmlFor="field-ventas-7">Buscar cliente o código</label>
            <input id="field-ventas-7" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Ej: Juan / VTA-0007" />
          </div>
        </div>
      </div>

      {/* Resumen: cambia según periodo/estado/cliente/búsqueda aplicados */}
      {ventasFiltradas.length > 0 && (
        <div className="cards-grid" style={{ marginBottom: 12 }}>
          <div className="stat-card">
            <span className="stat-label">Ventas</span>
            <span className="stat-value">{totales.cantidad}</span>
          </div>
          <div className="stat-card highlight">
            <span className="stat-label">Total vendido</span>
            <span className="stat-value">{formatCOP(totales.total)}</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Recaudado</span>
            <span className="stat-value">{formatCOP(totales.pagado)}</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Por cobrar</span>
            <span className={`stat-value ${totales.saldo > 0 ? 'danger-text' : ''}`}>{formatCOP(totales.saldo)}</span>
          </div>
        </div>
      )}

      <div className="card">
        <h3>Ventas ({ventasFiltradas.length})</h3>
        {ventas.length === 0 && (
          <Vacio icono="🛒" titulo="Aún no hay ventas">
            Registra la primera con el botón "+ Nueva venta".
          </Vacio>
        )}
        {ventas.length > 0 && ventasFiltradas.length === 0 && (
          <p className="muted">No hay ventas que coincidan con los filtros.</p>
        )}
        {ventasFiltradas.length > 0 && (
          <div className="table-wrap">
            <ResponsiveTable className="table">
              <thead>
                <tr>
                  <th>Factura</th>
                  <th>Fecha</th>
                  <th>Cliente</th>
                  <th className="num">Total</th>
                  <th className="num">Pagado</th>
                  <th className="num">Saldo</th>
                  <th>Estado</th>
                  <th className="num">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {ventasFiltradas.map((v) => {
                  const est = ESTADO_PAGO[v.estadoPago] || ESTADO_PAGO.pendiente
                  return (
                  <tr key={v.id} className="chip-clicable" onClick={() => setDetalleId(v.id)}>
                    <td><strong>{v.codigo || '#' + v.id}</strong>{v.pedidoId ? <span className="muted small"> (ped. #{v.pedidoId})</span> : null}</td>
                    <td className="small">{formatFecha(v.fecha)}</td>
                    <td>{nombreClienteVenta(v) || <span className="muted">— sin cliente</span>}</td>
                    <td className="num">{formatCOP(v.total)}</td>
                    <td className="num">{formatCOP(v.pagado)}</td>
                    <td className="num">{v.saldo > 0 ? <span className="texto-salida">{formatCOP(v.saldo)}</span> : '—'}</td>
                    <td><span className={`chip ${est.chip}`}>{est.label}</span></td>
                    <td className="num">
                      <RowActions className="actions" style={{ justifyContent: 'flex-end' }} onClick={(e) => e.stopPropagation()}>
                        {puedeEditar && v.saldo > 0 && (
                          <button className="btn-primary btn-sm" onClick={() => abrirPago(v)}><ActionIcon name="money" /> Abonar</button>
                        )}
                        {puedeEditar && v.estadoPago !== 'pagado' && (
                          <button className="btn-secondary btn-sm" onClick={() => abrirEdicion(v)} title="Editar venta"><ActionIcon name="edit" /></button>
                        )}
                        <button className="btn-secondary btn-sm" onClick={() => handlePdf(v)} title="Descargar PDF"><ActionIcon name="pdf" /></button>
                        <button className="btn-secondary btn-sm" onClick={() => handleImprimir(v)} title="Imprimir"><ActionIcon name="print" /></button>
                        <button className="btn-secondary btn-sm" onClick={() => handleWhatsApp(v)} title="Enviar por WhatsApp"><ActionIcon name="message" /></button>
                        {puedeEliminar && v.estadoPago !== 'pagado' && (
                          <button className="btn-danger btn-sm" onClick={() => handleAnular(v)}>Anular</button>
                        )}
                      </RowActions>
                    </td>
                  </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3}><strong>Totales ({ventasFiltradas.length})</strong></td>
                  <td className="num"><strong>{formatCOP(totales.total)}</strong></td>
                  <td className="num"><strong>{formatCOP(totales.pagado)}</strong></td>
                  <td className="num"><strong>{totales.saldo > 0 ? formatCOP(totales.saldo) : '—'}</strong></td>
                  <td colSpan={2}></td>
                </tr>
              </tfoot>
            </ResponsiveTable>
          </div>
        )}
      </div>

      {/* Modal nueva venta */}
      {formAbierto && (
        <>
          <div className="overlay" onClick={() => { if (!guardando) resetForm() }} />
          <FormDialog className="modal-lg commerce-dialog" title={editandoId ? `Editar venta ${ventas.find((v) => v.id === editandoId)?.codigo || ''}` : pedidoOrigenId ? `Convertir pedido #${pedidoOrigenId} en venta` : 'Nueva venta'} onClose={resetForm} busy={guardando} onSubmit={handleSubmit}>
            <div className="module-dialog-body">

            <div className="row">
              <div style={{ flex: 2 }}>
                <label htmlFor="venta-cliente">Cliente *</label>
                <select id="venta-cliente" value={clienteId} onChange={(e) => { setClienteId(e.target.value); setAplicarAnticipo(false) }} required>
                  <option value="">— Selecciona un cliente —</option>
                  {clientes.filter((c) => c.tipo !== 'proveedor').map((c) => (
                    <option key={c.id} value={c.id}>{c.nombre} {c.apellidos}</option>
                  ))}
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label htmlFor="venta-fecha">Fecha de la venta</label>
                <input id="venta-fecha" type="date" value={fechaVenta} onChange={(e) => setFechaVenta(e.target.value)} />
              </div>
            </div>

            <label >Productos</label>
            <div className="table-wrap">
              <ResponsiveTable className="table compact">
                <thead>
                  <tr>
                    <th style={{ minWidth: 150 }}>Producto</th>
                    <th style={{ minWidth: 110 }}>Color</th>
                    <th className="num">Cantidad</th>
                    <th className="num">Precio unitario</th>
                    {descuentoTipo === 'producto' && <th className="num" style={{ minWidth: 80 }}>Desc. %</th>}
                    <th className="num">Subtotal</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, i) => {
                    const prod = productos.find((p) => String(p.id) === String(it.productoId))
                    const variantes = prod?.variantes || []
                    const variante = variantes.find((v) => String(v.id) === String(it.varianteId))
                    // Stock disponible: el de la variante elegida (o el total si no hay variante)
                    const stockDisp = variante ? variante.stock : (prod?.stock ?? 0)
                    const excede = prod && Number(it.cantidad) > stockDisp
                    return (
                      <tr key={i}>
                        <td>
                          <select  value={it.productoId} onChange={(e) => setItem(i, 'productoId', e.target.value)}>
                            <option value="">— Producto —</option>
                            {productos.map((p) => (
                              <option key={p.id} value={p.id}>{p.nombre}</option>
                            ))}
                          </select>
                        </td>
                        <td>
                          {variantes.length > 0 ? (
                            <select value={it.varianteId} onChange={(e) => setItem(i, 'varianteId', e.target.value)} disabled={!prod}>
                              {variantes.map((v) => (
                                <option key={v.id} value={v.id}>{v.colorNombre || 'Sin color'} ({v.stock})</option>
                              ))}
                            </select>
                          ) : <span className="muted small">—</span>}
                        </td>
                        <td className="num">
                          <input type="number" min="0" step="any" value={it.cantidad} onChange={(e) => setItem(i, 'cantidad', e.target.value)} placeholder="0" />
                          {excede && <span className="muted small texto-salida" style={{ display: 'block' }}>Stock: {stockDisp}</span>}
                        </td>
                        <td className="num">
                          <input type="number" min="0" step="any" value={it.precioUnitario} onChange={(e) => setItem(i, 'precioUnitario', e.target.value)} placeholder="0" />
                        </td>
                        {descuentoTipo === 'producto' && (
                          <td className="num">
                            <input type="number" min="0" max="100" step="any" value={it.descuentoPct} onChange={(e) => setItem(i, 'descuentoPct', e.target.value)} placeholder="0" />
                          </td>
                        )}
                        <td className="num">{formatCOP((Number(it.cantidad) || 0) * (Number(it.precioUnitario) || 0) * (1 - (descuentoTipo === 'producto' ? clamp(it.descuentoPct) : 0) / 100))}</td>
                        <td><button type="button" className="btn-icon danger" title="Quitar" aria-label="Quitar" onClick={() => removeItem(i)}>✕</button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </ResponsiveTable>
            </div>
            <button type="button" className="btn-secondary" onClick={addItem}>+ Agregar producto</button>

            {/* Descuento: ninguno / global / por producto (excluyentes) */}
            <div className="row" style={{ marginTop: 12, alignItems: 'flex-end' }}>
              <div style={{ flex: 1 }}>
                <label htmlFor="venta-descuento">Descuento</label>
                <select id="venta-descuento" value={descuentoTipo} onChange={(e) => setDescuentoTipo(e.target.value)}>
                  <option value="ninguno">Sin descuento</option>
                  <option value="global">% sobre toda la venta</option>
                  <option value="producto">% por producto</option>
                </select>
              </div>
              {descuentoTipo === 'global' && (
                <div style={{ flex: 1 }}>
                  <label htmlFor="field-ventas-9">% de descuento</label>
                  <input id="field-ventas-9" type="number" min="0" max="100" step="any" value={descuentoGlobal} onChange={(e) => setDescuentoGlobal(e.target.value)} placeholder="0" />
                </div>
              )}
              {descuentoTipo === 'producto' && (
                <div style={{ flex: 2 }}><span className="muted small">Escribe el % en la columna "Desc. %" de cada producto.</span></div>
              )}
            </div>

            {!editandoId && clienteSel && saldoCliente > 0 && (
              <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontWeight: 400 }}>
                <input type="checkbox" checked={aplicarAnticipo} onChange={(e) => setAplicarAnticipo(e.target.checked)} style={{ width: 'auto' }} />
                Aplicar saldo a favor de {clienteSel.nombre}: <strong>{formatCOP(saldoCliente)}</strong>
              </label>
            )}

            {!editandoId && (
              <label className="small" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontWeight: 400 }}>
                <input type="checkbox" checked={ventaCredito} onChange={(e) => { setVentaCredito(e.target.checked); setPagoInicial('') }} style={{ width: 'auto' }} />
                Venta a crédito (el cliente paga después o abona una parte)
              </label>
            )}
            {!editandoId && ventaCredito && (
              <div className="row" style={{ marginTop: 8, alignItems: 'flex-end' }}>
                <div style={{ flex: 1, maxWidth: 220 }}>
                  <label htmlFor="field-ventas-10">¿Cuánto paga ahora? (0 si queda debiendo todo)</label>
                  <input id="field-ventas-10"
                    type="number" min="0" step="any" placeholder="0"
                    value={pagoInicial}
                    max={saldoTrasAnticipo}
                    onChange={(e) => setPagoInicial(e.target.value)}
                  />
                </div>
                {quedaDebiendo > 0 && (
                  <div style={{ flex: 1, maxWidth: 220 }}>
                    <label htmlFor="field-ventas-11">Fecha límite de pago (opcional)</label>
                    <input id="field-ventas-11" type="date" value={fechaVencimiento} onChange={(e) => setFechaVencimiento(e.target.value)} />
                  </div>
                )}
              </div>
            )}
            {editandoId && (totalForm - (ventaEditando?.pagado || 0)) > 0.009 && (
              <div style={{ marginTop: 12, maxWidth: 220 }}>
                <label htmlFor="field-ventas-12">Fecha límite de pago (opcional)</label>
                <input id="field-ventas-12" type="date" value={fechaVencimiento} onChange={(e) => setFechaVencimiento(e.target.value)} />
              </div>
            )}

            {/* Método de pago de lo que se cobra ahora */}
            {!editandoId && pagaAhora > 0 && (
              <div style={{ marginTop: 10 }}>
                <label htmlFor="field-ventas-13">Método de pago (de lo que se paga ahora)</label>
                <select id="field-ventas-13" value={metodoPago} onChange={(e) => setMetodoPago(e.target.value)} style={{ maxWidth: 260 }}>
                  <option value="efectivo">Efectivo (entra a caja)</option>
                  <option value="transferencia">Transferencia bancaria (no entra a caja)</option>
                </select>
              </div>
            )}

            <div className="totals-row" style={{ marginTop: 12, flexDirection: 'column', gap: 4 }}>
              {descuentoValor > 0 && <span className="muted">Subtotal: {formatCOP(subtotalBruto)}</span>}
              {descuentoValor > 0 && <span className="muted">Descuento{descGlobalPct > 0 ? ` (${descGlobalPct}%)` : ' por producto'}: −{formatCOP(descuentoValor)}</span>}
              <span>Total: <strong>{formatCOP(totalForm)}</strong></span>
              {editandoId ? (
                <>
                  <span className="muted">Ya pagado: {formatCOP(ventaEditando?.pagado || 0)}</span>
                  {totalForm - (ventaEditando?.pagado || 0) > 0 && (
                    <span className="texto-salida">Saldo pendiente tras el cambio: <strong>{formatCOP(Math.max(0, totalForm - (ventaEditando?.pagado || 0)))}</strong></span>
                  )}
                </>
              ) : (
                <>
                  {anticipoUsado > 0 && <span className="muted">Anticipo aplicado: −{formatCOP(anticipoUsado)}</span>}
                  <span>Paga ahora: <strong>{formatCOP(pagaAhora)}</strong></span>
                  {quedaDebiendo > 0 && <span className="texto-salida">Queda debiendo: <strong>{formatCOP(quedaDebiendo)}</strong></span>}
                </>
              )}
            </div>

            <label htmlFor="venta-comentario" style={{ marginTop: 10 }}>Comentario (opcional)</label>
            <input id="venta-comentario" value={comentario} onChange={(e) => setComentario(e.target.value)} placeholder="Ej: venta de contado" />

            </div>
            <div className="module-dialog-footer"><div className="module-dialog-total"><span>Total de la venta</span><strong>{formatCOP(totalForm)}</strong>{!editandoId && <span>Pago ahora: {formatCOP(pagaAhora)}</span>}</div>
            <div className="form-actions">
              <button type="submit" className="btn-primary" disabled={guardando}>
                {guardando ? 'Guardando…' : editandoId ? 'Guardar cambios' : 'Registrar venta'}
              </button>
              <button type="button" className="btn-secondary" disabled={guardando} onClick={resetForm}>Cancelar</button>
            </div>
          </div>
          </FormDialog>
        </>
      )}

      {/* Modal detalle venta */}
      {ventaDetalle && (
        <>
          <div className="overlay" onClick={() => setDetalleId(null)} />
          <div className="modal">
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {ventaDetalle.codigo || 'Venta #' + ventaDetalle.id}
              {(() => { const e = ESTADO_PAGO[ventaDetalle.estadoPago] || ESTADO_PAGO.pendiente; return <span className={`chip ${e.chip}`}>{e.label}</span> })()}
            </h3>
            <p className="muted small" style={{ marginTop: 0 }}>
              {nombreClienteVenta(ventaDetalle) || 'Sin cliente'} · {formatFecha(ventaDetalle.fecha)}
              {ventaDetalle.pedidoId && <> · Pedido #{ventaDetalle.pedidoId}</>}
              {ventaDetalle.saldo > 0 && ventaDetalle.fechaVencimiento && <> · Vence: {formatFecha(ventaDetalle.fechaVencimiento)}</>}
              {ventaDetalle.comentario && <> · 💬 {ventaDetalle.comentario}</>}
            </p>
            <div className="table-wrap">
              <ResponsiveTable className="table compact">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th className="num">Cantidad</th>
                    <th className="num">Precio</th>
                    <th className="num">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {ventaDetalle.items.map((it) => (
                    <tr key={it.id}>
                      <td>{it.productoNombre}{it.colorNombre ? <span className="chip" style={{ marginLeft: 6 }}>{it.colorNombre}</span> : null}</td>
                      <td className="num">{it.cantidad}</td>
                      <td className="num">{formatCOP(it.precioUnitario)}</td>
                      <td className="num">{formatCOP(it.subtotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </ResponsiveTable>
            </div>
            <div className="totals-row" style={{ marginTop: 12, flexDirection: 'column', gap: 4 }}>
              <span>Total: <strong>{formatCOP(ventaDetalle.total)}</strong></span>
              {ventaDetalle.anticipoAplicado > 0 && <span className="muted">Anticipo aplicado: −{formatCOP(ventaDetalle.anticipoAplicado)}</span>}
              <span>Pagado: <strong>{formatCOP(ventaDetalle.pagado)}</strong></span>
              {ventaDetalle.saldo > 0 && <span className="texto-salida">Saldo pendiente: <strong>{formatCOP(ventaDetalle.saldo)}</strong></span>}
            </div>

            {/* Historial de abonos */}
            {ventaDetalle.pagos && ventaDetalle.pagos.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <strong className="small">Abonos registrados</strong>
                <div className="table-wrap" style={{ marginTop: 4 }}>
                  <ResponsiveTable className="table compact">
                    <thead>
                      <tr><th>Fecha</th><th>Comentario</th><th>Método</th><th className="num">Monto</th></tr>
                    </thead>
                    <tbody>
                      {ventaDetalle.pagos.map((p) => (
                        <tr key={p.id}>
                          <td className="small">{formatFecha(p.fecha)}</td>
                          <td>{p.comentario || '—'}</td>
                          <td>{p.metodo === 'transferencia' ? 'Transferencia' : 'Efectivo'}</td>
                          <td className="num">{formatCOP(p.monto)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </ResponsiveTable>
                </div>
              </div>
            )}

            <div className="form-actions" style={{ flexWrap: 'wrap' }}>
              {puedeEditar && ventaDetalle.saldo > 0 && (
                <button className="btn-primary" onClick={() => { abrirPago(ventaDetalle); setDetalleId(null) }}><ActionIcon name="money" /> Registrar abono</button>
              )}
              <button className="btn-secondary" onClick={() => handlePdf(ventaDetalle)}><ActionIcon name="pdf" /> PDF</button>
              <button className="btn-secondary" onClick={() => handleImprimir(ventaDetalle)}><ActionIcon name="print" /> Imprimir</button>
              <button className="btn-secondary" onClick={() => handleWhatsApp(ventaDetalle)}><ActionIcon name="message" /> WhatsApp</button>
              <button className="btn-secondary" onClick={() => setDetalleId(null)}>Cerrar</button>
            </div>
          </div>
        </>
      )}

      {/* Modal registrar abono */}
      {ventaPago && (
        <>
          <div className="overlay" onClick={cerrarPago} />
          <form className="modal" onSubmit={handleRegistrarPago}>
            <h3>Registrar abono · {ventaPago.codigo || '#' + ventaPago.id}</h3>
            <p className="muted small" style={{ marginTop: 0 }}>
              {nombreClienteVenta(ventaPago) || 'Sin cliente'} · Saldo pendiente: <strong>{formatCOP(ventaPago.saldo)}</strong>
            </p>
            <div className="row">
              <div style={{ flex: 1 }}>
                <label htmlFor="field-ventas-16">Monto recibido</label>
                <input id="field-ventas-16" type="number" min="0" step="any" max={ventaPago.saldo} value={pagoMonto} onChange={(e) => setPagoMonto(e.target.value)} placeholder="0" autoFocus />
              </div>
              <div style={{ flex: 1 }}>
                <label htmlFor="field-ventas-17">Fecha</label>
                <input id="field-ventas-17" type="date" value={pagoFecha} onChange={(e) => setPagoFecha(e.target.value)} />
              </div>
            </div>
            <label htmlFor="field-ventas-14" style={{ marginTop: 10 }}>Método de pago</label>
            <select id="field-ventas-14" value={pagoMetodo} onChange={(e) => setPagoMetodo(e.target.value)}>
              <option value="efectivo">Efectivo (entra a caja)</option>
              <option value="transferencia">Transferencia bancaria (no entra a caja)</option>
            </select>
            <label htmlFor="field-ventas-15" style={{ marginTop: 10 }}>Comentario (opcional)</label>
            <input id="field-ventas-15" value={pagoComentario} onChange={(e) => setPagoComentario(e.target.value)} placeholder="Ej: abono en efectivo" />
            <div className="form-actions">
              <button type="submit" className="btn-primary" disabled={guardandoPago}>
                {guardandoPago ? 'Guardando…' : 'Registrar abono'}
              </button>
              <button type="button" className="btn-secondary" onClick={cerrarPago}>Cancelar</button>
            </div>
          </form>
        </>
      )}

      {/* Modal abono global por cliente */}
      {abonoGlobalAbierto && (
        <>
          <div className="overlay" onClick={cerrarAbonoGlobal} />
          <form className="modal" onSubmit={handleAbonoGlobal}>
            <h3>Abono global por cliente</h3>
            <p className="muted small" style={{ marginTop: 0 }}>
              Reparte un solo pago entre todas las facturas pendientes del cliente. Se cubren primero
              las vencidas (la más atrasada primero) y luego las demás por fecha.
            </p>
            <label htmlFor="field-ventas-18">Cliente *</label>
            <select id="field-ventas-18" value={agClienteId} onChange={(e) => setAgClienteId(e.target.value)} required autoFocus>
              <option value="">— Selecciona un cliente —</option>
              {clientes.filter((c) => c.tipo !== 'proveedor').map((c) => (
                <option key={c.id} value={c.id}>{c.nombre} {c.apellidos}</option>
              ))}
            </select>

            {agClienteId && agFacturas.length === 0 && (
              <p className="muted" style={{ marginTop: 10 }}>Este cliente no tiene facturas pendientes.</p>
            )}

            {agFacturas.length > 0 && (
              <>
                <div className="table-wrap" style={{ marginTop: 10 }}>
                  <ResponsiveTable className="table compact">
                    <thead>
                      <tr><th>Factura</th><th>Fecha</th><th>Estado</th><th className="num">Saldo</th></tr>
                    </thead>
                    <tbody>
                      {agFacturas.map((v) => (
                        <tr key={v.id}>
                          <td>{v.codigo || '#' + v.id}</td>
                          <td className="small">{formatFecha(v.fecha)}</td>
                          <td><span className={`chip ${(ESTADO_PAGO[v.estadoPago] || ESTADO_PAGO.pendiente).chip}`}>{(ESTADO_PAGO[v.estadoPago] || ESTADO_PAGO.pendiente).label}</span></td>
                          <td className="num">{formatCOP(v.saldo)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr><td colSpan={3}><strong>Total pendiente</strong></td><td className="num"><strong>{formatCOP(agDeudaTotal)}</strong></td></tr>
                    </tfoot>
                  </ResponsiveTable>
                </div>

                <div className="row" style={{ marginTop: 10 }}>
                  <div style={{ flex: 1 }}>
                    <label htmlFor="field-ventas-19">Monto recibido</label>
                    <input id="field-ventas-19" type="number" min="0" step="any" value={agMonto} onChange={(e) => setAgMonto(e.target.value)} placeholder="0" />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label htmlFor="field-ventas-20">Fecha</label>
                    <input id="field-ventas-20" type="date" value={agFecha} onChange={(e) => setAgFecha(e.target.value)} />
                  </div>
                </div>
                <label style={{ marginTop: 10 }}>Método de pago</label>
                <select value={agMetodo} onChange={(e) => setAgMetodo(e.target.value)}>
                  <option value="efectivo">Efectivo (entra a caja)</option>
                  <option value="transferencia">Transferencia bancaria (no entra a caja)</option>
                </select>
                <label style={{ marginTop: 10 }}>Comentario (opcional)</label>
                <input value={agComentario} onChange={(e) => setAgComentario(e.target.value)} placeholder="Ej: abono global efectivo" />

                {Number(agMonto) > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <strong className="small">Cómo se repartirá</strong>
                    <div className="table-wrap" style={{ marginTop: 4 }}>
                      <ResponsiveTable className="table compact">
                        <thead>
                          <tr><th>Factura</th><th className="num">Se aplica</th><th className="num">Saldo después</th></tr>
                        </thead>
                        <tbody>
                          {agPreview.filas.map(({ venta, aplicado, saldoDespues }) => (
                            <tr key={venta.id}>
                              <td>{venta.codigo || '#' + venta.id}</td>
                              <td className="num">{formatCOP(aplicado)}</td>
                              <td className="num">{saldoDespues > 0 ? formatCOP(saldoDespues) : <span className="chip ok">Pagada</span>}</td>
                            </tr>
                          ))}
                        </tbody>
                      </ResponsiveTable>
                    </div>
                    {agPreview.sobrante > 0.009 && (
                      <p className="muted small" style={{ marginTop: 6 }}>
                        Sobrante de {formatCOP(agPreview.sobrante)}: quedará como saldo a favor del cliente.
                      </p>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="form-actions">
              <button type="submit" className="btn-primary" disabled={guardandoAg || agFacturas.length === 0}>
                {guardandoAg ? 'Guardando…' : 'Registrar abono global'}
              </button>
              <button type="button" className="btn-secondary" onClick={cerrarAbonoGlobal}>Cancelar</button>
            </div>
          </form>
        </>
      )}
    </div>
  )
}
