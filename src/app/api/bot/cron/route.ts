import { NextResponse } from 'next/server'
import { enviarRecordatorios } from '@/lib/bot/recordatorios'
import { cronAutorizado } from '@/lib/cron-secret'

export const maxDuration = 60

/** Envía los recordatorios pendientes. Lo llama pg_cron desde Supabase. */
export async function GET(request: Request) {
  if (!cronAutorizado(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await enviarRecordatorios())
}
