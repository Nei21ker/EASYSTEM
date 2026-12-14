export const COLORES_LOCAL = ['azul', 'rojo', 'verde', 'amarillo', 'marron', 'morado', 'gris', 'turquesa'] as const;
export type ColorLocal = typeof COLORES_LOCAL[number];

export const PALETA_LOCAL: Record<ColorLocal, { nombre: string; muestra: string }> = {
  azul: { nombre: 'Azul', muestra: '#1860c0' },
  rojo: { nombre: 'Rojo', muestra: '#b91c1c' },
  verde: { nombre: 'Verde', muestra: '#166534' },
  amarillo: { nombre: 'Amarillo', muestra: '#facc15' },
  marron: { nombre: 'Marrón', muestra: '#854d0e' },
  morado: { nombre: 'Morado', muestra: '#7e22ce' },
  gris: { nombre: 'Gris', muestra: '#475569' },
  turquesa: { nombre: 'Turquesa', muestra: '#0f766e' },
};
