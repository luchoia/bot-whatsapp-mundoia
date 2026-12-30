import { NextResponse, after } from 'next/server'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  findOrCreateContact,
  findOrCreateConversation,
  processWebhook,
  supabaseAdmin,
  type WhatsAppWebhookEntry,
} from '@/lib/whatsapp/process-webhook'
import { resolveInboundIdentity } from '@/lib/whatsapp/wa-identity'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'
import {
  aEntradaMeta,
  esRespuestaDelTelefono,
  firmaZernioValida,
  recordarConversacion,
  type EventoZernio,
} from '@/lib/whatsapp/zernio'

// El bot contesta después del 200, dentro de este tiempo.
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Mensajes de WhatsApp que llegan por Zernio. `cuenta` es la cuenta del CRM. */
export async function POST(request: Request, { params }: { params: Promise<{ cuenta: string }> }) {
  const { cuenta } = await params
  const crudo = await readCappedBody(request)
  if (crudo === null) return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  if (!UUID.test(cuenta)) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const { data: config, error } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('account_id, user_id, phone_number_id, zernio_webhook_secret')
    .eq('account_id', cuenta)
    .eq('provider', 'zernio')
    .maybeSingle()
  // Con un 500, Zernio lo intenta otra vez más tarde.
  if (error) return NextResponse.json({ error: 'Database error' }, { status: 500 })
  if (
    !config?.zernio_webhook_secret ||
    !firmaZernioValida(crudo, request.headers, decrypt(config.zernio_webhook_secret))
  ) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let evento: EventoZernio
  try {
    evento = JSON.parse(crudo)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const o = evento.data?.object
  const deEsteNumero = (o?.accountId ?? evento.data?.accountId) === config.phone_number_id
  if (o && deEsteNumero && !evento.test) {
    after(async () => {
      try {
        await procesar(evento, config)
      } catch (err) {
        console.error('[zernio] no pude procesar el evento', evento.type, err)
      }
    })
  }
  return NextResponse.json({ status: 'received' })
}

async function procesar(
  e: EventoZernio,
  config: { account_id: string; user_id: string; phone_number_id: string },
) {
  const conversationId = e.data.object.conversationId ?? e.data.conversation?.id
  const participante =
    e.data.sender?.phoneNumber ?? e.data.sender?.id ?? e.data.conversation?.participantId
  if (e.type === 'message.received' && conversationId && participante) {
    recordarConversacion({
      accountId: config.phone_number_id,
      participante,
      conversationId,
      messageId: e.data.object.id,
    })
  }
  if (esRespuestaDelTelefono(e)) return guardarRespuestaDelTelefono(e, config)

  const entrada = aEntradaMeta(e)
  if (entrada) {
    // La firma ya se revisó arriba con el secreto de esta cuenta.
    await processWebhook(
      { entry: [entrada as unknown as WhatsAppWebhookEntry] },
      { secret: 'zernio', hasOtherApps: false },
    )
  }
}

/** Lo que el dueño contesta desde su teléfono también queda en el CRM. */
async function guardarRespuestaDelTelefono(
  e: EventoZernio,
  config: { account_id: string; user_id: string },
) {
  const participante = e.data.conversation?.participantId ?? ''
  if (!/^\+?\d{7,15}$/.test(participante)) return
  const { account_id, user_id } = config
  const contacto = await findOrCreateContact(account_id, user_id, resolveInboundIdentity({ from: participante }))
  if (!contacto) return
  const conv = await findOrCreateConversation(account_id, user_id, contacto.contact.id)
  if (!conv) return

  const o = e.data.object
  const texto = o.message || (o.attachments?.length ? '[archivo enviado desde el teléfono]' : '')
  const cuando = new Date(o.sentAt ?? o.createdAt ?? e.createdAt).toISOString()
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('messages')
    .upsert(
      {
        conversation_id: conv.conversation.id,
        sender_type: 'agent',
        content_type: 'text',
        content_text: texto,
        message_id: o.id,
        status: 'sent',
        created_at: cuando,
      },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true },
    )
    .select('id')
  if (error) throw error
  if (!data?.length) return
  await db
    .from('conversations')
    .update({ last_message_text: texto, last_message_at: cuando, followup_due_at: null })
    .eq('id', conv.conversation.id)
}
