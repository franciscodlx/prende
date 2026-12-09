# Demo con dos celulares (sin hardware)

Prende convierte cualquier celular en la máquina: la cámara es la cabina de retratos, la linterna es el
relé de la lavadora y la vibración es la cerradura del casillero ([ADR 0009](adr/0009-celulares-como-maquinas.md)).

| Equipo                                       | Papel                                  | Abre                                           |
| -------------------------------------------- | -------------------------------------- | ---------------------------------------------- |
| **Motorola** (Android 14, Chrome)            | la máquina: cabina, lavadora o entrada | `/m/retratos`, `/m/lavadora-3`, `/m/cowork`    |
| **Huawei P40 Lite** (Android 10, sin Google) | el kiosco junto a la máquina           | `/k/retratos` (o `/k/lavadora-3`, `/k/cowork`) |
| **Tu celular** (con tu app bancaria)         | quien paga y se lleva el recibo        | escanea el QR CoDi del kiosco                  |
| **Laptop** (proyectada)                      | el operador                            | `/operador`                                    |

## 1. Preparar el Motorola como máquina (una vez)

1. Conéctalo al cargador y a wifi.
2. En la laptop, entra a `https://prende.franciscodlx.dev/operador` con tu `ADMIN_TOKEN` y pulsa
   **Conectar un celular** en la fila de _Cabina de retratos_. Escanea ese QR con la cámara del Motorola.
   Lleva el token de la máquina después del `#`: la página lo guarda y lo borra de la barra de
   direcciones. **No lo proyectes**: es la llave de la máquina.
3. Toca **Preparar este celular** y acepta el permiso de cámara. La lista debe decir ✓ en «Pantalla
   siempre encendida», «Sonido», «Vibración» y «Cámara».
4. Menú de Chrome ⋮ → **Agregar a la pantalla principal** → **Instalar**. El ícono «Cabina de retratos»
   abre directo la máquina en pantalla completa y se reconecta sola.
5. Repite los pasos 2 a 4 con `lavadora-3` (acepta el permiso de cámara: de ahí sale la **linterna**) y
   con `cowork` (lector de QR). Así tendrás tres íconos, uno por máquina.

Para que Android no la desconecte:

- Ajustes → Batería → Chrome → **Sin restricciones** (en Motorola: Ajustes → Apps → Chrome → Batería).
- Ajustes → Sistema → Opciones de desarrollador → **Pantalla activa** (no se apaga mientras carga).
- Opcional: **Fijar app** (Ajustes → Seguridad) para que nadie salga de la máquina.

## 2. Preparar el Huawei como kiosco

- Usa el **Huawei Browser** que trae de fábrica (Chromium). Abre `https://prende.franciscodlx.dev/k/retratos`
  y agrégalo a la pantalla principal desde su menú.
- El kiosco mantiene la pantalla encendida. Si el navegador no lo soporta, activa **Pantalla activa** como
  en el Motorola.
- Si lo usas como **máquina**, «Preparar este celular» te dirá qué funciona. Sin servicios de Google no
  hay lector de QR (`BarcodeDetector`), así que la entrada del cowork usa el teclado. La linterna depende
  del navegador.

## 3. Guion (3 minutos)

**0:00 · El problema.** «Una cabina de fotos, una lavadora o un casillero que cobran solos necesitan
alguien que confirme el pago. Con CoDi la máquina se enciende sola, una sola vez, y solo si de verdad
puede cumplir».

**0:20 · Cabina de retratos.** Motorola en `/m/retratos` (la vista previa ya muestra a quien está
enfrente). En el Huawei: **Tira de 4 fotos · $1** → **Pagar con CoDi**. Escanea el QR con tu app
bancaria y paga $1. En el Motorola:

- pitidos y vibración al confirmarse el pago;
- **3-2-1 📸** cuatro veces, con destello;
- la tira aparece en la pantalla.

En el Huawei el recibo pasa a «¡Listo!» con **tus fotos**. Escanea «Llévate este recibo» con tu celular
y pulsa **Descargar mis fotos**.

**1:20 · No se cobra dos veces, y se ve.** En la laptop, `/operador` → «Referencia del recibo» →
escribe la referencia del recibo del Huawei → **Ver rayos X**. La línea de tiempo muestra el cobro, el
aviso del banco con firma válida, la confirmación con Pey (`GET /transaction`), el pago aplicado una vez,
la orden en la bandeja de salida y el encendido confirmado por la máquina. Cada paso dice qué barrera
actuó. Para mostrar repeticiones detenidas, corre `pnpm demo` (simulador): el banco entrega el mismo
webhook 3 veces y el enlace 🩻 que imprime muestra «3 avisos del banco · 2 repeticiones detenidas · 1
orden». Con Pey real, si Pey reintentó, también aparecen en portal.pey.mx → Webhook Logs.

**1:50 · Tiempo de uso.** Abre el ícono «Lavadora 3» en el Motorola. En el kiosco compra **1 minuto**:
**se prende la linterna** y corre la cuenta regresiva. Desde el recibo, «Agregar 1 minuto» suma tiempo
sin apagar. Al terminar, la linterna se apaga sola.

**2:15 · Una persona a la vez.** Con la lavadora en marcha, abre su kiosco en otro celular: dice
«Ocupada ahora. Si pagas ahora, eres la siguiente: te toca cerca de las…» y el botón es **Pagar y apartar
mi turno**. Paga: el recibo dice «Estás en la fila», lugar **1**. Cuando termina el minuto anterior, la
linterna se vuelve a encender sola y ese recibo dice **«¡Te toca!»** con voz y vibración. Sus minutos no
se gastaron esperando.

**2:30 · Acceso por sesión.** Abre el ícono «Cowork» en el Motorola y marca «Leer el QR del recibo con
la cámara». Compra un **pase de 1 entrada** y acerca el QR del recibo: «✔ Adelante». Si lo acercas otra
vez dentro de 8 s, se ignora (no gasta entradas). Después de esos 8 s responde «Código no válido».

**2:40 · Sin código.** En `/operador` pulsa **Agregar máquina**: «Cabina Hackatón», tipo cabina,
$1. Ya vende; se conecta con «Conectar un celular». Muestra su **Cartel** (QR que se pega en la máquina):
quien pasa paga desde su propio celular, sin kiosco. Abajo, **Ventas** muestra lo cobrado en la demo.

**2:45 · Nadie se queda sin lo suyo.** En el Motorola (máquina) marca «Simular una falla» y compra:
el recibo dice «Algo falló». En `/operador` aparece en **Requieren atención**: **Reintentar en la máquina**
→ se enciende sin cobrar otra vez y el recibo pasa a «¡Listo!». O **Marcar como atendida** → «Devolví el
dinero en efectivo», y el recibo de la persona dice «Te atendimos».

**2:48 · Nada se queda atorado.** Compra en el Huawei y, antes de pagar, apaga el wifi del Motorola. Paga:
en un minuto el recibo dice «La máquina no ha respondido» y `/operador` suena y pone la orden arriba de
«Requieren atención». **Dar por fallida** la cancela; al volver el wifi, la máquina ya no la ejecuta.

**2:50 · Falla segura.** Apaga el wifi del Motorola. En el kiosco aparece «Máquina desconectada: no se
puede cobrar ahora», así que Prende no cobra lo que no puede cumplir. Enciende el wifi y la máquina se
reconecta sola.

## 4. La prueba de $1 con Pey (antes de la demo)

Hazla con el servidor en `live` ([DESPLIEGUE.md](DESPLIEGUE.md), pasos 4 a 6). Todo está en una pantalla:
**`/operador/prueba`** (también en «Notificaciones del banco» → «Hacer la prueba de $1 guiada»).

1. **Antes de cobrar.** La pantalla revisa la configuración sin mostrar ningún secreto:
   - el modo;
   - la API key, con una consulta sin cargo a Pey;
   - el secreto `whsec_` y la dirección pública;
   - la confirmación con Pey;
   - los avisos rechazados en la última hora;
   - las máquinas conectadas.

   Si algo sale ✗, dice qué corregir. Copia de ahí la URL exacta del webhook para portal.pey.mx.

2. **Cobro de prueba.** Elige la máquina (por defecto la opción más barata de una que pueda cumplir; el
   acceso por sesión no necesita máquina) y genera el cobro. Págalo desde tu app bancaria.
3. **El aviso.** Cuando llega, la pantalla dice **«Todo funciona»** y cuánto tardó el aviso del banco.
   Pulsa «Ver los rayos X de este pago» para ver la cadena completa.
4. **Si no pasa nada**, pulsa **«Ya pagué y no pasa nada»**: Prende le pregunta a Pey (conciliación)
   y dice la causa:
   - Pey sí cobró pero el aviso nunca llegó → revisa la URL del webhook;
   - llegaron avisos con firma inválida → el secreto no coincide, o el reloj del servidor está desfasado;
   - Pey todavía no ve el pago → revisa tu app.

`pnpm smoke:live` sigue sirviendo para revisar el túnel, el SSE y el canal de máquinas.
