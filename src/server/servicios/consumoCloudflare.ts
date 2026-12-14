import { exigirRol, type Sesion } from '../authz';
import type { Entorno } from '../entorno';
import { ErrorApi } from '../errores';
import type { ConsumoCloudflare, CupoCloudflare } from '../../types/consumoCloudflare';

const CUPO_LECTURA = 5_000_000;
const CUPO_ESCRITURA = 100_000;
const VIGENCIA_CACHE_MS = 60_000;
const CONSULTA_D1 = `query ConsumoD1($cuenta: string!, $fecha: Date!) {
  viewer {
    accounts(filter: { accountTag: $cuenta }) {
      d1AnalyticsAdaptiveGroups(limit: 1, filter: { date_geq: $fecha, date_leq: $fecha }) {
        sum { rowsRead rowsWritten readQueries writeQueries }
      }
    }
  }
}`;

interface TotalesD1 {
  rowsRead: number;
  rowsWritten: number;
  readQueries: number;
  writeQueries: number;
}

interface RespuestaCloudflare {
  errors?: unknown[];
  data?: { viewer?: { accounts?: { d1AnalyticsAdaptiveGroups?: { sum?: TotalesD1 }[] }[] } };
}

const sinDatos = () => new ErrorApi(502, 'Cloudflare no pudo entregar el consumo de D1. Consulta el panel de Cloudflare o vuelve a intentar.', 'consumo_no_disponible');
const cupo = (usadas: number, limite: number): CupoCloudflare => ({
  usadas, limite, restantes: Math.max(0, limite - usadas),
});

async function consultar(cuenta: string, token: string, ahora: Date): Promise<ConsumoCloudflare> {
  let datos: RespuestaCloudflare;
  try {
    const respuesta = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: CONSULTA_D1, variables: { cuenta, fecha: ahora.toISOString().slice(0, 10) } }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!respuesta.ok) throw sinDatos();
    datos = await respuesta.json() as RespuestaCloudflare;
  } catch {
    throw sinDatos();
  }

  const grupos = datos?.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups;
  if (datos?.errors?.length || !Array.isArray(grupos)) throw sinDatos();
  const totales = grupos.length === 0
    ? { rowsRead: 0, rowsWritten: 0, readQueries: 0, writeQueries: 0 }
    : grupos[0]?.sum;
  if (!totales || [totales.rowsRead, totales.rowsWritten, totales.readQueries, totales.writeQueries].some((n) => !Number.isFinite(n) || n < 0)) {
    throw sinDatos();
  }
  const reinicio = new Date(ahora);
  reinicio.setUTCHours(24, 0, 0, 0);
  return {
    estado: 'disponible',
    reinicio: reinicio.toISOString(),
    consultadoEn: ahora.toISOString(),
    lectura: cupo(totales.rowsRead, CUPO_LECTURA),
    escritura: cupo(totales.rowsWritten, CUPO_ESCRITURA),
    consultas: { lectura: totales.readQueries, escritura: totales.writeQueries },
  };
}

const cache = new WeakMap<Entorno, { fecha: string; desde: number; pedido: Promise<ConsumoCloudflare> }>();

export async function obtenerConsumoCloudflare(env: Entorno, sesion: Sesion, ahora = new Date()): Promise<ConsumoCloudflare> {
  exigirRol(sesion, ['administrador']);
  const cuenta = env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = env.CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  if (!cuenta || !token) return { estado: 'sin_configurar' };

  const fecha = ahora.toISOString().slice(0, 10);
  const guardado = cache.get(env);
  if (guardado?.fecha === fecha && ahora.getTime() - guardado.desde < VIGENCIA_CACHE_MS) return guardado.pedido;
  const pedido = consultar(cuenta, token, ahora).catch((error) => {
    if (cache.get(env)?.pedido === pedido) cache.delete(env);
    throw error;
  });
  cache.set(env, { fecha, desde: ahora.getTime(), pedido });
  return pedido;
}
