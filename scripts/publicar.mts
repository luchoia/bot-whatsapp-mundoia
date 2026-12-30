/**
 * Publica el bot: crea la base en Supabase, sube el negocio y la carta, y
 * publica el CRM en Vercel. Se puede correr las veces que haga falta: cada
 * paso revisa qué existe y sigue desde ahí.
 *
 *   npm run publicar -- --correo tu@correo.com   primera vez
 *   npm run publicar                             seguir o publicar cambios del código
 *   npm run publicar -- --negocio                subir solo negocio.json
 *   npm run publicar -- --carta                  subir negocio.json y reemplazar la carta
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { MODELO_BASE, URL_OPENROUTER, type Negocio, type Producto } from '../src/lib/bot/negocio.ts'
import { ErrorApi, apiSupabase, apiVercel, esperar, guardarPublicado, leerDatos, leerPublicado } from './comun.mts'

const { values: opciones } = parseArgs({
  options: {
    correo: { type: 'string' },
    org: { type: 'string' },
    region: { type: 'string', default: 'americas' },
    negocio: { type: 'boolean', default: false },
    carta: { type: 'boolean', default: false },
    'acepto-el-costo': { type: 'boolean', default: false },
  },
})

const datos = leerPublicado()
const listo = (texto: string) => console.log(`✓ ${texto}`)
const llave = (nombre: string) => {
  const v = process.env[nombre]?.trim()
  if (!v) throw new Error(`Falta ${nombre}. Abre http://localhost:3000/llaves y pégala ahí.`)
  return v
}

// ---------------------------------------------------------------- Supabase

async function crearProyecto(negocio: Negocio) {
  const supabase = apiSupabase()
  if (!datos.SUPABASE_REF) {
    const orgs = await supabase<{ id: string; slug: string; name: string }[]>('GET', '/v1/organizations')
    const org = opciones.org ? orgs.find((o) => o.slug === opciones.org) : orgs.length === 1 ? orgs[0] : null
    if (!org) {
      const lista = orgs.map((o) => `  --org ${o.slug}   (${o.name})`).join('\n')
      throw new Error(`Elige en qué organización de Supabase va el proyecto y corre otra vez:\n${lista}`)
    }
    const { plan } = await supabase<{ plan?: string }>('GET', `/v1/organizations/${org.slug}`)
    if (plan !== 'free' && !opciones['acepto-el-costo']) {
      throw new Error(
        `La organización «${org.name}» tiene el plan ${plan ?? 'desconocido'}. Un proyecto nuevo ahí puede sumar un cobro mensual.\n` +
          'Pregúntale al dueño. Si acepta, corre otra vez con --acepto-el-costo',
      )
    }
    const clave = randomBytes(24).toString('base64url')
    const p = await supabase<{ ref: string }>('POST', '/v1/projects', {
      name: `Bot de ${negocio.nombre}`.slice(0, 60),
      organization_slug: org.slug,
      db_pass: clave,
      region_selection: { type: 'smartGroup', code: opciones.region },
    })
    guardarPublicado(datos, {
      SUPABASE_REF: p.ref,
      SUPABASE_DB_PASS: clave,
      NEXT_PUBLIC_SUPABASE_URL: `https://${p.ref}.supabase.co`,
    })
  }

  for (let i = 0; ; i++) {
    const servicios = await supabase<{ name: string; status: string }[]>(
      'GET',
      `/v1/projects/${datos.SUPABASE_REF}/health?services=auth,db,rest,storage`,
    ).catch((e: ErrorApi) => {
      // Mientras el proyecto arranca, esta ruta puede fallar.
      if (e.estado === 401 || e.estado === 404) throw e
      return []
    })
    if (servicios.length && servicios.every((s) => s.status === 'ACTIVE_HEALTHY')) break
    if (i === 0) console.log('… Supabase está preparando la base. Tarda de uno a tres minutos.')
    if (i === 60) throw new Error('Supabase sigue preparando la base. Espera unos minutos y corre otra vez.')
    await esperar(5_000)
  }
  listo('Base de datos en Supabase')
}

async function migrar() {
  const supabase = apiSupabase()
  const ruta = `/v1/projects/${datos.SUPABASE_REF}/database/migrations`
  const hechas = new Set((await supabase<{ name?: string }[]>('GET', ruta)).map((m) => m.name))
  const carpeta = path.join('supabase', 'migrations')
  const faltan = readdirSync(carpeta)
    .filter((f) => f.endsWith('.sql') && !hechas.has(f.slice(0, -4)))
    .sort()
  for (const [i, archivo] of faltan.entries()) {
    if (i % 25 === 0) console.log(`… Tablas: ${i} de ${faltan.length}`)
    await supabase('POST', ruta, {
      name: archivo.slice(0, -4),
      query: readFileSync(path.join(carpeta, archivo), 'utf8'),
    }).catch((e: Error) => {
      throw new Error(`Falló la migración ${archivo}. ${e.message}\nCorre npm run publicar otra vez: sigue desde ahí.`)
    })
  }
  listo(faltan.length ? `Tablas creadas (${faltan.length} migraciones)` : 'Tablas al día')
}

async function buscarLlaves() {
  const supabase = apiSupabase()
  if (!datos.SUPABASE_SERVICE_ROLE_KEY) {
    interface Llave {
      name: string
      type?: string | null
      api_key?: string | null
    }
    const ruta = `/v1/projects/${datos.SUPABASE_REF}/api-keys?reveal=true`
    const llaves = await supabase<Llave[]>('GET', ruta)
    const dame = async (tipo: 'publishable' | 'secret', vieja: string) => {
      const k = llaves.find((l) => l.type === tipo && l.api_key) ?? llaves.find((l) => l.name === vieja && l.api_key)
      return (k ?? (await supabase<Llave>('POST', ruta, { type: tipo, name: 'bot_whatsapp' }))).api_key!
    }
    guardarPublicado(datos, {
      NEXT_PUBLIC_SUPABASE_ANON_KEY: await dame('publishable', 'anon'),
      SUPABASE_SERVICE_ROLE_KEY: await dame('secret', 'service_role'),
    })
  }
  if (!datos.ENCRYPTION_KEY) guardarPublicado(datos, { ENCRYPTION_KEY: randomBytes(32).toString('hex') })
  if (!datos.AUTOMATION_CRON_SECRET) guardarPublicado(datos, { AUTOMATION_CRON_SECRET: randomBytes(32).toString('hex') })
}

const cliente = () =>
  createClient(datos.NEXT_PUBLIC_SUPABASE_URL!, datos.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

/** La API de Supabase tarda unos segundos en ver las tablas nuevas. */
async function esperarTablas(db: SupabaseClient) {
  for (let i = 0; ; i++) {
    const { error } = await db.from('business_profiles').select('account_id').limit(1)
    if (!error) return
    if (i === 0) {
      await apiSupabase()('POST', `/v1/projects/${datos.SUPABASE_REF}/database/query`, {
        query: "NOTIFY pgrst, 'reload schema'",
      })
    }
    if (i === 20) throw new Error(`Supabase no muestra las tablas: ${error.message}. Corre otra vez en un minuto.`)
    await esperar(3_000)
  }
}

/** El usuario del dueño. La clave queda en `.env.publicado` y se ve en /llaves. */
async function crearDueno(db: SupabaseClient, negocio: Negocio) {
  if (!datos.CORREO_DUENO) {
    const correo = opciones.correo?.trim().toLowerCase()
    if (!correo || !/^\S+@\S+\.\S+$/.test(correo)) {
      throw new Error('Falta el correo del dueño para entrar al CRM. Corre: npm run publicar -- --correo tu@correo.com')
    }
    const clave = randomBytes(12).toString('base64url')
    const { error } = await db.auth.admin.createUser({
      email: correo,
      password: clave,
      email_confirm: true,
      user_metadata: { full_name: negocio.nombre },
    })
    if (error) throw new Error(`No se creó el usuario ${correo}: ${error.message}`)
    guardarPublicado(datos, { CORREO_DUENO: correo, CLAVE_DUENO: clave })
  }
  const { data, error } = await db
    .from('profiles')
    .select('user_id, account_id')
    .eq('email', datos.CORREO_DUENO!)
    .single()
  if (error) throw new Error(`No encontré la cuenta del dueño: ${error.message}`)
  listo(`Usuario del dueño: ${datos.CORREO_DUENO}`)
  return { userId: data.user_id as string, accountId: data.account_id as string }
}

// ----------------------------------------------------------------- negocio

const ETAPAS = [
  ['pregunta', 'Preguntó', '#8b8f98'],
  ['cotizado', 'Cotizado', '#e0a100'],
  ['pedido', 'Pedido', '#14a058'],
  ['humano', 'Con una persona', '#d81e5b'],
] as const

function lanzar(paso: string, error: { message: string } | null) {
  if (error) throw new Error(`${paso}: ${error.message}`)
}

async function subirNegocio(
  db: SupabaseClient,
  { userId, accountId }: { userId: string; accountId: string },
  negocio: Negocio,
  carta: Producto[],
) {
  // encryption.ts lee la llave del entorno al usarse, no al importarse.
  process.env.ENCRYPTION_KEY = datos.ENCRYPTION_KEY
  const { encrypt } = await import('../src/lib/whatsapp/encryption.ts')

  const { data: perfil, error } = await db
    .from('business_profiles')
    .select('pipeline_id, stages')
    .eq('account_id', accountId)
    .maybeSingle()
  lanzar('No leí el negocio', error)

  // La llave se renueva siempre; lo que el dueño cambió en Ajustes se respeta.
  const ia = {
    provider: 'openai_compatible',
    base_url: process.env.BOT_URL_MODELO || URL_OPENROUTER,
    model: process.env.BOT_MODELO || MODELO_BASE,
    api_key: encrypt(llave('OPENROUTER_API_KEY')),
  }
  const { data: conIa, error: errorIa } = await db
    .from('ai_configs')
    .update(ia)
    .eq('account_id', accountId)
    .select('id')
  lanzar('No se guardó la llave del modelo', errorIa)
  if (!conIa?.length) {
    const { error: e } = await db.from('ai_configs').insert({
      ...ia,
      account_id: accountId,
      created_by: userId,
      handoff_agent_id: userId,
      is_active: true,
      auto_reply_enabled: true,
      auto_reply_max_per_conversation: 20,
    })
    lanzar('No se encendió el bot', e)
  }

  if (perfil && !opciones.carta) {
    if (!opciones.negocio) return listo('Negocio y carta: se queda lo que está en el CRM')
    const { error: e } = await db.from('business_profiles').update({ data: negocio }).eq('account_id', accountId)
    lanzar('No se guardó el negocio', e)
    return listo('Negocio actualizado')
  }

  let embudo: { pipeline_id: string; stages: Record<string, string> } = perfil as never
  if (!perfil?.pipeline_id) {
    const { data: p, error: e1 } = await db
      .from('pipelines')
      .insert({ account_id: accountId, user_id: userId, name: 'Ventas por WhatsApp' })
      .select('id')
      .single()
    lanzar('No se creó el embudo', e1)
    const { data: etapas, error: e2 } = await db
      .from('pipeline_stages')
      .insert(ETAPAS.map(([, name, color], position) => ({ pipeline_id: p!.id, name, color, position })))
      .select('id, name')
    lanzar('No se crearon las etapas', e2)
    embudo = {
      pipeline_id: p!.id,
      stages: Object.fromEntries(ETAPAS.map(([id, nombre]) => [id, etapas!.find((x) => x.name === nombre)!.id])),
    }
  }

  const filas = []
  for (const [position, p] of carta.entries()) {
    let photo_url = p.foto
    if (p.foto && !p.foto.startsWith('https://')) {
      const ruta = `account-${accountId}/carta/${p.id}${path.extname(p.foto).toLowerCase()}`
      const { error: e } = await db.storage
        .from('chat-media')
        .upload(ruta, readFileSync(path.join('negocio', 'fotos', p.foto)), {
          upsert: true,
          contentType: /\.png$/i.test(p.foto) ? 'image/png' : 'image/jpeg',
        })
      lanzar(`No se subió la foto de ${p.nombre}`, e)
      photo_url = `/api/media/chat-media/${ruta}`
    }
    filas.push({
      account_id: accountId,
      slug: p.id,
      name: p.nombre,
      description: p.descripcion,
      ingredients: p.ingredientes,
      price: p.precio,
      category: p.categoria,
      photo_url,
      is_available: p.disponible,
      stock_today: p.quedan,
      position,
    })
  }
  const { error: e3 } = await db.from('products').upsert(filas, { onConflict: 'account_id,slug' })
  lanzar('No se subió la carta', e3)
  // Los ids solo tienen letras, números y guiones: `leerCarta` lo revisó.
  const { error: e4 } = await db
    .from('products')
    .delete()
    .eq('account_id', accountId)
    .not('slug', 'in', `(${carta.map((p) => p.id).join(',')})`)
  lanzar('No se quitaron los productos viejos', e4)
  // Va al final: mientras no exista, el bot no contesta con una carta a medias.
  const { error: e5 } = await db
    .from('business_profiles')
    .upsert({ account_id: accountId, data: negocio, ...embudo }, { onConflict: 'account_id' })
  lanzar('No se guardó el negocio', e5)
  listo(`Negocio y carta: ${carta.length} productos`)
}

// ------------------------------------------------------------------ Vercel

const NO_VIAJA = /^(\.git|\.next|\.vercel|\.claude|node_modules|negocio|supabase|docs|mcp-server|public\/guia|\.env.*)(\/|$)/

async function publicarWeb(negocio: Negocio) {
  const vercel = apiVercel()
  if (!datos.VERCEL_PROJECT_ID) {
    const { user } = await vercel<{ user: { defaultTeamId?: string | null } }>('GET', '/v2/user')
    const equipo = user.defaultTeamId ?? ''
    const base = `bot-${negocio.nombre}`
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)
      .replace(/-$/, '')
    const crear = (name: string) =>
      vercel<{ id: string; accountId: string }>('POST', `/v11/projects?teamId=${equipo}`, { name, framework: 'nextjs' })
    const p = await crear(base).catch((e: ErrorApi) => {
      // Ya existe otro proyecto con ese nombre: no se toca, se usa uno nuevo.
      if (e.estado === 409) return crear(`${base}-${randomBytes(2).toString('hex')}`)
      throw e
    })
    guardarPublicado(datos, { VERCEL_PROJECT_ID: p.id, VERCEL_TEAM_ID: p.accountId })
  }
  const ruta = `/projects/${datos.VERCEL_PROJECT_ID}`
  const equipo = `teamId=${datos.VERCEL_TEAM_ID}`

  const dominio = async () => {
    const { domains } = await vercel<{ domains: { name: string; verified: boolean }[] }>(
      'GET',
      `/v9${ruta}/domains?${equipo}&production=true&redirects=false`,
    )
    const propio = domains.find((d) => d.verified && !d.name.endsWith('.vercel.app'))
    const nombre = (propio ?? domains[0])?.name
    return nombre ? `https://${nombre}` : null
  }
  const variables = async (sitio: string | null) => {
    const v: Record<string, string> = {
      NEXT_PUBLIC_SUPABASE_URL: datos.NEXT_PUBLIC_SUPABASE_URL!,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: datos.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      SUPABASE_SERVICE_ROLE_KEY: datos.SUPABASE_SERVICE_ROLE_KEY!,
      ENCRYPTION_KEY: datos.ENCRYPTION_KEY!,
      AUTOMATION_CRON_SECRET: datos.AUTOMATION_CRON_SECRET!,
      NEXT_PUBLIC_APP_LOCALE: 'es',
      ...(sitio ? { NEXT_PUBLIC_SITE_URL: sitio } : {}),
    }
    await vercel(
      'POST',
      `/v10${ruta}/env?upsert=true&${equipo}`,
      Object.entries(v).map(([key, value]) => ({
        key,
        value,
        type: key.startsWith('NEXT_PUBLIC_') ? 'plain' : 'sensitive',
        target: ['production'],
      })),
    )
  }
  const desplegar = () => {
    console.log('… Publicando en Vercel. Tarda de dos a cuatro minutos.')
    // Sale de una copia sin .git: Vercel bloquea la publicación si el autor
    // del último commit no es de tu equipo. Las llaves y la carta no viajan.
    const copia = mkdtempSync(path.join(tmpdir(), 'bot-whatsapp-'))
    try {
      cpSync('.', copia, { recursive: true, filter: (de) => !NO_VIAJA.test(de.replaceAll('\\', '/')) })
      const r = spawnSync('npx', ['--yes', 'vercel@68', 'deploy', '--prod', '--yes'], {
        cwd: copia,
        encoding: 'utf8',
        shell: process.platform === 'win32',
        env: { ...process.env, VERCEL_ORG_ID: datos.VERCEL_TEAM_ID, VERCEL_PROJECT_ID: datos.VERCEL_PROJECT_ID },
      })
      if (r.status !== 0) {
        throw new Error(`Vercel no publicó:\n${`${r.stdout ?? ''}\n${r.stderr ?? r.error}`.trim().slice(-3_000)}`)
      }
    } finally {
      rmSync(copia, { recursive: true, force: true })
    }
  }

  let sitio = await dominio()
  await variables(sitio)
  desplegar()
  if (!sitio) {
    // La dirección va dentro de la app: con la primera publicación ya existe.
    sitio = await dominio()
    if (!sitio) throw new Error('Vercel publicó, pero el proyecto no tiene una dirección. Agrégale un dominio.')
    await variables(sitio)
    desplegar()
  }
  guardarPublicado(datos, { NEXT_PUBLIC_SITE_URL: sitio })
  listo(`CRM publicado: ${sitio}`)
}

/** Acceso y tareas automáticas. Van al final porque usan la dirección del CRM. */
async function conectarTodo() {
  const supabase = apiSupabase()
  const sitio = datos.NEXT_PUBLIC_SITE_URL!
  await supabase('PATCH', `/v1/projects/${datos.SUPABASE_REF}/config/auth`, {
    site_url: sitio,
    uri_allow_list: `${sitio}/**`,
    // El CRM es de un solo negocio: nadie más crea una cuenta.
    disable_signup: true,
    mailer_autoconfirm: true,
  })

  // Vercel gratis solo corre una tarea al día. Supabase las corre cada 5 minutos.
  const secreto = datos.AUTOMATION_CRON_SECRET! // hexadecimal
  const tareas = ['bot', 'automations', 'flows']
    .map(
      (t) => `SELECT cron.schedule('crm-${t}', '*/5 * * * *', $tarea$
        SELECT net.http_get(
          url := '${sitio}/api/${t}/cron',
          headers := jsonb_build_object('x-cron-secret',
            (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'crm_cron')),
          timeout_milliseconds := 60000)
      $tarea$);`,
    )
    .join('\n')
  await supabase('POST', `/v1/projects/${datos.SUPABASE_REF}/database/query`, {
    query: `CREATE EXTENSION IF NOT EXISTS pg_cron;
      CREATE EXTENSION IF NOT EXISTS pg_net;
      DELETE FROM vault.secrets WHERE name = 'crm_cron';
      SELECT vault.create_secret('${secreto}', 'crm_cron');
      ${tareas}`,
  })

  const probar = async (ruta: string, headers = {}) =>
    (await fetch(sitio + ruta, { headers, redirect: 'manual' }).catch(() => null))?.status ?? 0
  const entrada = await probar('/login')
  if (entrada !== 200) {
    throw new Error(
      `El CRM respondió ${entrada} en ${sitio}/login. Si es 401 o 302, quita la protección en Vercel: Settings → Deployment Protection.`,
    )
  }
  const tarea = await probar('/api/bot/cron', { 'x-cron-secret': secreto })
  if (tarea !== 200) throw new Error(`La tarea de seguimiento respondió ${tarea}. Mira los registros en Vercel.`)
  listo('Seguimiento automático cada 5 minutos')
}

async function main() {
  const { negocio, carta } = leerDatos()
  listo(`${negocio.nombre}: ${carta.length} productos en la carta`)
  llave('OPENROUTER_API_KEY')
  if (opciones.carta || opciones.negocio) {
    if (!datos.CORREO_DUENO) throw new Error('El CRM todavía no está publicado. Corre: npm run publicar')
    const db = cliente()
    return subirNegocio(db, await crearDueno(db, negocio), negocio, carta)
  }
  llave('SUPABASE_ACCESS_TOKEN')
  llave('VERCEL_TOKEN')
  if (!datos.CORREO_DUENO && !opciones.correo) {
    throw new Error('Falta el correo del dueño para entrar al CRM. Corre: npm run publicar -- --correo tu@correo.com')
  }
  await crearProyecto(negocio)
  await migrar()
  await buscarLlaves()
  const db = cliente()
  await esperarTablas(db)
  await subirNegocio(db, await crearDueno(db, negocio), negocio, carta)
  await publicarWeb(negocio)
  await conectarTodo()
  console.log(`\nEntra a ${datos.NEXT_PUBLIC_SITE_URL}/settings?tab=whatsapp`)
  console.log('Tu correo y tu contraseña están en http://localhost:3000/llaves')
}

main().catch((e: Error) => {
  console.error(`✗ ${e.message}`)
  process.exitCode = 1
})
