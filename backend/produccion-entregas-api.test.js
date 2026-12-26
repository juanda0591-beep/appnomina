import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { servidorPrueba } from '../tests/portal-helper.mjs'

test('Entrega aprobada por receta: 40 y 40, sin exceso, sin duplicación y toda o ninguna', { timeout: 60000 }, async (t) => {
  const env = await servidorPrueba(t)
  const a = (p, m = 'GET', b, h = env.admin) => env.request(p, m, b, h)
  const ok = async (p, m, b, h) => { const r = await a(p, m, b, h); assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.data)}`); return r.data }
  const post = (p, b, h) => ok(p, 'POST', { solicitudId: randomUUID(), ...b }, h)
  const empleado = await ok('/empleados', 'POST', { nombre: 'Operario corte' })
  const m9 = await ok('/materiales', 'POST', { nombre: 'MDF 9mm', unidad: 'lámina', stockInicial: 100, costoUnitario: 10 })
  const m3 = await ok('/materiales', 'POST', { nombre: 'MDF 3mm', unidad: 'lámina', stockInicial: 30, costoUnitario: 5 })
  const producto = await ok('/productos', 'POST', { nombre: 'Armario entrega calculada', procesos: [{ nombre: 'Corte', pago: 1, materiales: [{ materialId: m9.id, cantidad: 2 }, { materialId: m3.id, cantidad: 2 }] }] })
  const orden = await ok('/ordenes-produccion', 'POST', { productoId: producto.id, cantidad: 25 })
  const tarea = await ok('/tareas-produccion', 'POST', { productoId: producto.id, empleadoId: empleado.id, procesoId: producto.procesos[0].id, ordenProduccionId: orden.id, cantidad: 20 })
  const path = `/tareas-produccion/${tarea.id}`
  const control = () => ok(`/ordenes-produccion/${orden.id}/control`)
  const entrega = { materiales: [{ materialId: m9.id, cantidad: 40 }, { materialId: m3.id, cantidad: 40 }], motivo: 'Apruebo materiales calculados', solicitudId: randomUUID() }
  assert.deepEqual((await control()).tareas[0].materialesTaller.map((m) => m.pendienteEntregar), [40, 40])
  await ok('/usuarios', 'POST', { username: 'sinmateriales', password: 'Operario123', permisos: { 'gestion-produccion': { ver: true, editar: true } } })
  const login = await ok('/login', 'POST', { username: 'sinmateriales', password: 'Operario123' })
  assert.equal((await a(`${path}/aprobar-entrega`, 'POST', entrega, { Authorization: `Bearer ${login.token}` })).status, 403)
  assert.equal((await a(`${path}/aprobar-entrega`, 'POST', entrega)).status, 409)
  assert.equal((await ok('/materiales')).find((m) => m.id === m9.id).stock, 100, 'La falta del segundo material revierte la primera salida')
  assert.equal((await control()).tareas[0].movimientosTaller.length, 0)
  await ok(`/materiales/${m3.id}/entrada`, 'POST', { cantidad: 20, costoUnitario: 5, descripcion: 'Ingreso material faltante' })
  for (const materiales of [entrega.materiales.slice(0, 1), [{ materialId: m9.id, cantidad: 41 }, entrega.materiales[1]], [entrega.materiales[0], entrega.materiales[0]]]) {
    const r = await a(`${path}/aprobar-entrega`, 'POST', { ...entrega, materiales, solicitudId: randomUUID() })
    assert.ok([400, 409].includes(r.status))
  }
  await ok(`${path}/aprobar-entrega`, 'POST', entrega)
  await ok(`${path}/aprobar-entrega`, 'POST', entrega)
  let materiales = (await control()).tareas[0].materialesTaller
  assert.deepEqual(materiales.map((m) => [m.entregado, m.pendienteEntregar]), [[40, 0], [40, 0]])
  assert.equal((await control()).tareas[0].movimientosTaller.length, 2)
  assert.equal((await a(`${path}/aprobar-entrega`, 'POST', { ...entrega, solicitudId: randomUUID() })).status, 409, 'Una aprobación distinta tampoco duplica la entrega')
  assert.equal((await a(`${path}/materiales`, 'POST', { tipo: 'entrega', materialId: m9.id, cantidad: 1, motivo: 'Intento entrega adicional', solicitudId: randomUUID() })).status, 409)
  await post(`${path}/avances`, { buenas: 10, rechazadas: 0, motivo: 'Corte primera tanda' })
  await post(`${path}/recibir`, { cantidad: 5, motivo: 'Cinco unidades adicionales' })
  assert.deepEqual((await control()).tareas[0].materialesTaller.map((m) => m.pendienteEntregar), [10, 10])
  const segunda = { materiales: [{ materialId: m9.id, cantidad: 10 }, { materialId: m3.id, cantidad: 10 }], motivo: 'Material de la segunda tanda', solicitudId: randomUUID() }
  await ok(`${path}/aprobar-entrega`, 'POST', segunda)
  materiales = (await control()).tareas[0].materialesTaller
  assert.deepEqual(materiales.map((m) => [m.entregado, m.saldoTaller, m.pendienteEntregar]), [[50, 30, 0], [50, 30, 0]])
  assert.equal((await ok('/materiales')).find((m) => m.id === m9.id).stock, 50)
  await post(`${path}/materiales`, { tipo: 'consumo', materialId: m9.id, cantidad: 2, motivo: 'Consumo adicional de preparación' })
  assert.equal((await control()).tareas[0].materialesTaller.find((m) => m.materialId === m9.id).pendienteEntregar, 0, 'El consumo adicional no autoriza entregar más que la receta')
  await post(`${path}/materiales`, { tipo: 'devolucion', materialId: m3.id, cantidad: 4, motivo: 'Devolución temporal de sobrante' })
  assert.equal((await control()).tareas[0].materialesTaller.find((m) => m.materialId === m3.id).pendienteEntregar, 4)
  await post(`${path}/aprobar-entrega`, { materiales: [{ materialId: m3.id, cantidad: 4 }], motivo: 'Reponer únicamente material devuelto' })
  assert.equal((await ok('/nominas')).length, 0)
})
