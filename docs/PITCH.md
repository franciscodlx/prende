# Pitch para el jurado

Dos presentaciones (artifacts privados de tu cuenta; compártelas o expórtalas a PowerPoint/PDF desde ahí):

- **Completa, 3 minutos + preguntas** (11 diapositivas): https://claude.ai/artifact/3SzvPHGzbeRhzxac65PMFz
- **Corta, 1 minuto** (5 diapositivas): https://claude.ai/artifact/2ThJAyhB8CbjswrKXDZztL

Antes de presentar, completa **[Nombre del equipo]** en las portadas. Las cifras salen del proyecto:
API 152 pruebas, web 28, agente 5 (185 en total), 68 E2E con axe, 17 ADRs, 12 iteraciones.

## Versión de 3 minutos (con demo en vivo)

Ten listo: el Motorola en `/m/retratos` (cámara activa), el Huawei en `/k/retratos` y la laptop en
`/operador`. Si vas a cobrar $1 real, haz antes la **Prueba de $1 guiada** (`/operador/prueba`).

| Tiempo    | Diapositiva                | Qué decir                                                                                                                                                                         | Qué hacer                                                                                             |
| --------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 0:00–0:15 | 1 · Portada                | «Prende convierte cualquier máquina en un servicio que se cobra y se enciende solo con CoDi.»                                                                                     | —                                                                                                     |
| 0:15–0:30 | 2 · El problema            | «Hoy alguien mira el celular y dice "ya llegó". Automatizarlo mal significa confiar en un aviso falso, entregar dos veces o perder el pago en un corte.»                          | —                                                                                                     |
| 0:30–0:45 | 3 · La idea                | «Los cinco casos del reto son la misma idea con otra unidad: hojas, fotos, minutos, una apertura, entradas. Un solo motor.»                                                       | —                                                                                                     |
| 0:45–1:05 | 4 · Cómo funciona          | «Pagas, Pey avisa con un webhook firmado, verificamos la firma y confirmamos con Pey antes de encender. La orden se guarda con el pago: ningún corte la pierde.»                  | —                                                                                                     |
| 1:05–1:50 | 6 · La demo                | «Sin hardware especial: un celular viejo es la máquina.»                                                                                                                          | En el Huawei: **Tira de 4 fotos · $1** → paga. El Motorola hace 3‑2‑1 y la tira aparece en el recibo. |
| 1:50–2:15 | 5 · Nunca dos veces        | «El banco puede avisar varias veces; la máquina se enciende una. Y se ve: el operador escribe la referencia y abre los Rayos X.»                                                  | En la laptop: referencia del recibo → **Ver rayos X**.                                                |
| 2:15–2:35 | 7 · Cuando algo falla      | «No cobra si la máquina no puede cumplir; con la lavadora ocupada te dice tu turno; si la máquina se cae tras el pago, avisa al encargado y la orden se cancela de forma segura.» | —                                                                                                     |
| 2:35–2:45 | 8 · Prueba de $1           | «Y para probar las notificaciones del banco antes de la demo, una pantalla te dice si llegan y, si no, por qué.»                                                                  | —                                                                                                     |
| 2:45–2:55 | 9–10 · Accesible y calidad | «WCAG 2.2 AA verificado con axe en cada prueba. 185 pruebas, 68 de punta a punta, 17 decisiones documentadas.»                                                                    | —                                                                                                     |
| 2:55–3:00 | 11 · Cierre                | «El pago es el interruptor. Gracias.»                                                                                                                                             | —                                                                                                     |

**Si la demo en vivo falla** (red, banco lento): no esperes. Di «mientras llega el aviso…», sigue con la
diapositiva 5 y vuelve al recibo al final; el recibo se actualiza solo. Si en 60 s no llegó, abre
`/operador/prueba` → «Ya pagué y no pasa nada»: el diagnóstico en vivo también es demo.

## Versión de 1 minuto (sin demo)

| Tiempo    | Diapositiva       | Qué decir                                                                                                                                            |
| --------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:12 | Portada           | «Una máquina que cobra con transferencia necesita a alguien que confirme el pago. Con Prende pagas con CoDi y la máquina se enciende sola.»          |
| 0:12–0:25 | La idea           | «Un motor para los cinco casos del reto, y la máquina puede ser un celular viejo.»                                                                   |
| 0:25–0:40 | Nunca dos veces   | «Verificamos la firma, confirmamos con Pey y llevamos un libro de cargos: tres avisos del banco, una sola entrega. Y el operador lo ve paso a paso.» |
| 0:40–0:52 | Cuando algo falla | «No cobra si no puede cumplir, avisa si la máquina se cae tras el pago, y una prueba de $1 dice si las notificaciones funcionan.»                    |
| 0:52–1:00 | Cierre            | «El pago es el interruptor. Pruébenlo desde su celular en prende.franciscodlx.dev.»                                                                  |

## Preguntas probables del jurado

- **¿Qué pasa si el banco manda el mismo aviso varias veces?** Se descarta por su `webhook-id` (bandeja
  de entrada); si llega con otro id pero el mismo cargo, lo detiene el libro de cargos por
  `transactionId`. Se ve en Rayos X. Pruebas: `activation-flow`, `payment-trace`.
- **¿Y si alguien falsifica el aviso?** La firma Standard Webhooks se verifica sobre el cuerpo exacto y,
  además, antes de encender se consulta `GET /transaction` en Pey. Un aviso con firma inválida se
  rechaza con 401 y aparece en el diagnóstico.
- **¿Y si el aviso nunca llega?** La conciliación le pregunta a Pey cada 20 s por las compras pendientes
  y aplica el pago por el mismo camino, sin riesgo de duplicar (ADR 0005).
- **¿Y si se cae la máquina después del pago?** La orden espera en la bandeja de salida y se entrega al
  reconectar. Si pasa un minuto, el operador recibe un aviso y puede cancelarla: ya no se ejecuta aunque
  la máquina vuelva (ADR 0016).
- **¿Se puede abusar del cobro por notificación?** Hay topes por celular (3 en 10 min, en todas las
  máquinas), por cliente y por máquina. El número nunca se guarda completo (ADR 0013).
- **¿Funciona con hardware real?** Sí: el agente (`apps/device`) ejecuta un comando real (`lp`, un relé
  en una Raspberry Pi, un enchufe inteligente) y solo hace conexiones salientes, así que funciona detrás
  de cualquier router.
- **¿Por qué SQLite?** Una sola instalación por sitio, transacciones reales para las garantías de «una
  vez» y cero operación (ADR 0004). El diseño hexagonal permite cambiarlo.
- **¿Cómo se devuelve el dinero si la máquina falla?** CoDi no ofrece reembolso por API en Pey: el
  operador reintenta (orden nueva, sin cobro) o atiende a mano y deja una nota que la persona ve en su
  recibo (ADR 0011).
