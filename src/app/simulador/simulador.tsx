'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Image from 'next/image'
import { Urbanist } from 'next/font/google'
import { useRouter } from 'next/navigation'
import { ArrowUp, Camera, Check, ChevronLeft, Copy, RotateCcw } from 'lucide-react'
import { FICHA_VACIA, type Ficha } from '@/lib/bot/ficha'
import { formatoPrecio, type Negocio, type Producto } from '@/lib/bot/negocio'
import { PIEZAS, mensajesDePrueba, type Pieza } from '@/lib/bot/receta'
import { mensajeSeguimiento, tocaSeguir } from '@/lib/bot/seguimiento'
import { CampoLlave, LLAVE_OPENROUTER } from '../llaves/campo-llave'
import estilos from './simulador.module.css'

const titulos = Urbanist({ subsets: ['latin'], weight: ['700', '900'] })
const FOTO_DE_PRUEBA = '/simulador/foto-cliente.jpg'
const PEDIDO_A_CLAUDE = 'Conéctalo a mi WhatsApp'

type Mensaje =
  | { tipo: 'chat'; de: 'cliente' | 'negocio'; texto: string; foto?: string; hora: string }
  | { tipo: 'dia'; texto: string }

interface RespuestaApi {
  mensaje: string
  mostrar: { foto: string; texto: string }[]
  humano: boolean
  motivo: string
  ficha: Ficha
  usoPrecio: boolean
}

const ETAPA: Record<Ficha['etapa'], string> = {
  pregunta: 'Preguntó',
  interesado: 'Interesado',
  cotizado: 'Cotizado',
  pedido: 'Pedido',
  sin_interes: 'No le interesa',
}

const horaDe = (d: Date) => d.toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit', hour12: false })

/** Achica la foto antes de enviarla: una del iPhone pesa varios megas. */
async function achicar(archivo: Blob): Promise<string> {
  const img = await createImageBitmap(archivo)
  const escala = Math.min(1, 1024 / Math.max(img.width, img.height))
  const lienzo = document.createElement('canvas')
  lienzo.width = Math.round(img.width * escala)
  lienzo.height = Math.round(img.height * escala)
  lienzo.getContext('2d')!.drawImage(img, 0, 0, lienzo.width, lienzo.height)
  return lienzo.toDataURL('image/jpeg', 0.85)
}

// Las piezas probadas se guardan en el navegador, por negocio.
const oyentes = new Set<() => void>()
function useProbadas(clave: string): [Set<Pieza>, (p: Pieza[]) => void, () => void] {
  const crudo = useSyncExternalStore(
    (f) => {
      oyentes.add(f)
      return () => oyentes.delete(f)
    },
    () => localStorage.getItem(clave) ?? '',
    () => '',
  )
  const escribir = (valor: string) => {
    localStorage.setItem(clave, valor)
    oyentes.forEach((f) => f())
  }
  const probadas = new Set(crudo.split(',').filter(Boolean) as Pieza[])
  return [
    probadas,
    (nuevas) => {
      const ya = (localStorage.getItem(clave) ?? '').split(',').filter(Boolean)
      escribir([...new Set([...ya, ...nuevas])].join(','))
    },
    () => escribir(''),
  ]
}

export function Simulador({
  negocio,
  carta,
  faltaLlave,
  local,
}: {
  negocio: Negocio
  carta: Producto[]
  faltaLlave: boolean
  local: boolean
}) {
  const router = useRouter()
  const [chat, setChat] = useState<Mensaje[]>([])
  const [ficha, setFicha] = useState<Ficha>(FICHA_VACIA)
  const [texto, setTexto] = useState('')
  const [pensando, setPensando] = useState(false)
  const [error, setError] = useState('')
  const [pideLlave, setPideLlave] = useState(faltaLlave)
  const [pausa, setPausa] = useState('')
  const [copiado, setCopiado] = useState(false)
  const [probadas, marcar, olvidar] = useProbadas(`receta:${negocio.nombre}`)
  const final = useRef<HTMLDivElement>(null)
  const entradaFoto = useRef<HTMLInputElement>(null)

  const prueba = mensajesDePrueba(negocio, carta)
  const nombres = new Map(carta.map((p) => [p.id, p.nombre]))
  // Un solo recordatorio por chat, igual que en WhatsApp.
  const yaSiguio = chat.some((m) => m.tipo === 'dia')
  const puedeManana = !pausa && !pensando && !yaSiguio && tocaSeguir(ficha, negocio)
  const lista = PIEZAS.every((p) => probadas.has(p.id))

  useEffect(() => {
    final.current?.scrollIntoView({ block: 'end' })
  }, [chat, pensando, pausa, error])

  async function preguntar(nuevo: Mensaje[], fichaActual: Ficha) {
    setPensando(true)
    setError('')
    try {
      const turnos = nuevo.flatMap((m) =>
        m.tipo === 'chat'
          ? [{ de: m.de, texto: m.foto ? `[foto] ${m.texto}`.trim() : m.texto, fotos: m.de === 'cliente' && m.foto ? [m.foto] : [] }]
          : [],
      )
      // Solo viaja la última foto.
      turnos.slice(0, -1).forEach((t) => (t.fotos = []))
      const res = await fetch('/api/simulador', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ turnos, ficha: fichaActual }),
      })
      const r = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (r.tipo === 'llave' && local) setPideLlave(true)
        throw new Error(r.error ?? 'El simulador no contestó. ¿Sigue abierto en Claude Code?')
      }
      const { mensaje, mostrar, humano, motivo, ficha: f, usoPrecio } = r as RespuestaApi
      const hora = horaDe(new Date())
      setChat([
        ...nuevo,
        { tipo: 'chat', de: 'negocio', texto: mensaje, hora },
        ...mostrar.map((p): Mensaje => ({ tipo: 'chat', de: 'negocio', texto: p.texto, foto: p.foto, hora })),
      ])
      setFicha(f)
      if (humano) setPausa(motivo)
      const ultimo = nuevo.at(-1)
      const conFoto = ultimo?.tipo === 'chat' && Boolean(ultimo.foto)
      marcar([
        'modelo',
        ...(usoPrecio ? (['carta'] as const) : []),
        ...(conFoto ? (['vision'] as const) : []),
        ...(humano ? (['humano'] as const) : []),
        ...(f.items.length ? (['crm'] as const) : []),
      ])
    } catch (e) {
      setError(e instanceof TypeError ? 'El simulador no contestó. ¿Sigue abierto en Claude Code?' : (e as Error).message)
    } finally {
      setPensando(false)
    }
  }

  function enviar(mensaje: string, foto?: string, desdeCero = false) {
    if (pensando || (!mensaje.trim() && !foto)) return
    const base = desdeCero ? [] : chat
    const f = desdeCero ? FICHA_VACIA : ficha
    const nuevo: Mensaje[] = [
      ...base,
      { tipo: 'chat', de: 'cliente', texto: mensaje.trim(), foto, hora: horaDe(new Date()) },
    ]
    setChat(nuevo)
    setTexto('')
    if (desdeCero) {
      setFicha(FICHA_VACIA)
      setPausa('')
    }
    if (!pausa || desdeCero) void preguntar(nuevo, f)
  }

  function manana() {
    setChat([
      ...chat,
      { tipo: 'dia', texto: 'Mañana' },
      {
        tipo: 'chat',
        de: 'negocio',
        texto: mensajeSeguimiento(negocio, ficha, carta, ficha.nombre),
        hora: negocio.seguimiento.hora,
      },
    ])
    marcar(['seguimiento'])
  }

  async function probar(pieza: Pieza) {
    if (pieza === 'vision') {
      const foto = await fetch(FOTO_DE_PRUEBA).then((r) => r.blob()).then(achicar)
      return enviar(prueba.vision, foto, Boolean(pausa))
    }
    if (pieza === 'seguimiento' && puedeManana) return manana()
    enviar(prueba[pieza], undefined, Boolean(pausa) || (pieza === 'seguimiento' && yaSiguio))
  }

  async function elegirFoto(e: React.ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0]
    e.target.value = ''
    if (!archivo) return
    try {
      enviar(texto, await achicar(archivo))
    } catch {
      setError('No pude abrir esa foto. Prueba con una JPG o PNG.')
    }
  }

  function limpiar() {
    setChat([])
    setFicha(FICHA_VACIA)
    setPausa('')
    setError('')
  }

  return (
    <main className={estilos.pagina}>
      <section className={estilos.telefono} aria-label={`WhatsApp de ${negocio.nombre}`}>
        <div className={estilos.iphone}>
          <div className={estilos.pantalla}>
            <header className={estilos.cabeza}>
              <ChevronLeft size={24} aria-hidden />
              <span className={estilos.avatar} aria-hidden>
                {negocio.nombre.slice(0, 1)}
              </span>
              <div>
                <h1>{negocio.nombre}</h1>
                <p>{pensando ? 'escribiendo…' : 'en línea'}</p>
              </div>
              <button type="button" onClick={limpiar} aria-label="Empezar otro chat" disabled={pensando}>
                <RotateCcw size={18} />
              </button>
            </header>

            {pideLlave ? (
              <div className={estilos.llave}>
                <CampoLlave
                  llave={LLAVE_OPENROUTER}
                  alGuardar={() => {
                    setPideLlave(false)
                    setError('')
                    router.refresh()
                  }}
                />
              </div>
            ) : (
              <div className={estilos.chat} role="log" aria-label="Chat">
                {chat.length === 0 && (
                  <button type="button" className={estilos.saludo} onClick={() => probar('modelo')}>
                    {prueba.modelo}
                  </button>
                )}
                {chat.map((m, i) =>
                  m.tipo === 'dia' ? (
                    <p key={i} className={estilos.dia}>
                      {m.texto}
                    </p>
                  ) : (
                    <div key={i} className={m.de === 'cliente' ? estilos.mio : estilos.suyo}>
                      {m.foto && <Image src={m.foto} alt="" width={480} height={480} unoptimized />}
                      {m.texto && <p>{m.texto}</p>}
                      <time>{m.hora}</time>
                    </div>
                  ),
                )}
                {pensando && (
                  <div className={`${estilos.suyo} ${estilos.puntos}`} aria-hidden>
                    <i />
                    <i />
                    <i />
                  </div>
                )}
                {pausa && (
                  <div className={estilos.nota}>
                    <p>
                      <b>El chat ahora es tuyo.</b> {pausa}. {ficha.resumen}
                    </p>
                    <button type="button" onClick={() => setPausa('')}>
                      Devolverlo al bot
                    </button>
                  </div>
                )}
                {error && (
                  <div className={estilos.nota} role="alert">
                    <p>{error}</p>
                    <button type="button" onClick={() => preguntar(chat, ficha)}>
                      Probar otra vez
                    </button>
                  </div>
                )}
                <div ref={final} />
              </div>
            )}

            <form
              className={estilos.escribir}
              onSubmit={(e) => {
                e.preventDefault()
                enviar(texto)
              }}
            >
              <input ref={entradaFoto} type="file" accept="image/*" hidden onChange={elegirFoto} />
              <button
                type="button"
                aria-label="Mandar una foto"
                disabled={pideLlave || pensando}
                onClick={() => entradaFoto.current?.click()}
              >
                <Camera size={22} />
              </button>
              <input
                aria-label="Mensaje"
                placeholder="Mensaje"
                value={texto}
                disabled={pideLlave}
                onChange={(e) => setTexto(e.target.value)}
              />
              <button type="submit" aria-label="Enviar" className={estilos.enviar} disabled={!texto.trim() || pensando || pideLlave}>
                <ArrowUp size={20} />
              </button>
            </form>
          </div>
        </div>
      </section>

      <section className={estilos.receta}>
        <h2 className={titulos.className}>
          {lista ? 'Tu bot está completo' : 'La receta'}
          <span>.</span>
        </h2>
        <ol>
          {PIEZAS.map((p, i) => (
            <li key={p.id} data-lista={probadas.has(p.id) || undefined}>
              <span className={`${estilos.numero} ${titulos.className}`}>
                {probadas.has(p.id) ? <Check size={20} strokeWidth={3.5} aria-label="Probada" /> : i + 1}
              </span>
              <span className={estilos.pieza}>{p.nombre}</span>
              <button type="button" disabled={pensando || pideLlave} onClick={() => probar(p.id)}>
                {p.id === 'seguimiento' && puedeManana ? 'Pasar a mañana' : 'Probar'}
              </button>
            </li>
          ))}
        </ol>
        <p className={estilos.cuenta} role="status">
          <span>
            {probadas.size} de {PIEZAS.length}
          </span>
          {probadas.size > 0 && (
            <button type="button" onClick={olvidar}>
              Empezar de cero
            </button>
          )}
        </p>
        {lista && local && (
          <div className={estilos.siguiente}>
            <p>Dile a Claude Code:</p>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(PEDIDO_A_CLAUDE).then(() => setCopiado(true))}
            >
              {PEDIDO_A_CLAUDE} {copiado ? <Check size={18} aria-label="Copiado" /> : <Copy size={18} aria-label="Copiar" />}
            </button>
          </div>
        )}

        <dl className={estilos.ficha}>
          <div>
            <dt>Cliente</dt>
            <dd>{ficha.nombre || '—'}</dd>
          </div>
          <div>
            <dt>Quedó en</dt>
            <dd>{pausa ? 'Con una persona' : chat.length ? ETAPA[ficha.etapa] : '—'}</dd>
          </div>
          <div>
            <dt>Pidió</dt>
            <dd>{ficha.items.map((x) => `${x.cantidad} × ${nombres.get(x.id)}`).join(', ') || '—'}</dd>
          </div>
          <div>
            <dt>Total</dt>
            <dd>{ficha.total ? formatoPrecio(ficha.total, negocio.moneda) : '—'}</dd>
          </div>
        </dl>
      </section>
    </main>
  )
}
