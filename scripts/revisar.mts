/**
 * Dice qué está listo, qué falta y cuál es el siguiente paso. No cambia nada.
 *
 *   npm run revisar
 */
import { existsSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { leerDatos, leerPublicado } from './comun.mts'

let siguiente = ''
/** El primer paso que falla es el siguiente. */
function paso(ok: boolean, texto: string, arreglo = '') {
  console.log(`${ok ? '✓' : '✗'} ${texto}`)
  if (!ok) siguiente ||= arreglo
}

async function main() {
  paso(existsSync('node_modules'), 'Programas instalados', 'npm install')
  let plantilla = ''
  try {
    const { negocio, carta } = leerDatos()
    plantilla = negocio.seguimiento.activo ? negocio.seguimiento.plantilla : ''
    paso(true, `Negocio: ${negocio.nombre}, ${carta.length} productos`)
  } catch (e) {
    paso(false, `Negocio: ${(e as Error).message}`, 'Corrige los archivos de la carpeta negocio/')
  }
  const llave = (nombre: string, servicio: string) =>
    paso(Boolean(process.env[nombre]), `Llave de ${servicio}`, `Pega la llave de ${servicio} en http://localhost:3000/llaves`)
  llave('OPENROUTER_API_KEY', 'OpenRouter')

  console.log('\nPara conectarlo a WhatsApp')
  llave('SUPABASE_ACCESS_TOKEN', 'Supabase')
  llave('VERCEL_TOKEN', 'Vercel')

  const d = leerPublicado()
  const sitio = d.NEXT_PUBLIC_SITE_URL
  const responde = sitio
    ? await fetch(`${sitio}/login`, { redirect: 'manual', signal: AbortSignal.timeout(20_000) }).then((r) => r.ok, () => false)
    : false
  paso(responde, sitio ? `CRM publicado: ${sitio}` : 'CRM publicado', 'npm run publicar')

  if (responde) {
    const db = createClient(d.NEXT_PUBLIC_SUPABASE_URL!, d.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
    const [wa, ia, pl, chats] = await Promise.all([
      db.from('whatsapp_config').select('status').eq('status', 'connected').limit(1),
      db.from('ai_configs').select('is_active, auto_reply_enabled').limit(1),
      db.from('message_templates').select('status').eq('name', plantilla).limit(1),
      db.from('conversations').select('id', { count: 'exact', head: true }),
    ])
    paso(Boolean(wa.data?.length), 'Número de WhatsApp', `Conecta tu número en ${sitio}/settings?tab=whatsapp`)
    paso(
      Boolean(ia.data?.[0]?.is_active && ia.data[0].auto_reply_enabled),
      'Bot encendido',
      `Enciende la respuesta automática en ${sitio}/agents`,
    )
    if (plantilla) {
      const estado = pl.data?.[0]?.status
      paso(
        estado === 'APPROVED',
        `Plantilla de seguimiento${estado ? `: ${estado}` : ''}`,
        estado === 'PENDING'
          ? 'Espera: WhatsApp está revisando la plantilla'
          : `Envía la plantilla en ${sitio}/settings?tab=whatsapp`,
      )
    }
    paso(Boolean(chats.count), `Chats recibidos: ${chats.count ?? 0}`, 'Escríbele a tu número desde otro teléfono')
  }
  console.log(siguiente ? `\nSiguiente: ${siguiente}` : '\nTodo listo.')
}

main().catch((e: Error) => {
  console.error(`✗ ${e.message}`)
  process.exitCode = 1
})
