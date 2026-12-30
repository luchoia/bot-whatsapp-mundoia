'use client'

import { useState } from 'react'
import { Check, ExternalLink, Loader2 } from 'lucide-react'
import estilos from './llaves.module.css'

export interface DatosLlave {
  nombre: 'OPENROUTER_API_KEY' | 'SUPABASE_ACCESS_TOKEN' | 'VERCEL_TOKEN'
  servicio: string
  crear: string
}

export const LLAVE_OPENROUTER: DatosLlave = {
  nombre: 'OPENROUTER_API_KEY',
  servicio: 'OpenRouter',
  crear: 'https://openrouter.ai/settings/keys',
}

export function CampoLlave({
  llave,
  puesta = false,
  alGuardar,
}: {
  llave: DatosLlave
  puesta?: boolean
  alGuardar?: () => void
}) {
  const [valor, setValor] = useState('')
  const [estado, setEstado] = useState<'libre' | 'guardando' | 'guardada'>(puesta ? 'guardada' : 'libre')
  const [aviso, setAviso] = useState('')

  async function guardar(e: React.FormEvent) {
    e.preventDefault()
    setEstado('guardando')
    setAviso('')
    const res = await fetch('/api/llaves', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre: llave.nombre, valor }),
    }).catch(() => null)
    const datos = await res?.json().catch(() => null)
    if (!res?.ok) {
      setEstado('libre')
      setAviso(datos?.error ?? 'No se guardó. ¿Sigue abierto el simulador en Claude Code?')
      return
    }
    setValor('')
    setEstado('guardada')
    if (datos.sinSaldo) setAviso('Llave guardada. Agrega saldo en OpenRouter para que el bot conteste.')
    alGuardar?.()
  }

  return (
    <form className={estilos.campo} onSubmit={guardar}>
      <div className={estilos.titulo}>
        <label htmlFor={llave.nombre}>Llave de {llave.servicio}</label>
        {estado === 'guardada' && (
          <span className={estilos.lista}>
            <Check size={16} /> Guardada
          </span>
        )}
      </div>
      <div className={estilos.fila}>
        <input
          id={llave.nombre}
          type="password"
          autoComplete="off"
          placeholder={estado === 'guardada' ? 'Cambiar la llave' : 'Pega la llave aquí'}
          value={valor}
          onChange={(e) => setValor(e.target.value)}
        />
        <button type="submit" disabled={!valor.trim() || estado === 'guardando'}>
          {estado === 'guardando' ? <Loader2 size={18} className={estilos.gira} aria-label="Guardando" /> : 'Guardar'}
        </button>
      </div>
      <p className={estilos.aviso} role="status">
        {aviso}
      </p>
      <a href={llave.crear} target="_blank" rel="noreferrer">
        Crear la llave en {llave.servicio} <ExternalLink size={14} />
      </a>
    </form>
  )
}
