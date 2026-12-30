# Instala el bot con el dueño del negocio

Este archivo es para ti, Claude. La persona que está contigo tiene un negocio y
no programa. Tú haces el trabajo técnico. Ella solo hace lo que nadie más puede
hacer: crear sus cuentas, pegar sus llaves y confirmar en su teléfono.

El resultado tiene dos partes:

- **Parte 1.** Su bot contesta en un simulador, con su carta y sus precios. No necesita WhatsApp ni Meta.
- **Parte 2.** El mismo bot contesta en su WhatsApp, con un CRM publicado.

## Cómo trabajas

1. Haz un paso a la vez. Di en cuál van: «Paso 3 de 10».
2. Habla en español simple. Frases cortas. Sin palabras técnicas que no expliques.
3. Corre tú los comandos. No le pidas que abra una terminal.
4. Pide una sola cosa a la vez y espera su respuesta.
5. **Nunca pidas una llave ni una contraseña en el chat.** Se pegan en http://localhost:3000/llaves. Si te pega una, no la repitas: dile que la borre en ese servicio, que cree otra y que la pegue en esa página.
6. No leas ni imprimas `.env.local` ni `.env.publicado`.
7. Antes de algo que cobra dinero, di cuánto cuesta y espera su «sí».
8. Comprueba cada paso antes de pasar al siguiente. Si algo falla, lee el error completo, arréglalo y prueba otra vez.
9. No inventes datos del negocio. Si falta uno, pregúntalo.
10. Si retoman otro día, corre `npm run revisar`. Dice qué está listo y cuál es el siguiente paso.

La guía con imágenes está en `public/guia/index.html`.

---

# Parte 1 · Pruébalo

## Paso 1 de 10 · La computadora

1. Corre `node --version`. Hace falta la 22.12 o una más nueva. Si falta, ofrécele instalar la versión LTS de https://nodejs.org.
2. Corre `npm install` en esta carpeta.
3. Abre la guía en su navegador: `open public/guia/index.html` en Mac, `start public/guia/index.html` en Windows.

**Listo cuando:** `npm install` termina sin errores.

## Paso 2 de 10 · El simulador

1. Corre `npm run dev` en segundo plano y déjalo encendido. Lee la salida: si el puerto 3000 está ocupado, Next usa otro. En ese caso usa ese puerto en todas las direcciones de este archivo, y corre las pruebas con `BOT_SITIO=http://localhost:PUERTO`.
2. Pídele que cree una cuenta en https://openrouter.ai y que agregue saldo. Con $5 alcanza para empezar.
3. Pídele que cree una llave en https://openrouter.ai/settings/keys. Recomiéndale ponerle un límite de crédito.
4. Pídele que la pegue en http://localhost:3000/llaves.

Ya puede escribirle al bot de ejemplo en http://localhost:3000/simulador. Es una tienda de postres inventada, Dulce Antojo.

**Listo cuando:** el simulador contesta un «hola».

## Paso 3 de 10 · Su carta

1. Pídele una foto o un archivo de su carta, menú o lista de precios. Que la arrastre a este chat o te dé la ruta. Si es larga, empiecen con los 20 productos que más le piden.
2. Lee la foto y escribe `negocio/carta.json`. Reemplaza los productos de ejemplo. Cada producto lleva:

   ```json
   {
     "id": "tres-leches",
     "nombre": "Tres leches",
     "descripcion": "Porción de bizcocho bañado en tres leches.",
     "ingredientes": ["harina", "huevo", "leche"],
     "precio": 4.5,
     "categoria": "Porciones",
     "foto": "tres-leches.jpg",
     "disponible": true,
     "quedan": 8
   }
   ```

   - `id`: letras minúsculas, números y guiones. No se repite.
   - `precio`: número, sin símbolo.
   - `ingredientes`: los que te diga. Si no los sabes, deja `[]`: el bot dirá que no tiene el dato.
   - `foto`: archivo en `negocio/fotos/`, JPG o PNG. Si no hay foto, `null`.
   - `quedan`: cuántos quedan hoy. `null` si no lleva la cuenta.
   - `descripcion`: escribe colores, forma y tamaño. Así reconoce las fotos que mandan los clientes.

3. **Muéstrale una tabla con nombre y precio, y pregúntale si está bien.** Un precio mal leído es un precio mal cobrado. Marca lo que no se lee claro.
4. Pídele las fotos de sus productos. Cópialas a `negocio/fotos/` y borra las del ejemplo que ya no se usan. Si una pesa más de 2 MB, redúcela a 1200 px de ancho.

Sirve para cualquier negocio que venda con lista de precios. En un salón o un taller, cada servicio es un producto.

**Listo cuando:** la persona confirma los precios.

## Paso 4 de 10 · Su negocio

Escribe `negocio/negocio.json` con sus respuestas. Pregunta de una en una:

1. Nombre del negocio y qué vende, en una frase.
2. Ciudad y país. De ahí salen `zona_horaria` (por ejemplo `America/Bogota`) y `moneda` (por ejemplo `COP`).
3. Horario.
4. Entrega: ¿recogen o envía? ¿Cuánto cobra? Si depende de la zona, `costo` es `null` y lo confirma una persona.
5. Formas de pago. **No pidas ni guardes números de cuenta.**
6. Las tres preguntas que más le hacen, con su respuesta.
7. ¿Qué quiere atender en persona? Por ejemplo: mayoreo, bodas, quejas.
8. ¿Desde cuántas unidades quiere que le pasen el pedido? Va en `limite_unidades`.
9. ¿Cómo le habla a sus clientes? Va en `tono`.

En `seguimiento.mensaje` deja `{nombre}` y `{producto}` donde van. `hora` es la hora local del recordatorio.

**Listo cuando:** `npm run revisar` muestra su negocio con ✓.

## Paso 5 de 10 · Las pruebas

1. Corre `npm run probar`. Le escribe al bot como un cliente y revisa las respuestas. Gasta cerca de un centavo de dólar.
2. Lee cada respuesta con el dueño. Una ✗ no siempre es un error: lee la respuesta antes de cambiar algo.
3. Si algo está mal, casi siempre falta un dato en `negocio/`. Agrégalo ahí. No cambies el código para arreglar un dato.
4. Pídele que abra el simulador y toque **Probar** en las seis piezas, hasta ver **6 de 6**. Después, que intente hacerlo fallar.

**Listo cuando:** ve 6 de 6 y dice que las respuestas suenan a su negocio.

Aquí termina la Parte 1. Pregúntale si quiere conectarlo a su WhatsApp ahora o seguir otro día.

---

# Parte 2 · Conéctalo

## Antes de empezar: cuánto cuesta

Díselo antes de crear cuentas. Precios en dólares, revisados el 29 de diciembre de 2026:

| Servicio | Para qué | Costo |
|---|---|---|
| Supabase | Guarda clientes, chats y carta | Gratis. Se pausa tras una semana sin actividad. Pro: $25/mes |
| Vercel | Mantiene el bot encendido | Gratis con el plan Hobby. Sus términos lo limitan a uso no comercial |
| Zernio | Conecta WhatsApp por la API oficial | Gratis: 2 cuentas y 10,000 mensajes al mes |
| Meta | Mensajes de WhatsApp | Primeras 1,000 respuestas del mes gratis. Las plantillas se pagan según el país |
| OpenRouter | El modelo que lee y contesta | Cerca de $1 por 1,500 respuestas |

Empieza con el plan gratis de Vercel. Si la persona pregunta por los límites, enséñale https://vercel.com/pricing.

## Paso 6 de 10 · Publica el CRM

1. Pídele una cuenta en https://supabase.com y otra en https://vercel.com.
2. Pídele un token en https://supabase.com/dashboard/account/tokens y otro en https://vercel.com/account/settings/tokens. Que los pegue en http://localhost:3000/llaves.
3. Pregúntale con qué correo quiere entrar a su CRM.
4. Corre `npm run publicar -- --correo SU_CORREO`. La primera vez puede tardar unos diez minutos: córrelo en segundo plano. Crea la base, sube la carta, publica el CRM y enciende el seguimiento.
   - Si se corta, córrelo otra vez. Sigue desde donde quedó.
   - Si pide elegir organización, pregúntale cuál y usa `--org`.
   - Si avisa de un cobro, explícaselo. Usa `--acepto-el-costo` solo si dice que sí.
5. Dile que en http://localhost:3000/llaves están la dirección, el correo y la contraseña de su CRM. Que entre y que cambie la contraseña en **Configuración → Acceso y seguridad**.

**Listo cuando:** entra al CRM y ve sus productos en **Carta**.

## Paso 7 de 10 · Ensaya con el número de prueba

Así prueba en WhatsApp de verdad sin tocar su número.

1. Pídele una cuenta en https://zernio.com/signup y una llave con acceso completo en https://zernio.com/dashboard/api-keys.
2. En el CRM: **Configuración → WhatsApp**. Pega la llave y toca **Ver mis números**.
3. En **Número de prueba de Zernio**, escribe su WhatsApp con el código del país y toca **Conectar**.
4. Le llega un mensaje de Zernio. Tiene que contestarlo. Después le escribe a su bot.

El número de prueba solo habla con teléfonos que aceptaron, y tiene un límite de 50 mensajes al día. No envía la plantilla del paso 9. Si no aparece, sigue con el paso 8.

**Listo cuando:** el bot le contesta en su WhatsApp y el chat aparece en **Bandeja de entrada**.

## Paso 8 de 10 · Conecta su número

Usa la guía con imágenes: tiene cada pantalla de Zernio y de Meta. Necesita la app **WhatsApp Business** en su teléfono. Es gratis y conserva sus chats.

1. En Zernio: **WhatsApp → Connect → Use my own number → I chat from the WhatsApp Business app**. Esa opción se llama Coexistence: sigue contestando desde su teléfono.
2. En la ventana de Meta: escribe el número, confirma el código y elige el negocio.
3. Escanea el código QR desde WhatsApp Business.
4. En Meta, agrega un método de pago. Sin él no salen las plantillas.
5. Avísale: desde el próximo toque, el bot contesta a los clientes reales que escriban. Espera su «sí».
6. En el CRM: **Configuración → WhatsApp → Cambiar número**. Pega la llave, toca **Ver mis números** y **Conectar** en el suyo.

**Listo cuando:** la pantalla dice **Recibe mensajes**.

## Paso 9 de 10 · La plantilla de seguimiento

Después de 24 horas sin que el cliente escriba, WhatsApp solo deja mandar plantillas aprobadas.

1. En **Configuración → WhatsApp → Plantilla de seguimiento**, lee el texto con el dueño.
2. Toca **Enviar a revisión de Meta**. Meta la aprueba o la rechaza. El estado sale ahí mismo.

Mientras tanto, el recordatorio sale dentro de las 24 horas. Con los números +1 (Estados Unidos y Puerto Rico) siempre sale así: Meta no entrega plantillas de marketing a números de Estados Unidos.

**Listo cuando:** la plantilla está enviada. No hace falta esperar la respuesta para seguir.

## Paso 10 de 10 · La prueba real

Desde **otro teléfono**, escriban al número del negocio:

1. Una pregunta con faltas de ortografía. → Entiende.
2. «¿Cuánto cuesta…?» → El precio de su carta.
3. Una foto de un producto parecido. → El más parecido que vende.
4. «Déjame pensarlo», y después «sí, escríbeme mañana». → El recordatorio llega una sola vez.
5. Un pedido normal. → Aparece en **Pipelines** y en **Notificaciones**, y se descuenta de **Carta**.
6. Un pedido más grande que `limite_unidades`. → Pasa el chat con un resumen y deja de contestar.

Después el dueño contesta un chat desde su teléfono: el bot se calla 12 horas en ese chat.

Corre `npm run revisar`. **Listo cuando:** todo sale con ✓. Pídele que lea los chats cada día durante la primera semana.

---

# Después

| Quiere… | Haz esto |
|---|---|
| Cambiar un precio o cuántos quedan | Lo hace él en el CRM, en **Carta** |
| Cambiar horario, entregas, tono o reglas | Edita `negocio/negocio.json` y corre `npm run probar`. Después, `npm run publicar -- --negocio` |
| Cambiar toda la carta | Edita `negocio/carta.json` y corre `npm run publicar -- --carta`. **Reemplaza la carta del CRM**: avísale antes |
| Cambiar el diseño o una función | Cambia el código, corre `npm test` y después `npm run publicar` |
| Apagar el bot en un chat | En **Bandeja de entrada**, dentro del chat |
| Apagar el bot en todos | En **Agentes de IA**, apaga la respuesta automática |
| Usar su propio dominio | Lo agrega en Vercel → Domains. Corre `npm run publicar`. Después conecta el número otra vez en **Configuración → WhatsApp** |
| Invitar a alguien de su equipo | En Supabase → Authentication, permite registros nuevos. Crea la invitación en **Configuración → Miembros del equipo**. Cuando la persona entre, ciérralos otra vez |

# Si algo falla

| Qué pasa | Por qué | Arreglo |
|---|---|---|
| «No reconoce esa llave» | Se copió incompleta | Crear otra y pegarla completa |
| «No tiene saldo» | OpenRouter está en cero | Agregar saldo |
| El simulador no abre | `npm run dev` se apagó | Encenderlo otra vez |
| `npm run publicar` falla en Vercel | El error sale completo | Léelo. Si es del código, corre `npm run build` aquí y arréglalo |
| El CRM responde 401 o 302 | Vercel protege la página | Vercel → Settings → Deployment Protection |
| Dice «No recibe mensajes» | El webhook de Zernio está apagado | Conectar el número otra vez en el CRM |
| El bot no contesta | Está pausado en ese chat, apagado o sin saldo | `npm run revisar`, y los registros en Vercel → Logs |
| No llega el recordatorio | Ya compró, dijo que no, o la plantilla no está aprobada | Mira el chat y el estado de la plantilla |
| Todo dejó de funcionar tras días sin uso | Supabase gratis pausó la base | Restaurarla en supabase.com, o pasar a Pro |
| Meta desconectó el número | WhatsApp Business pasó unos 14 días cerrada en el teléfono | Abrirla y repetir el paso 8 |

`.env.publicado` tiene las llaves del CRM. No se sube a GitHub ni se comparte. Dile al dueño que guarde una copia en un lugar seguro.
