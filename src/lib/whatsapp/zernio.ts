import crypto from 'node:crypto'
import { pinnedFetch } from '@/lib/webhooks/pinned-fetch'

/**
 * Zernio como transporte de WhatsApp.
 *
 * Zernio usa la API oficial de Meta por debajo, así que el CRM sigue
 * hablando «en forma Meta» y este archivo traduce en los dos sentidos:
 *   - salida:  cuerpo de Meta  → POST /v2/messages
 *   - entrada: webhook Zernio  → entrada de webhook de Meta
 *
 * En `whatsapp_config`, `phone_number_id` y `waba_id` guardan el id de la
 * cuenta de Zernio y `access_token` guarda su llave (`sk_…`), cifrada.
 */

const LIMITE_MS = 20_000

export function baseZernio(): string {
  return (process.env.ZERNIO_API_URL || 'https://api.zernio.com/v2').replace(/\/+$/, '')
}

/** Las llaves de Zernio empiezan con `sk_`; las de Meta, con `EA`. */
export function esZernio(accessToken: string): boolean {
  return accessToken.startsWith('sk_')
}

export interface ErrorZernio {
  message: string
  code: string | null
  metaCode: number | null
  httpStatus: number
  details: string | null
}

export class ZernioError extends Error {
  constructor(readonly info: ErrorZernio) {
    super(info.message)
    this.name = 'ZernioError'
  }
}

export async function pedirZernio<T>(
  llave: string,
  metodo: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  ruta: string,
  cuerpo?: unknown,
): Promise<T> {
  const res = await fetch(`${baseZernio()}${ruta}`, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${llave}`,
      ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(metodo === 'POST' ? { 'Idempotency-Key': crypto.randomUUID() } : {}),
    },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(LIMITE_MS),
    cache: 'no-store',
  })
  const data = await res.json().catch(() => null)
  if (res.ok) return data as T

  const e = data?.error ?? {}
  const plataforma = Number(e.details?.platformError?.code)
  throw new ZernioError({
    message: typeof e.message === 'string' ? e.message : `Zernio respondió ${res.status}`,
    code: typeof e.code === 'string' ? e.code : null,
    metaCode: Number.isFinite(plataforma) ? plataforma : null,
    httpStatus: res.status,
    details: typeof e.details?.reason === 'string' ? e.details.reason : null,
  })
}

// ============================================================
// Conversaciones
// ============================================================

// El webhook apunta aquí la conversación de cada cliente. La respuesta del
// bot sale en la misma invocación, así que casi siempre está en memoria.
// ponytail: Map por proceso; si se pierde, el envío usa el teléfono.
const LIMITE_MEMORIA = 5_000
const conversaciones = new Map<string, string>()
const mensajes = new Map<string, string>()

function recordar(mapa: Map<string, string>, clave: string, valor: string) {
  if (mapa.size >= LIMITE_MEMORIA) mapa.delete(mapa.keys().next().value!)
  mapa.set(clave, valor)
}

const digitos = (v: string) => v.replace(/\D/g, '')

export function recordarConversacion(args: {
  accountId: string
  participante: string
  conversationId: string
  messageId?: string
}) {
  const { accountId, participante, conversationId, messageId } = args
  const clave = digitos(participante) || participante
  recordar(conversaciones, `${accountId}:${clave}`, conversationId)
  if (messageId) recordar(mensajes, messageId, conversationId)
}

async function buscarConversacion(
  llave: string,
  accountId: string,
  telefono: string,
): Promise<string | null> {
  const guardada = conversaciones.get(`${accountId}:${digitos(telefono)}`)
  if (guardada) return guardada
  const q = new URLSearchParams({ accountId, participant: digitos(telefono) })
  const { data } = await pedirZernio<{
    data: { id: string; participantId: string | null }[]
  }>(llave, 'GET', `/conversations/search?${q}`)
  // La búsqueda es parcial: solo sirve la coincidencia exacta.
  const exacta = data.find((c) => digitos(c.participantId ?? '') === digitos(telefono))
  return exacta?.id ?? null
}

// ============================================================
// Salida
// ============================================================

type Cuerpo = Record<string, unknown>
interface Medio {
  link?: string
  caption?: string
  filename?: string
}

interface Interactivo {
  type: string
  header?: { text?: string }
  body: { text: string }
  footer?: { text?: string }
  action: { buttons?: { reply: { id: string; title: string } }[] }
}

/** Contenido de un mensaje de Meta con los nombres de campo de Zernio. */
export function contenidoZernio(body: Cuerpo): Cuerpo {
  const tipo = body.type as string
  switch (tipo) {
    case 'text':
      return { message: (body.text as { body: string }).body }
    case 'image':
    case 'video':
    case 'audio':
    case 'document': {
      const medio = body[tipo] as Medio
      return {
        attachmentUrl: medio.link,
        attachmentType: tipo === 'document' ? 'file' : tipo,
        ...(medio.caption ? { message: medio.caption } : {}),
        ...(medio.filename ? { attachmentName: medio.filename } : {}),
      }
    }
    case 'template': {
      const p = body.template as { name: string; language: { code: string }; components?: unknown[] }
      return {
        template: {
          name: p.name,
          language: p.language.code,
          ...(p.components?.length ? { components: p.components } : {}),
        },
      }
    }
    case 'interactive': {
      const i = body.interactive as Interactivo
      if (i.type !== 'button') return { interactive: i }
      // Zernio recibe los botones de respuesta en su propio campo.
      return {
        message: [i.header?.text, i.body.text, i.footer?.text].filter(Boolean).join('\n\n'),
        buttons: i.action.buttons!.map((b) => ({
          type: 'postback',
          title: b.reply.title,
          payload: b.reply.id,
        })),
      }
    }
    default:
      throw new Error(`Zernio no envía mensajes de tipo "${tipo}"`)
  }
}

/**
 * Recibe el mismo cuerpo que iría a `/{phone_number_id}/messages` de Meta y
 * lo envía por Zernio. Devuelve la misma forma de respuesta que Meta.
 */
export async function enviarPorZernio(
  accountId: string,
  llave: string,
  body: Cuerpo,
): Promise<{ messages: { id: string }[] }> {
  // «Escribiendo…» (marca el mensaje como leído).
  if (body.status === 'read') {
    const conv = mensajes.get(body.message_id as string)
    if (conv) await pedirZernio(llave, 'POST', `/conversations/${conv}/typing-indicators`)
    return { messages: [] }
  }

  const para = String(body.to ?? body.recipient ?? '')

  if (body.type === 'reaction') {
    const { message_id, emoji } = body.reaction as { message_id: string; emoji: string }
    const conv = mensajes.get(message_id) ?? (await buscarConversacion(llave, accountId, para))
    if (!conv) throw new Error('No encontré la conversación en Zernio')
    const ruta = `/conversations/${conv}/messages/${encodeURIComponent(message_id)}/reactions`
    await pedirZernio(llave, emoji ? 'POST' : 'DELETE', ruta, emoji ? { emoji } : undefined)
    return { messages: [{ id: message_id }] }
  }

  const conv = conversaciones.get(`${accountId}:${digitos(para) || para}`)
  if (!conv && body.recipient) {
    // Cliente con nombre de usuario y sin teléfono: solo se le contesta
    // dentro de su conversación.
    throw new Error('Este cliente no comparte su teléfono. Contesta cuando vuelva a escribir.')
  }
  const contexto = body.context as { message_id: string } | undefined
  const r = await pedirZernio<{ messageId: string }>(llave, 'POST', '/messages', {
    ...(conv ? { conversationId: conv } : { accountId, to: `+${digitos(para)}` }),
    ...contenidoZernio(body),
    ...(contexto ? { replyTo: contexto.message_id } : {}),
  })
  return { messages: [{ id: r.messageId }] }
}

// ============================================================
// Cuentas
// ============================================================

export interface NumeroZernio {
  id: string
  numero: string
  nombre: string
  prueba: boolean
}

/** Números de WhatsApp conectados en Zernio, más el número de prueba. */
export async function listarNumeros(llave: string): Promise<NumeroZernio[]> {
  const [cuentas, telefonos] = await Promise.all([
    pedirZernio<{ data: { id: string; username: string | null; displayName: string | null }[] }>(
      llave,
      'GET',
      '/accounts?platform=whatsapp&limit=100',
    ),
    pedirZernio<{ sandbox: { phoneNumber: string; accountId: string | null } | null }>(
      llave,
      'GET',
      '/phone-numbers',
    ).catch(() => null),
  ])
  const numeros: NumeroZernio[] = cuentas.data.map((c) => ({
    id: c.id,
    numero: c.username ?? '',
    nombre: c.displayName ?? c.username ?? 'WhatsApp',
    prueba: false,
  }))
  const sandbox = telefonos?.sandbox
  if (sandbox?.accountId) {
    numeros.push({
      id: sandbox.accountId,
      numero: sandbox.phoneNumber,
      nombre: 'Número de prueba de Zernio',
      prueba: true,
    })
  }
  return numeros
}

export const EVENTOS_ZERNIO = [
  'message.received',
  'message.sent',
  'message.delivered',
  'message.read',
  'message.failed',
  'reaction.received',
  'whatsapp.template.status_updated',
]

// ============================================================
// Entrada
// ============================================================

const TOLERANCIA_S = 300

/** Standard Webhooks: HMAC-SHA256 de `{id}.{timestamp}.{cuerpo crudo}`. */
export function firmaZernioValida(
  cuerpo: string,
  headers: Headers,
  secreto: string,
  ahora = Date.now(),
): boolean {
  const id = headers.get('webhook-id') ?? ''
  const ts = headers.get('webhook-timestamp') ?? ''
  if (!id || !/^\d+$/.test(ts) || Math.abs(ahora / 1000 - Number(ts)) > TOLERANCIA_S) return false
  const llave = secreto.startsWith('whsec_')
    ? Buffer.from(secreto.slice(6), 'base64')
    : Buffer.from(secreto)
  if (llave.length === 0) return false
  const esperada = crypto.createHmac('sha256', llave).update(`${id}.${ts}.${cuerpo}`).digest()
  return (headers.get('webhook-signature') ?? '').split(' ').some((parte) => {
    if (!parte.startsWith('v1,')) return false
    const recibida = Buffer.from(parte.slice(3), 'base64')
    return recibida.length === esperada.length && crypto.timingSafeEqual(recibida, esperada)
  })
}

interface AdjuntoZernio {
  type?: string
  url?: string
  payload?: { mime_type?: string; mimeType?: string; filename?: string }
}

export interface EventoZernio {
  id: string
  type: string
  test?: boolean
  createdAt: string
  data: {
    accountId?: string
    reason?: string
    conversation?: { id: string; participantId: string | null }
    sender?: {
      id: string
      name: string | null
      phoneNumber?: string
      businessScopedUserId?: string
      parentBusinessScopedUserId?: string
      whatsappUsername?: string
    }
    metadata?: {
      standby?: boolean
      source?: string
      interactiveType?: string
      interactiveId?: string
      buttonPayload?: string
      quotedMessageId?: string
      quotedMessage?: { platformMessageId?: string }
      referral?: unknown
    }
    object: {
      id: string
      messageId?: string
      conversationId?: string
      accountId?: string
      platform?: string
      message?: string | null
      sentVia?: string | null
      sentAt?: string
      createdAt?: string
      attachments?: AdjuntoZernio[]
      deliveryError?: { code?: number; title?: string; message?: string }
      emoji?: string
      action?: string
      senderId?: string
      reactedAt?: string
      name?: string
      language?: string
      status?: string
      rejectedReason?: string
    }
  }
}

const TIPO_META: Record<string, string> = {
  image: 'image',
  photo: 'image',
  video: 'video',
  audio: 'audio',
  voice: 'audio',
  file: 'document',
  document: 'document',
  sticker: 'sticker',
}
const MIME: Record<string, string> = {
  image: 'image/jpeg',
  video: 'video/mp4',
  audio: 'audio/ogg',
  document: 'application/octet-stream',
  sticker: 'image/webp',
}

const segundos = (iso: string | undefined) =>
  String(Math.floor((iso ? Date.parse(iso) || Date.now() : Date.now()) / 1000))

/** El dueño contestó desde la app WhatsApp Business de su teléfono. */
export function esRespuestaDelTelefono(e: EventoZernio): boolean {
  return e.type === 'message.sent' && e.data.metadata?.source === 'whatsapp_business_app'
}

/**
 * Convierte un evento de Zernio en una entrada de webhook de Meta. Los
 * adjuntos llevan la URL en lugar del id: `parseMessageContent` la descarga.
 * Devuelve null para lo que el CRM no usa.
 */
export function aEntradaMeta(e: EventoZernio) {
  const o = e.data.object
  const cuenta = o.accountId ?? e.data.accountId
  if (!cuenta) return null
  const entrada = (value: unknown, field = 'messages') => ({
    id: cuenta,
    changes: [{ field, value }],
  })
  const metadata = { display_phone_number: '', phone_number_id: cuenta }

  if (e.type === 'whatsapp.template.status_updated') {
    return entrada(
      {
        event: o.status,
        message_template_id: o.id,
        message_template_name: o.name,
        message_template_language: o.language,
        reason: o.rejectedReason ?? (e.data.reason === 'NONE' ? undefined : e.data.reason),
      },
      'message_template_status_update',
    )
  }

  const estado = { 'message.delivered': 'delivered', 'message.read': 'read', 'message.failed': 'failed' }[
    e.type
  ]
  if (estado) {
    const err = o.deliveryError
    return entrada({
      messaging_product: 'whatsapp',
      metadata,
      statuses: [
        {
          id: o.id,
          status: estado,
          timestamp: segundos(e.createdAt),
          recipient_id: e.data.conversation?.participantId ?? '',
          ...(err
            ? {
                errors: [
                  { code: err.code ?? 0, title: err.title ?? '', error_data: { details: err.message } },
                ],
              }
            : {}),
        },
      ],
    })
  }

  if (e.type !== 'message.received' && e.type !== 'reaction.received') return null
  // En espera: otra app atiende la conversación y el bot no debe tocarla.
  if (e.data.metadata?.standby) return null

  const s = e.data.sender
  const participante = s?.phoneNumber ?? s?.id ?? o.senderId ?? ''
  const esTelefono = /^\+?\d{7,15}$/.test(participante)
  const citado = e.data.metadata?.quotedMessage?.platformMessageId ?? e.data.metadata?.quotedMessageId
  const base = {
    id: o.id,
    ...(esTelefono ? { from: digitos(participante) } : {}),
    ...(s?.businessScopedUserId ? { from_user_id: s.businessScopedUserId } : {}),
    ...(s?.parentBusinessScopedUserId ? { from_parent_user_id: s.parentBusinessScopedUserId } : {}),
    timestamp: segundos(o.sentAt ?? o.reactedAt ?? o.createdAt ?? e.createdAt),
    ...(citado ? { context: { id: citado } } : {}),
    ...(e.data.metadata?.referral ? { referral: e.data.metadata.referral } : {}),
  }
  const contacts = [
    {
      profile: { name: s?.name ?? undefined, username: s?.whatsappUsername },
      ...(esTelefono ? { wa_id: digitos(participante) } : {}),
      ...(s?.businessScopedUserId ? { user_id: s.businessScopedUserId } : {}),
    },
  ]
  const mensaje = (extra: Cuerpo) =>
    entrada({ messaging_product: 'whatsapp', metadata, contacts, messages: [{ ...base, ...extra }] })

  if (e.type === 'reaction.received') {
    return mensaje({
      type: 'reaction',
      reaction: { message_id: o.messageId, emoji: o.action === 'removed' ? '' : o.emoji },
    })
  }

  const texto = o.message ?? ''
  const m = e.data.metadata
  if (m?.interactiveId) {
    const clave = m.interactiveType === 'list_reply' ? 'list_reply' : 'button_reply'
    return mensaje({
      type: 'interactive',
      interactive: { type: clave, [clave]: { id: m.interactiveId, title: texto } },
    })
  }
  if (m?.buttonPayload) return mensaje({ type: 'button', button: { text: texto, payload: m.buttonPayload } })

  const adjunto = o.attachments?.find((a) => a.url)
  if (adjunto) {
    const tipo = TIPO_META[adjunto.type ?? ''] ?? 'document'
    const mime = adjunto.payload?.mime_type ?? adjunto.payload?.mimeType ?? MIME[tipo]
    return mensaje({
      type: tipo,
      [tipo]: {
        id: adjunto.url,
        mime_type: mime,
        ...(texto ? { caption: texto } : {}),
        ...(adjunto.payload?.filename ? { filename: adjunto.payload.filename } : {}),
      },
    })
  }
  return mensaje({ type: 'text', text: { body: texto } })
}

const MAX_ADJUNTO = 16 * 1024 * 1024
const MAX_SALTOS = 3

/** Descarga un adjunto. La llave solo viaja a servidores de Zernio. */
export async function descargarAdjunto(
  url: string,
  llave: string,
): Promise<{ bytes: Buffer; mime: string | null }> {
  const api = new URL(baseZernio())
  let destino = new URL(url)
  for (let salto = 0; salto <= MAX_SALTOS; salto++) {
    const deZernio = destino.host === api.host || destino.hostname.endsWith('.zernio.com')
    if (destino.protocol !== 'https:' && destino.host !== api.host) break
    const res = await pinnedFetch(
      destino.toString(),
      {
        headers: deZernio ? { Authorization: `Bearer ${llave}` } : {},
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
      },
      // Solo el servidor de `ZERNIO_API_URL` puede ser privado (pruebas).
      { maxResponseBytes: MAX_ADJUNTO, allowPrivateHosts: [api.hostname] },
    )
    const siguiente = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && siguiente) {
      await res.body?.cancel()
      destino = new URL(siguiente, destino)
      continue
    }
    if (!res.ok) throw new Error(`El adjunto respondió ${res.status}`)
    return { bytes: Buffer.from(await res.arrayBuffer()), mime: res.headers.get('content-type') }
  }
  throw new Error('No pude descargar el adjunto')
}
