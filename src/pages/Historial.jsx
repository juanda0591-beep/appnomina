import { PageHeader, ResponsiveTable, RowActions, ActionIcon } from '../components/erpUI.jsx'
import { useState } from "react"
import { useLocalData } from "../hooks/useLocalData.js"
import { useData } from "../context/DataContext.jsx"
import { useAuth } from "../context/AuthContext.jsx"
import { formatCOP, formatFecha } from "../utils/format.js"
import { generarPdfNomina } from "../utils/pdf.js"
import { notify, confirmarAnulacion } from "../utils/notify.js"
import Vacio from "../components/Vacio.jsx"

export default function Historial() {
  // Cargar datos con useLocalData
  const { data: nominas = [], cargando: cargandoNominas, error: errorNominas, recargar: recargarNominas } = useLocalData("/nominas")
  const { data: empleados = [], cargando: cargandoEmpleados, error: errorEmpleados } = useLocalData("/empleados")
  const { data: prestamos = [], cargando: cargandoPrestamos, error: errorPrestamos, recargar: recargarPrestamos } = useLocalData("/prestamos")

  // Funciones de mutación y datos globales del context
  const { empresa, deleteNomina } = useData()

  const { puede } = useAuth()
  const puedeEliminar = puede("historial", "eliminar")
  const puedeExportar = puede("historial", "exportar")

  // Función para obtener empleado por id
  const getEmpleado = (id) => empleados.find(e => String(e.id) === String(id))

  // Saldo actual (de hoy) de los préstamos pendientes de un empleado
  const saldoActualEmpleado = (empleadoId) =>
    (prestamos || [])
      .filter((p) => String(p.empleado_id) === String(empleadoId) && p.saldo > 0)
      .reduce((s, p) => s + p.saldo, 0)

  // =========================
  // ESTADOS FILTROS
  // =========================
  const [buscar, setBuscar] = useState("")
  const [fechaInicio, setFechaInicio] = useState("")
  const [fechaFin, setFechaFin] = useState("")
  const [pagina, setPagina] = useState(1)

  const porPagina = 8

  // =========================
  // FILTRADO PRINCIPAL
  // =========================
  const filtrado = (nominas || [])
    .filter((n) => {
      const emp = getEmpleado(n.empleadoId)

      const matchTexto =
        !buscar.trim() ||
        emp?.nombre?.toLowerCase().includes(buscar.toLowerCase()) ||
        emp?.cedula?.includes(buscar) ||
        emp?.cargo?.toLowerCase().includes(buscar.toLowerCase())

      const fecha = n.fecha?.slice(0, 10) || ''
      const desde = fechaInicio ? fecha >= fechaInicio : true
      const hasta = fechaFin ? fecha <= fechaFin : true

      return matchTexto && desde && hasta
    })
    .sort((a, b) => new Date(b.fecha) - new Date(a.fecha))

  // =========================
  // PAGINACIÓN
  // =========================
  const totalPaginas = Math.max(1, Math.ceil(filtrado.length / porPagina))
  const paginaActual = Math.min(pagina, totalPaginas)

  const datosPagina = filtrado.slice(
    (paginaActual - 1) * porPagina,
    paginaActual * porPagina
  )

  // =========================
  // PDF INDIVIDUAL
  // =========================
  const reimprimir = (n) => {
    const empleado = getEmpleado(n.empleadoId)
    generarPdfNomina({ ...n, empleado, empresa })
  }

  // =========================
  // WHATSAPP
  // =========================
  const enviarWhatsApp = (n) => {
    const emp = getEmpleado(n.empleadoId)

    const mensaje =
      `*COMPROBANTE DE PAGO*\n\n` +
      `Empleado: ${emp?.nombre}\n` +
      `Documento: ${emp?.cedula || ''}\n` +
      `Cargo: ${emp?.cargo}\n\n` +
      `Fecha: ${formatFecha(n.fecha)}\n` +
      `Total: ${formatCOP(n.total)}\n\n` +
      `Gracias por tu trabajo.`

    const telefono = emp?.telefono || ""

    if (!telefono) {
      notify.error("El empleado no tiene número de WhatsApp")
      return
    }

    window.open(
      `https://wa.me/${telefono}?text=${encodeURIComponent(mensaje)}`,
      "_blank"
    )
  }

  // =========================
  // EXPORTAR CSV (EXCEL)
  // =========================
  const exportarExcel = () => {
    let csv =
      "Comprobante,Fecha,Empleado,Documento,Cargo,Subtotal,Descuentos,Total\n"

    filtrado.forEach((n) => {
      const emp = getEmpleado(n.empleadoId)

      csv += [n.id, n.fecha, emp?.nombre, emp?.cedula, emp?.cargo, n.subtotal, n.totalDescuentos, n.total]
        .map((valor) => {
          const texto = String(valor ?? '')
          const seguro = /^[=+@\-\t\r]/.test(texto) ? `'${texto}` : texto
          return `"${seguro.replaceAll('"', '""')}"`
        }).join(',') + '\n'
    })

    const blob = new Blob([csv], { type: "text/csv" })
    const url = URL.createObjectURL(blob)

    const a = document.createElement("a")
    a.href = url
    a.download = "historial_nomina.csv"
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  // =========================
  // LIMPIAR FILTROS
  // =========================
  const limpiar = () => {
    setBuscar("")
    setFechaInicio("")
    setFechaFin("")
    setPagina(1)
  }

  if (cargandoNominas || cargandoEmpleados || cargandoPrestamos) {
    return <div className="banner">Cargando historial de pagos...</div>
  }
  if (errorNominas || errorEmpleados || errorPrestamos) {
    return <div className="banner error">{errorNominas || errorEmpleados || errorPrestamos}</div>
  }

  return (
    <div className="module-shell module-historial">
      <PageHeader title="Historial de nómina" section="NÓMINA Y EQUIPO" description="Consulta pagos anteriores, revisa su detalle y descarga los comprobantes." />

      {/* ================= FILTROS ================= */}
      <div className="card">
        <label htmlFor="historial-buscar">Buscar</label>
        <input
          id="historial-buscar"
          type="text"
          placeholder="Buscar empleado, documento o cargo"
          value={buscar}
          onChange={(e) => { setBuscar(e.target.value); setPagina(1) }}
        />

        <div className="row" style={{ marginTop: 10 }}>
          <div style={{ flex: 1 }}>
            <label htmlFor="historial-desde">Desde</label>
            <input
              id="historial-desde"
              type="date"
              value={fechaInicio}
              max={fechaFin || undefined}
              onChange={(e) => { setFechaInicio(e.target.value); setPagina(1) }}
            />
          </div>
          <div style={{ flex: 1 }}>
            <label htmlFor="historial-hasta">Hasta</label>
            <input
              id="historial-hasta"
              type="date"
              value={fechaFin}
              min={fechaInicio || undefined}
              onChange={(e) => { setFechaFin(e.target.value); setPagina(1) }}
            />
          </div>
          <button className="btn-secondary" onClick={limpiar}>Limpiar</button>
        </div>

        {puedeExportar && (
          <RowActions className="actions" style={{ marginTop: 10 }}>
            <button className="btn-secondary" onClick={exportarExcel}><ActionIcon name="chart" /> Excel</button>
          </RowActions>
        )}
      </div>

      {/* ================= RESUMEN ================= */}
      <div className="cards-grid">
        <div className="stat-card">
          <span className="stat-label">Total registros</span>
          <span className="stat-value">{filtrado.length}</span>
        </div>
        <div className="stat-card highlight">
          <span className="stat-label">Total pagado</span>
          <span className="stat-value">{formatCOP(filtrado.reduce((a, b) => a + b.total, 0))}</span>
        </div>
      </div>

      {filtrado.length === 0 && (
        <Vacio icono="📚" titulo="Sin pagos registrados">
          Ajusta la búsqueda o el rango de fechas, o registra un pago desde Pago de Nómina.
        </Vacio>
      )}

      {/* ================= LISTA ================= */}
      {datosPagina.map((n) => {
        const emp = getEmpleado(n.empleadoId)

        return (
          <div className="card" key={n.id}>
            {/* HEADER */}
            <div className="list-item">
              <div>
                <strong>{emp?.nombre || "Empleado eliminado"}</strong>

                <div className="muted small">
                  CC: {emp?.cedula} | {emp?.cargo}
                </div>

                <div className="muted small">
                  📅 {formatFecha(n.fecha)} | 🧾 {n.id}
                </div>
              </div>

              <RowActions className="actions" primaryCount={2}>
                <span className="total-badge">
                  {formatCOP(n.total)}
                </span>

                <button className="btn-secondary btn-sm" onClick={() => reimprimir(n)}><ActionIcon name="pdf" /> PDF</button>
                <button className="btn-secondary btn-sm" onClick={() => enviarWhatsApp(n)}><ActionIcon name="message" /> WhatsApp</button>

                {puedeEliminar && (
                  <button
                    className="btn-danger btn-sm"
                    onClick={async () => {
                      const motivo = await confirmarAnulacion('Se anulará el pago y se devolverán los descuentos a los préstamos.')
                      if (!motivo) return
                      try {
                        await deleteNomina(n.id, motivo)
                        await Promise.all([recargarNominas(), recargarPrestamos()])
                      }
                      catch (e) { notify.error(e.message) }
                    }}
                  >
                    <ActionIcon name="delete" /> Eliminar</button>
                )}
              </RowActions>
            </div>

            {/* TABLA DETALLE */}
            <div className="table-wrap">
              <ResponsiveTable className="table compact">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th>Proceso</th>
                    <th>Cant</th>
                    <th>Pago</th>
                    <th>Subtotal</th>
                  </tr>
                </thead>

                <tbody>
                  {n.items.map((it, i) => (
                    <tr key={i}>
                      <td>{it.productoNombre}</td>
                      <td>{it.procesoNombre}</td>
                      <td>{it.cantidad}</td>
                      <td>{formatCOP(it.pago)}</td>
                      <td>{formatCOP(it.subtotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </ResponsiveTable>
            </div>

            {/* DESGLOSE */}
            <div className="muted small" style={{ marginTop: 10 }}>
              Subtotal: {formatCOP(n.subtotal)} <br />
              {n.extra > 0 && <>{n.extraDetalle || "Extra"}: +{formatCOP(n.extra)} <br /></>}
              {n.descuentoTrabajo > 0 && <>{n.descuentoTrabajoDetalle || "Descuento por trabajo"}: -{formatCOP(n.descuentoTrabajo)} <br /></>}
              {n.descuentos?.length > 0 ? (
                n.descuentos.map((d, i) => (
                  <span key={i}>
                    {d.descripcion || "Préstamo"}: -{formatCOP(d.monto)} <br />
                  </span>
                ))
              ) : (
                <>Descuentos: -{formatCOP(n.totalDescuentos || 0)} <br /></>
              )}
              <strong>Total: {formatCOP(n.total)}</strong>
              {emp && (
                <div style={{ marginTop: 6 }}>
                  💳 Saldo de préstamos (hoy):{" "}
                  <strong>{formatCOP(saldoActualEmpleado(n.empleadoId))}</strong>
                </div>
              )}
            </div>
          </div>
        )
      })}

      {/* ================= PAGINACIÓN ================= */}
      {filtrado.length > 0 && (
        <div className="card actions">
          <button
            className="btn-secondary btn-sm"
            disabled={paginaActual === 1}
            onClick={() => setPagina(paginaActual - 1)}
          >
            ⬅ Anterior
          </button>

          <span className="muted small">
            Página {paginaActual} de {totalPaginas}
          </span>

          <button
            className="btn-secondary btn-sm"
            disabled={paginaActual === totalPaginas}
            onClick={() => setPagina(paginaActual + 1)}
          >
            Siguiente ➡
          </button>
        </div>
      )}
    </div>
  )
}
