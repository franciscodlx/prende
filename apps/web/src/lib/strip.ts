/** Geometría de la tira de la cabina: 1 columna hasta 4 fotos, 2 columnas para más. */
export interface StripLayout {
  width: number;
  height: number;
  cells: { x: number; y: number }[];
  footerY: number;
}

export const FRAME = { width: 640, height: 480 } as const;
const GAP = 24;
const FOOTER = 72;

export function stripLayout(shots: number): StripLayout {
  const n = Math.max(1, Math.floor(shots));
  const cols = n > 4 ? 2 : 1;
  const rows = Math.ceil(n / cols);
  const cells = Array.from({ length: n }, (_, i) => ({
    x: GAP + (i % cols) * (FRAME.width + GAP),
    y: GAP + Math.floor(i / cols) * (FRAME.height + GAP),
  }));
  const gridHeight = GAP + rows * (FRAME.height + GAP);
  return {
    width: GAP + cols * (FRAME.width + GAP),
    height: gridHeight + FOOTER,
    cells,
    footerY: gridHeight + FOOTER / 2,
  };
}

/** Recorte centrado al 4:3 del cuadro, para cámaras 16:9 o verticales. */
export function cropTo4x3(w: number, h: number): { sx: number; sy: number; sw: number; sh: number } {
  const target = FRAME.width / FRAME.height;
  if (w / h > target) {
    const sw = Math.round(h * target);
    return { sx: Math.round((w - sw) / 2), sy: 0, sw, sh: h };
  }
  const sh = Math.round(w / target);
  return { sx: 0, sy: Math.round((h - sh) / 2), sw: w, sh };
}
