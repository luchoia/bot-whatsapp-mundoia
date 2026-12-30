import { supabaseAdmin } from '@/lib/flows/admin-client'
import { engineSendText } from '@/lib/flows/meta-send'
import { engineSendTemplate } from '@/lib/automations/meta-send'
import { isPlaceholderContactName } from '@/lib/whatsapp/wa-identity'
import { plantillaAprobada } from './atender'
import type { FichaGuardada } from './crm'
import { leerPublicado } from './publicado'
import { dentroDeVentana, mensajeSeguimiento, puedePlantilla, tocaSeguir, valoresPlantilla } from './seguimiento'

const POR_VUELTA = 50

interface Pendiente {
  id: string
  account_id: string
  user_id: string
  contact_id: string
  followup_due_at: string
  last_inbound_at: string
  last_reply_at: string | null
  bot_ficha: FichaGuardada
  ai_autoreply_disabled: boolean
  contact: { name: string | null; phone: string | null } | null
}

/** Envía los recordatorios que ya tocan. Lo llama el cron cada cinco minutos. */
export async function enviarRecordatorios(ahora = new Date()) {
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('conversations')
    .select(
      'id, account_id, user_id, contact_id, followup_due_at, last_inbound_at, last_reply_at, bot_ficha, ai_autoreply_disabled, contact:contacts(name, phone)',
    )
    .lte('followup_due_at', ahora.toISOString())
    .order('followup_due_at')
    .limit(POR_VUELTA)
  if (error) throw error

  let enviados = 0
  for (const c of (data ?? []) as unknown as Pendiente[]) {
    try {
      if (await enviarUno(db, c, ahora)) enviados++
    } catch (err) {
      console.error(`[bot] no salió el recordatorio de la conversación ${c.id}:`, err)
    }
  }
  return { revisados: data?.length ?? 0, enviados }
}

async function enviarUno(db: ReturnType<typeof supabaseAdmin>, c: Pendiente, ahora: Date): Promise<boolean> {
  // Se aparta antes de enviar: dos vueltas del cron no escriben dos veces, y
  // un envío que falla no se repite.
  const { data: apartado } = await db
    .from('conversations')
    .update({ followup_due_at: null })
    .eq('id', c.id)
    .eq('followup_due_at', c.followup_due_at)
    .select('id')
  if (!apartado?.length || c.ai_autoreply_disabled) return false

  const publicado = await leerPublicado(db, c.account_id)
  if (!publicado || !tocaSeguir(c.bot_ficha, publicado.negocio)) return false

  // Una persona ya siguió la conversación.
  const { data: humano } = await db
    .from('messages')
    .select('id')
    .eq('conversation_id', c.id)
    .eq('sender_type', 'agent')
    .gte('created_at', c.last_inbound_at)
    .limit(1)
  if (humano?.length) return false

  const { negocio, carta } = publicado
  const nombre = c.contact && !isPlaceholderContactName(c.contact) ? (c.contact.name ?? '') : ''
  const envio = { accountId: c.account_id, userId: c.user_id, conversationId: c.id, contactId: c.contact_id }

  if (dentroDeVentana(new Date(c.last_inbound_at), ahora)) {
    await engineSendText({
      ...envio,
      text: mensajeSeguimiento(negocio, c.bot_ficha, carta, nombre),
      aiGenerated: true,
    })
  } else {
    if (!puedePlantilla(c.bot_ficha, c.contact?.phone)) return false
    const plantilla = await plantillaAprobada(db, c.account_id, negocio.seguimiento.plantilla)
    if (!plantilla) return false
    await engineSendTemplate({
      ...envio,
      templateName: plantilla.name,
      language: plantilla.language,
      params: valoresPlantilla(negocio, c.bot_ficha, carta, nombre),
    })
  }
  await db.from('conversations').update({ followup_sent_at: ahora.toISOString() }).eq('id', c.id)
  return true
}
