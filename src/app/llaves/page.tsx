import type { Metadata } from 'next'
import { Urbanist } from 'next/font/google'
import { notFound } from 'next/navigation'
import { ExternalLink } from 'lucide-react'
import { leerAcceso, modoPrueba } from '@/lib/bot/local'
import { CampoLlave, type DatosLlave } from './campo-llave'
import { Copiar } from './copiar'
import estilos from './llaves.module.css'

const titulos = Urbanist({ subsets: ['latin'], weight: '900' })

export const metadata: Metadata = { title: 'Tus llaves' }
export const dynamic = 'force-dynamic'

const LLAVES: DatosLlave[] = [
  { nombre: 'OPENROUTER_API_KEY', servicio: 'OpenRouter', crear: 'https://openrouter.ai/settings/keys' },
  { nombre: 'SUPABASE_ACCESS_TOKEN', servicio: 'Supabase', crear: 'https://supabase.com/dashboard/account/tokens' },
  { nombre: 'VERCEL_TOKEN', servicio: 'Vercel', crear: 'https://vercel.com/account/settings/tokens' },
]

export default async function PaginaLlaves() {
  if (!modoPrueba()) notFound()
  const acceso = await leerAcceso()
  return (
    <main className={estilos.pagina}>
      <h1 className={titulos.className}>
        Tus llaves<span>.</span>
      </h1>
      {acceso && (
        <section className={estilos.campo}>
          <h2 className={estilos.titulo}>Tu CRM</h2>
          <Copiar nombre="Correo" valor={acceso.correo} />
          <Copiar nombre="Contraseña" valor={acceso.clave} oculto />
          <a href={`${acceso.sitio}/settings?tab=whatsapp`} target="_blank" rel="noreferrer">
            {acceso.sitio.replace('https://', '')} <ExternalLink size={14} />
          </a>
        </section>
      )}
      {LLAVES.map((l) => (
        <CampoLlave key={l.nombre} llave={l} puesta={Boolean(process.env[l.nombre])} />
      ))}
      <p>Se guardan solo en esta computadora, en el archivo .env.local.</p>
    </main>
  )
}
