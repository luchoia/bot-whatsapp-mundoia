import { supabaseAdmin } from '@/lib/flows/admin-client'
import { engineSendMedia, engineSendText, loadAccountMetaCredentials } from '@/lib/flows/meta-send'
import { loadAiConfig } from '@/lib/ai/config'
import { logAiUsage } from '@/lib/ai/usage'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { parseMediaUrl } from '@/lib/storage/media-ref'
import { sendTypingIndicator } from '@/lib/whatsapp/meta-api'
import { isPlaceholderContactName } from '@/lib/whatsapp/wa-identity'
import { MENSAJE_HUMANO, pensar, type Respuesta, type Turno } from './cerebro'
import { abrirFicha, conApartado, diferencia, guardarVenta, type FichaGuardada } from './crm'
import { quienAtiende } from './humano'
import { ErrorIA } from './modelo'
import { formatoPrecio } from './negocio'
import { leerPublicado } from './publicado'
import { cuandoSeguir, puedePlantilla, tocaSeguir } from './seguimiento'

type Db = ReturnType<typeof supabaseAdmin>

interface Args {
  accountId: string
  conversationId: string
  contactId: string
  configOwnerUserId: string
  inboundMessageId: string
}

/** Respuestas por cliente cada 24 horas. Protege el saldo del dueño. */
const MAX_RESPUESTAS_DIA = 40
/** La gente escribe en varios mensajes: se espera al último. */
const ESPERA_MS = Number(process.env.BOT_ESPERA_MS ?? 3_000)
const MAX_TURNOS = 24
const MAX_FOTOS = 2
const MAX_FOTO_BYTES = 5 * 1024 * 1024
const UNA_SEMANA_MS = 7 * 24 * 3_600_000

interface Fila {
  message_id: string | null
  sender_type: 'customer' | 'agent' | 'bot'
  content_type: string
  content_text: string | null
  media_url: string | null
  media_type: string | null
  created_at: string
}

const NOMBRE_TIPO: Record<string, string> = {
  image: '[foto]',
  audio: '[nota de voz]',
  video: '[video]',
  document: '[archivo]',
}

/** Últimos mensajes, del más viejo al más nuevo. */
async function historial(db: Db, conversationId: string): Promise<Fila[]> {
  const { data, error } = await db
    .from('messages')
    .select('message_id, sender_type, content_type, content_text, media_url, media_type, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(MAX_TURNOS)
  if (error) throw error
  return (data as Fila[]).reverse()
}

/** Mensajes del cliente que nadie ha contestado. */
export function sinContestar(filas: Fila[]): Fila[] {
  const ultimaNuestra = filas.findLastIndex((f) => f.sender_type !== 'customer')
  return filas.slice(ultimaNuestra + 1)
}

async function bajarFoto(db: Db, accountId: string, fila: Fila): Promise<string | null> {
  const ref = parseMediaUrl(fila.media_url)
  if (!ref || ref.owner.id !== accountId.toLowerCase()) return null
  const { data, error } = await db.storage.from(ref.bucket).download(ref.path)
  if (error || !data || data.size > MAX_FOTO_BYTES) return null
  const tipo = fila.media_type?.startsWith('image/') ? fila.media_type : 'image/jpeg'
  return `data:${tipo};base64,${Buffer.from(await data.arrayBuffer()).toString('base64')}`
}

async function escribiendo(db: Db, accountId: string, messageId: string) {
  try {
    await sendTypingIndicator({ ...(await loadAccountMetaCredentials(db, accountId)), messageId })
  } catch (err) {
    console.warn('[bot] no pude mostrar «escribiendo»:', err instanceof Error ? err.message : err)
  }
}

/**
 * Contesta un mensaje de WhatsApp con las seis piezas. Devuelve false si la
 * cuenta no tiene un negocio publicado: entonces sigue la IA original.
 * Nunca lanza un error.
 */
export async function atenderConBot(args: Args): Promise<boolean> {
  try {
    return await atender(args)
  } catch (err) {
    console.error('[bot] no pude atender el mensaje:', err)
    return true
  }
}

async function atender(args: Args): Promise<boolean> {
  const { accountId, conversationId, contactId, configOwnerUserId, inboundMessageId } = args
  const db = supabaseAdmin()

  const publicado = await leerPublicado(db, accountId)
  if (!publicado) return false
  const config = await loadAiConfig(accountId)
  if (!config?.autoReplyEnabled || config.provider !== 'openai_compatible') return false

  // El cliente volvió a escribir: el recordatorio ya no hace falta.
  await db
    .from('conversations')
    .update({ followup_due_at: null })
    .eq('id', conversationId)
    .not('followup_due_at', 'is', null)

  if (ESPERA_MS > 0) await new Promise((r) => setTimeout(r, ESPERA_MS))

  const filas = await historial(db, conversationId)
  const esElUltimo = (f: Fila[]) =>
    f.findLast((x) => x.sender_type === 'customer')?.message_id === inboundMessageId
  if (!esElUltimo(filas)) return true

  const { data: conv, error } = await db
    .from('conversations')
    .select(
      'assigned_agent_id, ai_autoreply_disabled, ai_handoff_summary, bot_ficha, bot_resumed_at, followup_sent_at, last_inbound_at, contact:contacts(name, phone, wa_username, wa_user_id)',
    )
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .single()
  if (error) throw error

  const { data: humanos } = await db
    .from('messages')
    .select('created_at')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'agent')
    .order('created_at', { ascending: false })
    .limit(1)
  const turno = quienAtiende({
    pausado: conv.ai_autoreply_disabled,
    porElBot: Boolean(conv.ai_handoff_summary),
    asignado: Boolean(conv.assigned_agent_id),
    ultimoHumano: humanos?.[0] ? new Date(humanos[0].created_at) : null,
    reanudado: conv.bot_resumed_at ? new Date(conv.bot_resumed_at) : null,
    ahora: new Date(),
  })
  if (turno === 'humano') return true
  if (turno === 'reanudar') {
    await db
      .from('conversations')
      .update({ ai_autoreply_disabled: false, ai_handoff_summary: null, assigned_agent_id: null })
      .eq('id', conversationId)
  }

  if (!checkRateLimit(`ai-autoreply:${accountId}`, RATE_LIMITS.aiAutoReplyAccount).success) {
    console.warn(`[bot] la cuenta ${accountId} pasó el límite de respuestas por minuto`)
    return true
  }

  const ficha = await abrirFicha(db, accountId, conv.bot_ficha as FichaGuardada | null)
  const envio = { accountId, userId: configOwnerUserId, conversationId, contactId }
  const pendientes = sinContestar(filas)

  const { data: reservada, error: errorReserva } = await db.rpc('reservar_respuesta_bot', {
    p_conversation_id: conversationId,
    p_max: MAX_RESPUESTAS_DIA,
  })
  if (errorReserva) throw errorReserva
  if (reservada !== true) {
    await pasarAPersona(db, args, config.handoffAgentId, 'Llegó al máximo de respuestas del día', ficha)
    return true
  }

  // Sin texto ni foto no hay nada que el modelo pueda leer.
  if (!pendientes.some((f) => f.content_type === 'image' || f.content_text?.trim())) {
    const audio = pendientes.some((f) => f.content_type === 'audio')
    await engineSendText({
      ...envio,
      aiGenerated: true,
      text: audio
        ? 'No puedo escuchar notas de voz todavía. ¿Me lo escribes?'
        : 'No puedo abrir ese archivo. ¿Me escribes qué necesitas?',
    })
    return true
  }

  await escribiendo(db, accountId, inboundMessageId)

  const conFoto = pendientes.filter((f) => f.content_type === 'image').slice(-MAX_FOTOS)
  const fotos = new Map<Fila, string>()
  await Promise.all(
    conFoto.map(async (f) => {
      const foto = await bajarFoto(db, accountId, f)
      if (foto) fotos.set(f, foto)
    }),
  )
  const turnos = filas.map((f): Turno => ({
    de: f.sender_type === 'customer' ? 'cliente' : 'negocio',
    texto: [NOMBRE_TIPO[f.content_type], f.content_text].filter(Boolean).join(' '),
    fotos: fotos.has(f) ? [fotos.get(f)!] : undefined,
  }))

  let r: Respuesta
  try {
    r = await pensar({
      negocio: publicado.negocio,
      carta: conApartado(publicado.carta, ficha.apartado),
      turnos,
      ficha,
      ia: { url: config.baseUrl ?? '', llave: config.apiKey, modelo: config.model },
    })
  } catch (err) {
    if (!(err instanceof ErrorIA)) throw err
    // Sin modelo no hay bot: el cliente no se queda esperando.
    await engineSendText({ ...envio, text: MENSAJE_HUMANO })
    await pasarAPersona(db, args, config.handoffAgentId, `El bot no pudo contestar. ${err.message}`, ficha)
    return true
  }
  await logAiUsage(db, {
    accountId,
    conversationId,
    mode: 'auto_reply',
    provider: config.provider,
    model: config.model,
    usage: { promptTokens: r.uso.entrada, completionTokens: r.uso.salida, totalTokens: r.uso.entrada + r.uso.salida },
  })

  // Llegó otro mensaje mientras el modelo pensaba: contesta el siguiente.
  if (!esElUltimo(await historial(db, conversationId))) return true

  await engineSendText({ ...envio, text: r.mensaje, aiGenerated: true })
  for (const p of r.mostrar) {
    if (!p.foto) continue
    await engineSendMedia({
      ...envio,
      kind: 'image',
      link: p.foto,
      caption: `${p.nombre} · ${formatoPrecio(p.precio, publicado.negocio.moneda)}`,
    }).catch((err) => console.error(`[bot] no salió la foto de ${p.nombre}:`, err))
  }

  const nueva: FichaGuardada = { ...ficha, ...r.ficha }
  const antes = ficha.apartado ?? []
  if (!r.humano && r.ficha.etapa === 'pedido') nueva.apartado = r.ficha.items
  else if (r.ficha.etapa === 'sin_interes') nueva.apartado = []
  const descuento = diferencia(antes, nueva.apartado ?? [])
  if (descuento.length) {
    const { error: errorCarta } = await db.rpc('descontar_carta', { p_account_id: accountId, p_items: descuento })
    if (errorCarta) throw errorCarta
  }

  // «Solo pregunta» no llena el embudo: se guarda desde que quiere algo.
  if (nueva.deal_id || r.humano || !['pregunta', 'sin_interes'].includes(r.ficha.etapa)) {
    nueva.deal_id = await guardarVenta(db, {
      ...args,
      userId: configOwnerUserId,
      publicado,
      ficha: nueva,
      humano: r.humano,
      motivo: r.motivo,
    })
  }

  const contacto = conv.contact as unknown as Parameters<typeof isPlaceholderContactName>[0] | null
  const reciente =
    conv.followup_sent_at && Date.now() - Date.parse(conv.followup_sent_at) < UNA_SEMANA_MS
  let seguir: Date | null = null
  if (!r.humano && !r.no_escribir && !reciente && tocaSeguir(r.ficha, publicado.negocio)) {
    const plantilla =
      puedePlantilla(r.ficha, contacto?.phone) &&
      (await plantillaAprobada(db, accountId, publicado.negocio.seguimiento.plantilla))
    seguir = cuandoSeguir(new Date(conv.last_inbound_at ?? Date.now()), publicado.negocio, Boolean(plantilla))
  }
  const { error: errorFicha } = await db
    .from('conversations')
    .update({ bot_ficha: nueva, followup_due_at: seguir?.toISOString() ?? null })
    .eq('id', conversationId)
  if (errorFicha) throw errorFicha

  if (r.ficha.nombre && contacto && isPlaceholderContactName(contacto)) {
    await db.from('contacts').update({ name: r.ficha.nombre }).eq('id', contactId).eq('account_id', accountId)
  }

  if (r.humano) {
    await pasarAPersona(db, args, config.handoffAgentId, r.motivo, nueva)
  } else if (r.ficha.etapa === 'pedido' && ficha.etapa !== 'pedido') {
    await db.from('notifications').insert({
      account_id: accountId,
      user_id: config.handoffAgentId ?? configOwnerUserId,
      type: 'bot_order',
      conversation_id: conversationId,
      contact_id: contactId,
      title: `Pedido nuevo: ${formatoPrecio(r.ficha.total, publicado.negocio.moneda)}`,
      body: r.ficha.resumen,
    })
  }
  return true
}

export async function plantillaAprobada(db: Db, accountId: string, nombre: string) {
  const { data } = await db
    .from('message_templates')
    .select('name, language')
    .eq('account_id', accountId)
    .eq('name', nombre)
    .eq('status', 'APPROVED')
    .limit(1)
  return (data?.[0] ?? null) as { name: string; language: string } | null
}

/** Pausa el bot, deja el resumen y asigna el chat. La asignación avisa. */
async function pasarAPersona(
  db: Db,
  args: Args,
  agente: string | null,
  motivo: string,
  ficha: FichaGuardada,
) {
  const { error } = await db
    .from('conversations')
    .update({
      ai_autoreply_disabled: true,
      ai_handoff_summary: [motivo, ficha.resumen].filter(Boolean).join('. '),
      assigned_agent_id: agente ?? args.configOwnerUserId,
      followup_due_at: null,
    })
    .eq('id', args.conversationId)
  if (error) throw error
}
