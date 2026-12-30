# Bot de WhatsApp

Bot de ventas para WhatsApp con un CRM. Next.js 16, React 19, Supabase y Vercel.
Está hecho sobre [wacrm](https://github.com/ArnasDon/wacrm) (MIT).

**Si la persona quiere instalarlo, configurarlo, conectarlo o arreglarlo, lee
`INSTALAR.md` completo y sigue sus reglas.** Si ya empezaron, corre primero
`npm run revisar`: dice cuál es el siguiente paso.

## Comandos

- `npm run dev`: simulador en http://localhost:3000. Sin contraseña, solo en esta computadora.
- `npm run probar`: conversaciones de prueba contra el simulador. Usa saldo de OpenRouter.
- `npm run revisar`: qué está listo y qué falta.
- `npm run publicar`: crea o actualiza Supabase y Vercel. Reanuda si se cortó.
- `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`: antes de publicar un cambio de código.

## Dónde está cada pieza

| Pieza | Archivo |
|---|---|
| Modelo | `src/lib/bot/modelo.ts`, `src/lib/bot/cerebro.ts` |
| Base de conocimiento | `negocio/` en la computadora; tablas `products` y `business_profiles` en Supabase |
| Visión | `src/lib/bot/cerebro.ts`: la foto va con el mensaje |
| Seguimiento | `src/lib/bot/seguimiento.ts`, `src/lib/bot/recordatorios.ts`, `/api/bot/cron` |
| Pase a humano | `src/lib/bot/humano.ts`, `src/lib/bot/atender.ts` |
| CRM | `src/lib/bot/crm.ts` y `src/app/(dashboard)` |
| WhatsApp | `src/lib/whatsapp/zernio.ts`, `/api/zernio/webhook/[cuenta]` |

## Reglas

- El modelo nunca escribe un precio. Escribe una marca y `revisar()` pone el número de la carta. No quites esa revisión.
- El simulador y WhatsApp usan el mismo `pensar()`. Un cambio ahí cambia los dos.
- No leas, imprimas ni subas `.env.local` ni `.env.publicado`.
- Una migración publicada no se edita: agrega otra en `supabase/migrations/`. Tabla nueva: RLS e índices.
- El webhook contesta 200 y trabaja después con `after()`.
- Los textos de la interfaz viven en `messages/`, en cuatro idiomas. Una prueba exige las mismas claves en todos.
- Esta versión de Next.js tiene cambios recientes. Antes de escribir código de Next, lee la guía en `node_modules/next/dist/docs/`.
