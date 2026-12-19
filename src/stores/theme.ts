import { persistentAtom } from '@nanostores/persistent';
import type { ColorLocal } from '../types/apariencia';

export function aplicarColorLocal(color?: ColorLocal) {
  const datos = document.documentElement.dataset;
  if (color && color !== 'azul') datos.colorLocal = color;
  else delete datos.colorLocal;
}

export type Tema = 'light' | 'dark';

export const $tema = persistentAtom<Tema>('easystem:tema', 'light');

export function alternarTema() {
  $tema.set($tema.get() === 'dark' ? 'light' : 'dark');
}

export function aplicarTemaAlDocumento(tema: Tema) {
  document.documentElement.classList.toggle('dark', tema === 'dark');
}
