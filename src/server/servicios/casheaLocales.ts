import { localVigente } from '../../lib/constantes-locales';
import type { ProductoCantidadCashea, UnidadProducto, VentaItem } from '../../types/database.types';
import { nombreConSede } from '../../utils/local';
import { esCodigoUnidad, normalizarReferencia } from '../../utils/codigos';
import { localAccesible, type Sesion } from '../authz';
import type { Entorno } from '../entorno';
import { ErrorApi } from '../errores';
import { cargarLocales } from '../repos/locales';
import { marcas, tramos } from './movimientos';

const errorLocal = () => new ErrorApi(409, 'La venta entre locales solo está disponible en locales vigentes de Cosmos con Cashea habilitado.', 'cashea_local_no_afiliado');

async function localesCashea(env: Entorno, caja: string) {
  const afiliados = (await cargarLocales(env)).filter((local) => local.sede === 'Cosmos' && local.cashea_habilitado && localVigente(local));
  if (!afiliados.some((local) => local.id === caja)) throw errorLocal();
  return new Map(afiliados.map((local) => [local.id, nombreConSede(local)]));
}

export async function buscarPiezaCashea(env: Entorno, sesion: Sesion, caja: string, codigo: string): Promise<UnidadProducto | null> {
  if (!(await localAccesible(env, sesion, caja))) throw new ErrorApi(403, 'No tienes acceso al local de cobro.', 'sin_permiso');
  if (!esCodigoUnidad(codigo)) return null;
  const afiliados = await localesCashea(env, caja);
  const fila = await env.DB.prepare(`SELECT p.id, p.nombre, p.codigo_barras, p.categoria, p.referencia, p.imagen_url,
    p.moneda_precio, p.precio_bs, p.precio_venta, p.created_at, u.id AS unidad_id, u.local_id, u.estado
    FROM unidades_producto u JOIN productos p ON p.id = u.producto_id WHERE u.codigo = ?`).bind(codigo)
    .first<NonNullable<UnidadProducto['producto_cashea']> & Pick<UnidadProducto, 'local_id' | 'estado'> & { unidad_id: string }>();
  if (!fila) return null;
  const { unidad_id, local_id, estado, ...producto } = fila;
  const nombreLocal = afiliados.get(local_id);
  if (!nombreLocal) throw errorLocal();
  if (estado !== 'DISPONIBLE') throw new ErrorApi(409, `La pieza ${codigo} ya no está disponible en ${nombreLocal}.`, 'unidad_no_disponible');
  return { id: unidad_id, producto_id: producto.id, codigo, local_id, local_nombre: nombreLocal, estado,
    created_at: producto.created_at, producto_cashea: producto,
    precio_catalogo: { moneda_precio: producto.moneda_precio, precio_bs: producto.precio_bs, precio_venta: producto.precio_venta } };
}

export async function buscarProductoCantidadCashea(env: Entorno, sesion: Sesion, caja: string, codigo: string): Promise<ProductoCantidadCashea | null> {
  if (!(await localAccesible(env, sesion, caja))) throw new ErrorApi(403, 'No tienes acceso al local de cobro.', 'sin_permiso');
  const afiliados = await localesCashea(env, caja);
  const producto = await env.DB.prepare(`SELECT id, nombre, codigo_barras, categoria, referencia, imagen_url,
    moneda_precio, precio_bs, precio_venta, created_at, control_por_cantidad
    FROM productos WHERE control_por_cantidad = 1 AND (codigo_barras = ? OR referencia = ?)
    ORDER BY (codigo_barras = ?) DESC LIMIT 1`).bind(codigo, normalizarReferencia(codigo), codigo)
    .first<ProductoCantidadCashea['producto']>();
  if (!producto) return null;
  const existencias = await Promise.all(tramos([...afiliados.keys()]).map((grupo) => env.DB
    .prepare(`SELECT local_id, stock_actual FROM inventario_local WHERE local_id IN (${marcas(grupo.length)}) AND producto_id = ? AND stock_actual > 0`)
    .bind(...grupo, producto.id).all<{ local_id: string; stock_actual: number }>()));
  const locales = existencias.flatMap(({ results }) => results).flatMap(({ local_id, stock_actual }) => {
    const nombre = afiliados.get(local_id);
    return nombre ? [{ id: local_id, nombre, stock: stock_actual }] : [];
  });
  return { producto, locales };
}

export async function validarOrigenesCashea(env: Entorno, caja: string, items: VentaItem[], cashea: boolean): Promise<Set<string>> {
  const conOrigen = items.filter((item) => item.origenes_unidades || item.origen_cantidad);
  if (!conOrigen.length) return new Set();
  if (!cashea) throw new ErrorApi(400, 'Las piezas de otros locales se registran en Nueva venta con Cashea.', 'cashea_requerido');
  if (new Set(items.map((item) => item.producto_id)).size !== items.length) {
    throw new ErrorApi(400, 'Agrupa cada producto en una línea y conserva las etiquetas de sus piezas.', 'datos_invalidos');
  }
  const afiliados = await localesCashea(env, caja);
  const autorizados = new Set<string>();
  const porCantidad = new Set<string>();
  for (const tramo of tramos(conOrigen.filter((item) => item.origen_cantidad).map((item) => item.producto_id))) {
    const { results } = await env.DB.prepare(`SELECT id FROM productos WHERE control_por_cantidad = 1 AND id IN (${marcas(tramo.length)})`)
      .bind(...tramo).all<{ id: string }>();
    for (const { id } of results) porCantidad.add(id);
  }
  for (const item of conOrigen) {
    if (item.origen_cantidad) {
      const { local_id } = item.origen_cantidad;
      const local_nombre = afiliados.get(local_id);
      if (!local_nombre || local_id === caja) throw errorLocal();
      if (!porCantidad.has(item.producto_id) || item.unidades?.length || item.origenes_unidades) {
        throw new ErrorApi(400, 'El origen por cantidad solo se usa con productos sin etiqueta individual.', 'datos_invalidos');
      }
      item.origen_cantidad = { local_id, local_nombre };
      autorizados.add(local_id);
      continue;
    }
    const codigos = new Set(item.unidades);
    const origenes = Object.entries(item.origenes_unidades!);
    if (!Number.isInteger(item.cantidad) || item.cantidad < 1 || codigos.size !== item.unidades?.length ||
      codigos.size > item.cantidad || origenes.some(([codigo]) => !codigos.has(codigo))) {
      throw new ErrorApi(400, 'Escanea cada pieza de otro local para confirmar su origen.', 'datos_invalidos');
    }
    item.origenes_unidades = Object.fromEntries(origenes.map(([codigo, { local_id }]) => {
      const nombre = afiliados.get(local_id);
      if (!nombre || local_id === caja) throw errorLocal();
      autorizados.add(local_id);
      return [codigo, { local_id, local_nombre: nombre }];
    }));
  }
  return autorizados;
}

/** Las piezas explícitas van a su origen. Las restantes corresponden al local de cobro. */
export function repartirPiezas(item: VentaItem, caja: string) {
  if (item.origen_cantidad) return [{ localId: item.origen_cantidad.local_id, cantidad: item.cantidad, unidadCodigos: [] }];
  const grupos = new Map<string, { localId: string; cantidad: number; unidadCodigos: string[] }>();
  for (const codigo of item.unidades ?? []) {
    const localId = item.origenes_unidades?.[codigo]?.local_id ?? caja;
    const grupo = grupos.get(localId) ?? { localId, cantidad: 0, unidadCodigos: [] };
    grupo.cantidad++;
    grupo.unidadCodigos.push(codigo);
    grupos.set(localId, grupo);
  }
  const sinCodigo = item.cantidad - (item.unidades?.length ?? 0);
  if (sinCodigo > 0) {
    const grupo = grupos.get(caja) ?? { localId: caja, cantidad: 0, unidadCodigos: [] };
    grupo.cantidad += sinCodigo;
    grupos.set(caja, grupo);
  }
  return [...grupos.values()];
}
