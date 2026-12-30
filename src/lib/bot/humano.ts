const HORAS_HUMANO = 12

/**
 * ¿Quién atiende esta conversación?
 *  - `humano`: el bot no escribe.
 *  - `reanudar`: el bot pausó el chat, la persona ya contestó y pasaron 12
 *    horas desde entonces. El bot vuelve a atender.
 *  - `bot`: el bot atiende.
 */
export function quienAtiende(e: {
  pausado: boolean
  /** El bot pausó el chat y dejó un resumen. */
  porElBot: boolean
  asignado: boolean
  ultimoHumano: Date | null
  reanudado: Date | null
  ahora: Date
}): 'bot' | 'humano' | 'reanudar' {
  const corte = e.ahora.getTime() - HORAS_HUMANO * 3_600_000
  const reciente =
    e.ultimoHumano !== null &&
    e.ultimoHumano.getTime() > corte &&
    e.ultimoHumano.getTime() > (e.reanudado?.getTime() ?? 0)
  if (reciente) return 'humano'
  if (!e.pausado && !e.asignado) return 'bot'
  // Nadie contestó todavía, o una persona apagó el bot a mano: sigue pausado.
  return e.pausado && e.porElBot && e.ultimoHumano ? 'reanudar' : 'humano'
}
