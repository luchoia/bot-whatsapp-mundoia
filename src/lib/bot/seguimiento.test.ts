import { describe, expect, it } from 'vitest'
import { FICHA_VACIA } from './cerebro'
import { conApartado, diferencia } from './crm'
import { quienAtiende } from './humano'
import { leerCarta, leerNegocio } from './negocio'
import { cuandoSeguir, dentroDeVentana, mensajeSeguimiento, plantillaSeguimiento, valoresPlantilla } from './seguimiento'

const { negocio } = leerNegocio({
  zona_horaria: 'America/Bogota', // UTC-5, sin cambio de horario
  seguimiento: { hora: '10:00', mensaje: 'Hola {nombre}, ¿te aparto {producto}? Hoy hay.' },
})
const { carta } = leerCarta([{ id: 'brownie', nombre: 'Brownie', precio: 3 }])
const bogota = (s: string) => new Date(`${s}-05:00`)

describe('cuándo escribir', () => {
  it('escribió en la tarde: al día siguiente a las 10, dentro de la ventana', () => {
    const ultimo = bogota('2026-12-29T16:00')
    const cuando = cuandoSeguir(ultimo, negocio, false)
    expect(cuando).toEqual(bogota('2026-12-30T10:00'))
    expect(dentroDeVentana(ultimo, cuando)).toBe(true)
  })

  it('escribió temprano y hay plantilla: al día siguiente a las 10', () => {
    const ultimo = bogota('2026-12-29T09:00')
    const cuando = cuandoSeguir(ultimo, negocio, true)
    expect(cuando).toEqual(bogota('2026-12-30T10:00'))
    expect(dentroDeVentana(ultimo, cuando)).toBe(false)
  })

  it.each([0, 4, 7, 8, 9, 10, 10.9])('sin plantilla (escribió a las %s h) cae en horario y dentro de la ventana', (h) => {
    const ultimo = new Date(bogota('2026-12-29T00:00').getTime() + h * 3_600_000)
    const cuando = cuandoSeguir(ultimo, negocio, false)
    const local = (cuando.getUTCHours() + 19) % 24
    expect(dentroDeVentana(ultimo, cuando)).toBe(true)
    expect(cuando.getTime()).toBeGreaterThan(ultimo.getTime())
    expect(local).toBeGreaterThanOrEqual(9)
    expect(local).toBeLessThan(20)
  })

  it('respeta el cambio de horario', () => {
    const madrid = { ...negocio, zona_horaria: 'Europe/Madrid' }
    // El 25 de octubre de 2026 Madrid pasa de UTC+2 a UTC+1.
    expect(cuandoSeguir(new Date('2026-10-24T14:00Z'), madrid, true)).toEqual(new Date('2026-10-25T09:00Z'))
  })
})

describe('el mensaje', () => {
  const ficha = { ...FICHA_VACIA, nombre: 'Ana Pérez', items: [{ id: 'brownie', cantidad: 2 }] }

  it('pone el nombre y el producto', () => {
    expect(mensajeSeguimiento(negocio, ficha, carta, '')).toBe('Hola Ana, ¿te aparto Brownie? Hoy hay.')
    expect(mensajeSeguimiento(negocio, FICHA_VACIA, carta, '')).toBe('Hola de nuevo, ¿te aparto tu pedido? Hoy hay.')
  })

  it('la plantilla de WhatsApp lleva las mismas variables, en orden', () => {
    expect(plantillaSeguimiento(negocio.seguimiento.mensaje)).toMatchObject({
      cuerpo: 'Hola {{1}}, ¿te aparto {{2}}? Hoy hay.',
      ejemplos: ['Ana', 'Brownie'],
    })
    expect(valoresPlantilla(negocio, ficha, carta, '')).toEqual(['Ana', 'Brownie'])
  })
})

describe('quién atiende', () => {
  const ahora = new Date('2026-12-29T20:00Z')
  const hace = (h: number) => new Date(ahora.getTime() - h * 3_600_000)
  const base = { pausado: false, porElBot: false, asignado: false, ultimoHumano: null, reanudado: null, ahora }

  it('calla 12 horas después de una persona', () => {
    expect(quienAtiende(base)).toBe('bot')
    expect(quienAtiende({ ...base, ultimoHumano: hace(2) })).toBe('humano')
    expect(quienAtiende({ ...base, ultimoHumano: hace(13) })).toBe('bot')
    expect(quienAtiende({ ...base, ultimoHumano: hace(2), reanudado: hace(1) })).toBe('bot')
  })

  it('sigue pausado hasta que una persona conteste', () => {
    const pasado = { ...base, pausado: true, porElBot: true, asignado: true }
    expect(quienAtiende(pasado)).toBe('humano')
    expect(quienAtiende({ ...pasado, ultimoHumano: hace(3) })).toBe('humano')
    expect(quienAtiende({ ...pasado, ultimoHumano: hace(20) })).toBe('reanudar')
  })

  it('si una persona apagó el bot, no vuelve solo', () => {
    expect(quienAtiende({ ...base, pausado: true, ultimoHumano: hace(48) })).toBe('humano')
  })
})

describe('lo apartado', () => {
  const con = (cantidad: number) => [{ id: 'brownie', cantidad }]

  it('descuenta solo lo que cambió', () => {
    expect(diferencia([], con(2))).toEqual(con(2))
    expect(diferencia(con(2), con(3))).toEqual(con(1))
    expect(diferencia(con(2), con(2))).toEqual([])
    expect(diferencia(con(2), [])).toEqual(con(-2))
  })

  it('lo que el cliente ya apartó sigue disponible para él', () => {
    const agotado = [{ ...carta[0], quedan: 0 }]
    expect(conApartado(agotado, con(2))[0].quedan).toBe(2)
    expect(conApartado(agotado)[0].quedan).toBe(0)
    expect(conApartado(carta, con(2))[0].quedan).toBeNull()
  })
})
