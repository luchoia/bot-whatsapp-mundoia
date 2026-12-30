import 'server-only'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { leerCarta, leerNegocio, type Negocio, type Producto } from './negocio'
import { MODELO_BASE, URL_OPENROUTER, type ConexionIA } from './modelo'

/** Sin Supabase, la app corre en modo prueba: solo el simulador. */
export const modoPrueba = () => !process.env.NEXT_PUBLIC_SUPABASE_URL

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
