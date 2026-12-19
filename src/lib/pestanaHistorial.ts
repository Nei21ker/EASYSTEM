export const EVENTO_PESTANA_HISTORIAL = 'easystem:pestana-historial';

export const rutasHistorial = {
  ventas: '/historial-ventas',
  cashea: '/historial-ventas?cashea=1',
  movimientos: '/movimientos',
} as const;

export type PestanaHistorial = keyof typeof rutasHistorial;

export function pestanaHistorial(url: URL): PestanaHistorial {
  if (url.pathname.replace(/\/$/, '') === rutasHistorial.movimientos) return 'movimientos';
  return url.searchParams.get('cashea') === '1' ? 'cashea' : 'ventas';
}
