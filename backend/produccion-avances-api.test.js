import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { servidorPrueba } from '../tests/portal-helper.mjs'

async function fixture(t) {
  const env = await servidorPrueba(t)
  const a = (p, m = 'GET', b, h = env.admin) => env.request(p, m, b, h)
  const ok = async (p, m, b, h) => { const r = await a(p, m, b, h); assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.data)}`); return r.data }
  const empleado = await ok('/empleados', 'POST', { nombre: 'Operario lotes' })
  const mat = await ok('/materiales', 'POST', { nombre: 'Tablero MDF', unidad: 'lámina', stockInicial: 100, costoUnitario: 10 })
  const producto = await ok('/productos', 'POST', { nombre: 'Armario parcial', procesos: [{ nombre: 'Corte', pago: 10, materiales: [{ materialId: mat.id, cantidad: 1 }] }, { nombre: 'Armado', pago: 20 }] })
  const orden = await ok('/ordenes-produccion', 'POST', { productoId: producto.id, cantidad: 10 })
  const asignar = (paso, cantidad) => ok('/tareas-produccion', 'POST', { productoId: producto.id, empleadoId: empleado.id, procesoId: orden.procesosPlan[paso].id, ordenProduccionId: orden.id, cantidad })
  const enviar = (p, b, h) => ok(p, 'POST', { ...b, solicitudId: b.solicitudId || randomUUID() }, h)
  const control = () => ok(`/ordenes-produccion/${orden.id}/control`)
  const stock = async () => (await ok('/productos')).find((p) => p.id === producto.id).stock
  return { ...env, a, ok, enviar, empleado, mat, producto, orden, asignar, control, stock }
}

test('Lotes parciales: entrega, consumo real, devolución, recepciones y cierre sin duplicación', { timeout: 60000 }, async (t) => {
  const f = await fixture(t), { ok, a, enviar, asignar, mat, orden, control, stock } = f
  const corte = await asignar(0, 10)
  assert.equal(corte.seguimientoVersion, 2)
  assert.equal(corte.cantidad, 0)
  assert.equal((await ok('/materiales'))[0].stock, 100, 'Asignar no consume ni traslada material')
  const entrega = { tipo: 'entrega', materialId: mat.id, cantidad: 10, motivo: 'Entrega almacén a corte', solicitudId: randomUUID() }
  await enviar(`/tareas-produccion/${corte.id}/materiales`, entrega)
  await enviar(`/tareas-produccion/${corte.id}/materiales`, entrega)
  assert.equal((await ok('/materiales'))[0].stock, 90)
  const avance = { buenas: 4, rechazadas: 1, motivo: 'Primera tanda, una unidad rechazada', consumos: [{ materialId: mat.id, cantidad: 4.5 }], solicitudId: randomUUID() }
  await enviar(`/tareas-produccion/${corte.id}/avances`, avance)
  await enviar(`/tareas-produccion/${corte.id}/avances`, avance)
  let c = await control(), actual = c.tareas.find((x) => x.id === corte.id)
  assert.equal(actual.cantidad, 4)
  assert.equal(actual.cantidadRechazada, 1)
  assert.equal(actual.materialesTaller[0].saldoTaller, 5.5)
  assert.equal(actual.materialesConsumidos[0].cantidad, 4.5)
  assert.equal(actual.materialesConsumidos[0].costoUnitario, 10)
  assert.equal(c.costoReal.materiales, 45)
  assert.equal(c.pasos[1].disponibleRecibir, 4)
  const armado = await asignar(1, 4)
  await enviar(`/tareas-produccion/${armado.id}/avances`, { buenas: 4, rechazadas: 0, motivo: 'Armado primera tanda' })
  const recepcion = { cantidad: 3, motivo: 'Ingreso parcial a inventario', solicitudId: randomUUID() }
  await enviar(`/ordenes-produccion/${orden.id}/recepciones`, recepcion)
  await enviar(`/ordenes-produccion/${orden.id}/recepciones`, recepcion)
  assert.equal(await stock(), 3)
  assert.equal((await control()).estado, 'en_progreso')
  assert.equal((await control()).pendienteRecibir, 1)
  assert.equal((await ok('/produccion/dashboard')).unidadesMes, 3, 'El panel incluye recepciones aunque la orden siga abierta')
  assert.equal((await ok(`/ordenes-produccion/${orden.id}/unidades`)).unidades.length, 3)
  await enviar(`/tareas-produccion/${corte.id}/avances`, { buenas: 5, rechazadas: 0, motivo: 'Última tanda de corte' })
  await enviar(`/tareas-produccion/${corte.id}/materiales`, { tipo: 'devolucion', materialId: mat.id, cantidad: 0.5, motivo: 'Sobrante devuelto al almacén' })
  assert.equal((await ok('/materiales'))[0].stock, 90.5)
  await enviar(`/tareas-produccion/${armado.id}/recibir`, { cantidad: 5, motivo: 'Recibo segunda tanda de corte' })
  await enviar(`/tareas-produccion/${armado.id}/avances`, { buenas: 5, rechazadas: 0, motivo: 'Segunda tanda de armado' })
  assert.equal((await a(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})).status, 409, 'El cierre exige recepción de todas las buenas')
  await enviar(`/ordenes-produccion/${orden.id}/recepciones`, { cantidad: 6, motivo: 'Ingreso saldo terminado' })
  await ok(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})
  await ok(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})
  c = await control()
  assert.equal(c.estado, 'terminada')
  assert.equal(c.stockAbastecido, 9)
  assert.equal(await stock(), 9)
  assert.equal(c.costoReal.materiales, 95)
  assert.equal(c.tareas.find((x) => x.id === corte.id).materialesTaller[0].saldoTaller, 0)
  assert.equal((await ok(`/ordenes-produccion/${orden.id}/unidades`)).unidades.length, 9)
  const audit = await ok('/auditoria?entidad=produccion_avances')
  assert.equal(audit.total, 4)
  assert.equal((await ok('/nominas')).length, 0)
  assert.equal((await ok('/tareas')).length, 0)
})

test('Validaciones: límites, permisos, errores atómicos y materiales insuficientes', { timeout: 60000 }, async (t) => {
  const { a, ok, enviar, asignar, mat, orden, producto, empleado, stock } = await fixture(t)
  const corte = await asignar(0, 10)
  await ok('/usuarios', 'POST', { username: 'operario', password: 'Operario123', permisos: { 'gestion-produccion': { ver: true, crear: true, editar: true } } })
  const login = await ok('/login', 'POST', { username: 'operario', password: 'Operario123' })
  const h = { Authorization: `Bearer ${login.token}` }
  const payload = { tipo: 'entrega', materialId: mat.id, cantidad: 10, motivo: 'Entrega prueba', solicitudId: randomUUID() }
  assert.equal((await a(`/tareas-produccion/${corte.id}/materiales`, 'POST', payload, h)).status, 403)
  assert.equal((await a(`/ordenes-produccion/${orden.id}/recepciones`, 'POST', { cantidad: 1, motivo: 'Prueba', solicitudId: randomUUID() }, h)).status, 403)
  assert.equal((await a(`/tareas-produccion/${corte.id}/avances`, 'POST', { buenas: 3, rechazadas: 0, motivo: 'Sin material', solicitudId: randomUUID() })).status, 409)
  assert.equal((await a(`/tareas-produccion/${corte.id}/materiales`, 'POST', { ...payload, cantidad: 101 })).status, 409)
  assert.equal((await ok('/materiales'))[0].stock, 100)
  await enviar(`/tareas-produccion/${corte.id}/materiales`, payload)
  assert.equal((await a(`/tareas-produccion/${corte.id}/materiales`, 'POST', { ...payload, cantidad: 8 })).status, 409, 'Misma solicitud no admite datos diferentes')
  assert.equal((await a(`/tareas-produccion/${corte.id}/materiales`, 'POST', { tipo: 'devolucion', materialId: mat.id, cantidad: 11, motivo: 'Exceso', solicitudId: randomUUID() })).status, 409)
  assert.equal((await a(`/tareas-produccion/${corte.id}/avances`, 'POST', { buenas: 11, rechazadas: 0, motivo: 'Exceso', solicitudId: randomUUID() })).status, 409)
  assert.equal((await a(`/tareas-produccion/${corte.id}`, 'PUT', { cantidad: 10 })).status, 409)
  assert.equal((await a(`/tareas-produccion/${corte.id}/terminar`, 'POST', {})).status, 409)
  assert.equal((await a('/tareas-produccion', 'POST', { productoId: producto.id, empleadoId: empleado.id, ordenProduccionId: orden.id, procesoId: orden.procesosPlan[1].id, cantidad: 1 })).status, 409)
  for (const n of [true, null, -1, 'Infinity', 1.5]) {
    assert.equal((await a(`/tareas-produccion/${corte.id}/avances`, 'POST', { buenas: n, rechazadas: 0, motivo: 'Dato inválido', solicitudId: randomUUID() })).status, 400)
  }
  assert.equal(await stock(), 0)
})

test('Cierre exige resolver sobrantes; se conserva el flujo histórico anterior', { timeout: 60000 }, async (t) => {
  const { a, ok, enviar, asignar, orden, mat, control } = await fixture(t)
  const corte = await asignar(0, 10)
  await enviar(`/tareas-produccion/${corte.id}/materiales`, { tipo: 'entrega', materialId: mat.id, cantidad: 10, motivo: 'Entrega completa' })
  await enviar(`/tareas-produccion/${corte.id}/avances`, { buenas: 10, rechazadas: 0, consumos: [{ materialId: mat.id, cantidad: 8 }], motivo: 'Corte completo con ahorro de material' })
  const armado = await asignar(1, 10)
  await enviar(`/tareas-produccion/${armado.id}/avances`, { buenas: 10, rechazadas: 0, motivo: 'Armado completo' })
  await enviar(`/ordenes-produccion/${orden.id}/recepciones`, { cantidad: 10, motivo: 'Recibo completo' })
  assert.equal((await a(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})).status, 409)
  await enviar(`/tareas-produccion/${corte.id}/materiales`, { tipo: 'devolucion', materialId: mat.id, cantidad: 2, motivo: 'Sobrante devuelto' })
  await ok(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})
  assert.equal((await control()).estado, 'terminada')
  assert.equal((await a(`/tareas-produccion/${corte.id}/materiales`, 'POST', { tipo: 'entrega', materialId: mat.id, cantidad: 1, motivo: 'Orden cerrada', solicitudId: randomUUID() })).status, 409)
})

test('Costos de entregas, consumo adicional y cancelación con devolución pendiente', { timeout: 60000 }, async (t) => {
  const { a, ok, enviar, asignar, mat, orden, control } = await fixture(t)
  const corte = await asignar(0, 2)
  await enviar(`/tareas-produccion/${corte.id}/materiales`, { tipo: 'entrega', materialId: mat.id, cantidad: 2, motivo: 'Primer lote a costo original' })
  await ok(`/materiales/${mat.id}`, 'PUT', { nombre: mat.nombre, unidad: 'lámina', costoUnitario: 20, stockMinimo: 0 })
  await enviar(`/tareas-produccion/${corte.id}/recibir`, { cantidad: 2, motivo: 'Nueva tanda para corte' })
  await enviar(`/tareas-produccion/${corte.id}/materiales`, { tipo: 'entrega', materialId: mat.id, cantidad: 2, motivo: 'Segundo lote a costo nuevo' })
  await enviar(`/tareas-produccion/${corte.id}/materiales`, { tipo: 'consumo', materialId: mat.id, cantidad: 1, motivo: 'Consumo adicional de preparación' })
  let m = (await control()).tareas[0].materialesTaller[0]
  assert.equal(m.costoConsumido, 15)
  assert.equal(m.saldoTaller, 3)
  assert.equal((await a(`/ordenes-produccion/${orden.id}/cancelar`, 'POST', { motivo: 'Cancelar lote sin devolver' })).status, 409)
  await enviar(`/tareas-produccion/${corte.id}/materiales`, { tipo: 'devolucion', materialId: mat.id, cantidad: 3, motivo: 'Retorno del material no utilizado' })
  m = (await control()).tareas[0].materialesTaller[0]
  assert.equal(m.saldoTaller, 0)
  assert.equal(m.costoConsumido, 15)
  await ok(`/ordenes-produccion/${orden.id}/cancelar`, 'POST', { motivo: 'Cancelación con material conciliado' })
  assert.equal((await control()).estado, 'cancelada')
})

test('Reapertura revierte recepciones y conserva avances y costos sin consumir dos veces', { timeout: 60000 }, async (t) => {
  const { a, ok, enviar, asignar, mat, orden, control, stock } = await fixture(t)
  const corte = await asignar(0, 10)
  await enviar(`/tareas-produccion/${corte.id}/materiales`, { tipo: 'entrega', materialId: mat.id, cantidad: 10, motivo: 'Material para todo el lote' })
  await enviar(`/tareas-produccion/${corte.id}/avances`, { buenas: 10, rechazadas: 0, motivo: 'Corte completo' })
  const armado = await asignar(1, 10)
  await enviar(`/tareas-produccion/${armado.id}/avances`, { buenas: 10, rechazadas: 0, motivo: 'Armado completo' })
  await enviar(`/ordenes-produccion/${orden.id}/recepciones`, { cantidad: 10, motivo: 'Recepción inicial' })
  await ok(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})
  await ok(`/ordenes-produccion/${orden.id}/reabrir`, 'POST', { motivo: 'Revisión de recepción del lote' })
  assert.equal(await stock(), 0)
  assert.equal((await control()).recepciones[0].anulada, 1)
  assert.equal((await control()).tareas[0].materialesTaller[0].consumido, 10)
  assert.equal((await a(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})).status, 409)
  await enviar(`/ordenes-produccion/${orden.id}/recepciones`, { cantidad: 10, motivo: 'Recepción validada por almacén' })
  await ok(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})
  assert.equal(await stock(), 10)
  assert.equal((await ok('/materiales'))[0].stock, 90)
  assert.equal((await ok(`/ordenes-produccion/${orden.id}/unidades`)).unidades.length, 10)
  assert.equal((await ok('/produccion/dashboard')).unidadesMes, 10)
})
