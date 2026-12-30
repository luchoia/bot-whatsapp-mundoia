import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MetaApiError,
  sendInteractiveButtons,
  sendMediaMessage,
  sendReactionMessage,
  sendTemplateMessage,
  sendTextMessage,
  sendTypingIndicator,
  submitMessageTemplate,
} from './meta-api'
import {
  aEntradaMeta,
  esRespuestaDelTelefono,
  firmaZernioValida,
  listarNumeros,
  recordarConversacion,
  type EventoZernio,
} from './zernio'

const LLAVE = 'sk_prueba_123456'
const llamadas: { metodo: string; ruta: string; cuerpo: unknown; headers: Record<string, string> }[] = []
let responder: (ruta: string) => { estado?: number; cuerpo: unknown }

beforeEach(() => {
  llamadas.length = 0
  responder = () => ({ cuerpo: { messageId: 'wamid.OUT', conversationId: 'c1' } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const ruta = url.replace('https://api.zernio.com/v2', '')
      llamadas.push({
        metodo: init.method!,
        ruta,
        cuerpo: init.body ? JSON.parse(init.body as string) : undefined,
        headers: init.headers as Record<string, string>,
      })
      const { estado = 200, cuerpo } = responder(ruta)
      return Response.json(cuerpo, { status: estado })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

const base = { phoneNumberId: 'acc1', accessToken: LLAVE, to: '573001112233' }

describe('envíos', () => {
  it('texto por teléfono, con llave de idempotencia', async () => {
    expect(await sendTextMessage({ ...base, text: 'Hola' })).toEqual({ messageId: 'wamid.OUT' })
    expect(llamadas[0]).toMatchObject({
      metodo: 'POST',
      ruta: '/messages',
      cuerpo: { accountId: 'acc1', to: '+573001112233', message: 'Hola' },
    })
    expect(llamadas[0].headers['Idempotency-Key']).toBeTruthy()
    expect(llamadas[0].headers.Authorization).toBe(`Bearer ${LLAVE}`)
  })

  it('usa la conversación que trajo el webhook', async () => {
    recordarConversacion({ accountId: 'acc2', participante: '+573009998877', conversationId: 'conv9', messageId: 'wamid.IN' })
    const a = { phoneNumberId: 'acc2', accessToken: LLAVE }
    await sendMediaMessage({ ...a, to: '573009998877', accountId: 'x', kind: 'image', link: 'https://a.co/f.jpg', caption: 'Brownie' })
    expect(llamadas[0].cuerpo).toEqual({
      conversationId: 'conv9',
      attachmentUrl: 'https://a.co/f.jpg',
      attachmentType: 'image',
      message: 'Brownie',
    })
    await sendTypingIndicator({ ...a, messageId: 'wamid.IN' })
    expect(llamadas[1]).toMatchObject({ metodo: 'POST', ruta: '/conversations/conv9/typing-indicators' })
    await sendReactionMessage({ ...a, to: '573009998877', targetMessageId: 'wamid.IN', emoji: '' })
    expect(llamadas[2]).toMatchObject({ metodo: 'DELETE', ruta: '/conversations/conv9/messages/wamid.IN/reactions' })
  })

  it('plantilla y botones con los campos de Zernio', async () => {
    await sendTemplateMessage({ ...base, accountId: 'x', templateName: 'seguimiento', language: 'es', params: ['Ana'] })
    expect(llamadas[0].cuerpo).toMatchObject({
      template: {
        name: 'seguimiento',
        language: 'es',
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ana' }] }],
      },
    })
    await sendInteractiveButtons({ ...base, bodyText: '¿Confirmas?', buttons: [{ id: 'si', title: 'Sí' }] })
    expect(llamadas[1].cuerpo).toMatchObject({
      message: '¿Confirmas?',
      buttons: [{ type: 'postback', title: 'Sí', payload: 'si' }],
    })
  })

  it('crea la plantilla en la cuenta de Zernio', async () => {
    responder = () => ({ estado: 201, cuerpo: { id: 't1', status: 'PENDING', category: 'MARKETING' } })
    const payload = { name: 'seguimiento', category: 'MARKETING', language: 'es', components: [] }
    const r = await submitMessageTemplate({ wabaId: 'acc1', accessToken: LLAVE, payload: payload as never })
    expect(r).toEqual({ id: 't1', status: 'PENDING', category: 'MARKETING' })
    expect(llamadas[0]).toMatchObject({ ruta: '/channels/whatsapp/acc1/templates', cuerpo: payload })
  })

  it('el error de Zernio llega como error de Meta, con su código', async () => {
    responder = () => ({
      estado: 400,
      cuerpo: { error: { code: 'template_required', message: 'Needs a template', details: { platformError: { code: 131047 } } } },
    })
    const err = await sendTextMessage({ ...base, text: 'Hola' }).catch((e) => e)
    expect(err).toBeInstanceOf(MetaApiError)
    expect(err).toMatchObject({ code: 131047, type: 'template_required', httpStatus: 400 })
  })
})

it('lista los números propios y el de prueba', async () => {
  responder = (ruta) =>
    ruta.startsWith('/accounts')
      ? { cuerpo: { data: [{ id: 'a1', username: '+5730', displayName: 'Dulce Antojo' }] } }
      : { cuerpo: { data: [], sandbox: { phoneNumber: '+1202', accountId: 's1' } } }
  expect((await listarNumeros(LLAVE)).map((n) => [n.id, n.prueba])).toEqual([
    ['a1', false],
    ['s1', true],
  ])
})

describe('firma', () => {
  const secreto = `whsec_${Buffer.from('clave-de-prueba').toString('base64')}`
  const ahora = 1_800_000_000_000
  const ts = String(ahora / 1000)
  const firmar = (cuerpo: string) =>
    `v1,${crypto.createHmac('sha256', 'clave-de-prueba').update(`msg1.${ts}.${cuerpo}`).digest('base64')}`
  const h = (firma: string, t = ts) =>
    new Headers({ 'webhook-id': 'msg1', 'webhook-timestamp': t, 'webhook-signature': firma })

  it('acepta la correcta y rechaza las demás', () => {
    expect(firmaZernioValida('{}', h(`v1,AAAA ${firmar('{}')}`), secreto, ahora)).toBe(true)
    expect(firmaZernioValida('{"a":1}', h(firmar('{}')), secreto, ahora)).toBe(false)
    expect(firmaZernioValida('{}', h(firmar('{}')), secreto, ahora + 400_000)).toBe(false)
    expect(firmaZernioValida('{}', new Headers(), secreto, ahora)).toBe(false)
    expect(firmaZernioValida('{}', h(firmar('{}')), 'whsec_', ahora)).toBe(false)
  })
})

describe('entrada', () => {
  const evento = (type: string, object: object, extra: object = {}): EventoZernio =>
    ({
      id: 'e1',
      type,
      createdAt: '2026-12-29T20:00:00Z',
      data: {
        sender: { id: '573001112233', name: 'Ana', phoneNumber: '+573001112233' },
        conversation: { id: 'c1', participantId: '573001112233' },
        object: { id: 'wamid.1', accountId: 'acc1', platform: 'whatsapp', ...object },
        ...extra,
      },
    }) as EventoZernio
  const valor = (e: EventoZernio) => aEntradaMeta(e)!.changes[0].value as Record<string, never>

  it('texto', () => {
    const v = valor(evento('message.received', { message: 'Hola', sentAt: '2026-12-29T19:59:00Z' }))
    expect(v).toMatchObject({
      metadata: { phone_number_id: 'acc1' },
      contacts: [{ wa_id: '573001112233', profile: { name: 'Ana' } }],
      messages: [{ id: 'wamid.1', from: '573001112233', type: 'text', text: { body: 'Hola' } }],
    })
  })

  it('foto con texto', () => {
    const v = valor(evento('message.received', { message: '¿tienen este?', attachments: [{ type: 'image', url: 'https://m/1' }] }))
    expect(v).toMatchObject({ messages: [{ type: 'image', image: { id: 'https://m/1', caption: '¿tienen este?' } }] })
  })

  it('error de entrega y cambio de plantilla', () => {
    expect(valor(evento('message.failed', { deliveryError: { code: 131049, title: 'No entregado' } }))).toMatchObject({
      statuses: [{ id: 'wamid.1', status: 'failed', errors: [{ code: 131049 }] }],
    })
    const t = aEntradaMeta(evento('whatsapp.template.status_updated', { id: 't1', name: 'seguimiento', status: 'APPROVED' }))
    expect(t!.changes[0]).toMatchObject({
      field: 'message_template_status_update',
      value: { event: 'APPROVED', message_template_id: 't1' },
    })
  })

  it('ignora lo que atiende otra app y reconoce al dueño en su teléfono', () => {
    expect(aEntradaMeta(evento('message.received', { message: 'x' }, { metadata: { standby: true } }))).toBeNull()
    expect(esRespuestaDelTelefono(evento('message.sent', {}, { metadata: { source: 'whatsapp_business_app' } }))).toBe(true)
    expect(esRespuestaDelTelefono(evento('message.sent', {}))).toBe(false)
  })
})
