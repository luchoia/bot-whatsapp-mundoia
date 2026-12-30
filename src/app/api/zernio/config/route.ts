import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { leerPublicado } from '@/lib/bot/publicado'
import { plantillaSeguimiento } from '@/lib/bot/seguimiento'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { EVENTOS_ZERNIO, ZernioError, listarNumeros, pedirZernio } from '@/lib/whatsapp/zernio'

const falla = (error: string, status = 400) => NextResponse.json({ error }, { status })

function errorDeZernio(err: ZernioError) {
  if (err.info.httpStatus === 401) return falla('Zernio no reconoce esa llave. Cópiala completa: empieza con sk_.')
  if (err.info.httpStatus === 403) return falla('Esa llave no tiene permiso para mensajes. Crea una con acceso completo.')
  if (err.info.httpStatus === 402) return falla('Zernio pide un pago pendiente. Revisa la facturación de tu cuenta.')
  return falla(`Zernio respondió: ${err.message}`, 502)
}

/** Estado de la conexión y de la plantilla de seguimiento. */
export async function GET() {
  try {
    const { accountId } = await requireRole('agent')
    const db = supabaseAdmin()
    const [{ data: config }, publicado] = await Promise.all([
      db
        .from('whatsapp_config')
        .select('phone_number_id, access_token, provider, zernio_webhook_id')
        .eq('account_id', accountId)
        .maybeSingle(),
      leerPublicado(db, accountId),
    ])

    let plantilla = null
    if (publicado) {
      const { plantilla: nombre, mensaje } = publicado.negocio.seguimiento
      const { data } = await db
        .from('message_templates')
        .select('status, rejection_reason')
        .eq('account_id', accountId)
        .eq('name', nombre)
        .limit(1)
      const { cuerpo, ejemplos } = plantillaSeguimiento(mensaje)
      plantilla = { nombre, cuerpo, ejemplos, estado: data?.[0]?.status ?? null, motivo: data?.[0]?.rejection_reason ?? null }
    }
    if (config?.provider !== 'zernio') return NextResponse.json({ conectado: false, plantilla })

    const llave = decrypt(config.access_token)
    const [numeros, webhook] = await Promise.all([
      listarNumeros(llave),
      pedirZernio<{ isActive: boolean }>(llave, 'GET', `/webhooks/${config.zernio_webhook_id}`).catch(() => null),
    ])
    const numero = numeros.find((n) => n.id === config.phone_number_id) ?? null
    return NextResponse.json({ conectado: numero !== null, numero, recibe: webhook?.isActive ?? false, plantilla })
  } catch (err) {
    return err instanceof ZernioError ? errorDeZernio(err) : toErrorResponse(err)
  }
}

/**
 * Con `{ llave }` lista los números. Con `{ llave, numero, telefono? }`
 * conecta ese número: crea el webhook en Zernio y guarda la llave cifrada.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limite = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limite.success) return rateLimitResponse(limite)

    const cuerpo = await request.json().catch(() => null)
    const llave = typeof cuerpo?.llave === 'string' ? cuerpo.llave.trim() : ''
    if (!/^sk_\S{10,}$/.test(llave)) return falla('La llave de Zernio empieza con sk_. Cópiala completa.')

    const numeros = await listarNumeros(llave)
    if (cuerpo.numero === undefined) return NextResponse.json({ numeros })
    const elegido = numeros.find((n) => n.id === cuerpo.numero)
    if (!elegido) return falla('Ese número no está en tu cuenta de Zernio.')

    const telefono = `+${String(cuerpo.telefono ?? '').replace(/\D/g, '')}`
    if (elegido.prueba && !/^\+\d{8,15}$/.test(telefono)) {
      return falla('Escribe tu WhatsApp con el código del país. Ejemplo: +57 300 123 4567')
    }

    const sitio = new URL(process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin)
    if (sitio.protocol !== 'https:' && !process.env.ZERNIO_API_URL) {
      return falla('Primero publica el CRM. Zernio necesita una dirección https para enviarte los mensajes.')
    }

    const db = supabaseAdmin()
    const { data: ocupado, error: errorOcupado } = await db
      .from('whatsapp_config')
      .select('account_id')
      .eq('phone_number_id', elegido.id)
      .neq('account_id', accountId)
      .maybeSingle()
    if (errorOcupado) throw errorOcupado
    if (ocupado) return falla('Ese número ya está conectado en otra cuenta de este CRM.', 409)

    const url = new URL(`/api/zernio/webhook/${accountId}`, sitio).toString()
    const secreto = `whsec_${randomBytes(32).toString('base64')}`
    const datos = {
      name: 'Bot de WhatsApp',
      url,
      secret: secreto,
      events: EVENTOS_ZERNIO,
      accountIds: [elegido.id],
      isActive: true,
    }
    const { data: webhooks } = await pedirZernio<{
      data: { id: string; url: string; payloadVersion?: number }[]
    }>(llave, 'GET', '/webhooks?limit=100')
    const mismo = webhooks.find((w) => w.url === url && w.payloadVersion !== 1)
    const webhook = mismo
      ? await pedirZernio<{ id: string }>(llave, 'PATCH', `/webhooks/${mismo.id}`, datos)
      : await pedirZernio<{ id: string }>(llave, 'POST', '/webhooks', datos)

    const ahora = new Date().toISOString()
    const { error } = await db.from('whatsapp_config').upsert(
      {
        account_id: accountId,
        user_id: userId,
        provider: 'zernio',
        phone_number_id: elegido.id,
        waba_id: elegido.id,
        access_token: encrypt(llave),
        zernio_webhook_id: webhook.id,
        zernio_webhook_secret: encrypt(secreto),
        status: 'connected',
        connected_at: ahora,
        registered_at: ahora,
        subscribed_apps_at: ahora,
        last_registration_error: null,
        updated_at: ahora,
      },
      { onConflict: 'account_id' },
    )
    if (error) throw error

    // El número de prueba solo escribe a un teléfono que aceptó: Zernio le
    // manda un mensaje y la persona contesta.
    if (elegido.prueba) {
      await pedirZernio(llave, 'POST', '/channels/whatsapp/sandbox/sessions', { phone: telefono })
    }
    return NextResponse.json({ conectado: true, numero: elegido })
  } catch (err) {
    return err instanceof ZernioError ? errorDeZernio(err) : toErrorResponse(err)
  }
}
