// Datos del negocio. Sin imports: lo usan la app y los scripts de `scripts/`.

export const URL_OPENROUTER = 'https://openrouter.ai/api/v1'
export const MODELO_BASE = 'anthropic/claude-haiku-5.5'

export interface Negocio {
  nombre: string
  descripcion: string
  ciudad: string
  zona_horaria: string
  moneda: string
  tono: string
  horario: string
  entrega: { texto: string; costo: number | null }
  pagos: string
  preguntas: { pregunta: string; respuesta: string }[]
  pasar_a_humano: string[]
  /** Más unidades que esto en un pedido: lo atiende una persona. */
  limite_unidades: number
  seguimiento: { activo: boolean; hora: string; mensaje: string; plantilla: string }
}

export interface Producto {
  id: string
  nombre: string
  descripcion: string
  ingredientes: string[]
  precio: number
  categoria: string
  /** Archivo en `negocio/fotos/` o URL de la foto ya publicada. */
  foto: string | null
  disponible: boolean
  /** Unidades que quedan hoy. `null`: no llevas la cuenta. */
  quedan: number | null
}

// ponytail: la carta entera va en cada pregunta. Con más productos que esto,
// hay que buscar los relevantes antes de preguntar al modelo.
export const MAX_PRODUCTOS = 300

const LOCAL_POR_MONEDA: Record<string, string> = {
  USD: 'en-US',
  MXN: 'es-MX',
  COP: 'es-CO',
  PEN: 'es-PE',
  CLP: 'es-CL',
  ARS: 'es-AR',
  DOP: 'es-DO',
  GTQ: 'es-GT',
  CRC: 'es-CR',
  HNL: 'es-HN',
  NIO: 'es-NI',
  BOB: 'es-BO',
  PYG: 'es-PY',
  UYU: 'es-UY',
  VES: 'es-VE',
  EUR: 'es-ES',
}

export function formatoPrecio(monto: number, moneda: string): string {
  return new Intl.NumberFormat(LOCAL_POR_MONEDA[moneda] ?? 'es', {
    style: 'currency',
    currency: moneda,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: Number.isInteger(monto) ? 0 : 2,
    maximumFractionDigits: 2,
  })
    .format(monto)
    .replace(/\s/g, ' ')
}

type Datos = Record<string, unknown>
const objeto = (v: unknown): Datos => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Datos) : {})
const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const lista = (v: unknown) => (Array.isArray(v) ? v : [])
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/

function intlAcepta(prueba: () => unknown): boolean {
  try {
    prueba()
    return true
  } catch {
    return false
  }
}

/** Lee `negocio.json`. Junta todos los errores para corregirlos de una vez. */
export function leerNegocio(dato: unknown): { negocio: Negocio; errores: string[] } {
  const d = objeto(dato)
  const entrega = objeto(d.entrega)
  const seg = objeto(d.seguimiento)
  const errores: string[] = []

  const negocio: Negocio = {
    nombre: texto(d.nombre),
    descripcion: texto(d.descripcion),
    ciudad: texto(d.ciudad),
    zona_horaria: texto(d.zona_horaria),
    moneda: texto(d.moneda).toUpperCase(),
    tono: texto(d.tono),
    horario: texto(d.horario),
    entrega: {
      texto: texto(entrega.texto),
      costo: typeof entrega.costo === 'number' && entrega.costo >= 0 ? entrega.costo : null,
    },
    pagos: texto(d.pagos),
    preguntas: lista(d.preguntas)
      .map((p) => ({ pregunta: texto(objeto(p).pregunta), respuesta: texto(objeto(p).respuesta) }))
      .filter((p) => p.pregunta && p.respuesta),
    pasar_a_humano: lista(d.pasar_a_humano).map(texto).filter(Boolean),
    limite_unidades: Number(d.limite_unidades),
    seguimiento: {
      activo: seg.activo !== false,
      hora: texto(seg.hora) || '10:00',
      mensaje: texto(seg.mensaje),
      plantilla: texto(seg.plantilla) || 'seguimiento_cotizacion',
    },
  }

  for (const campo of ['nombre', 'descripcion', 'horario', 'pagos'] as const) {
    if (!negocio[campo]) errores.push(`negocio.json: falta «${campo}»`)
  }
  if (!negocio.entrega.texto) errores.push('negocio.json: falta «entrega.texto»')
  if (!intlAcepta(() => new Intl.NumberFormat('es', { style: 'currency', currency: negocio.moneda }))) {
    errores.push('negocio.json: «moneda» lleva tres letras, por ejemplo USD, MXN o COP')
  }
  if (!negocio.zona_horaria || !intlAcepta(() => new Intl.DateTimeFormat('es', { timeZone: negocio.zona_horaria }))) {
    errores.push('negocio.json: «zona_horaria» no existe. Ejemplo: America/Bogota')
  }
  if (!Number.isInteger(negocio.limite_unidades) || negocio.limite_unidades < 1) {
    errores.push('negocio.json: «limite_unidades» es un número entero mayor que 0')
  }
  if (!HORA.test(negocio.seguimiento.hora)) {
    errores.push('negocio.json: «seguimiento.hora» se escribe como 10:00')
  }
  if (!/^[a-z0-9_]{1,60}$/.test(negocio.seguimiento.plantilla)) {
    errores.push('negocio.json: «seguimiento.plantilla» usa minúsculas, números y _')
  }
  if (negocio.seguimiento.activo && !negocio.seguimiento.mensaje) {
    errores.push('negocio.json: falta «seguimiento.mensaje»')
  }
  return { negocio, errores }
}

/** Lee `carta.json`. */
export function leerCarta(dato: unknown): { carta: Producto[]; errores: string[] } {
  const errores: string[] = []
  const filas = lista(dato)
  if (filas.length === 0) errores.push('carta.json: agrega al menos un producto')
  if (filas.length > MAX_PRODUCTOS) errores.push(`carta.json: el máximo es ${MAX_PRODUCTOS} productos`)

  const vistos = new Set<string>()
  const carta = filas.map((fila, i): Producto => {
    const d = objeto(fila)
    const p: Producto = {
      id: texto(d.id),
      nombre: texto(d.nombre),
      descripcion: texto(d.descripcion),
      ingredientes: lista(d.ingredientes).map(texto).filter(Boolean),
      precio: typeof d.precio === 'number' ? d.precio : NaN,
      categoria: texto(d.categoria),
      foto: texto(d.foto) || null,
      disponible: d.disponible !== false,
      quedan: typeof d.quedan === 'number' ? d.quedan : null,
    }
    const quien = `carta.json, producto ${i + 1}${p.nombre ? ` (${p.nombre})` : ''}`
    if (!p.nombre) errores.push(`${quien}: falta «nombre»`)
    if (!ID.test(p.id)) errores.push(`${quien}: «id» usa minúsculas, números y guiones`)
    else if (vistos.has(p.id)) errores.push(`${quien}: el id «${p.id}» está repetido`)
    vistos.add(p.id)
    if (!Number.isFinite(p.precio) || p.precio < 0) errores.push(`${quien}: «precio» es un número`)
    if (p.quedan !== null && (!Number.isInteger(p.quedan) || p.quedan < 0)) {
      errores.push(`${quien}: «quedan» es un número entero o null`)
    }
    return p
  })
  return { carta, errores }
}

export const seVende = (p: Producto) => p.disponible && p.quedan !== 0
