import { seVende, type Negocio, type Producto } from './negocio.ts'

/** Las seis piezas, en el orden del video. */
export const PIEZAS = [
  { id: 'modelo', nombre: 'El modelo' },
  { id: 'carta', nombre: 'La base de conocimiento' },
  { id: 'vision', nombre: 'La visión' },
  { id: 'seguimiento', nombre: 'El seguimiento' },
  { id: 'humano', nombre: 'El pase a humano' },
  { id: 'crm', nombre: 'El CRM' },
] as const
export type Pieza = (typeof PIEZAS)[number]['id']

/** Escribe como un cliente con prisa: sin acentos y con faltas. */
export const conFaltas = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ch/g, 'x')
    .replace(/ll/g, 'y')
    .replace(/h/g, '')
    .replace(/v/g, 'b')
    .replace(/z/g, 's')

/** Qué escribir para probar cada pieza, con productos de la propia carta. */
export function mensajesDePrueba(negocio: Negocio, carta: Producto[]): Record<Pieza, string> {
  const hay = carta.filter(seVende)
  const p = (i: number) => (hay.length ? hay : carta)[i % (hay.length || carta.length)].nombre
  return {
    modelo: `ola tienen ${conFaltas(p(0))}?`,
    carta: `¿Cuánto cuesta ${p(1)}? ¿Qué lleva?`,
    vision: '¿Tienen uno como este?',
    seguimiento: `Quiero 1 ${p(0)}, pero déjame pensarlo`,
    humano: `Somos una empresa. Queremos ${Math.max(200, negocio.limite_unidades + 1)} ${p(2)}. ¿Nos dan precio de mayoreo?`,
    crm: `Soy Ana. Apártame 1 ${p(0)} para mañana, lo recojo en la tienda`,
  }
}
