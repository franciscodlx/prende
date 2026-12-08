# ADR 0009 — Los celulares son las máquinas: cámara, linterna y vibración como actuadores

- Estado: aceptada · 2026-12-08

## Contexto

La iteración 4 iba a conectar hardware (impresora por CUPS, relé por GPIO), pero para la demo no hay
equipo físico: hay un Motorola con Android 14 (Chrome) y un Huawei P40 Lite (Android 10, EMUI, sin
servicios de Google). El reto pide «una acción que se pueda comprobar». Una animación en una pestaña
convence poco; un efecto físico que el jurado ve, escucha o se lleva convence mucho más.

## Decisión

La máquina virtual (`/m/<estación>`, ADR 0007) usa el hardware del teléfono. Habla el mismo protocolo
que el agente (ADR 0003); solo cambia qué se «enciende»:

| Estación           | Actuador del celular                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------- |
| Cabina de retratos | Cámara frontal: cuenta 3-2-1 con pitidos, destello y N fotos; la tira llega al recibo.   |
| Tiempo de uso      | La linterna hace de relé: se prende al encender y se apaga al terminar el tiempo.        |
| Casillero          | La linterna parpadea, el teléfono vibra y la pantalla dice «abierto».                    |
| Imprime al pagar   | Un pitido por hoja y vibración (sin impresora, el sonido marca el trabajo).              |
| Acceso por sesión  | La cámara trasera lee el QR del recibo (`BarcodeDetector`); si no hay, queda el teclado. |

- **Detectar, nunca suponer.** «Preparar este celular» pide con un solo toque lo que el navegador
  exige con gesto (audio, pantalla completa) y los permisos de cámara y linterna. Después muestra en
  palabras qué quedó listo y qué no. Si algo falta, la máquina sigue funcionando con pantalla y sonido.
  El Huawei sin Google no tiene `BarcodeDetector`: se queda con el teclado, sin error.
- **Pantalla siempre encendida** (Wake Lock, que se vuelve a pedir al regresar a la pestaña). Si la
  pantalla se apaga, Android congela la pestaña, la estación queda desconectada y Prende deja de
  cobrar (`STATION_OFFLINE`). Así se falla del lado seguro.
- **La cabina verifica la cámara ANTES de confirmar la orden.** Si no puede abrirla, responde
  `ack failed`: la activación queda `FAILED`, el recibo lo dice y el pago queda registrado. Nunca
  se «enciende» algo que no puede cumplir.
- **Fotos.** La tira se arma en el navegador (canvas, JPEG ≤ 4 MB) y se sube con el token de la
  estación a `POST /api/devices/:estación/activations/:id/photo`, solo mientras la activación está
  `RUNNING`. Se guarda en SQLite (una por activación, reintento = reemplazo) y se sirve en
  `/api/purchases/:id/photo`, privada como el recibo (UUID). Se borra a las 24 h
  (`PHOTO_RETENTION_HOURS`). El servidor solo acepta JPEG completo (`FFD8FF…FFD9`), nunca algo que un
  navegador pudiera interpretar como HTML o SVG, y se autentica antes de leer el cuerpo.
- **Pase por QR** `PRENDE:<estación>:<código>`. El lector ignora el mismo código por 8 s (`ScanGuard`):
  quedarse frente a la cámara no gasta entradas.
- **Un celular dedicado.** El token de la máquina pasa de `sessionStorage` a `localStorage` para que el
  equipo se reconecte solo tras reiniciar. «Olvidar este celular» lo borra. El manifiesto
  (`/manifest.webmanifest?start=/m/<estación>`, validado contra rutas propias) permite instalar cada
  máquina como su propia app en pantalla completa.
- **Kiosco compartido.** El recibo muestra «Llévate este recibo» (QR con su enlace): quien pagó en el
  celular de la máquina se lleva sus fotos o su código en su propio teléfono.

## Consecuencias

- Las E2E prueban la cabina de verdad con la cámara falsa de Chromium: la tira se toma, se sube y se
  ve en el recibo. Lo que la cámara falsa no tiene (linterna) se verifica como «no disponible».
- En `localStorage` el token queda en el equipo: un celular perdido es una máquina que alguien podría
  suplantar. Mitigación: «Olvidar este celular» o cambiar `DEVICE_SECRET`, que invalida todos los tokens.
- El agente de `apps/device` (ADR 0008) sigue siendo el camino para hardware real; el protocolo es el mismo.
