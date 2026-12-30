import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { UnauthorizedError, requireRole } from '@/lib/auth/account'
import { MAX_PRODUCTOS, type Negocio } from '@/lib/bot/negocio'
import { Carta, type Fila } from './carta'

export const metadata: Metadata = { title: 'Carta' }

export default async function PaginaCarta() {
  const { supabase, accountId, role } = await requireRole('viewer').catch((err: unknown) => {
    if (err instanceof UnauthorizedError) redirect('/login')
    throw err
  })
  const [{ data: filas, error }, { data: perfil }] = await Promise.all([
    supabase
      .from('products')
      .select('id, slug, name, description, ingredients, price, category, photo_url, is_available, stock_today, position')
      .eq('account_id', accountId)
      .order('position')
      .limit(MAX_PRODUCTOS),
    supabase.from('business_profiles').select('data').eq('account_id', accountId).maybeSingle(),
  ])
  if (error) throw error
  return (
    <Carta
      inicial={(filas ?? []) as Fila[]}
      accountId={accountId}
      moneda={(perfil?.data as Negocio | undefined)?.moneda ?? 'USD'}
      puedeEditar={role !== 'viewer'}
    />
  )
}
