import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { claveTema, leerTema, resolverTema, temaValido } from '../src/utils/tema.js'

test('La preferencia es independiente para cada usuario y conserva el modo claro inicial', () => {
  const valores = new Map([[claveTema('ana'), 'dark'], [claveTema('luis'), 'auto']])
  const storage = { getItem: (k) => valores.get(k) }
  assert.equal(leerTema('ana', storage), 'dark')
  assert.equal(leerTema('luis', storage), 'auto')
  assert.equal(leerTema('nuevo', storage), 'light')
  assert.equal(leerTema(null, storage), 'light')
  assert.equal(temaValido('valor-invalido'), 'light')
  assert.equal(leerTema('ana', { getItem() { throw Error('Bloqueado') } }), 'light')
})

test('El modo automático sigue el dispositivo y las elecciones explícitas lo prevalecen', () => {
  assert.equal(resolverTema('auto', true), 'dark')
  assert.equal(resolverTema('auto', false), 'light')
  assert.equal(resolverTema('light', true), 'light')
  assert.equal(resolverTema('dark', false), 'dark')
})

test('El arranque aplica el tema antes de cargar React y tolera almacenamiento bloqueado', async () => {
  const codigo = await readFile(new URL('../public/theme-init.js', import.meta.url), 'utf8')
  for (const preferencia of ['dark', 'light', 'auto', 'invalido']) {
    const document = { documentElement: { dataset: {}, style: {} } }
    vm.runInNewContext(codigo, { document, sessionStorage: { getItem: () => 'ana' }, localStorage: { getItem: (k) => { assert.equal(k, claveTema('ana')); return preferencia } }, matchMedia: () => ({ matches: true }) })
    assert.equal(document.documentElement.dataset.theme, resolverTema(preferencia, true))
    assert.equal(document.documentElement.style.colorScheme, resolverTema(preferencia, true))
  }
  assert.doesNotThrow(() => vm.runInNewContext(codigo, { sessionStorage: { getItem() { throw Error('Bloqueado') } } }))
})
