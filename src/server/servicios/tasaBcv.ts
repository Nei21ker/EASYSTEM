// Actualización automática de la tasa del dólar oficial (BCV): la corre el cron del Worker (`src/worker.ts`) cada mañana.
// bcv.org.ve tiene la cadena de certificados rota (un Worker no puede leerla), así que se usa la API pública dolarapi.com,
// que publica el dólar oficial del BCV. Si falta la fecha valor, se consulta una copia del boletín y un histórico fechado.
import type { Entorno } from '../entorno';
import { nuevoId, ahoraISO } from '../util';
import { guardarTasa } from './tasas';
import { hoyDelNegocio } from './inversion';
import type { TasaCambio } from '../../types/database.types';
import { NOMBRE_TASA_AUTOMATICA } from '../../utils/tasaBcv';
import { diaSiguiente } from '../../utils/inversion';

export const URL_TASA_BCV = 'https://ve.dolarapi.com/v1/dolares/oficial';
const URL_BOLETIN_BCV = 'https://cablepar.com.ve/proxy_dolar.php';
const BASE_HISTORICO_BCV = 'https://elcambiove.com/tasa-bcv/';
const URL_COTIZACION_ESTRUCTURADA = 'https://www.aircontrl.com/tasa-bcv-hoy.html';
/** Una tasa que se aleja más de esto de la anterior se considera un dato dañado y no se registra (el diálogo manual usa el mismo tope). */
export const VARIACION_MAXIMA_AUTOMATICA = 0.25;

export interface TasaLeida {
  tasa: number;
  /** Fecha desde la que rige según la fuente («aaaa-mm-dd»), o null si no la trae */
  vigenteDesde: string | null;
}

/** Valida la respuesta de la fuente: devuelve la tasa y su fecha, o null si no parece una tasa. */
export function leerRespuestaBcv(json: unknown): TasaLeida | null {
  if (!json || typeof json !== 'object') return null;
  const dato = json as { promedio?: unknown; fechaActualizacion?: unknown };
  const tasa = typeof dato.promedio === 'number' ? dato.promedio : NaN;
  if (!Number.isFinite(tasa) || !(tasa > 0) || tasa >= 10_000_000) return null;
  const fecha = typeof dato.fechaActualizacion === 'string' ? /^(\d{4}-\d{2}-\d{2})/.exec(dato.fechaActualizacion)?.[1] ?? null : null;
  return { tasa: Math.round(tasa * 10_000) / 10_000, vigenteDesde: fecha };
}

export type ResultadoTasaBcv =
  | { resultado: 'registrada' | 'ya_registrada' | 'preparada'; tasa: number; fecha: string; fuente: string; detalle?: string }
  | { resultado: 'error'; motivo: string };

interface Opciones {
  /** Momento actual (para las pruebas) */
  ahora?: Date;
  /** Cómo traer el JSON de la fuente (para las pruebas) */
  traer?: () => Promise<unknown>;
  /** Copia HTML del boletín del BCV, inyectable en pruebas. */
  traerBoletin?: () => Promise<string>;
  traerPorFecha?: (fecha: string) => Promise<string>;
  traerAlternativa?: () => Promise<string>;
}

async function traerDeInternet(): Promise<unknown> {
  const respuesta = await fetch(URL_TASA_BCV, { headers: { accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
  return respuesta.json();
}

/** El fin de semana se usa el valor fechado del lunes siguiente. */
function fechaValorRequerida(hoy: string): string {
  const fecha = new Date(`${hoy}T00:00:00Z`);
  const dia = fecha.getUTCDay();
  if (dia !== 6 && dia !== 0) return hoy;
  fecha.setUTCDate(fecha.getUTCDate() + (dia === 6 ? 2 : 1));
  return fecha.toISOString().slice(0, 10);
}

export function leerBoletinBcv(html: string): TasaLeida | null {
  const usd = /<div\b[^>]*\bid=["']dolar["'][^>]*>[\s\S]{0,1500}?<strong\b[^>]*>\s*([\d.]+,\d+)\s*<\/strong>/i.exec(html)?.[1];
  const fecha = /Fecha\s+Valor:\s*<span\b[^>]*\bcontent=["'](\d{4}-\d{2}-\d{2})T[^"']*["']/i.exec(html)?.[1];
  return usd && fecha
    ? leerRespuestaBcv({ promedio: Number(usd.replace(/\./g, '').replace(',', '.')), fechaActualizacion: fecha })
    : null;
}

async function traerHtml(url: string): Promise<string> {
  const respuesta = await fetch(url, { headers: { accept: 'text/html' }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
  return respuesta.text();
}

function leerHistoricoBcv(html: string, fecha: string): TasaLeida | null {
  const canonical = /<link\b[^>]*\brel=["']canonical["'][^>]*\bhref=["']([^"']+)["']/i.exec(html)?.[1];
  if (canonical !== `${BASE_HISTORICO_BCV}${fecha}/`) return null;
  const tarjeta = /<article\b[^>]*\bclass=["'][^"']*\btasa-bcv\b[^"']*["'][^>]*>([\s\S]{0,2000}?)<\/article>/i.exec(html)?.[1];
  const usd = tarjeta && /\bdata-copiar=["']([\d.]+,\d{4})["']/i.exec(tarjeta)?.[1];
  return usd ? leerRespuestaBcv({ promedio: Number(usd.replace(/\./g, '').replace(',', '.')), fechaActualizacion: fecha }) : null;
}

function leerCotizacionEstructurada(html: string, fecha: string): TasaLeida | null {
  function buscar(valor: unknown): TasaLeida | null {
    if (Array.isArray(valor)) {
      for (const objeto of valor) {
        const tasa = buscar(objeto);
        if (tasa) return tasa;
      }
      return null;
    }
    if (!valor || typeof valor !== 'object') return null;
    const dato = valor as { '@type'?: string; '@graph'?: unknown; mainEntity?: unknown; currency?: string; validFrom?: string;
      currentExchangeRate?: { price?: unknown; priceCurrency?: string } };
    if (dato['@type'] === 'ExchangeRateSpecification' && dato.currency === 'USD' &&
        dato.validFrom === fecha && dato.currentExchangeRate?.priceCurrency === 'VES') {
      return leerRespuestaBcv({ promedio: dato.currentExchangeRate.price, fechaActualizacion: fecha });
    }
    return buscar(dato['@graph']) ?? buscar(dato.mainEntity);
  }
  for (const [, json] of html.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const tasa = buscar(JSON.parse(json));
      if (tasa) return tasa;
    } catch {
      // La página puede incluir otros bloques JSON-LD ajenos a la cotización.
    }
  }
  return null;
}

interface CotizacionBcv { tasa: number; fuente: string }

async function consultar<T>(fuente: string, traer: () => Promise<T>, leer: (dato: T) => TasaLeida | null, requerida: string) {
  try {
    const lectura = leer(await traer());
    const confirmada = lectura?.vigenteDesde === requerida;
    return { cotizacion: confirmada ? { tasa: lectura.tasa, fuente } : null,
      detalle: `${fuente}: ${confirmada ? 'confirmada' : lectura?.vigenteDesde ?? 'sin cotización legible'}` };
  } catch (err) {
    return { cotizacion: null, detalle: `${fuente}: ${err instanceof Error ? err.message : 'falló la consulta'}` };
  }
}

async function obtenerLectura(opciones: Opciones, requerida: string) {
  const principal = await consultar('DolarAPI', opciones.traer ?? traerDeInternet, leerRespuestaBcv, requerida);
  if (principal.cotizacion) return principal;
  const usarRed = !opciones.traer;
  const boletin = opciones.traerBoletin ?? (usarRed ? () => traerHtml(URL_BOLETIN_BCV) : null);
  const historico = opciones.traerPorFecha ?? (usarRed ? (fecha: string) => traerHtml(`${BASE_HISTORICO_BCV}${fecha}/`) : null);
  const alternativa = opciones.traerAlternativa ?? (usarRed ? () => traerHtml(URL_COTIZACION_ESTRUCTURADA) : null);
  const resultados = await Promise.all([
    boletin && consultar('Boletín replicado', boletin, leerBoletinBcv, requerida),
    historico && consultar('El Cambio VE', () => historico(requerida), html => leerHistoricoBcv(html, requerida), requerida),
    alternativa && consultar('AirContrl', alternativa, html => leerCotizacionEstructurada(html, requerida), requerida),
  ]);
  return { cotizacion: resultados.find(r => r?.cotizacion)?.cotizacion ?? null,
    detalle: [principal.detalle, ...resultados.flatMap(r => r ? [r.detalle] : [])].join(' | ') };
}

const tasaPreparada = (env: Entorno, fecha: string) => env.DB
  .prepare('SELECT tasa, fuente FROM tasas_bcv_publicadas WHERE fecha_valor = ?').bind(fecha).first<CotizacionBcv>();

async function guardarCotizacion(env: Entorno, fecha: string, cotizacion: CotizacionBcv, momento: string) {
  await env.DB.prepare(`INSERT INTO tasas_bcv_publicadas (fecha_valor, tasa, fuente, confirmada_en) VALUES (?, ?, ?, ?)
    ON CONFLICT (fecha_valor) DO UPDATE SET tasa = excluded.tasa, fuente = excluded.fuente, confirmada_en = excluded.confirmada_en
    WHERE excluded.confirmada_en >= tasas_bcv_publicadas.confirmada_en`)
    .bind(fecha, cotizacion.tasa, cotizacion.fuente, momento).run();
}

export async function prepararTasaBcvSiguiente(env: Entorno, opciones: Opciones = {}): Promise<ResultadoTasaBcv> {
  try {
    const fecha = fechaValorRequerida(diaSiguiente(hoyDelNegocio(env, opciones.ahora)));
    const { cotizacion, detalle } = await obtenerLectura(opciones, fecha);
    if (!cotizacion) {
      const preparada = await tasaPreparada(env, fecha);
      if (preparada) return { resultado: 'ya_registrada', fecha, ...preparada, detalle };
      return { resultado: 'error', motivo: `Falta preparar la cotización ${fecha}. ${detalle}` };
    }
    await guardarCotizacion(env, fecha, cotizacion, (opciones.ahora ?? new Date()).toISOString());
    return { resultado: 'preparada', fecha, ...cotizacion, detalle };
  } catch (err) {
    return { resultado: 'error', motivo: err instanceof Error ? err.message : 'Falló la preparación de la tasa.' };
  }
}

/**
 * Registra la tasa con la fecha de negocio. Sábado, domingo y lunes requieren la fecha valor del lunes correspondiente.
 * Una lectura oficial confirmada reemplaza la tasa manual provisional del día. Nunca lanza.
 */
export async function actualizarTasaDesdeBcv(env: Entorno, opciones: Opciones = {}): Promise<ResultadoTasaBcv> {
  try {
    const hoy = hoyDelNegocio(env, opciones.ahora);
    const ultima = await env.DB
      .prepare('SELECT fecha, tasa, registrado_por, registrado_nombre, correccion_manual FROM tasas_cambio ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .first<{ fecha: string; tasa: number; registrado_por: string | null; registrado_nombre: string | null; correccion_manual: 0 | 1 }>();
    if (ultima?.fecha === hoy && ultima.correccion_manual === 1) {
      return { resultado: 'ya_registrada', tasa: ultima.tasa, fecha: hoy, fuente: 'Corrección manual' };
    }
    const requerida = fechaValorRequerida(hoy);
    const preparada = await tasaPreparada(env, requerida);
    const lectura = preparada ? { cotizacion: preparada, detalle: 'Cotización verificada previamente' } : await obtenerLectura(opciones, requerida);
    const leida = lectura.cotizacion;
    const esAutomatica = ultima?.registrado_por === null && ultima.registrado_nombre === NOMBRE_TASA_AUTOMATICA;
    if (ultima?.fecha === hoy && esAutomatica && leida && Math.abs(ultima.tasa - leida.tasa) < 0.00005) {
      return { resultado: 'ya_registrada', tasa: ultima.tasa, fecha: hoy, fuente: leida.fuente, detalle: lectura.detalle };
    }
    if (!leida) return { resultado: 'error', motivo: `No se confirmó la fecha valor ${requerida}. ${lectura.detalle}` };
    // Una tasa provisional no sirve de referencia si existe una confirmada.
    const referencia = esAutomatica ? ultima.tasa : await env.DB.prepare(`SELECT tasa FROM tasas_cambio
      WHERE fecha <= ? AND registrado_por IS NULL AND registrado_nombre = ?
      ORDER BY fecha DESC, created_at DESC, rowid DESC LIMIT 1`).bind(hoy, NOMBRE_TASA_AUTOMATICA).first<number>('tasa')
      ?? await env.DB.prepare(`SELECT tasa FROM tasas_cambio WHERE fecha < ?
        ORDER BY fecha DESC, created_at DESC, rowid DESC LIMIT 1`).bind(hoy).first<number>('tasa');
    if (referencia && referencia > 0 && Math.abs(leida.tasa - referencia) / referencia > VARIACION_MAXIMA_AUTOMATICA) {
      return { resultado: 'error', motivo: `La tasa de la fuente (${leida.tasa}) se aleja más de ${VARIACION_MAXIMA_AUTOMATICA * 100} % de la anterior (${referencia}); no se registró.` };
    }

    const fila: TasaCambio & { registrado_por: string | null } = {
      id: nuevoId(),
      fecha: hoy,
      tasa: leida.tasa,
      created_at: (opciones.ahora ?? new Date(ahoraISO())).toISOString(),
      registrado_nombre: NOMBRE_TASA_AUTOMATICA,
      registrado_por: null,
    };
    if (!preparada) await guardarCotizacion(env, requerida, leida, fila.created_at);
    await guardarTasa(env, fila);
    return { resultado: 'registrada', tasa: leida.tasa, fecha: hoy, fuente: leida.fuente, detalle: lectura.detalle };
  } catch (e) {
    return { resultado: 'error', motivo: e instanceof Error ? e.message : 'Error desconocido.' };
  }
}
