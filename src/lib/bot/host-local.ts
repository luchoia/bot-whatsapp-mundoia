const LOCALES = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * El modo prueba no tiene contraseña: solo contesta en esta computadora. Así
 * una copia publicada sin Supabase no regala el saldo del dueño.
 */
export function esHostLocal(host: string | null): boolean {
  if (!host || !URL.canParse(`http://${host}`)) return false
  return LOCALES.has(new URL(`http://${host}`).hostname)
}

/** Además, la petición sale de una página de esta misma app. */
export function esPeticionLocal(request: Request): boolean {
  const host = request.headers.get('host')
  const origen = request.headers.get('origin')
  return esHostLocal(host) && origen !== null && URL.canParse(origen) && new URL(origen).host === host
}
