# Bot de WhatsApp con seis piezas

Un bot que contesta tu WhatsApp con tu carta y tus precios, y un CRM que guarda
a cada cliente.

![Simulador: un iPhone con el chat del bot y las seis piezas marcadas](public/guia/img/bot-sim-6.jpg)

## Instálalo

Pega esta línea en [Claude Code](https://claude.com/claude-code):

```text
Descarga https://github.com/luchoia/bot-whatsapp-mundoia en una carpeta llamada bot-whatsapp, lee INSTALAR.md completo y guíame paso a paso hasta que mi bot conteste en mi WhatsApp.
```

Claude instala el bot, lee la foto de tu carta y te guía en cada cuenta que
tienes que crear. La guía con imágenes está en `public/guia/index.html`: ábrela
con doble clic.

## Las seis piezas

| Pieza | Qué hace |
|---|---|
| Modelo | Lee la pregunta como la escriben. Sin menús |
| Base de conocimiento | Contesta con tu carta: precios, ingredientes y lo que queda hoy |
| Visión | Mira la foto del cliente y busca lo más parecido que vendes |
| Seguimiento | Escribe una vez a quien dijo «déjame pensarlo» |
| Pase a humano | Te pasa los pedidos grandes con un resumen y se calla |
| CRM | Guarda a cada cliente, qué pidió y en qué quedó |

El modelo no escribe precios: el código los pone desde tu carta.

## Cuánto cuesta

Probarlo en el simulador cuesta el saldo que gastes en OpenRouter: cerca de $1
por 1,500 respuestas.

Conectado a un negocio: Vercel tiene plan gratis (Hobby), que sus términos limitan a
uso no comercial. Supabase tiene plan gratis, que se
pausa tras una semana sin uso, y Pro por $25 al mes. Zernio es gratis hasta 2
cuentas y 10,000 mensajes al mes. Meta da 1,000 respuestas gratis al mes y cobra
las plantillas según el país.

Precios en dólares, revisados el 29 de diciembre de 2026.

## Comandos

| Comando | Para qué |
|---|---|
| `npm run dev` | Abre el simulador en http://localhost:3000/simulador |
| `npm run probar` | Le escribe al bot como un cliente y revisa las respuestas |
| `npm run revisar` | Dice qué está listo y cuál es el siguiente paso |
| `npm run publicar` | Crea o actualiza tu base de datos y tu CRM |

Necesitas Node.js 22.12 o más nuevo.

## Con qué está hecho

Next.js, Supabase, Vercel, OpenRouter y [Zernio](https://zernio.com) para la API
oficial de WhatsApp.

El CRM está hecho sobre [wacrm](https://github.com/ArnasDon/wacrm), de Arnas
Donauskas. Sus documentos técnicos siguen en [`docs/`](docs). Licencia
[MIT](LICENSE).

Hecho por Lucho Code, [mundoia.dev](https://mundoia.dev).
