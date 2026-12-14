import { expect, it, vi } from 'vitest';
import { leerSesionYPerfil } from '../../src/server/authz';
import { esCuotaD1Agotada } from '../../src/server/errores';
import type { Entorno } from '../../src/server/entorno';

vi.mock('../../src/server/auth', () => ({
  crearAuth: (_env: Entorno, origen: string) => ({
    api: { getSession: async () => {
      if (origen === 'https://sin-sesion.example') return null;
      throw new Error('Failed to get session');
    } },
  }),
}));

it('reconoce un error de cuota envuelto en un error de consulta', () => {
  const cuota = new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit.");
  expect(esCuotaD1Agotada(new Error('Failed query', { cause: cuota }))).toBe(true);
});

it('usa el respaldo si falla la lectura de la sesión, y mantiene el 401 si la sesión no existe', async () => {
  const env = {} as Entorno;
  await expect(leerSesionYPerfil(env, new Request('https://pruebas.example/api/cuenta/estado'))).rejects.toMatchObject({
    status: 503, codigo: 'base_datos_no_disponible',
  });
  await expect(leerSesionYPerfil(env, new Request('https://sin-sesion.example/api/cuenta/estado'))).rejects.toMatchObject({
    status: 401, codigo: 'sin_sesion',
  });
});
