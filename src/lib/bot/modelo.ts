import { pinnedFetch } from '@/lib/webhooks/pinned-fetch'
import {
  allowedPrivateHosts,
  normalizeOpenAiCompatibleBaseUrl,
} from '@/lib/ai/providers/openai-compatible'

export const URL_OPENROUTER = 'https://openrouter.ai/api/v1'
export const MODELO_BASE = 'anthropic/claude-haiku-5.5'

export interface ConexionIA {
  url: string
  llave: string
  modelo: string
}

export interface UsoIA {
  entrada: number
  salida: number
}

type Parte = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
export interface MensajeIA {
  role: 'system' | 'user' | 'assistant'
  content: string | Parte[]
}

export type TipoErrorIA = 'llave' | 'saldo' | 'modelo' | 'ocupado' | 'red'

const TEXTO_ERROR: Record<TipoErrorIA, string> = {
  llave: 'OpenRouter no reconoce la llave. Crea otra y pégala de nuevo.',
  saldo: 'La cuenta de OpenRouter no tiene saldo. Agrega saldo y prueba otra vez.',
  modelo: 'OpenRouter no encontró un proveedor para ese modelo.',
  ocupado: 'El modelo está ocupado. Prueba otra vez en un minuto.',
  red: 'No hubo conexión con OpenRouter. Revisa tu internet.',
}

export class ErrorIA extends Error {
  constructor(readonly tipo: TipoErrorIA) {
    super(TEXTO_ERROR[tipo])
    this.name = 'ErrorIA'
  }
}

const LIMITE_MS = 25_000

function tipoDeEstado(estado: number): TipoErrorIA {
  if (estado === 401 || estado === 403) return 'llave'
  if (estado === 402) return 'saldo'
  if (estado === 400 || estado === 404) return 'modelo'
  return 'ocupado'
}

/** Pide un objeto JSON al modelo. Reintenta una vez si está ocupado. */
export async function pedirJson(
  ia: ConexionIA,
  mensajes: MensajeIA[],
  nombre: string,
  esquema: object,
  maxTokens = 3_000,
): Promise<{ dato: unknown; texto: string; uso: UsoIA }> {
  const destino = normalizeOpenAiCompatibleBaseUrl(ia.url)
  const peticion = () =>
    pinnedFetch(
      destino,
      {
        method: 'POST',
        redirect: 'manual',
        headers: { Authorization: `Bearer ${ia.llave}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: ia.modelo,
          messages: mensajes,
          max_tokens: maxTokens,
          reasoning: { effort: 'low', exclude: true },
          response_format: {
            type: 'json_schema',
            json_schema: { name: nombre, strict: true, schema: esquema },
          },
          provider: { require_parameters: true },
        }),
        signal: AbortSignal.timeout(LIMITE_MS),
      },
      { allowPrivateHosts: allowedPrivateHosts() },
    ).catch((err: unknown) => {
      console.error('[bot] sin conexión con el modelo:', err instanceof Error ? err.message : err)
      throw new ErrorIA('red')
    })

  let res = await peticion()
  if (res.status === 429 || res.status >= 500) {
    await res.body?.cancel()
    await new Promise((r) => setTimeout(r, 1_500))
    res = await peticion()
  }
  const cuerpo = await res.json().catch(() => null)
  // OpenRouter puede contestar 200 con el error del proveedor adentro.
  const estado = res.ok ? Number(cuerpo?.error?.code ?? 200) : res.status
  if (estado !== 200) {
    console.error('[bot] el modelo respondió', estado, cuerpo?.error?.message ?? '')
    throw new ErrorIA(tipoDeEstado(estado))
  }

  const texto = String(cuerpo?.choices?.[0]?.message?.content ?? '')
  let dato: unknown = null
  try {
    dato = JSON.parse(texto)
  } catch {
    // Respuesta cortada o rechazada: quien llama decide si reintenta.
  }
  return {
    dato,
    texto,
    uso: {
      entrada: Number(cuerpo?.usage?.prompt_tokens ?? 0),
      salida: Number(cuerpo?.usage?.completion_tokens ?? 0),
    },
  }
}
