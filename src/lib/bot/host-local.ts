const LOCALES = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Sin Supabase, la app corre en modo prueba: solo el simulador. No tiene
 * contraseña, así que existe únicamente en `npm run dev`, que escucha solo en
 * esta computadora. Una copia publicada sin Supabase no contesta.
 */
export const modoPrueba = () => process.env.NODE_ENV === 'development' && !process.env.NEXT_PUBLIC_SUPABASE_URL

/** Segunda barrera: frena páginas de internet que apunten a localhost. */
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
