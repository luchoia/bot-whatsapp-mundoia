'use client'

import { useState } from 'react'
import estilos from './llaves.module.css'

export function Copiar({ nombre, valor, oculto = false }: { nombre: string; valor: string; oculto?: boolean }) {
  const [copiado, setCopiado] = useState(false)
  return (
    <label className={estilos.dato}>
      {nombre}
      <span className={estilos.fila}>
        <input readOnly type={oculto ? 'password' : 'text'} value={valor} />
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(valor)
            setCopiado(true)
            setTimeout(() => setCopiado(false), 2_000)
          }}
        >
          {copiado ? 'Copiado' : 'Copiar'}
        </button>
      </span>
    </label>
  )
}
