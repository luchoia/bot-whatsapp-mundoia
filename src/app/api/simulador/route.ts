import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { loadAiConfig } from '@/lib/ai/config'
import { FICHA_VACIA, pensar, type Ficha, type Turno } from '@/lib/bot/cerebro'
import { esPeticionLocal } from '@/lib/bot/host-local'
import { fotoLocal, iaLocal, leerCarpeta, modoPrueba } from '@/lib/bot/local'
import { ErrorIA, type ConexionIA } from '@/lib/bot/modelo'
import { formatoPrecio, type Negocio, type Producto } from '@/lib/bot/negocio'
import { leerPublicado } from '@/lib/bot/publicado'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export const maxDuration = 60

const MAX_TURNOS = 24
const MAX_FOTO = 3_000_000
const FOTO = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/

const falla = (error: string, status = 400, tipo?: string) => NextResponse.json({ error, tipo }, { status })

function leerTurnos(dato: unknown): Turno[] | null {
  if (!Array.isArray(dato) || dato.length === 0) return null
  const turnos: Turno[] = []
  for (const t of dato.slice(-MAX_TURNOS)) {
    if ((t?.de !== 'cliente' && t?.de !== 'negocio') || typeof t.texto !== 'string') return null
    const fotos = t.de === 'cliente' && Array.isArray(t.fotos) ? t.fotos.slice(0, 1) : []
    if (!fotos.every((f: unknown) => typeof f === 'string' && f.length < MAX_FOTO && FOTO.test(f))) return null
    turnos.push({ de: t.de, texto: t.texto.slice(0, 2_000), fotos: fotos.length ? fotos : undefined })
  }
  return turnos.at(-1)!.de === 'cliente' ? turnos : null
}

/** Una respuesta del bot. No guarda nada: el chat vive en el navegador. */
export async function POST(request: Request) {
  try {
    const cuerpo = await request.json().catch(() => null)
    const turnos = leerTurnos(cuerpo?.turnos)
    if (!turnos) return falla('No pude leer el mensaje.')
    // La ficha viaja de ida y vuelta: solo se aceptan los campos conocidos.
    const ficha = Object.fromEntries(
      Object.entries(FICHA_VACIA).map(([k, vacio]) => {
        const v = cuerpo?.ficha?.[k]
        return [k, typeof v === typeof vacio && Array.isArray(v) === Array.isArray(vacio) ? v : vacio]
      }),
    ) as unknown as Ficha

    let datos: { negocio: Negocio; carta: Producto[] }
    let ia: ConexionIA
    if (modoPrueba()) {
      if (!esPeticionLocal(request)) return falla('Solo funciona en tu computadora.', 403)
      const local = iaLocal()
      if (!local) return falla('Falta la llave de OpenRouter.', 400, 'llave')
      ia = local
      const carpeta = await leerCarpeta()
      datos = { ...carpeta, carta: carpeta.carta.map(fotoLocal) }
    } else {
      const { supabase, accountId, userId } = await requireRole('agent')
      const limite = checkRateLimit(`simulador:${userId}`, RATE_LIMITS.aiDraft)
      if (!limite.success) return rateLimitResponse(limite)
      const [publicado, config] = await Promise.all([leerPublicado(supabase, accountId), loadAiConfig(accountId)])
      if (!publicado || !config) return falla('Publica tu negocio con: npm run publicar', 409)
      datos = publicado
      ia = { url: config.baseUrl ?? '', llave: config.apiKey, modelo: config.model }
    }

    const r = await pensar({ ...datos, turnos, ficha, ia })
    return NextResponse.json({
      mensaje: r.mensaje,
      mostrar: r.mostrar
        .filter((p) => p.foto)
        .map((p) => ({ foto: p.foto, texto: `${p.nombre} · ${formatoPrecio(p.precio, datos.negocio.moneda)}` })),
      humano: r.humano,
      motivo: r.motivo,
      ficha: r.ficha,
      usoPrecio: r.uso_precio,
    })
  } catch (err) {
    if (err instanceof ErrorIA) return falla(err.message, 502, err.tipo)
    if (modoPrueba()) return falla(err instanceof Error ? err.message : 'Error desconocido', 500)
    return toErrorResponse(err)
  }
}
