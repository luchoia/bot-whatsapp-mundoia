import type { SupabaseClient } from '@supabase/supabase-js'
import type { Negocio, Producto } from './negocio'

export type EtapasCrm = Partial<Record<'pregunta' | 'cotizado' | 'pedido' | 'humano', string>>

export interface NegocioPublicado {
  negocio: Negocio
  carta: Producto[]
  pipelineId: string | null
  etapas: EtapasCrm
}

/** Negocio y carta desde Supabase. Null si la cuenta no publicó su negocio. */
export async function leerPublicado(
  db: SupabaseClient,
  accountId: string,
): Promise<NegocioPublicado | null> {
  const { data: perfil, error } = await db
    .from('business_profiles')
    .select('data, pipeline_id, stages')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw error
  if (!perfil) return null

  const { data: filas, error: errorCarta } = await db
    .from('products')
    .select('slug, name, description, ingredients, price, category, photo_url, is_available, stock_today')
    .eq('account_id', accountId)
    .order('position')
    .limit(300)
  if (errorCarta) throw errorCarta

  return {
    negocio: perfil.data as Negocio,
    pipelineId: perfil.pipeline_id,
    etapas: (perfil.stages ?? {}) as EtapasCrm,
    carta: (filas ?? []).map((p) => ({
      id: p.slug,
      nombre: p.name,
      descripcion: p.description,
      ingredientes: p.ingredients,
      precio: Number(p.price),
      categoria: p.category,
      foto: p.photo_url,
      disponible: p.is_available,
      quedan: p.stock_today,
    })),
  }
}
