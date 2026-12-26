// Aplica la preferencia antes de pintar la interfaz; el catálogo tiene su propia entrada.
try {
  const usuario = sessionStorage.getItem('nomina_user') || 'invitado'
  const preferencia = localStorage.getItem(`luxarma:tema:${usuario}`) || 'light'
  const oscuro = preferencia === 'dark' || (preferencia === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = oscuro ? 'dark' : 'light'
  document.documentElement.style.colorScheme = oscuro ? 'dark' : 'light'
} catch { /* El modo claro es el valor predeterminado. */ }
