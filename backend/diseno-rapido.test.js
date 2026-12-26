import test from 'node:test'
import assert from 'node:assert/strict'
import { proyectoVacio, validarProyecto } from '../src/utils/proyectoCorte.js'
import { crearMuebleRapido, colocarTablero, editarTablero } from '../src/utils/disenoLibre.js'
import { modeloPiezasManuales } from '../src/utils/piezasManuales.js'
import { optimizarLote } from './corte.js'
import { entradaCorte } from '../src/utils/proyectoCorte.js'

const medidas = { ancho: 1200, alto: 1800, fondo: 500, espesor: 18, entrepanos: 3, trasera: true }
const modelo = (p) => modeloPiezasManuales(p.piezas, p.lamina.espesor, p.montajeManual, 'montaje')

test('mueble rápido: envolvente exacta, huecos iguales y tableros sin solaparse', () => {
  const original = proyectoVacio()
  const { proyecto } = crearMuebleRapido(original, medidas)
  assert.equal(original.piezas.length, 0)
  assert.equal(proyecto.piezas.length, 8)
  assert.deepEqual(validarProyecto(proyecto).montajeManual, proyecto.montajeManual)
  const m = modelo(proyecto)
  assert.deepEqual(m.envolvente, [1200, 1800, 500])
  const repisas = m.piezas.filter((p) => p.nombre.startsWith('Entrepaño'))
  const huecos = [repisas[0].origen[1] - 18, ...repisas.slice(1).map((p, i) => p.origen[1] - repisas[i].origen[1] - 18), 1782 - repisas.at(-1).origen[1] - 18]
  assert.ok(huecos.every((n) => Math.abs(n - huecos[0]) < .02))
  for (let i = 0; i < m.piezas.length; i++) for (const b of m.piezas.slice(i + 1)) {
    const a = m.piezas[i]
    assert.ok(!a.origen.every((v, eje) => Math.min(v + a.dimensiones[eje], b.origen[eje] + b.dimensiones[eje]) - Math.max(v, b.origen[eje]) > .01), `${a.nombre} no atraviesa ${b.nombre}`)
  }
  const entrada = entradaCorte(proyecto)
  const corte = optimizarLote(entrada.piezas, entrada.lamina, entrada.opciones, entrada.laminasPorEspesor)
  assert.equal(corte.sinCabida.length, 0)
})

test('mueble rápido: sin trasera, cambio de espesor y rechazo atómico de medidas imposibles', () => {
  const vacio = proyectoVacio()
  const p = crearMuebleRapido(vacio, { ...medidas, entrepanos: 0, trasera: false, espesor: 9 }).proyecto
  assert.equal(p.piezas.length, 4)
  assert.equal(p.lamina.espesor, 9)
  assert.deepEqual(modelo(p).envolvente, [1200, 1800, 500])
  for (const cambios of [{ ancho: 20 }, { alto: 20 }, { fondo: 30 }, { espesor: 0 }, { entrepanos: 100 }, { entrepanos: 1.5 }, { alto: 80, entrepanos: 3 }]) {
    assert.throws(() => crearMuebleRapido(vacio, { ...medidas, ...cambios }))
  }
  assert.throws(() => crearMuebleRapido(p, medidas), /vacío/)
  assert.throws(() => crearMuebleRapido({ ...vacio, unidades: 1000 }, medidas), /1000 piezas/)
  assert.equal(vacio.piezas.length, 0)
})

test('colocación: las copias usan el tamaño real y la separación en las seis direcciones', () => {
  let p = crearMuebleRapido(proyectoVacio(), medidas).proyecto
  p = editarTablero(p, 'P003-1', { giro: 90 })
  const antes = modelo(p).piezas.find((pi) => pi.id === 'P003-1')
  for (const [dir, eje, signo] of [['izquierda', 0, -1], ['derecha', 0, 1], ['arriba', 1, 1], ['abajo', 1, -1], ['delante', 2, 1], ['detras', 2, -1]]) {
    const r = colocarTablero(p, antes.id, dir, 125, true)
    const copia = modelo(r.proyecto).piezas.find((pi) => pi.id === r.id)
    assert.equal(copia.origen[eje], antes.origen[eje] + signo * (antes.dimensiones[eje] + 125))
    assert.deepEqual(copia.dimensiones, antes.dimensiones)
    assert.equal(r.proyecto.piezas.length, p.piezas.length + 1)
    const movido = colocarTablero(p, antes.id, dir, 100).proyecto
    assert.equal(modelo(movido).piezas.find((pi) => pi.id === antes.id).origen[eje], antes.origen[eje] + signo * 100)
    assert.equal(movido.piezas.length, p.piezas.length)
  }
  assert.throws(() => colocarTablero(p, antes.id, 'arriba', -1))
  assert.throws(() => colocarTablero(p, antes.id, 'diagonal', 10))
  assert.throws(() => colocarTablero(p, antes.id, 'derecha', 100000, true), /no válido/)
})
