import { afterEach, expect, it, vi } from 'vitest';
import { obtenerConsumoCloudflare } from '../../src/server/servicios/consumoCloudflare';
import type { Sesion } from '../../src/server/authz';
import type { Entorno } from '../../src/server/entorno';

const admin = { rol: 'administrador' } as Sesion;
const entorno = () => ({ CLOUDFLARE_ACCOUNT_ID: 'cuenta', CLOUDFLARE_ANALYTICS_TOKEN: 'prueba' }) as Entorno;
afterEach(() => vi.unstubAllGlobals());

it('consulta toda la cuenta desde medianoche UTC y calcula el cupo de filas', async () => {
  const consulta = vi.fn(async () => Response.json({
    data: { viewer: { accounts: [{ d1AnalyticsAdaptiveGroups: [{ sum: {
      rowsRead: 4_230_000, rowsWritten: 24_500, readQueries: 300, writeQueries: 120,
    } }] }] } },
  }));
  vi.stubGlobal('fetch', consulta);

  const uso = await obtenerConsumoCloudflare(entorno(), admin, new Date('2026-11-21T23:55:00Z'));
  expect(uso).toMatchObject({
    estado: 'disponible', reinicio: '2026-11-22T00:00:00.000Z', consultas: { lectura: 300, escritura: 120 },
    lectura: { usadas: 4_230_000, restantes: 770_000 }, escritura: { usadas: 24_500, restantes: 75_500 },
  });
  const pedido = consulta.mock.calls[0] as unknown as [string, RequestInit];
  expect(JSON.parse(String(pedido[1].body)).variables).toEqual({ cuenta: 'cuenta', fecha: '2026-11-21' });
  expect(JSON.parse(String(pedido[1].body)).query).not.toContain('databaseId');
});

it('rechaza a Utility antes de consultar Cloudflare y reconoce la falta de configuración', async () => {
  const consulta = vi.fn();
  vi.stubGlobal('fetch', consulta);
  await expect(obtenerConsumoCloudflare(entorno(), { rol: 'utility' } as Sesion)).rejects.toMatchObject({ status: 403 });
  await expect(obtenerConsumoCloudflare({} as Entorno, admin)).resolves.toEqual({ estado: 'sin_configurar' });
  expect(consulta).not.toHaveBeenCalled();
});
