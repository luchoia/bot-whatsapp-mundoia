import 'server-only'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { leerCarta, leerNegocio, type Negocio, type Producto } from './negocio'
import { MODELO_BASE, URL_OPENROUTER, type ConexionIA } from './modelo'

export { modoPrueba } from './host-local'

const CARPETA = path.join(process.cwd(), 'negocio')

export async function leerCarpeta(): Promise<{ negocio: Negocio; carta: Producto[] }> {
  const [n, c] = await Promise.all(
    ['negocio.json', 'carta.json'].map(async (archivo) => {
      const crudo = await readFile(path.join(CARPETA, archivo), 'utf8')
      try {
        return JSON.parse(crudo) as unknown
      } catch {
        throw new Error(`negocio/${archivo} tiene un error de formato JSON`)
      }
    }),
  )
  const { negocio, errores } = leerNegocio(n)
  const { carta, errores: malos } = leerCarta(c)
  if (errores.length || malos.length) throw new Error([...errores, ...malos].join('\n'))
  return { negocio, carta }
}

/** La foto de `negocio/fotos/` como dirección que abre el navegador. */
export const fotoLocal = (p: Producto): Producto => ({
  ...p,
  foto: p.foto && !p.foto.startsWith('https://') ? `/api/negocio/foto/${encodeURIComponent(p.foto)}` : p.foto,
})

export function iaLocal(): ConexionIA | null {
  const llave = process.env.OPENROUTER_API_KEY?.trim()
  if (!llave) return null
  return {
    llave,
    url: process.env.BOT_URL_MODELO || URL_OPENROUTER,
    modelo: process.env.BOT_MODELO || MODELO_BASE,
  }
}

/** Dónde entrar al CRM. Lo escribe `npm run publicar`; aquí solo se muestra. */
export async function leerAcceso() {
  const d = parseEnv(await readFile(path.join(process.cwd(), '.env.publicado'), 'utf8').catch(() => ''))
  if (!d.NEXT_PUBLIC_SITE_URL || !d.CORREO_DUENO || !d.CLAVE_DUENO) return null
  return { sitio: d.NEXT_PUBLIC_SITE_URL, correo: d.CORREO_DUENO, clave: d.CLAVE_DUENO }
}
