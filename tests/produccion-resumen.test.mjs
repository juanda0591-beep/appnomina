import test from 'node:test'
import assert from 'node:assert/strict'
import { procesoActualDe, limiteColor, limitarCantidadColor } from '../src/utils/produccion.js'

test('La distribución limita cada fila al saldo de la producción, también al pegar cantidades', () => {
  const filas = [2, 6, 5, ''].map((cantidad) => ({ cantidad }))
  assert.equal(limiteColor(filas, 3, 18), 5)
  filas[3].cantidad = limitarCantidadColor('222', limiteColor(filas, 3, 18))
  assert.equal(filas[3].cantidad, '5')
  assert.equal(filas.reduce((n, f) => n + Number(f.cantidad), 0), 18)
  assert.equal(limitarCantidadColor('3', limiteColor([...filas, { cantidad: '' }], 4, 18)), '0')
  filas[1].cantidad = ''
  assert.equal(limiteColor(filas, 3, 18), 11, 'Borrar una cantidad libera saldo')
  assert.equal(limitarCantidadColor('10', limiteColor(filas, 3, 18)), '10')
  assert.equal(limitarCantidadColor('', 5), '')
  assert.equal(limitarCantidadColor('-1', 5), '0')
  assert.equal(limitarCantidadColor('3.7', 5), '3')
  assert.equal(limitarCantidadColor('1e6', 5), '5')
})

const plan = ['Corte', 'Armado', 'Masilla', 'Vinilo'].map((nombre, i) => ({ id: i + 1, nombre }))
const tarea = (procesoNombre, cantidadEntrada, cantidad, cantidadRechazada = 0) => ({ procesoNombre, cantidadEntrada, cantidad, cantidadRechazada })
const orden = (tareas, extra = {}) => ({ seguimientoVersion: 2, cantidad: 20, procesosPlan: plan, tareas, stockAbastecido: 0, ...extra })

test('La tanda avanza a vinilo y conserva las dos unidades pendientes en corte', () => {
  const resumen = procesoActualDe(orden([tarea('Corte', 20, 18), tarea('Armado', 18, 18), tarea('Masilla', 18, 18)]))
  assert.equal(resumen.texto, 'Vinilo — 18 por recibir')
  assert.equal(resumen.detalle, 'También pendiente: Corte: 2')
})

test('Actualizar avances mueve el frente y elimina pendientes anteriores resueltos', () => {
  const antes = orden([tarea('Corte', 20, 0)])
  assert.equal(procesoActualDe(antes).texto, 'Corte — 20 pendientes')
  antes.tareas[0].cantidad = 18
  assert.equal(procesoActualDe(antes).texto, 'Armado — 18 por recibir')
  antes.tareas[0].cantidadRechazada = 2
  assert.equal(procesoActualDe(antes).detalle, '')
})

test('Suma las ramas por color, muestra recepción parcial y no declara terminada la orden con sobrantes', () => {
  const tareas = [tarea('Corte', 20, 20), tarea('Armado', 20, 20), tarea('Masilla', 20, 20), tarea('Vinilo', 10, 10), tarea('Vinilo', 10, 6)]
  const actual = orden(tareas)
  assert.equal(procesoActualDe(actual).texto, 'Recibir terminados — 16')
  assert.equal(procesoActualDe(actual).detalle, 'También pendiente: Vinilo: 4')
  actual.stockAbastecido = 16
  assert.equal(procesoActualDe(actual).texto, 'Vinilo — 4 pendientes')
  tareas.at(-1).cantidad = 10
  actual.stockAbastecido = 20
  assert.equal(procesoActualDe(actual).texto, 'Procesos completados')
  tareas[0].materialesTaller = [{ saldoTaller: 1 }]
  assert.equal(procesoActualDe(actual).texto, 'Conciliar materiales de taller')
})

test('Conserva el resumen de órdenes históricas y marca canceladas', () => {
  assert.equal(procesoActualDe({ tareas: [] }).texto, 'Sin procesos asignados')
  assert.equal(procesoActualDe({ tareas: [{ procesoNombre: 'Armado', estado: 'en_progreso' }] }).texto, 'Armado')
  assert.equal(procesoActualDe(orden([], { estado: 'cancelada' })).texto, 'Orden cancelada')
})
