import type { Ficha } from './ficha'
import type { Negocio, Producto } from './negocio'

const HORA_MS = 3_600_000
/** WhatsApp da 24 horas desde el último mensaje del cliente. Una de margen. */
export const VENTANA_MS = 23 * HORA_MS
const ABRE = 9
const CIERRA = 20

function partes(fecha: Date, zona: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: zona,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
      .formatToParts(fecha)
      .map((x) => [x.type, Number(x.value)]),
  )
  return { a: p.year, m: p.month, d: p.day, h: p.hour, min: p.minute }
}

/** La fecha UTC de una hora local. `dias` se suma al día de `base`. */
function horaLocal(base: Date, dias: number, hora: number, min: number, zona: string): Date {
  const { a, m, d } = partes(base, zona)
  const deseada = Date.UTC(a, m - 1, d + dias, hora, min)
  let t = deseada
  // Dos pasadas alcanzan, también en un cambio de horario.
  for (let i = 0; i < 2; i++) {
    const p = partes(new Date(t), zona)
    t += deseada - Date.UTC(p.a, p.m - 1, p.d, p.h, p.min)
  }
  return new Date(t)
}

export const dentroDeVentana = (ultimo: Date, ahora: Date) =>
  ahora.getTime() - ultimo.getTime() < VENTANA_MS

/**
 * Cuándo escribirle a quien preguntó y no compró: al día siguiente, a la hora
 * que eligió el dueño. Si a esa hora la ventana ya cerró y no hay plantilla
 * aprobada, usa la última hora de tienda dentro de la ventana.
 */
export function cuandoSeguir(ultimo: Date, negocio: Negocio, hayPlantilla: boolean): Date {
  const zona = negocio.zona_horaria
  const [h, min] = negocio.seguimiento.hora.split(':').map(Number)
  const manana = horaLocal(ultimo, 1, h, min, zona)
  if (hayPlantilla || dentroDeVentana(ultimo, manana)) return manana

  const limite = new Date(ultimo.getTime() + VENTANA_MS - HORA_MS)
  const local = partes(limite, zona).h
  if (local >= ABRE && local < CIERRA) return limite
  return horaLocal(limite, local < ABRE ? -1 : 0, CIERRA - 1, 0, zona)
}

/**
 * Meta pide permiso para escribir con plantilla, y no entrega plantillas de
 * marketing a números de Estados Unidos (+1). Sin una de las dos cosas, el
 * recordatorio sale dentro de las 24 horas.
 */
export const puedePlantilla = (ficha: Ficha, telefono: string | null | undefined) =>
  ficha.acepta_recordatorio && Boolean(telefono) && !telefono!.replace(/\D/g, '').startsWith('1')

export const tocaSeguir = (ficha: Ficha, negocio: Negocio) =>
  negocio.seguimiento.activo && (ficha.etapa === 'interesado' || ficha.etapa === 'cotizado')

function datos(ficha: Ficha, carta: Producto[], nombre: string): Record<string, string> {
  const primero = carta.find((p) => p.id === ficha.items[0]?.id)
  return {
    nombre: (ficha.nombre || nombre).split(/\s+/)[0] || 'de nuevo',
    producto: primero?.nombre ?? 'tu pedido',
  }
}

const VARIABLE = /\{(nombre|producto)\}/g

export function mensajeSeguimiento(negocio: Negocio, ficha: Ficha, carta: Producto[], nombre: string): string {
  const d = datos(ficha, carta, nombre)
  return negocio.seguimiento.mensaje.replace(VARIABLE, (_, v: string) => d[v])
}

/** El mismo mensaje en el formato de plantilla de WhatsApp: {{1}}, {{2}}. */
export function plantillaSeguimiento(mensaje: string) {
  const variables: string[] = []
  const cuerpo = mensaje.replace(VARIABLE, (_, v: string) => {
    variables.push(v)
    return `{{${variables.length}}}`
  })
  const ejemplos: Record<string, string> = { nombre: 'Ana', producto: 'Brownie' }
  return { cuerpo, variables, ejemplos: variables.map((v) => ejemplos[v]) }
}

export function valoresPlantilla(negocio: Negocio, ficha: Ficha, carta: Producto[], nombre: string): string[] {
  const d = datos(ficha, carta, nombre)
  return plantillaSeguimiento(negocio.seguimiento.mensaje).variables.map((v) => d[v])
}
