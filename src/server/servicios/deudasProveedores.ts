import type { AlertasDeudasProveedores, AlertaDeudaProveedor, DeudaProveedor, NuevaDeudaProveedor, NuevoAbonoProveedor } from '../../types/proveedores';
import { fechaDeudaValida, fechaLimiteDeudas, MAX_ALERTAS_PROVEEDORES, montoProveedorEnCentavos } from '../../utils/deudasProveedores';
import { alcanceDe, condicionAlcance, esGerencia, type Alcance, type Sesion } from '../authz';
import { sentenciasCambio } from '../cambios';
import type { Entorno } from '../entorno';
import { ErrorApi } from '../errores';
import { nuevoId } from '../util';

const tablaCambio = 'deudas_proveedores';
const columnas = 'd.id, d.local_id, d.nombre, d.fecha, d.saldo_centavos';
const seleccion = `SELECT ${columnas}, d.monto_centavos,
    (SELECT json_group_array(json_object('id', a.id, 'fecha', a.fecha, 'monto_centavos', a.monto_centavos)
       ORDER BY a.fecha DESC, a.rowid DESC) FROM abonos_proveedores a WHERE a.deuda_id = d.id) AS abonos
    FROM deudas_proveedores d`;
type FilaDeuda = Omit<DeudaProveedor, 'abonos'> & { abonos: string };

async function alcanceProveedores(env: Entorno, sesion: Sesion, localId?: string): Promise<Alcance> {
  if (!esGerencia(sesion.rol)) throw new ErrorApi(403, 'Tu rol no tiene acceso a las deudas de proveedores.', 'sin_permiso');
  return alcanceDe(env, sesion, localId);
}

function montoYFecha(monto: number, fecha: string): number {
  const centavos = montoProveedorEnCentavos(monto);
  if (centavos === null) throw new ErrorApi(400, 'Escribe un monto positivo en dólares, con hasta dos decimales y máximo de $1.000.000.', 'monto_invalido');
  if (!fechaDeudaValida(fecha)) throw new ErrorApi(400, 'Elige una fecha válida que no sea futura.', 'fecha_invalida');
  return centavos;
}

function deudaConAbonos(fila: FilaDeuda): DeudaProveedor {
  return { ...fila, abonos: JSON.parse(fila.abonos) };
}

export async function listarDeudasProveedores(env: Entorno, sesion: Sesion): Promise<DeudaProveedor[]> {
  const { sql, valores } = condicionAlcance(await alcanceProveedores(env, sesion), 'd.local_id');
  const { results } = await env.DB.prepare(`${seleccion} WHERE ${sql} ORDER BY d.fecha DESC, d.rowid DESC`).bind(...valores).all<FilaDeuda>();
  return results.map(deudaConAbonos);
}

export async function listarAlertasDeudasProveedores(env: Entorno, sesion: Sesion): Promise<AlertasDeudasProveedores> {
  const { sql, valores } = condicionAlcance(await alcanceProveedores(env, sesion), 'd.local_id');
  const { results } = await env.DB.prepare(`SELECT ${columnas} FROM deudas_proveedores d
    WHERE d.saldo_centavos > 0 AND d.fecha <= ? AND ${sql} ORDER BY d.fecha, d.id LIMIT ?`)
    .bind(fechaLimiteDeudas(), ...valores, MAX_ALERTAS_PROVEEDORES + 1).all<AlertaDeudaProveedor>();
  return { deudas: results.slice(0, MAX_ALERTAS_PROVEEDORES), hayMas: results.length > MAX_ALERTAS_PROVEEDORES };
}

async function buscarDeuda(env: Entorno, alcance: Alcance, id: string): Promise<DeudaProveedor> {
  const { sql, valores } = condicionAlcance(alcance, 'd.local_id');
  const fila = await env.DB.prepare(`${seleccion} WHERE d.id = ? AND ${sql}`).bind(id, ...valores).first<FilaDeuda>();
  if (!fila) throw new ErrorApi(404, 'La deuda no existe en los locales a los que tienes acceso.', 'no_existe');
  return deudaConAbonos(fila);
}

export async function registrarDeudaProveedor(env: Entorno, sesion: Sesion, datos: NuevaDeudaProveedor): Promise<DeudaProveedor> {
  const alcance = await alcanceProveedores(env, sesion, datos.localId);
  const nombre = datos.nombre.trim();
  if (!nombre || nombre.length > 120) throw new ErrorApi(400, 'Escribe el nombre del proveedor (hasta 120 caracteres).', 'nombre_invalido');
  const centavos = montoYFecha(datos.monto, datos.fecha);
  const id = datos.operacionId ?? nuevoId();
  const db = env.DB;
  const [registro] = await db.batch([
    db.prepare(`INSERT INTO deudas_proveedores (id, local_id, nombre, fecha, monto_centavos, saldo_centavos, creado_por)
      SELECT ?, id, ?, ?, ?, ?, ? FROM locales WHERE id = ? ON CONFLICT(id) DO NOTHING`)
      .bind(id, nombre, datos.fecha, centavos, centavos, sesion.userId, datos.localId),
    ...sentenciasCambio(db, [tablaCambio], datos.localId),
  ]);
  if (registro.meta.changes === 1) return { id, local_id: datos.localId, nombre, fecha: datos.fecha, monto_centavos: centavos, saldo_centavos: centavos, abonos: [] };
  const deuda = await buscarDeuda(env, alcance, id);
  if (deuda.nombre !== nombre || deuda.fecha !== datos.fecha || deuda.monto_centavos !== centavos) {
    throw new ErrorApi(409, 'Ya se registró otra deuda con esta confirmación.', 'operacion_duplicada');
  }
  return deuda;
}

export async function abonarDeudaProveedor(env: Entorno, sesion: Sesion, id: string, datos: NuevoAbonoProveedor): Promise<DeudaProveedor> {
  const alcance = await alcanceProveedores(env, sesion);
  const centavos = montoYFecha(datos.monto, datos.fecha);
  const { sql, valores } = condicionAlcance(alcance, 'd.local_id');
  const db = env.DB;
  const deuda = await db.prepare(`SELECT d.fecha, d.local_id, a.fecha AS fecha_abono, a.monto_centavos AS monto_abono
    FROM deudas_proveedores d LEFT JOIN abonos_proveedores a ON a.id = ? AND a.deuda_id = d.id
    WHERE d.id = ? AND ${sql}`).bind(datos.operacionId, id, ...valores)
    .first<{ fecha: string; local_id: string; fecha_abono: string | null; monto_abono: number | null }>();
  if (!deuda) throw new ErrorApi(404, 'La deuda no existe en los locales a los que tienes acceso.', 'no_existe');
  if (datos.fecha < deuda.fecha) throw new ErrorApi(400, 'La fecha del abono debe ser igual o posterior a la fecha de la deuda.', 'fecha_invalida');
  if (deuda.fecha_abono === datos.fecha && deuda.monto_abono === centavos) return buscarDeuda(env, alcance, id);
  try {
    await db.batch([
      db.prepare('INSERT INTO abonos_proveedores (id, deuda_id, fecha, monto_centavos, registrado_por) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
        .bind(datos.operacionId, id, datos.fecha, centavos, sesion.userId),
      ...sentenciasCambio(db, [tablaCambio], deuda.local_id),
    ]);
  } catch (err) {
    if (err instanceof Error && err.message.includes('saldo_proveedor_insuficiente')) {
      throw new ErrorApi(409, 'El abono supera el saldo pendiente. Actualiza el saldo e inténtalo de nuevo.', 'saldo_insuficiente');
    }
    throw err;
  }
  const actualizada = await buscarDeuda(env, alcance, id);
  const registrado = actualizada.abonos.find((abono) => abono.id === datos.operacionId);
  if (!registrado || registrado.fecha !== datos.fecha || registrado.monto_centavos !== centavos) {
    throw new ErrorApi(409, 'Ya se registró otro abono con esta confirmación.', 'operacion_duplicada');
  }
  return actualizada;
}
