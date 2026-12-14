// Tasa del dólar (bolívares por $1): historial de solo agregar; la vigente es la última registrada.
import { alcanceDe, esGlobal, type Sesion } from '../authz';
import type { Entorno } from '../entorno';
import { ErrorApi } from '../errores';
import { ahoraISO, nuevoId } from '../util';
import { usdDesdeBs } from '../../utils/precioBs';
import { CODIGO_TASA_CONFIRMADA, NOMBRE_TASA_AUTOMATICA } from '../../utils/tasaBcv';
import { hoyDelNegocio } from './inversion';
import type { NuevaTasa, TasaCambio } from '../../types/database.types';

/** Bolívares por $1 de la última tasa registrada (null si todavía no hay ninguna). Sin comprobar permisos: quien llama ya los comprobó. */
export async function tasaVigente(env: Entorno): Promise<number | null> {
  const fila = await env.DB.prepare('SELECT tasa FROM tasas_cambio ORDER BY created_at DESC, rowid DESC LIMIT 1').first<{ tasa: number }>();
  return fila && fila.tasa > 0 ? fila.tasa : null;
}

export async function obtenerUltimaTasa(env: Entorno, sesion: Sesion): Promise<TasaCambio | null> {
  await alcanceDe(env, sesion); // acceso al catálogo (el contador no lo tiene)
  return env.DB.prepare('SELECT * FROM tasas_cambio ORDER BY created_at DESC, rowid DESC LIMIT 1').first<TasaCambio>();
}

/** Una tasa confirmada de hoy solo la puede corregir un administrador o gerente. */
export async function registrarTasa(
  env: Entorno,
  sesion: Sesion,
  datos: NuevaTasa
): Promise<TasaCambio> {
  await alcanceDe(env, sesion);
  if (!(datos.tasa > 0) || datos.tasa >= 10_000_000) throw new ErrorApi(400, 'La tasa debe ser un número mayor a 0.', 'tasa_invalida');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datos.fecha)) throw new ErrorApi(400, 'La fecha de la tasa no es válida.', 'fecha_invalida');
  const hoy = hoyDelNegocio(env);
  if (datos.fecha > hoy) throw new ErrorApi(400, 'La tasa manual no puede tener una fecha futura.', 'fecha_invalida');
  if (datos.corregir_oficial && !esGlobal(sesion.rol)) throw new ErrorApi(403, 'Solo el administrador o gerente puede corregir la tasa confirmada.', 'sin_permiso');

  const fila = await guardarTasa(env, {
    id: nuevoId(),
    fecha: datos.fecha,
    tasa: datos.tasa,
    created_at: ahoraISO(),
    registrado_nombre: !datos.corregir_oficial && datos.registrado_nombre && datos.registrado_nombre !== NOMBRE_TASA_AUTOMATICA ? datos.registrado_nombre : sesion.nombre,
    registrado_por: sesion.userId,
  }, datos.corregir_oficial === true && datos.fecha === hoy);
  const { registrado_por: _quien, ...tasa } = fila;
  return tasa;
}

/**
 * Inserta la fila de la tasa y, en el mismo lote, recalcula el equivalente en dólares de los productos con precio FIJO en bolívares.
 * La usan quien la registra a mano (`registrarTasa`) y la actualización automática del BCV (`tasaBcv.ts`, sin usuario: `registrado_por` null).
 */
export async function guardarTasa<T extends TasaCambio & { registrado_por: string | null }>(env: Entorno, fila: T, puedeCorregir = false): Promise<T & Pick<TasaCambio, 'correccion_manual'>> {
  const oficial = `EXISTS (SELECT 1 FROM tasas_cambio WHERE fecha = ? AND registrado_por IS NULL AND registrado_nombre = ?)`;
  const avisarSiCambio = (tabla: string) => env.DB.prepare(`INSERT INTO cambios (tabla, local_id, version)
    SELECT ?, '', 1 WHERE changes() > 0
    ON CONFLICT (tabla, local_id) DO UPDATE SET version = version + 1`).bind(tabla);
  const resultados = await env.DB.batch<{ correccion_manual: 0 | 1 }>([
    env.DB
      .prepare(`INSERT INTO tasas_cambio (id, fecha, tasa, created_at, registrado_por, registrado_nombre, correccion_manual)
        SELECT ?, ?, ?, ?, ?, ?, CASE WHEN ? AND ${oficial} THEN 1 ELSE 0 END
        WHERE CASE WHEN ? IS NULL THEN NOT EXISTS (SELECT 1 FROM tasas_cambio WHERE fecha = ? AND correccion_manual = 1)
          ELSE NOT EXISTS (SELECT 1 FROM tasas_cambio WHERE fecha > ?) AND (? OR NOT ${oficial}) END
        RETURNING correccion_manual`)
      .bind(fila.id, fila.fecha, fila.tasa, fila.created_at, fila.registrado_por, fila.registrado_nombre,
        Number(puedeCorregir), fila.fecha, NOMBRE_TASA_AUTOMATICA, fila.registrado_por, fila.fecha,
        fila.fecha, Number(puedeCorregir), fila.fecha, NOMBRE_TASA_AUTOMATICA),
    avisarSiCambio('tasas_cambio'),
    env.DB
      .prepare("UPDATE productos SET precio_venta = round(precio_bs / ?, 6) WHERE changes() > 0 AND moneda_precio = 'BS' AND precio_bs > 0")
      .bind(fila.tasa),
    avisarSiCambio('productos'),
  ]);
  if (!resultados[0].meta.changes) {
    throw new ErrorApi(409, 'Ya hay una tasa oficial del BCV para esa fecha o una tasa más reciente.', CODIGO_TASA_CONFIRMADA);
  }
  return { ...fila, correccion_manual: resultados[0].results[0].correccion_manual };
}
