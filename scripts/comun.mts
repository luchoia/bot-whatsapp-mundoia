import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { leerCarta, leerNegocio } from '../src/lib/bot/negocio.ts'

/** Datos del CRM publicado. `npm run dev` no lee este archivo: sigue en modo prueba. */
const ARCHIVO = '.env.publicado'

export type Publicado = Partial<
  Record<
    | 'SUPABASE_REF'
    | 'SUPABASE_DB_PASS'
    | 'NEXT_PUBLIC_SUPABASE_URL'
    | 'NEXT_PUBLIC_SUPABASE_ANON_KEY'
    | 'SUPABASE_SERVICE_ROLE_KEY'
    | 'ENCRYPTION_KEY'
    | 'AUTOMATION_CRON_SECRET'
    | 'CORREO_DUENO'
    | 'CLAVE_DUENO'
    | 'VERCEL_TEAM_ID'
    | 'VERCEL_PROJECT_ID'
    | 'NEXT_PUBLIC_SITE_URL',
    string
  >
>

export function leerPublicado(): Publicado {
  return existsSync(ARCHIVO) ? (parseEnv(readFileSync(ARCHIVO, 'utf8')) as Publicado) : {}
}

/** Guarda en cuanto hay un dato nuevo: si algo falla, la próxima vez sigue de ahí. */
export function guardarPublicado(datos: Publicado, nuevos: Publicado) {
  Object.assign(datos, nuevos)
  const lineas = Object.entries(datos).map(([k, v]) => `${k}=${v}`)
  writeFileSync(
    ARCHIVO,
    `# Lo escribe npm run publicar. Guárdalo: sin ENCRYPTION_KEY no se leen las llaves del CRM.\n${lineas.join('\n')}\n`,
    { mode: 0o600 },
  )
}

export function leerDatos() {
  const json = (archivo: string): unknown => {
    const ruta = path.join('negocio', archivo)
    if (!existsSync(ruta)) throw new Error(`Falta el archivo ${ruta}`)
    try {
      return JSON.parse(readFileSync(ruta, 'utf8'))
    } catch (e) {
      throw new Error(`${ruta} tiene un error de formato: ${(e as Error).message}`)
    }
  }
  const { negocio, errores } = leerNegocio(json('negocio.json'))
  const { carta, errores: malos } = leerCarta(json('carta.json'))
  for (const p of carta) {
    if (p.foto && !p.foto.startsWith('https://') && !existsSync(path.join('negocio', 'fotos', p.foto))) {
      malos.push(`carta.json (${p.nombre}): no existe la foto negocio/fotos/${p.foto}`)
    }
  }
  if (errores.length || malos.length) throw new Error([...errores, ...malos].join('\n'))
  return { negocio, carta }
}

export class ErrorApi extends Error {
  readonly estado: number
  constructor(estado: number, mensaje: string) {
    super(mensaje)
    this.estado = estado
  }
}

/** Cliente mínimo para las API de Supabase y Vercel. */
export function api(servicio: string, base: string, token: string) {
  return async <T,>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> => {
    const res = await fetch(base + ruta, {
      method: metodo,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(90_000),
    }).catch((e: Error) => {
      throw new ErrorApi(0, `No hubo conexión con ${servicio}: ${e.message}`)
    })
    const texto = await res.text()
    let datos: unknown = null
    try {
      datos = texto ? JSON.parse(texto) : null
    } catch {
      datos = texto
    }
    if (!res.ok) {
      const d = datos as { message?: unknown; error?: { message?: string } | string } | null
      const detalle =
        d?.message ?? (typeof d?.error === 'object' ? d.error?.message : d?.error) ?? String(texto).slice(0, 200)
      throw new ErrorApi(res.status, `${servicio} respondió ${res.status}: ${JSON.stringify(detalle)}`)
    }
    return datos as T
  }
}

export const apiSupabase = () => api('Supabase', 'https://api.supabase.com', process.env.SUPABASE_ACCESS_TOKEN ?? '')
export const apiVercel = () => api('Vercel', 'https://api.vercel.com', process.env.VERCEL_TOKEN ?? '')

export const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
