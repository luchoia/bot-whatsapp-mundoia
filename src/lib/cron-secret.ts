import { timingSafeEqual } from 'node:crypto'

/** Compara `x-cron-secret` con `AUTOMATION_CRON_SECRET`. */
export function cronAutorizado(request: Request): boolean {
  const esperado = Buffer.from(process.env.AUTOMATION_CRON_SECRET ?? '')
  const recibido = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  return esperado.length > 0 && esperado.length === recibido.length && timingSafeEqual(esperado, recibido)
}
