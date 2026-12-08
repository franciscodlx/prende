# ADR 0010 — Operación sin código: catálogo editable, cartel con QR y ventas del día

- Estado: aceptada · 2026-12-08

## Contexto

Hasta la iteración 4 las máquinas venían de un JSON (`STATIONS_FILE`) o del catálogo de la demo:
agregar una máquina o cambiar un precio exigía editar un archivo y redesplegar. Además, cada máquina
necesitaba un equipo de kiosco junto a ella. El reto pide algo «fácil de manejar». Quien opera
una lavandería o una papelería no edita JSON, y no quiere comprar una tablet por máquina.

## Decisión

- **El catálogo vive en SQLite** (tabla `stations`). La primera vez se siembra con el catálogo de la
  demo o con `STATIONS_FILE`; después manda lo que edite el operador. `StationRepository` extiende el
  puerto `StationCatalog`, así que los casos de uso existentes no cambiaron.
- **`/operador/maquinas/nueva` y `/operador/maquinas/:id`:**
  - Al elegir el tipo se sugieren opciones de $1 con la unidad correcta.
  - El servidor valida en español: mínimo $1, máximo dos decimales, hasta 6 opciones.
  - Reglas que protegen lo ya vendido o impreso:
    - El **id sale del nombre y no cambia**: es la URL del kiosco, la del cartel pegado y la base
      del token de la máquina. Renombrar no rompe ninguna de las tres.
    - El **tipo no cambia**: hay activaciones y órdenes que dependen de él.
    - **Cambiar precios no toca lo vendido**: cada compra guardó su copia de la oferta.
    - **No se borra, se pausa.** En pausa no se vende (`STATION_PAUSED`, sin cobrar), pero sí se
      acepta la recarga de un uso en curso: no se deja a nadie con la ropa mojada.
- **Cartel imprimible** (`/cartel/:id`, público, tamaño carta):
  - Un QR grande al kiosco, la dirección en texto para quien no puede escanear, los precios y tres
    pasos.
  - Quien pasa escanea con su celular y paga con «Notificación a mi celular». **La máquina ya no
    necesita pantalla.**
  - Al imprimir se ocultan la navegación y el aviso del simulador.
- **Ventas del día** (`GET /api/admin/sales?from&to`, máximo 92 días):
  - Por máquina: ventas, ingresos, **fallas** (pagaron y la máquina no cumplió) y **pagos
    incompletos**, porque son las personas a las que hay que atender.
  - El día se calcula en la zona del navegador.
  - El CSV se arma en el navegador: con BOM, para que Excel en español abra bien los acentos, y con
    las celdas `= + - @` neutralizadas contra inyección de fórmulas, porque los nombres los escribe
    un operador y el CSV lo abre otra persona.

## Consecuencias

- `STATIONS_FILE` solo siembra. Para volver al catálogo del archivo hay que borrar la tabla, o la
  base en una demo.
- El inventario de máquinas ahora viaja en los respaldos de la base (DESPLIEGUE.md → Operación).
- El agente y la máquina virtual no cambian: autentican con el token del id, que no cambia.
