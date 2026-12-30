// Sin imports: también lo usa el navegador.

export const ETAPAS = ['pregunta', 'interesado', 'cotizado', 'pedido', 'sin_interes'] as const
export type Etapa = (typeof ETAPAS)[number]

export interface Ficha {
  etapa: Etapa
  items: { id: string; cantidad: number }[]
  nombre: string
  entrega: string
  a_domicilio: boolean
  notas: string
  resumen: string
  /** Aceptó que le escriban mañana. Sin esto no sale una plantilla. */
  acepta_recordatorio: boolean
  total: number
}

export const FICHA_VACIA: Ficha = {
  etapa: 'pregunta',
  items: [],
  nombre: '',
  entrega: '',
  a_domicilio: false,
  notas: '',
  resumen: '',
  acepta_recordatorio: false,
  total: 0,
}
