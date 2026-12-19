import { expect, it } from 'vitest';
import { esGerencia, esSinLocal, veTodosLosLocales } from '../../src/lib/auth';
import { LOCAL_CONTROLES_ID } from '../../src/lib/constantes-locales';

it('Utility conserva sus funciones cuando tiene un local asignado', () => {
  expect(esGerencia('utility')).toBe(true);
  expect(veTodosLosLocales('utility', LOCAL_CONTROLES_ID)).toBe(false);
  expect(esSinLocal('utility', LOCAL_CONTROLES_ID)).toBe(false);
  expect(veTodosLosLocales('utility', null)).toBe(true);
  expect(veTodosLosLocales('gerente', LOCAL_CONTROLES_ID)).toBe(true);
});
