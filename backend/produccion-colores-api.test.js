import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { servidorPrueba } from '../tests/portal-helper.mjs'

async function fixture(t) {
  const env = await servidorPrueba(t)
  const a = (p, m = 'GET', b, h = env.admin) => env.request(p, m, b, h)
  const ok = async (p, m, b, h) => { const r = await a(p, m, b, h); assert.equal(r.status, 200, `${p}: ${JSON.stringify(r.data)}`); return r.data }
  const enviar = (p, b) => ok(p, 'POST', { solicitudId: randomUUID(), ...b })
  const empleado = await ok('/empleados', 'POST', { nombre: 'Operario acabado' })
  const colores = [], materiales = []
  for (const nombre of ['Blanco', 'Negro']) {
    const c = await ok('/colores', 'POST', { nombre }); colores.push(c)
    materiales.push(await ok('/materiales', 'POST', { nombre: `Vinilo ${nombre}`, familia: 'Vinilo', colorId: c.id, unidad: 'm', stockInicial: 100, costoUnitario: nombre === 'Blanco' ? 2 : 3 }))
  }
  const madera = await ok('/materiales', 'POST', { nombre: 'Madera común', unidad: 'm', stockInicial: 100, costoUnitario: 5 })
  let producto = await ok('/productos', 'POST', { nombre: 'Armario por colorear', procesos: [
    { nombre: 'Corte', pago: 1, materiales: [{ materialId: madera.id, cantidad: 1 }] },
    { nombre: 'Armado', pago: 2 }, { nombre: 'Masilla', pago: 3 },
    { nombre: 'Vinilo', pago: 4, materiales: [{ porColor: true, familia: 'Vinilo', cantidad: 1 }] },
    { nombre: 'Laca', pago: 5 },
  ] })
  for (const c of colores) producto = await ok(`/productos/${producto.id}/variantes`, 'POST', { colorId: c.id })
  const variantes = colores.map((c) => producto.variantes.find((v) => v.colorId === c.id))
  const orden = await ok('/ordenes-produccion', 'POST', { productoId: producto.id, cantidad: 30, colorDiferido: true, procesoColorId: producto.procesos[3].id })
  const asignar = (i, cantidad, varianteId = null) => ok('/tareas-produccion', 'POST', { productoId: producto.id, empleadoId: empleado.id, procesoId: orden.procesosPlan[i].id, ordenProduccionId: orden.id, cantidad, varianteId })
  const avanzar = (tarea, buenas, rechazadas = 0) => enviar(`/tareas-produccion/${tarea.id}/avances`, { buenas, rechazadas, motivo: 'Tanda de producción' })
  const control = () => ok(`/ordenes-produccion/${orden.id}/control`)
  const distribuir = (filas, extra = {}) => enviar(`/ordenes-produccion/${orden.id}/colores`, { colores: filas.map(([i, cantidad]) => ({ varianteId: variantes[i].id, cantidad })), motivo: 'Distribución autorizada de acabados', ...extra })
  const comunes = async (buenas = 30) => {
    const corte = await asignar(0, 30)
    await enviar(`/tareas-produccion/${corte.id}/materiales`, { materialId: madera.id, tipo: 'entrega', cantidad: 30, motivo: 'Entrega madera común' })
    await avanzar(corte, buenas, 30 - buenas)
    await avanzar(await asignar(1, buenas), buenas)
    await avanzar(await asignar(2, buenas), buenas)
    return corte
  }
  return { ...env, a, ok, enviar, empleado, colores, materiales, madera, producto, variantes, orden, asignar, avanzar, control, distribuir, comunes }
}

test('30 armarios comunes se dividen en 10 blancos y 20 negros, con consumo y recepción por color', { timeout: 60000 }, async (t) => {
  const f = await fixture(t), { ok, a, enviar, variantes, materiales, madera, orden, asignar, avanzar, control, distribuir } = f
  assert.equal(orden.varianteId, null)
  assert.equal((await control()).disponibleColor, 0)
  await f.comunes()
  const solicitudId = randomUUID()
  await distribuir([[0, 10], [1, 20]], { solicitudId })
  await distribuir([[0, 10], [1, 20]], { solicitudId })
  let c = await control()
  assert.equal(c.disponibleColor, 0)
  assert.equal(c.distribuciones.length, 2, 'El reintento no duplica la distribución')
  assert.equal(c.tareas.length, 3, 'No duplica los procesos comunes')
  for (const [i, cantidad] of [[0, 10], [1, 20]]) {
    const vinilo = await asignar(3, cantidad, variantes[i].id)
    assert.equal(vinilo.materialesTaller[0].materialId, materiales[i].id)
    assert.equal((await a(`/tareas-produccion/${vinilo.id}/materiales`, 'POST', { materialId: materiales[1 - i].id, cantidad: 1, tipo: 'entrega', motivo: 'Material incorrecto', solicitudId: randomUUID() })).status, 400)
    await enviar(`/tareas-produccion/${vinilo.id}/materiales`, { materialId: materiales[i].id, tipo: 'entrega', cantidad, motivo: 'Entrega del color correspondiente' })
    await avanzar(vinilo, cantidad)
    await avanzar(await asignar(4, cantidad, variantes[i].id), cantidad)
    assert.equal((await a(`/ordenes-produccion/${orden.id}/recepciones`, 'POST', { cantidad: cantidad + 1, varianteId: variantes[i].id, motivo: 'No puede tomar del otro color', solicitudId: randomUUID() })).status, 409)
    await enviar(`/ordenes-produccion/${orden.id}/recepciones`, { cantidad, varianteId: variantes[i].id, motivo: 'Ingreso de acabado terminado' })
  }
  await ok(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})
  c = await control()
  assert.equal(c.stockAbastecido, 30)
  assert.equal(c.costoReal.producidas, 30)
  assert.equal(c.costoReal.materiales, 230, 'Madera común 150, vinilo blanco 20 y negro 60')
  assert.equal(c.costoReal.manoObra, 450, 'Las etapas comunes solo se pagan una vez por unidad')
  const stock = (await ok('/productos')).find((p) => p.id === f.producto.id)
  assert.deepEqual(variantes.map((v) => stock.variantes.find((x) => x.id === v.id).stock), [10, 20])
  const unidades = (await ok(`/ordenes-produccion/${orden.id}/unidades`)).unidades
  assert.equal(unidades.filter((u) => u.colorNombre === 'Blanco').length, 10)
  assert.equal(unidades.filter((u) => u.colorNombre === 'Negro').length, 20)
  await ok(`/ordenes-produccion/${orden.id}/reabrir`, 'POST', { motivo: 'Revisión de ambos colores' })
  const vacio = (await ok('/productos')).find((p) => p.id === f.producto.id)
  assert.equal(vacio.stock, 0)
  assert.equal((await control()).pendienteRecibir, 30)
  for (const [i, cantidad] of [[0, 10], [1, 20]]) await enviar(`/ordenes-produccion/${orden.id}/recepciones`, { cantidad, varianteId: variantes[i].id, motivo: 'Recepción después de revisión' })
  await ok(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})
  assert.equal((await ok('/materiales')).find((m) => m.id === madera.id).stock, 70)
  assert.equal((await ok('/nominas')).length, 0)
  assert.equal((await ok('/tareas')).length, 0)
})

test('Distribución parcial respeta las buenas, permisos y cierre; no admite colores ajenos ni saltar etapas', { timeout: 60000 }, async (t) => {
  const f = await fixture(t), { a, ok, enviar, orden, variantes, producto, empleado, asignar, avanzar, control, distribuir } = f
  const postColor = (colores, h) => a(`/ordenes-produccion/${orden.id}/colores`, 'POST', { colores, motivo: 'Distribución de prueba', solicitudId: randomUUID() }, h)
  assert.equal((await postColor([{ varianteId: variantes[0].id, cantidad: 1 }])).status, 409)
  await f.comunes(28)
  await distribuir([[0, 10]])
  assert.equal((await control()).disponibleColor, 18)
  assert.equal((await postColor([{ varianteId: variantes[1].id, cantidad: 19 }])).status, 409)
  assert.equal((await postColor([{ varianteId: 99999, cantidad: 1 }])).status, 400)
  assert.equal((await postColor([{ varianteId: variantes[0].id, cantidad: 1 }, { varianteId: variantes[0].id, cantidad: 1 }])).status, 400)
  assert.equal((await postColor([{ varianteId: variantes[1].id, cantidad: 0.5 }])).status, 400)
  assert.equal((await a('/tareas-produccion', 'POST', { productoId: producto.id, empleadoId: empleado.id, procesoId: orden.procesosPlan[3].id, ordenProduccionId: orden.id, cantidad: 1 })).status, 400)
  assert.equal((await a('/tareas-produccion', 'POST', { productoId: producto.id, empleadoId: empleado.id, procesoId: orden.procesosPlan[0].id, ordenProduccionId: orden.id, cantidad: 1, varianteId: variantes[0].id })).status, 400)
  assert.equal((await a(`/ordenes-produccion/${orden.id}/terminar`, 'POST', {})).status, 409)
  await ok('/usuarios', 'POST', { username: 'consulta-color', password: 'Consulta123', permisos: { 'gestion-produccion': { ver: true } } })
  const login = await ok('/login', 'POST', { username: 'consulta-color', password: 'Consulta123' })
  assert.equal((await postColor([{ varianteId: variantes[1].id, cantidad: 1 }], { Authorization: `Bearer ${login.token}` })).status, 403)
  // La receta de esta orden sigue congelada aunque se edite la ficha del producto.
  await ok(`/productos/${producto.id}`, 'PUT', { nombre: producto.nombre, procesos: producto.procesos.map((p) => ({ nombre: p.nombre, pago: p.pago, materiales: [] })) })
  await distribuir([[1, 18]])
  const blanco = await asignar(3, 10, variantes[0].id)
  assert.equal(blanco.materialesTaller[0].materialId, f.materiales[0].id)
  await enviar(`/tareas-produccion/${blanco.id}/materiales`, { materialId: f.materiales[0].id, tipo: 'entrega', cantidad: 10, motivo: 'Vinilo blanco' })
  await avanzar(blanco, 9, 1)
  const pasoBlanco = (await control()).pasos.find((p) => p.id === orden.procesosPlan[4].id && p.varianteId === variantes[0].id)
  assert.equal(pasoBlanco.disponibleRecibir, 9, 'Laca solo recibe las buenas de su color')
  assert.equal((await a('/tareas-produccion', 'POST', { productoId: producto.id, empleadoId: empleado.id, procesoId: pasoBlanco.id, ordenProduccionId: orden.id, cantidad: 10, varianteId: variantes[0].id })).status, 409)
})

test('Color desde el primer proceso y validación de materiales dependientes antes de la distribución', { timeout: 60000 }, async (t) => {
  const f = await fixture(t), { ok, a, producto, variantes } = f
  const create = (procesoColorId) => a('/ordenes-produccion', 'POST', { productoId: producto.id, cantidad: 3, colorDiferido: true, procesoColorId })
  assert.equal((await create(99999)).status, 400)
  assert.equal((await create(producto.procesos[4].id)).status, 400, 'El color no puede comenzar después de su primera receta dependiente')
  const first = await create(producto.procesos[0].id)
  assert.equal(first.status, 200)
  const c = await ok(`/ordenes-produccion/${first.data.id}/control`)
  assert.equal(c.disponibleColor, 3)
  const extra = await ok('/colores', 'POST', { nombre: 'Roble sin material' })
  const p = await ok(`/productos/${producto.id}/variantes`, 'POST', { colorId: extra.id })
  const v = p.variantes.find((v) => v.colorId === extra.id)
  const bad = await a(`/ordenes-produccion/${first.data.id}/colores`, 'POST', { colores: [{ varianteId: variantes[0].id, cantidad: 1 }, { varianteId: v.id, cantidad: 2 }], motivo: 'Falta material de roble', solicitudId: randomUUID() })
  assert.equal(bad.status, 409)
  assert.equal((await ok(`/ordenes-produccion/${first.data.id}/control`)).distribuciones.length, 0, 'Una fila inválida revierte toda la distribución')
})

test('Colores del catálogo sin vincular se muestran y se vinculan al distribuir, sin apertura ni stock anticipado', { timeout: 60000 }, async (t) => {
  const f = await fixture(t), { a, ok, colores, empleado } = f
  const oculto = await ok('/colores', 'POST', { nombre: 'Color inactivo' })
  await ok(`/colores/${oculto.id}`, 'PUT', { nombre: oculto.nombre, activo: false })
  const producto = await ok('/productos', 'POST', { nombre: 'Armario sin colores vinculados', procesos: [{ nombre: 'Vinilo', pago: 1 }] })
  const orden = await ok('/ordenes-produccion', 'POST', { productoId: producto.id, cantidad: 4, colorDiferido: true, procesoColorId: producto.procesos[0].id })
  const path = `/ordenes-produccion/${orden.id}`
  const control = () => ok(`${path}/control`)
  let c = await control()
  assert.equal(c.variantes.length, 0, 'El producto aún no tiene variantes de color')
  assert.deepEqual(c.coloresDisponibles.map((c) => c.id).sort(), colores.map((c) => c.id).sort())
  assert.equal((await ok('/productos')).find((p) => p.id === producto.id).variantes.length, 1, 'Leer el selector no crea variantes')
  await ok('/usuarios', 'POST', { username: 'distribuidor', password: 'Distribuir123', permisos: { 'gestion-produccion': { ver: true, editar: true } } })
  const login = await ok('/login', 'POST', { username: 'distribuidor', password: 'Distribuir123' })
  const h = { Authorization: `Bearer ${login.token}` }
  const body = { colores: [{ colorId: colores[0].id, cantidad: 1 }], motivo: 'Acabado elegido en taller', solicitudId: randomUUID() }
  assert.equal((await a(`${path}/colores`, 'POST', { ...body, colores: [{ colorId: oculto.id, cantidad: 1 }] }, h)).status, 400)
  assert.equal((await a(`${path}/colores`, 'POST', { ...body, colores: [{ colorId: 99999, cantidad: 1 }] }, h)).status, 400)
  assert.equal((await a(`${path}/colores`, 'POST', { ...body, colores: [body.colores[0], body.colores[0]] }, h)).status, 400)
  assert.equal((await a(`${path}/colores`, 'POST', { ...body, colores: [{ colorId: colores[0].id, cantidad: 5 }] }, h)).status, 409)
  assert.equal((await a(`${path}/colores`, 'POST', body, h)).status, 200, 'Editar producción permite distribuir sin exigir editar productos')
  assert.equal((await a(`${path}/colores`, 'POST', body, h)).status, 200, 'Reintentar no crea dos variantes ni distribuciones')
  c = await control()
  assert.equal(c.colores.length, 1)
  assert.equal(c.colores[0].cantidad, 1)
  const varianteId = c.colores[0].varianteId
  const actualizado = (await ok('/productos')).find((p) => p.id === producto.id)
  assert.equal(actualizado.stock, 0)
  assert.equal(actualizado.variantes.length, 2)
  assert.equal(actualizado.variantes.find((v) => v.id === varianteId).stock, 0)
  assert.equal((await a(`${path}/colores`, 'POST', { ...body, solicitudId: randomUUID(), colores: [{ colorId: colores[0].id, cantidad: 1 }, { varianteId, cantidad: 1 }] }, h)).status, 400, 'No permite repetir el mismo color mediante dos identificadores')
  await ok(`${path}/colores`, 'POST', { ...body, solicitudId: randomUUID() }, h)
  assert.equal((await control()).colores[0].varianteId, varianteId, 'Las siguientes tandas reutilizan la variante')
  assert.equal((await ok('/productos')).find((p) => p.id === producto.id).variantes.length, 2)
  const tarea = await ok('/tareas-produccion', 'POST', { productoId: producto.id, empleadoId: empleado.id, procesoId: producto.procesos[0].id, ordenProduccionId: orden.id, cantidad: 2, varianteId })
  await ok(`/tareas-produccion/${tarea.id}/avances`, 'POST', { buenas: 2, rechazadas: 0, motivo: 'Acabado listo', solicitudId: randomUUID() })
  await ok(`${path}/recepciones`, 'POST', { varianteId, cantidad: 2, motivo: 'Ingreso de terminados', solicitudId: randomUUID() })
  assert.equal((await ok('/productos')).find((p) => p.id === producto.id).variantes.find((v) => v.id === varianteId).stock, 2)
})

test('Falta de material por color revierte también la vinculación automática del color', { timeout: 60000 }, async (t) => {
  const f = await fixture(t), { ok, a, producto, orden } = f
  await f.comunes()
  const extra = await ok('/colores', 'POST', { nombre: 'Roble sin receta' })
  const body = { colores: [{ colorId: extra.id, cantidad: 1 }], motivo: 'Color todavía sin material', solicitudId: randomUUID() }
  assert.equal((await a(`/ordenes-produccion/${orden.id}/colores`, 'POST', body)).status, 409)
  assert.equal((await ok('/productos')).find((p) => p.id === producto.id).variantes.some((v) => v.colorId === extra.id), false)
  assert.equal((await f.control()).disponibleColor, 30)
})

test('Nueva orden muestra necesidades comunes sin elegir color y separa lo pendiente por acabado', { timeout: 60000 }, async (t) => {
  const { ok, producto, madera, colores, materiales } = await fixture(t)
  const antes = await ok('/materiales')
  const consultar = (cantidad, colorId = null) => ok('/produccion/chequeo-material', 'POST', {
    procesos: producto.procesos.map((p) => p.id), cantidad, colorId, colorDiferido: colorId === null,
  })
  const pendiente = await consultar(20)
  assert.equal(pendiente.items.length, 1)
  assert.deepEqual(pendiente.items[0], { materialId: madera.id, materialNombre: madera.nombre, unidad: 'm', requerido: 20, stockActual: 100, faltante: 0 })
  assert.deepEqual(pendiente.pendientesColor, [{ familia: 'Vinilo', materialNombre: 'Vinilo (según color)', unidad: 'm', requerido: 20 }])
  assert.deepEqual(pendiente.avisosColor, [])
  assert.equal(pendiente.hayFaltantes, false)
  const insuficiente = await consultar(120)
  assert.equal(insuficiente.items[0].faltante, 20)
  assert.equal(insuficiente.hayFaltantes, true)
  const definido = await consultar(20, colores[1].id)
  assert.equal(definido.items.find((m) => m.materialId === materiales[1].id).requerido, 20)
  assert.deepEqual(definido.pendientesColor, [])
  assert.deepEqual(await ok('/materiales'), antes, 'La vista previa no modifica las existencias')
})
