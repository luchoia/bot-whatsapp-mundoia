import type { SupabaseClient } from '@supabase/supabase-js'
import { FICHA_VACIA, type Ficha } from './ficha'
import type { Producto } from './negocio'
import type { EtapasCrm, NegocioPublicado } from './publicado'

/** Lo que guarda `conversations.bot_ficha`. */
export type FichaGuardada = Ficha & {
  deal_id?: string
  /** Unidades de este pedido que ya salieron de «quedan hoy». */
  apartado?: Ficha['items']
}

/** La carta como la ve este cliente: lo que ya apartó sigue siendo suyo. */
export function conApartado(carta: Producto[], apartado: Ficha['items'] = []): Producto[] {
  const suyo = new Map(apartado.map((i) => [i.id, i.cantidad]))
  return carta.map((p) =>
    p.quedan !== null && suyo.has(p.id) ? { ...p, quedan: p.quedan + suyo.get(p.id)! } : p,
  )
}

/** Cuánto hay que descontar para pasar de un pedido a otro. */
export function diferencia(antes: Ficha['items'], ahora: Ficha['items']): Ficha['items'] {
  const total = new Map(ahora.map((i) => [i.id, i.cantidad]))
  for (const i of antes) total.set(i.id, (total.get(i.id) ?? 0) - i.cantidad)
  return [...total].map(([id, cantidad]) => ({ id, cantidad })).filter((i) => i.cantidad !== 0)
}

export const columnaDe = (ficha: Ficha, humano: boolean): keyof EtapasCrm => {
  if (humano) return 'humano'
  if (ficha.etapa === 'pedido') return 'pedido'
  return ficha.etapa === 'cotizado' ? 'cotizado' : 'pregunta'
}

export function tituloDe(ficha: Ficha, nombres: Map<string, string>): string {
  const pedido = ficha.items.map((i) => `${i.cantidad} × ${nombres.get(i.id) ?? i.id}`).join(', ')
  return (pedido || ficha.resumen || 'Consulta por WhatsApp').slice(0, 120)
}

/** La ficha guardada. Si el dueño ya cerró esa venta, empieza una nueva. */
export async function abrirFicha(
  db: SupabaseClient,
  accountId: string,
  guardada: FichaGuardada | null,
): Promise<FichaGuardada> {
  if (!guardada) return FICHA_VACIA
  if (!guardada.deal_id) return guardada
  const { data } = await db
    .from('deals')
    .select('status')
    .eq('id', guardada.deal_id)
    .eq('account_id', accountId)
    .maybeSingle()
  return data?.status === 'open' ? guardada : FICHA_VACIA
}

/** Crea o actualiza la venta del cliente en el embudo. Devuelve su id. */
export async function guardarVenta(
  db: SupabaseClient,
  args: {
    accountId: string
    userId: string
    contactId: string
    conversationId: string
    publicado: NegocioPublicado
    ficha: FichaGuardada
    humano: boolean
    motivo: string
  },
): Promise<string | undefined> {
  const { accountId, publicado, ficha, humano, motivo } = args
  const { etapas, pipelineId, carta, negocio } = publicado
  const columna = columnaDe(ficha, humano)
  const destino = etapas[columna]
  if (!pipelineId || !destino) return ficha.deal_id

  const notas = [
    ficha.resumen,
    motivo && `Pasó a una persona: ${motivo}`,
    ficha.entrega && `Entrega: ${ficha.entrega}${ficha.a_domicilio ? ' (a domicilio)' : ''}`,
    ficha.notas && `Notas: ${ficha.notas}`,
  ]
    .filter(Boolean)
    .join('\n')
  const datos = {
    title: tituloDe(ficha, new Map(carta.map((p) => [p.id, p.nombre]))),
    value: ficha.total,
    currency: negocio.moneda,
    notes: notas,
  }

  if (ficha.deal_id) {
    const { data: actual } = await db
      .from('deals')
      .select('stage_id')
      .eq('id', ficha.deal_id)
      .eq('account_id', accountId)
      .maybeSingle()
    // Si el dueño movió la venta a una etapa suya, el bot no la regresa.
    // Tampoco baja un pedido confirmado a una etapa anterior.
    const orden = [etapas.pregunta, etapas.cotizado, etapas.pedido]
    const desde = orden.indexOf(actual?.stage_id)
    const mueve =
      actual?.stage_id === etapas.humano || (desde >= 0 && (humano || orden.indexOf(destino) > desde))
    const { error } = await db
      .from('deals')
      .update({ ...datos, ...(mueve ? { stage_id: destino } : {}) })
      .eq('id', ficha.deal_id)
      .eq('account_id', accountId)
    if (error) throw error
    return ficha.deal_id
  }

  const { data, error } = await db
    .from('deals')
    .insert({
      ...datos,
      account_id: accountId,
      user_id: args.userId,
      pipeline_id: pipelineId,
      stage_id: destino,
      contact_id: args.contactId,
      conversation_id: args.conversationId,
      status: 'open',
    })
    .select('id')
    .single()
  if (error) throw error
  return data.id
}
