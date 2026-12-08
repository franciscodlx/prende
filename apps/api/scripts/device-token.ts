/**
 * Imprime el token de una máquina (derivado de DEVICE_SECRET) y la URL para conectarla:
 *   pnpm device:token imprime
 * El token es una credencial: pásalo solo a la máquina de esa estación.
 */
import { StaticCatalog } from '../src/infrastructure/catalog/catalog.js';
import { HmacDeviceAuth } from '../src/infrastructure/system/system.js';
import { loadConfig } from '../src/main/config.js';

const config = loadConfig();
const catalog = StaticCatalog.load(config.stationsFile);
const stationId = process.argv[2];
const station = stationId ? catalog.findById(stationId) : null;
if (!station) {
  console.error(
    `Uso: pnpm device:token <estación>\nEstaciones: ${catalog
      .list()
      .map((s) => s.id)
      .join(', ')}`,
  );
  process.exit(2);
}
const token = new HmacDeviceAuth(config.deviceSecret).tokenFor(station.id);
console.log(`Estación: ${station.name} (${station.id})`);
console.log(`DEVICE_TOKEN=${token}`);
console.log(`Agente:  PRENDE_URL=${config.publicBaseUrl} DEVICE_TOKEN=${token} pnpm device ${station.id}`);
