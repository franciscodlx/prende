import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Holgura para CI o máquinas cargadas: las pruebas de integración esperan streams reales.
    testTimeout: 15_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/main/**'],
      thresholds: { lines: 85, functions: 85, branches: 75 },
    },
  },
});
