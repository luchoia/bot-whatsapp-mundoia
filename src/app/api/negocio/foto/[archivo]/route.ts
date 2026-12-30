import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { modoPrueba } from '@/lib/bot/local'

const TIPOS: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

/** Fotos de `negocio/fotos/`, solo en modo prueba. */
export async function GET(_: Request, { params }: { params: Promise<{ archivo: string }> }) {
  const { archivo } = await params
  const tipo = TIPOS[archivo.split('.').pop()!.toLowerCase()]
  if (!modoPrueba() || !tipo || path.basename(archivo) !== archivo) return new Response(null, { status: 404 })
  const foto = await readFile(path.join(process.cwd(), 'negocio', 'fotos', archivo)).catch(() => null)
  if (!foto) return new Response(null, { status: 404 })
  return new Response(new Uint8Array(foto), { headers: { 'Content-Type': tipo } })
}
