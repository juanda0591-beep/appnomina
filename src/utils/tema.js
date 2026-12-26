export const preferenciasTema = ['light', 'dark', 'auto']
export const claveTema = (usuario) => `luxarma:tema:${usuario || 'invitado'}`
export const temaValido = (valor) => preferenciasTema.includes(valor) ? valor : 'light'
export const resolverTema = (preferencia, oscuroSistema) => preferencia === 'auto' ? oscuroSistema ? 'dark' : 'light' : temaValido(preferencia)

export function leerTema(usuario, almacenamiento) {
  try { return temaValido(almacenamiento.getItem(claveTema(usuario))) } catch { return 'light' }
}
