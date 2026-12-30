import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { UnauthorizedError, requireRole } from '@/lib/auth/account'
import { fotoLocal, iaLocal, leerCarpeta, modoPrueba } from '@/lib/bot/local'
import { leerPublicado } from '@/lib/bot/publicado'
import { Simulador } from './simulador'
import estilos from './simulador.module.css'

export const metadata: Metadata = { title: 'Simulador' }
// Lee `negocio/` en cada visita: Claude cambia la carta y se ve al recargar.
export const dynamic = 'force-dynamic'

async function datos() {
  if (modoPrueba()) {
    const { negocio, carta } = await leerCarpeta()
    return { negocio, carta: carta.map(fotoLocal), faltaLlave: !iaLocal() }
  }
  const { supabase, accountId } = await requireRole('agent')
  const publicado = await leerPublicado(supabase, accountId)
  if (!publicado?.carta.length) throw new Error('Publica tu negocio con: npm run publicar')
  return { negocio: publicado.negocio, carta: publicado.carta, faltaLlave: false }
}

export default async function PaginaSimulador() {
  const r = await datos().catch((err: unknown) => {
    if (err instanceof UnauthorizedError) redirect('/login')
    return { error: err instanceof Error ? err.message : 'Error desconocido' }
  })
  if ('error' in r) {
    return (
      <main className={estilos.error}>
        <h1>Hay algo que corregir</h1>
        <pre>{r.error}</pre>
      </main>
    )
  }
  return <Simulador {...r} local={modoPrueba()} />
}
