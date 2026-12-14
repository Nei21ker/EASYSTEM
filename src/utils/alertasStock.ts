export const UMBRAL_FORROS = 10;
export type ConsultaCampanaStock = 'resumen' | 'detalle';

export function categoriaDeForros(categoria: string): boolean {
  const normalizada = categoria.trim().toLowerCase();
  return normalizada === 'forro' || normalizada === 'forros';
}
