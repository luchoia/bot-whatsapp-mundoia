import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { NextResponse } from 'next/server'
import { esPeticionLocal } from '@/lib/bot/host-local'
import { modoPrueba } from '@/lib/bot/local'
import { URL_OPENROUTER } from '@/lib/bot/modelo'

const ARCHIVO = path.join(process.cwd(), '.env.local')

/** Dónde se comprueba cada llave antes de guardarla. */
const LLAVES: Record<string, { servicio: string; url: () => string }> = {
  OPENROUTER_API_KEY: {
    servicio: 'OpenRouter',
    url: () => `${process.env.BOT_URL_MODELO || URL_OPENROUTER}/key`,
  },
  SUPABASE_ACCESS_TOKEN: { servicio: 'Supabase', url: () => 'https://api.supabase.com/v1/organizations' },
  VERCEL_TOKEN: { servicio: 'Vercel', url: () => 'https://api.vercel.com/v2/user' },
}

const falla = (error: string, status = 400) => NextResponse.json({ error }, { status })

/** Guarda una llave en `.env.local`. La llave nunca pasa por el chat de Claude. */
export async function POST(request: Request) {
  if (!modoPrueba() || !esPeticionLocal(request)) return falla('Solo funciona en tu computadora.', 403)

  const cuerpo = await request.json().catch(() => null)
  const llave = LLAVES[cuerpo?.nombre]
  const valor = typeof cuerpo?.valor === 'string' ? cuerpo.valor.trim() : ''
  if (!llave) return falla('Esa llave no existe.')
  if (!/^[\w.-]{10,300}$/.test(valor)) return falla('La llave está incompleta. Cópiala otra vez.')

  const res = await fetch(llave.url(), {
    headers: { Authorization: `Bearer ${valor}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null)
  if (!res) return falla(`No hubo conexión con ${llave.servicio}. Revisa tu internet.`, 502)
  if (res.status === 401 || res.status === 403) return falla(`${llave.servicio} no reconoce esa llave.`)
  if (!res.ok) return falla(`${llave.servicio} respondió ${res.status}. Prueba otra vez.`, 502)

  const linea = `${cuerpo.nombre}=${valor}`
  const actual = await readFile(ARCHIVO, 'utf8').catch(() => '')
  const lineas = actual.split('\n').filter((l) => l.trim() && !l.startsWith(`${cuerpo.nombre}=`))
  await writeFile(ARCHIVO, [...lineas, linea, ''].join('\n'), { mode: 0o600 })
  process.env[cuerpo.nombre] = valor

  const datos = cuerpo.nombre === 'OPENROUTER_API_KEY' ? await res.json().catch(() => null) : null
  return NextResponse.json({ ok: true, sinSaldo: datos?.data?.is_free_tier === true })
}
