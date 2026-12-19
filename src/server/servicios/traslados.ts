// Descargo de mercancía: traslados entre locales (en dos pasos) y bajas de piezas.
//
// TRASLADO: el local de origen DESPACHA (las piezas quedan EN_TRANSITO: ya no cuentan en su stock y no se pueden vender en ningún
// local) y el local de destino RECIBE escaneando cada pieza (pasa a DISPONIBLE en el destino, con el mismo código: la etiqueta
// sirve). Lo que no llega se devuelve al origen al cerrar el traslado.
// BAJA: una pieza dañada, usada o en garantía sale del stock del local y queda BAJA.
//
// Todo va en UN db.batch (todo o nada). El stock lo mueven los triggers de los movimientos TRASLADO_SALIDA / TRASLADO_ENTRADA / BAJA
// (no cuentan como venta ni compra en los reportes). Los cambios de estado de las piezas están protegidos por el trigger
// trg_unidad_transicion: si dos operaciones chocan por la misma pieza, la segunda aborta y no cambia nada.
import { localVigente, puedeOperarLocalRestringido } from '../../lib/constantes-locales';
import { cargarLocales } from '../repos/locales';
import { alcanceDe, esAdministrador, esGerencia, esGlobal, localAccesible, type Sesion } from '../authz';
import { sentenciasCambio } from '../cambios';
import { MOTIVO_ELIMINAR_UNIDAD, type UnidadParaEliminar } from '../../utils/eliminarUnidad';
import type { Entorno } from '../entorno';
import { ErrorApi } from '../errores';
import { ahoraISO, nuevoId, sentenciaContador } from '../util';
import { marcas, tramos } from './movimientos';
import { MOTIVOS_BAJA, type Local, type EstadoTraslado, type MotivoBaja, type Traslado, type TrasladoCantidad, type TrasladoUnidad } from '../../types/database.types';

const MAX_UNIDADES = 500;
const MAX_LINEAS_CANTIDAD = 50;
const MAX_CANTIDAD_LINEA = 5000;
const MAX_NOTA = 300;
const MSG_NO_DISPONIBLE =
  'Alguna de las piezas ya no está disponible en este local (se vendió, ya va en un traslado, está dada de baja o es de otro local).';

const sinPermiso = (texto: string) => new ErrorApi(403, texto, 'sin_permiso');

/** Rol de gerencia y suscripción vigente (un local suspendido o sin vigencia da 403 antes de revelar nada). */
async function exigirGerencia(env: Entorno, sesion: Sesion): Promise<void> {
  if (!esGerencia(sesion.rol)) throw sinPermiso('Tu rol no puede mover mercancía entre locales ni dar de baja piezas.');
  await alcanceDe(env, sesion);
}

function validarCodigos(codigos: string[]): void {
  if (codigos.length === 0) throw new ErrorApi(400, 'Escanea al menos una pieza.', 'datos_invalidos');
  if (codigos.length > MAX_UNIDADES) throw new ErrorApi(400, `Son demasiadas piezas para una sola operación (máximo ${MAX_UNIDADES}).`, 'lote_grande');
  if (new Set(codigos).size !== codigos.length) throw new ErrorApi(400, 'Hay piezas repetidas en la lista.', 'datos_invalidos');
}

export interface LineaCantidad {
  producto_id: string;
  cantidad: number;
}

/** Líneas «producto + cuántas» de un traslado de productos por cantidad: enteros de 1 a 5000, sin productos repetidos. */
function validarCantidades(lineas: LineaCantidad[]): void {
  if (lineas.length > MAX_LINEAS_CANTIDAD) throw new ErrorApi(400, `Son demasiados productos por cantidad para un solo traslado (máximo ${MAX_LINEAS_CANTIDAD}).`, 'lote_grande');
  if (new Set(lineas.map((l) => l.producto_id)).size !== lineas.length) throw new ErrorApi(400, 'Hay productos repetidos en la lista por cantidad.', 'datos_invalidos');
  for (const l of lineas) {
    if (!Number.isInteger(l.cantidad) || l.cantidad < 1 || l.cantidad > MAX_CANTIDAD_LINEA) {
      throw new ErrorApi(400, `La cantidad de cada producto debe ser un entero de 1 a ${MAX_CANTIDAD_LINEA}.`, 'datos_invalidos');
    }
  }
}

/** Cuántas unidades (con código) y cuántas piezas (por cantidad) de un traslado siguen sin recibir ni devolver. */
function pendientesCantidad(c: TrasladoCantidad): number {
  return c.cantidad - c.recibida - c.devuelta;
}

function sentenciaMovimientoCantidad(db: D1Database, ahora: string, tipo: string, productoId: string, localId: string, motivo: string, cantidad: number): D1PreparedStatement {
  return db
    .prepare('INSERT INTO movimientos_inventario (id, producto_id, tipo, cantidad, fecha, motivo, local_id, unidad_codigos) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)')
    .bind(nuevoId(), productoId, tipo, cantidad, ahora, motivo, localId);
}

function limpiarNota(nota: string | undefined | null): string | null {
  const limpia = (nota ?? '').trim();
  if (limpia.length > MAX_NOTA) throw new ErrorApi(400, `La nota admite hasta ${MAX_NOTA} caracteres.`, 'datos_invalidos');
  return limpia || null;
}

interface FilaUnidad {
  codigo: string;
  estado: string;
  producto_id: string;
  local_id: string;
  producto_nombre: string;
  baja_en: string | null;
}

/** Las piezas con ese código (con el nombre de su producto), sin importar de quién sean: quien llama valida estado y local. */
async function leerUnidades(env: Entorno, codigos: string[]): Promise<Map<string, FilaUnidad>> {
  const mapa = new Map<string, FilaUnidad>();
  for (const tramo of tramos(codigos)) {
    const filas = await env.DB
      .prepare(
        `SELECT u.codigo, u.estado, u.producto_id, u.local_id, u.baja_en, p.nombre AS producto_nombre
         FROM unidades_producto u JOIN productos p ON p.id = u.producto_id
         WHERE u.codigo IN (${marcas(tramo.length)})`
      )
      .bind(...tramo)
      .all<FilaUnidad>();
    for (const f of filas.results) mapa.set(f.codigo, f);
  }
  return mapa;
}

/** Agrupa piezas por (producto, local) para registrar UN movimiento por grupo. */
function agrupar(filas: { producto_id: string; local_id: string; codigo: string }[]): { producto_id: string; local_id: string; codigos: string[] }[] {
  const grupos = new Map<string, { producto_id: string; local_id: string; codigos: string[] }>();
  for (const f of filas) {
    const k = `${f.producto_id}|${f.local_id}`;
    const g = grupos.get(k) ?? { producto_id: f.producto_id, local_id: f.local_id, codigos: [] };
    g.codigos.push(f.codigo);
    grupos.set(k, g);
  }
  return [...grupos.values()];
}

function sentenciaMovimiento(db: D1Database, ahora: string, tipo: string, productoId: string, localId: string, motivo: string, codigos: string[]): D1PreparedStatement {
  return db
    .prepare('INSERT INTO movimientos_inventario (id, producto_id, tipo, cantidad, fecha, motivo, local_id, unidad_codigos) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(nuevoId(), productoId, tipo, codigos.length, ahora, motivo, localId, JSON.stringify(codigos));
}

/** Corre el lote y traduce los avisos de los triggers a errores claros. */
async function ejecutar(env: Entorno, sentencias: D1PreparedStatement[]): Promise<void> {
  try {
    await env.DB.batch(sentencias);
  } catch (err) {
    const mensaje = err instanceof Error ? err.message : '';
    if (mensaje.includes('NOT NULL constraint failed: traslados.destino_local_id')) {
      throw new ErrorApi(409, 'El traslado cambió o alguna pieza dejó de estar disponible. Revisa el traslado y vuelve a intentarlo.', 'traslado_desactualizado');
    }
    if (mensaje.includes('Usa Corregir piezas')) throw new ErrorApi(409, 'Usa «Corregir piezas» para reingresar esa unidad.', 'pieza_en_correccion');
    if (/ya no está disponible|cambió de estado|no está vendida o no pertenece/.test(mensaje)) throw new ErrorApi(409, MSG_NO_DISPONIBLE, 'unidad_no_disponible');
    if (/Stock insuficiente/.test(mensaje)) throw new ErrorApi(409, 'Stock insuficiente en este local para esa operación.', 'stock_insuficiente');
    throw err;
  }
}

const folioTexto = (folio: number) => `#${String(folio).padStart(4, '0')}`;
const SQL_FOLIO = "'Traslado #' || printf('%04d', (SELECT valor FROM contadores WHERE nombre = 'traslados'))";

// --- Lectura ----------------------------------------------------------------------------------------------------------
interface FilaTraslado extends Omit<Traslado, 'unidades' | 'cantidades'> {
  origen_nombre: string | null;
  destino_nombre: string | null;
}

async function leerTraslados(env: Entorno, condicion: string, valores: unknown[], limite = 200): Promise<Traslado[]> {
  const filas = await env.DB
    .prepare(
      `SELECT t.*, lo.nombre AS origen_nombre, ld.nombre AS destino_nombre
       FROM traslados t
       LEFT JOIN locales lo ON lo.id = t.origen_local_id
       LEFT JOIN locales ld ON ld.id = t.destino_local_id
       WHERE ${condicion}
       ORDER BY t.folio DESC
       LIMIT ?`
    )
    .bind(...valores, limite)
    .all<FilaTraslado>();
  const unidades = new Map<string, TrasladoUnidad[]>();
  for (const tramo of tramos(filas.results.map((f) => f.id))) {
    const u = await env.DB
      .prepare(`SELECT traslado_id, codigo, producto_id, producto_nombre, recibida_en, devuelta_en FROM traslado_unidades WHERE traslado_id IN (${marcas(tramo.length)}) ORDER BY rowid`)
      .bind(...tramo)
      .all<TrasladoUnidad & { traslado_id: string }>();
    for (const { traslado_id, ...resto } of u.results) (unidades.get(traslado_id) ?? unidades.set(traslado_id, []).get(traslado_id)!).push(resto);
  }
  const cantidades = new Map<string, TrasladoCantidad[]>();
  for (const tramo of tramos(filas.results.map((f) => f.id))) {
    const c = await env.DB
      .prepare(`SELECT traslado_id, producto_id, producto_nombre, cantidad, recibida, devuelta FROM traslado_cantidades WHERE traslado_id IN (${marcas(tramo.length)}) ORDER BY rowid`)
      .bind(...tramo)
      .all<TrasladoCantidad & { traslado_id: string }>();
    for (const { traslado_id, ...resto } of c.results) (cantidades.get(traslado_id) ?? cantidades.set(traslado_id, []).get(traslado_id)!).push(resto);
  }
  return filas.results.map((f) => ({ ...f, unidades: unidades.get(f.id) ?? [], cantidades: cantidades.get(f.id) ?? [] }));
}

/** Locales a los que se puede mandar mercancía: todos los que tienen la suscripción vigente (un encargado solo ve el suyo en el resto de la app). */
export async function listarDestinos(env: Entorno, sesion: Sesion): Promise<{ id: string; nombre: string; tipo: string; sede: string | null }[]> {
  await exigirGerencia(env, sesion);
  return (await cargarLocales(env)).filter(l => localVigente(l) &&
    (sesion.rol !== 'encargado_barquicenter' || puedeOperarLocalRestringido(l.id, sesion.rol, sesion.userId)))
    .map((l) => ({ id: l.id, nombre: l.nombre, tipo: l.tipo, sede: l.sede ?? null }));
}

/** Los traslados donde el local del usuario es origen o destino (administrador y gerente: todos), del más reciente al más antiguo. */
export async function listarTraslados(env: Entorno, sesion: Sesion, filtro: { estado?: EstadoTraslado } = {}): Promise<Traslado[]> {
  await exigirGerencia(env, sesion);
  const alcance = await alcanceDe(env, sesion);
  const condiciones: string[] = [];
  const valores: unknown[] = [];
  if (alcance.tipo === 'locales') {
    const unir = sesion.rol === 'encargado_barquicenter' ? 'AND' : 'OR';
    condiciones.push(`(t.origen_local_id IN (${marcas(alcance.ids.length)}) ${unir} t.destino_local_id IN (${marcas(alcance.ids.length)}))`);
    valores.push(...alcance.ids, ...alcance.ids);
  }
  if (filtro.estado) {
    condiciones.push('t.estado = ?');
    valores.push(filtro.estado);
  }
  return leerTraslados(env, condiciones.length ? condiciones.join(' AND ') : '1 = 1', valores);
}

async function cargarTraslado(env: Entorno, id: string): Promise<Traslado> {
  const [t] = await leerTraslados(env, 't.id = ?', [id], 1);
  if (!t) throw new ErrorApi(404, 'Ese traslado no existe.', 'no_existe');
  return t;
}

/** Comprueba la recepción y el destino antes de los movimientos. El NOT NULL deshace el lote si cambió la fila. */
function fijarDestinoVigente(db: D1Database, t: Traslado, destino = t.destino_local_id): D1PreparedStatement {
  const piezasRecibidas = t.unidades.filter((u) => u.recibida_en).length;
  const cantidadRecibida = (t.cantidades ?? []).reduce((suma, c) => suma + c.recibida, 0);
  return db.prepare(`UPDATE traslados SET destino_local_id = CASE WHEN destino_local_id = ? AND estado = ? AND recibido_en IS ?
      AND (SELECT COUNT(*) FROM traslado_unidades WHERE traslado_id = traslados.id AND recibida_en IS NOT NULL) = ?
      AND (SELECT COALESCE(SUM(recibida), 0) FROM traslado_cantidades WHERE traslado_id = traslados.id) = ?
      AND (? = destino_local_id OR NOT EXISTS (
        SELECT 1 FROM traslado_unidades tu LEFT JOIN unidades_producto u ON u.codigo = tu.codigo
        WHERE tu.traslado_id = traslados.id AND tu.recibida_en IS NOT NULL
          AND (u.codigo IS NULL OR u.estado <> 'DISPONIBLE' OR u.local_id <> traslados.destino_local_id OR u.producto_id <> tu.producto_id)
      )) THEN ? ELSE NULL END WHERE id = ?`)
    .bind(t.destino_local_id, t.estado, t.recibido_en, piezasRecibidas, cantidadRecibida, destino, destino, t.id);
}

export async function corregirDestinoTraslado(env: Entorno, sesion: Sesion, id: string, destinoAnterior: string, destinoNuevo: string): Promise<Traslado> {
  if (!esGlobal(sesion.rol)) throw sinPermiso('Solo un administrador o gerente puede cambiar el destino de un traslado.');
  await alcanceDe(env, sesion);
  const t = await cargarTraslado(env, id);
  if (t.estado === 'ANULADO') throw new ErrorApi(409, 'El traslado se anuló y la mercancía volvió al origen.', 'traslado_anulado');
  if (destinoNuevo === t.origen_local_id) throw new ErrorApi(400, 'El destino debe ser distinto al local de origen.', 'datos_invalidos');
  if (t.destino_local_id === destinoNuevo) return t;
  if (t.destino_local_id !== destinoAnterior) throw new ErrorApi(409, 'El destino ya cambió. Actualiza el traslado antes de editarlo.', 'traslado_desactualizado');
  const destino = (await cargarLocales(env)).find((l) => l.id === destinoNuevo);
  if (!destino || !localVigente(destino)) throw new ErrorApi(409, 'El nuevo destino no está disponible para recibir mercancía.', 'destino_no_vigente');

  const db = env.DB;
  const ahora = ahoraISO();
  const motivo = `Corrección de destino del traslado ${folioTexto(t.folio)} · ${t.destino_nombre ?? 'Destino anterior'} → ${destino.nombre} · ${sesion.nombre}`;
  const sentencias = [fijarDestinoVigente(db, t, destinoNuevo)];
  const recibidas = t.unidades.filter((u) => u.recibida_en);
  if (recibidas.length) {
    // Pasar por EN_TRANSITO conserva las reglas de transición y el código de las etiquetas.
    const codigosRecibidos = 'SELECT codigo FROM traslado_unidades WHERE traslado_id = ? AND recibida_en IS NOT NULL';
    sentencias.push(
      db.prepare(`UPDATE unidades_producto SET estado = 'EN_TRANSITO' WHERE codigo IN (${codigosRecibidos})`).bind(id),
      db.prepare(`UPDATE unidades_producto SET estado = 'DISPONIBLE', local_id = ? WHERE codigo IN (${codigosRecibidos})`).bind(destinoNuevo, id),
    );
    for (const g of agrupar(recibidas.map((u) => ({ ...u, local_id: destinoAnterior })))) {
      sentencias.push(
        sentenciaMovimiento(db, ahora, 'TRASLADO_SALIDA', g.producto_id, destinoAnterior, motivo, g.codigos),
        sentenciaMovimiento(db, ahora, 'TRASLADO_ENTRADA', g.producto_id, destinoNuevo, motivo, g.codigos),
      );
    }
  }
  const cantidades = (t.cantidades ?? []).filter((c) => c.recibida > 0);
  for (const c of cantidades) {
    sentencias.push(
      sentenciaMovimientoCantidad(db, ahora, 'TRASLADO_SALIDA', c.producto_id, destinoAnterior, motivo, c.recibida),
      sentenciaMovimientoCantidad(db, ahora, 'TRASLADO_ENTRADA', c.producto_id, destinoNuevo, motivo, c.recibida),
    );
  }
  const tablas = recibidas.length || cantidades.length ? ['traslados', 'inventario_local', 'unidades_producto', 'movimientos_inventario'] : ['traslados'];
  sentencias.push(...sentenciasCambio(db, ['traslados'], t.origen_local_id), ...sentenciasCambio(db, tablas, destinoAnterior), ...sentenciasCambio(db, tablas, destinoNuevo));
  await ejecutar(env, sentencias);
  return cargarTraslado(env, id);
}

// --- Despachar --------------------------------------------------------------------------------------------------------
export interface DatosDespacho {
  origenLocalId: string;
  destinoLocalId: string;
  codigos: string[];
  /** Productos por cantidad (sin código por pieza): producto + cuántas */
  cantidades?: LineaCantidad[];
  notas?: string;
  operacionId?: string;
}

/** El local de origen despacha: las piezas quedan EN_TRANSITO y su stock sale del origen. */
export function despacharTraslado(env: Entorno, sesion: Sesion, datos: DatosDespacho): Promise<Traslado> {
  return registrarTraslado(env, sesion, datos, false);
}

export function trasladarMercancia(env: Entorno, sesion: Sesion, datos: DatosDespacho): Promise<Traslado> {
  return registrarTraslado(env, sesion, datos, true);
}

async function registrarTraslado(env: Entorno, sesion: Sesion, datos: DatosDespacho, directo: boolean): Promise<Traslado> {
  await exigirGerencia(env, sesion);
  const cantidades = datos.cantidades ?? [];
  if (datos.codigos.length > 0 || cantidades.length === 0) validarCodigos(datos.codigos);
  validarCantidades(cantidades);
  const notas = limpiarNota(datos.notas);
  if (datos.origenLocalId === datos.destinoLocalId) throw new ErrorApi(400, 'El local de destino debe ser distinto al de origen.', 'datos_invalidos');
  if (!(await localAccesible(env, sesion, datos.origenLocalId))) throw sinPermiso('Solo puedes despachar mercancía desde tu propio local.');
  if (!puedeOperarLocalRestringido(datos.destinoLocalId, sesion.rol, sesion.userId)) throw sinPermiso('No tienes acceso al local de destino.');
  const operacionId = directo ? datos.operacionId : undefined;
  async function recuperar(): Promise<Traslado | undefined> {
    if (!operacionId) return undefined;
    const [previo] = await leerTraslados(env, 't.id = ?', [operacionId], 1);
    if (!previo) return undefined;
    const mismo = previo.estado === 'RECIBIDO' && previo.origen_local_id === datos.origenLocalId &&
      previo.destino_local_id === datos.destinoLocalId && previo.notas === notas &&
      previo.unidades.length === datos.codigos.length && previo.unidades.every(u => datos.codigos.includes(u.codigo)) &&
      (previo.cantidades ?? []).length === cantidades.length &&
      cantidades.every(l => previo.cantidades?.some(p => p.producto_id === l.producto_id && p.cantidad === l.cantidad));
    if (!mismo) throw new ErrorApi(409, 'Ya se usó esta confirmación para otro traslado.', 'traslado_duplicado');
    return previo;
  }
  const registrado = await recuperar();
  if (registrado) return registrado;

  const destino = await env.DB.prepare(`SELECT nombre, activo, subscription_status, subscription_expires_at,
    (SELECT nombre FROM locales WHERE id = ?) AS origen_nombre FROM locales WHERE id = ?`)
    .bind(datos.origenLocalId, datos.destinoLocalId)
    .first<Pick<Local, 'nombre' | 'subscription_status' | 'subscription_expires_at'> & { activo: number; origen_nombre: string }>();
  if (!destino) throw new ErrorApi(404, 'El local de destino no existe.', 'no_existe');
  if (directo && !localVigente({ ...destino, activo: destino.activo === 1 })) {
    throw new ErrorApi(409, 'El local de destino no está disponible para recibir mercancía.', 'destino_no_vigente');
  }

  const unidades = await leerUnidades(env, datos.codigos);
  for (const codigo of datos.codigos) {
    const u = unidades.get(codigo);
    if (!u || u.estado !== 'DISPONIBLE' || u.local_id !== datos.origenLocalId) {
      const previo = await recuperar();
      if (previo) return previo;
      throw new ErrorApi(409, MSG_NO_DISPONIBLE, 'unidad_no_disponible');
    }
  }
  // Productos por cantidad: deben existir, controlarse por cantidad y alcanzar en el local de origen (con un mensaje claro por producto)
  const productosCantidad = new Map<string, { nombre: string; stock: number }>();
  for (const l of cantidades) {
    const p = await env.DB
      .prepare(
        `SELECT p.nombre, p.control_por_cantidad AS porCantidad, COALESCE((SELECT stock_actual FROM inventario_local WHERE local_id = ? AND producto_id = p.id), 0) AS stock
         FROM productos p WHERE p.id = ?`
      )
      .bind(datos.origenLocalId, l.producto_id)
      .first<{ nombre: string; porCantidad: number; stock: number }>();
    if (!p) throw new ErrorApi(404, 'Uno de los productos por cantidad ya no existe.', 'no_existe');
    if (p.porCantidad !== 1) throw new ErrorApi(400, `«${p.nombre}» se controla con etiqueta por pieza: escanea sus piezas en vez de pasar la cantidad.`, 'no_es_por_cantidad');
    if (p.stock < l.cantidad) {
      const previo = await recuperar();
      if (previo) return previo;
      throw new ErrorApi(409, `No alcanza el stock de «${p.nombre}» en este local (hay ${p.stock}, pides ${l.cantidad}).`, 'stock_insuficiente');
    }
    productosCantidad.set(l.producto_id, { nombre: p.nombre, stock: p.stock });
  }

  const id = operacionId ?? nuevoId();
  const ahora = ahoraISO();
  const recepcion = directo ? ahora : null;
  const sentencias: D1PreparedStatement[] = [
    sentenciaContador(env.DB, 'traslados'),
    env.DB
      .prepare(
        `INSERT INTO traslados (id, folio, origen_local_id, destino_local_id, estado, creado_en, enviado_por, notas, recibido_en, cerrado_en)
         VALUES (?, (SELECT valor FROM contadores WHERE nombre = 'traslados'), ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, datos.origenLocalId, datos.destinoLocalId, directo ? 'RECIBIDO' : 'EN_TRANSITO', ahora, sesion.nombre, notas, recepcion, recepcion),
  ];
  for (const codigo of datos.codigos) {
    const u = unidades.get(codigo)!;
    sentencias.push(
      env.DB.prepare('INSERT INTO traslado_unidades (traslado_id, codigo, producto_id, producto_nombre, recibida_en) VALUES (?, ?, ?, ?, ?)').bind(id, codigo, u.producto_id, u.producto_nombre, recepcion)
    );
  }
  const grupos = agrupar([...unidades.values()]);
  for (const g of grupos) {
    sentencias.push(
      env.DB
        .prepare(
          `INSERT INTO movimientos_inventario (id, producto_id, tipo, cantidad, fecha, motivo, local_id, unidad_codigos)
           VALUES (?, ?, 'TRASLADO_SALIDA', ?, ?, ${SQL_FOLIO} || ' → ' || ?, ?, ?)`
        )
        .bind(nuevoId(), g.producto_id, g.codigos.length, ahora, destino.nombre, g.local_id, JSON.stringify(g.codigos))
    );
  }
  for (const l of cantidades) {
    const p = productosCantidad.get(l.producto_id)!;
    sentencias.push(
      env.DB.prepare('INSERT INTO traslado_cantidades (traslado_id, producto_id, producto_nombre, cantidad, recibida) VALUES (?, ?, ?, ?, ?)').bind(id, l.producto_id, p.nombre, l.cantidad, directo ? l.cantidad : 0),
      env.DB
        .prepare(
          `INSERT INTO movimientos_inventario (id, producto_id, tipo, cantidad, fecha, motivo, local_id, unidad_codigos)
           VALUES (?, ?, 'TRASLADO_SALIDA', ?, ?, ${SQL_FOLIO} || ' → ' || ?, ?, NULL)`
        )
        .bind(nuevoId(), l.producto_id, l.cantidad, ahora, destino.nombre, datos.origenLocalId)
    );
  }
  // La transición inválida aborta el lote si otra caja ya vendió o trasladó una pieza.
  if (datos.codigos.length) {
    sentencias.push(env.DB.prepare(`UPDATE unidades_producto
      SET estado = CASE WHEN estado = 'DISPONIBLE' AND local_id = ? THEN 'EN_TRANSITO' ELSE 'CONFLICTO' END
      WHERE codigo IN (SELECT codigo FROM traslado_unidades WHERE traslado_id = ?)`).bind(datos.origenLocalId, id));
    if (directo) sentencias.push(env.DB.prepare(`UPDATE unidades_producto SET estado = 'DISPONIBLE', local_id = ?
      WHERE codigo IN (SELECT codigo FROM traslado_unidades WHERE traslado_id = ?)`).bind(datos.destinoLocalId, id));
  }
  if (directo) {
    for (const g of grupos) {
      sentencias.push(env.DB.prepare(`INSERT INTO movimientos_inventario (id, producto_id, tipo, cantidad, fecha, motivo, local_id, unidad_codigos)
        VALUES (?, ?, 'TRASLADO_ENTRADA', ?, ?, ${SQL_FOLIO} || ' desde ' || ?, ?, ?)`)
        .bind(nuevoId(), g.producto_id, g.codigos.length, ahora, destino.origen_nombre, datos.destinoLocalId, JSON.stringify(g.codigos)));
    }
    for (const l of cantidades) {
      sentencias.push(env.DB.prepare(`INSERT INTO movimientos_inventario (id, producto_id, tipo, cantidad, fecha, motivo, local_id)
        VALUES (?, ?, 'TRASLADO_ENTRADA', ?, ?, ${SQL_FOLIO} || ' desde ' || ?, ?)`)
        .bind(nuevoId(), l.producto_id, l.cantidad, ahora, destino.origen_nombre, datos.destinoLocalId));
    }
  }
  const tablas = ['movimientos_inventario', 'inventario_local', 'unidades_producto', 'traslados'];
  sentencias.push(...sentenciasCambio(env.DB, tablas, datos.origenLocalId),
    ...sentenciasCambio(env.DB, directo ? tablas : ['traslados'], datos.destinoLocalId));
  try {
    await ejecutar(env, sentencias);
  } catch (err) {
    const previo = await recuperar();
    if (previo) return previo;
    throw err;
  }
  return cargarTraslado(env, id);
}

// --- Recibir ----------------------------------------------------------------------------------------------------------
/** El local de destino recibe (todas o parte de) las piezas escaneadas: pasan a DISPONIBLES en el destino. */
export async function recibirTraslado(env: Entorno, sesion: Sesion, trasladoId: string, codigos: string[], cantidades: LineaCantidad[] = []): Promise<Traslado> {
  await exigirGerencia(env, sesion);
  if (codigos.length > 0 || cantidades.length === 0) validarCodigos(codigos);
  validarCantidades(cantidades);
  const t = await cargarTraslado(env, trasladoId);
  if (!(await localAccesible(env, sesion, t.destino_local_id))) throw sinPermiso('Solo el local de destino puede recibir este traslado.');
  if (sesion.rol === 'encargado_barquicenter' && !puedeOperarLocalRestringido(t.origen_local_id, sesion.rol, sesion.userId)) {
    throw sinPermiso('Solo puedes recibir traslados entre los dos locales de Barquicenter.');
  }
  if (t.estado !== 'EN_TRANSITO') throw new ErrorApi(409, `El traslado ${folioTexto(t.folio)} ya está cerrado.`, 'traslado_cerrado');

  const delTraslado = new Map(t.unidades.map((u) => [u.codigo, u]));
  for (const codigo of codigos) {
    const u = delTraslado.get(codigo);
    if (!u) throw new ErrorApi(400, `La pieza ${codigo} no es de este traslado.`, 'datos_invalidos');
    if (u.recibida_en) throw new ErrorApi(409, `La pieza ${codigo} ya se recibió.`, 'ya_recibida');
    if (u.devuelta_en) throw new ErrorApi(409, `La pieza ${codigo} ya se devolvió al origen.`, 'traslado_cerrado');
  }

  const lineasTraslado = new Map((t.cantidades ?? []).map((c) => [c.producto_id, c]));
  for (const l of cantidades) {
    const c = lineasTraslado.get(l.producto_id);
    if (!c) throw new ErrorApi(400, 'Uno de los productos no es de este traslado.', 'datos_invalidos');
    if (l.cantidad > pendientesCantidad(c)) {
      throw new ErrorApi(409, `De «${c.producto_nombre}» solo quedan ${pendientesCantidad(c)} por recibir (marcaste ${l.cantidad}).`, 'ya_recibida');
    }
  }

  const ahora = ahoraISO();
  const recibidasCantidad = cantidades.reduce((s, l) => s + l.cantidad, 0);
  const faltan =
    t.unidades.filter((u) => !u.recibida_en && !u.devuelta_en).length - codigos.length +
    (t.cantidades ?? []).reduce((s, c) => s + pendientesCantidad(c), 0) - recibidasCantidad;
  const sentencias = [fijarDestinoVigente(env.DB, t)];
  for (const l of cantidades) {
    sentencias.push(
      env.DB.prepare('UPDATE traslado_cantidades SET recibida = recibida + ? WHERE traslado_id = ? AND producto_id = ?').bind(l.cantidad, t.id, l.producto_id),
      sentenciaMovimientoCantidad(env.DB, ahora, 'TRASLADO_ENTRADA', l.producto_id, t.destino_local_id, `Traslado ${folioTexto(t.folio)} desde ${t.origen_nombre ?? 'otro local'}`, l.cantidad)
    );
  }
  for (const codigo of codigos) {
    sentencias.push(
      env.DB.prepare("UPDATE unidades_producto SET estado = 'DISPONIBLE', local_id = ? WHERE codigo = ?").bind(t.destino_local_id, codigo),
      env.DB.prepare('UPDATE traslado_unidades SET recibida_en = ? WHERE traslado_id = ? AND codigo = ?').bind(ahora, t.id, codigo)
    );
  }
  for (const g of agrupar(codigos.map((c) => ({ ...delTraslado.get(c)!, local_id: t.destino_local_id })))) {
    sentencias.push(
      sentenciaMovimiento(env.DB, ahora, 'TRASLADO_ENTRADA', g.producto_id, t.destino_local_id, `Traslado ${folioTexto(t.folio)} desde ${t.origen_nombre ?? 'otro local'}`, g.codigos)
    );
  }
  sentencias.push(
    faltan === 0
      ? env.DB.prepare("UPDATE traslados SET estado = 'RECIBIDO', recibido_en = ?, recibido_por = ?, cerrado_en = ? WHERE id = ?").bind(ahora, sesion.nombre, ahora, t.id)
      : env.DB.prepare('UPDATE traslados SET recibido_en = ?, recibido_por = ? WHERE id = ?').bind(ahora, sesion.nombre, t.id),
    ...sentenciasCambio(env.DB, ['movimientos_inventario', 'inventario_local', 'unidades_producto', 'traslados'], t.destino_local_id),
    ...sentenciasCambio(env.DB, ['unidades_producto', 'traslados'], t.origen_local_id)
  );
  await ejecutar(env, sentencias);
  return cargarTraslado(env, t.id);
}

// --- Cerrar (devolver lo que no llegó) --------------------------------------------------------------------------------
/**
 * Cierra el traslado: lo que no se recibió vuelve al local de origen (DISPONIBLE otra vez). Queda RECIBIDO si llegó algo, ANULADO si no
 * llegó nada. Lo puede hacer quien tenga acceso al origen o al destino.
 */
export async function cerrarTraslado(env: Entorno, sesion: Sesion, trasladoId: string): Promise<Traslado> {
  await exigirGerencia(env, sesion);
  const t = await cargarTraslado(env, trasladoId);
  if (!(await localAccesible(env, sesion, t.origen_local_id)) && !(await localAccesible(env, sesion, t.destino_local_id))) {
    throw sinPermiso('Solo el local de origen o el de destino pueden cerrar este traslado.');
  }
  if (sesion.rol === 'encargado_barquicenter' &&
      ![t.origen_local_id, t.destino_local_id].every(id => puedeOperarLocalRestringido(id, sesion.rol, sesion.userId))) {
    throw sinPermiso('Solo puedes cerrar traslados entre los dos locales de Barquicenter.');
  }
  if (t.estado !== 'EN_TRANSITO') throw new ErrorApi(409, `El traslado ${folioTexto(t.folio)} ya está cerrado.`, 'traslado_cerrado');

  const pendientes = t.unidades.filter((u) => !u.recibida_en && !u.devuelta_en);
  const recibidas = t.unidades.filter((u) => u.recibida_en).length + (t.cantidades ?? []).reduce((s, c) => s + c.recibida, 0);
  const ahora = ahoraISO();
  const sentencias = [fijarDestinoVigente(env.DB, t)];
  for (const c of t.cantidades ?? []) {
    const falta = pendientesCantidad(c);
    if (falta <= 0) continue;
    sentencias.push(
      env.DB.prepare('UPDATE traslado_cantidades SET devuelta = devuelta + ? WHERE traslado_id = ? AND producto_id = ?').bind(falta, t.id, c.producto_id),
      sentenciaMovimientoCantidad(env.DB, ahora, 'TRASLADO_ENTRADA', c.producto_id, t.origen_local_id, `Traslado ${folioTexto(t.folio)}: no llegó, se devolvió al origen`, falta)
    );
  }
  for (const u of pendientes) {
    sentencias.push(
      env.DB.prepare("UPDATE unidades_producto SET estado = 'DISPONIBLE' WHERE codigo = ?").bind(u.codigo),
      env.DB.prepare('UPDATE traslado_unidades SET devuelta_en = ? WHERE traslado_id = ? AND codigo = ?').bind(ahora, t.id, u.codigo)
    );
  }
  for (const g of agrupar(pendientes.map((u) => ({ ...u, local_id: t.origen_local_id })))) {
    sentencias.push(
      sentenciaMovimiento(env.DB, ahora, 'TRASLADO_ENTRADA', g.producto_id, t.origen_local_id, `Traslado ${folioTexto(t.folio)}: no llegó, se devolvió al origen`, g.codigos)
    );
  }
  sentencias.push(
    env.DB.prepare('UPDATE traslados SET estado = ?, cerrado_en = ? WHERE id = ?').bind(recibidas > 0 ? 'RECIBIDO' : 'ANULADO', ahora, t.id),
    ...sentenciasCambio(env.DB, ['movimientos_inventario', 'inventario_local', 'unidades_producto', 'traslados'], t.origen_local_id),
    ...sentenciasCambio(env.DB, ['traslados'], t.destino_local_id)
  );
  await ejecutar(env, sentencias);
  return cargarTraslado(env, t.id);
}

// --- Bajas ------------------------------------------------------------------------------------------------------------
export interface DatosBaja {
  localId: string;
  codigos: string[];
  motivo: MotivoBaja;
  nota?: string;
}

/** Retira piezas DISPONIBLES del local: salen del stock y quedan en BAJA con su motivo. */
export async function darDeBaja(env: Entorno, sesion: Sesion, datos: DatosBaja): Promise<{ codigos: string[] }> {
  await exigirGerencia(env, sesion);
  const motivo = MOTIVOS_BAJA.find((m) => m.id === datos.motivo);
  if (!motivo) throw new ErrorApi(400, 'Elige un motivo de baja válido: dañada, usada o en garantía.', 'datos_invalidos');
  return registrarBaja(env, sesion, datos, motivo.id, `Baja (${motivo.nombre})`);
}

/** La baja desde Productos exige gerencia global y comprueba cada pieza contra el producto y local. */
export async function eliminarUnidadDeProducto(env: Entorno, sesion: Sesion, unidad: UnidadParaEliminar): Promise<void> {
  if (!esGlobal(sesion.rol)) throw sinPermiso('Solo el administrador o el gerente pueden eliminar piezas desde Productos.');
  const codigos = 'codigos' in unidad ? unidad.codigos : [unidad.codigo];
  await registrarBaja(env, sesion, { ...unidad, codigos, nota: MOTIVO_ELIMINAR_UNIDAD }, null, MOTIVO_ELIMINAR_UNIDAD);
}

/** Retira los QR y registra sus pendientes en el mismo lote que descuenta el stock. */
export function darDeBajaParaCorreccion(
  env: Entorno, sesion: Sesion, localId: string, codigos: string[],
  extra: (unidades: FilaUnidad[], fecha: string) => D1PreparedStatement[],
) {
  if (!esGlobal(sesion.rol)) throw sinPermiso('Solo el administrador o el gerente pueden corregir piezas.');
  return registrarBaja(env, sesion, { localId, codigos }, null, 'Retiro por corrección de producto', extra);
}

async function registrarBaja(
  env: Entorno, sesion: Sesion, datos: { localId: string; codigos: string[]; nota?: string; productoId?: string },
  motivo: MotivoBaja | null, descripcion: string,
  extra?: (unidades: FilaUnidad[], fecha: string) => D1PreparedStatement[],
): Promise<{ codigos: string[] }> {
  validarCodigos(datos.codigos);
  const nota = limpiarNota(datos.nota);
  if (!(await localAccesible(env, sesion, datos.localId))) throw sinPermiso(datos.productoId ? 'No tienes acceso al local de esa pieza.' : 'Solo puedes dar de baja piezas de tu propio local.');

  const unidades = await leerUnidades(env, datos.codigos);
  for (const codigo of datos.codigos) {
    const u = unidades.get(codigo);
    if (!u || u.estado !== 'DISPONIBLE' || u.local_id !== datos.localId || (datos.productoId && u.producto_id !== datos.productoId)) {
      throw new ErrorApi(409, extra ? `La pieza ${codigo} no está disponible en este local.` : MSG_NO_DISPONIBLE, 'unidad_no_disponible');
    }
  }

  const ahora = ahoraISO();
  const texto = motivo && nota ? `${descripcion}: ${nota}` : descripcion;
  const sentencias: D1PreparedStatement[] = [];
  for (const g of agrupar([...unidades.values()])) sentencias.push(sentenciaMovimiento(env.DB, ahora, 'BAJA', g.producto_id, g.local_id, texto, g.codigos));
  // Sin filtro por estado a propósito: si otra operación ya se llevó la pieza, el trigger aborta TODO el lote
  for (const codigo of datos.codigos) {
    sentencias.push(
      env.DB
        .prepare("UPDATE unidades_producto SET estado = 'BAJA', baja_motivo = ?, baja_nota = ?, baja_en = ?, baja_por = ? WHERE codigo = ?")
        .bind(motivo, nota, ahora, sesion.nombre, codigo)
    );
  }
  sentencias.push(...sentenciasCambio(env.DB, ['movimientos_inventario', 'inventario_local', 'unidades_producto'], datos.localId));
  if (extra) sentencias.push(...extra([...unidades.values()], ahora));
  await ejecutar(env, sentencias);
  return { codigos: datos.codigos };
}

/** Borra las bajas de inventario de un local. Conserva los códigos retirados como BAJA para que sigan fuera de circulación. */
export async function eliminarHistorialBajas(env: Entorno, sesion: Sesion, localId: string): Promise<void> {
  if (!esAdministrador(sesion.rol)) throw sinPermiso('Solo el administrador puede eliminar el historial de bajas.');
  const db = env.DB;
  if (!(await db.prepare('SELECT 1 FROM locales WHERE id = ?').bind(localId).first())) {
    throw new ErrorApi(404, 'Ese local no existe.', 'no_encontrado');
  }
  await db.batch([
    db.prepare("UPDATE unidades_producto SET baja_motivo = NULL, baja_nota = NULL, baja_en = NULL, baja_por = NULL WHERE local_id = ? AND estado = 'BAJA' AND baja_en IS NOT NULL").bind(localId),
    db.prepare(`DELETE FROM movimientos_inventario WHERE local_id = ? AND tipo = 'BAJA'
      AND id NOT IN (SELECT movimiento_id FROM mermas WHERE local_id = ? AND origen = 'VENTA')`).bind(localId, localId),
    db.prepare("DELETE FROM mermas WHERE local_id = ? AND origen = 'DESCARGO'").bind(localId),
    ...sentenciasCambio(db, ['unidades_producto', 'movimientos_inventario', 'mermas'], localId),
  ]);
}

/** Devuelve al stock piezas dadas de baja (por si se escanearon por error). Solo administrador y gerente. */
export async function revertirBaja(env: Entorno, sesion: Sesion, codigos: string[]): Promise<number> {
  if (!esGlobal(sesion.rol)) throw sinPermiso('Solo el administrador o el gerente pueden revertir una baja.');
  await alcanceDe(env, sesion);
  validarCodigos(codigos);
  const unidades = await leerUnidades(env, codigos);
  for (const codigo of codigos) {
    const unidad = unidades.get(codigo);
    if (unidad?.estado !== 'BAJA' || !unidad.baja_en) {
      throw new ErrorApi(409, `La pieza ${codigo} no tiene una baja que se pueda revertir.`, 'unidad_no_disponible');
    }
  }
  const ahora = ahoraISO();
  const sentencias: D1PreparedStatement[] = [];
  for (const g of agrupar([...unidades.values()])) sentencias.push(sentenciaMovimiento(env.DB, ahora, 'ENTRADA', g.producto_id, g.local_id, 'Reversión de baja', g.codigos));
  for (const codigo of codigos) {
    sentencias.push(
      // Si otra operación eliminó el historial o revirtió la baja, el NOT NULL aborta el lote completo.
      env.DB.prepare(`UPDATE unidades_producto SET estado = CASE WHEN estado = 'BAJA' AND baja_en IS NOT NULL THEN 'DISPONIBLE' END,
        baja_motivo = NULL, baja_nota = NULL, baja_en = NULL, baja_por = NULL WHERE codigo = ?`).bind(codigo)
    );
  }
  for (const localId of new Set([...unidades.values()].map((u) => u.local_id))) {
    sentencias.push(...sentenciasCambio(env.DB, ['movimientos_inventario', 'inventario_local', 'unidades_producto'], localId));
  }
  await ejecutar(env, sentencias);
  return codigos.length;
}
