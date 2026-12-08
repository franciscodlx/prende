# ADR 0004 — SQLite embebido

- Estado: aceptada · 2026-12-07

## Decisión

SQLite (better-sqlite3 12.4.1, WAL, `BEGIN IMMEDIATE`) con repositorios **síncronos**. Las garantías de
idempotencia se apoyan en restricciones (`PRIMARY KEY`, `UNIQUE`) y en transacciones reales, sin ORM.
Agregados guardados como snapshot JSON más columnas indexadas para buscar.

## Consecuencias

- Una sola instancia; suficiente para la demo y el homelab. Respaldo = copiar un archivo.
- better-sqlite3 13.x truena con Node 22.12 en macOS: se fija 12.4.1.
