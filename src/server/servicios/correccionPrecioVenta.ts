import { totalDeItems } from '../../utils/instalacion';
import { esMetodoBolivares, pagosDeVenta } from '../../utils/pagos';
import type { CorreccionPrecioVenta, ResultadoCorreccionPrecio } from '../../types/correccionPrecioVenta';
import type { DineroEntregado, MetodoPago, PagoVenta, Venta } from '../../types/database.types';
import { exigirRol, localAccesible, type Sesion } from '../authz';
import { sentenciasCambio } from '../cambios';
import type { Entorno } from '../entorno';
import { ErrorApi } from '../errores';
import { ahoraISO, nuevoId, redondear2 } from '../util';

const invalido = (mensaje: string) => new ErrorApi(400, mensaje, 'datos_invalidos');
const conflicto = (mensaje: string, codigo: string) => new ErrorApi(409, mensaje, codigo);
const desactualizada = () => conflicto('La venta cambió mientras la editabas. Cierra y vuelve a abrirla.', 'venta_desactualizada');

type FilaVenta = Pick<Venta, 'local_id' | 'fecha' | 'total' | 'total_bs' | 'metodo_pago' | 'tasa_cambio' | 'comision' | 'promotor_nombre' | 'promotor_cedula'> & {
  items: string;
  pagos: string | null;
  vuelto: string | null;
  revision_precio: number;
  cashea_orden: string | null;
};

function dinero(metodo: MetodoPago, monto: number, tasa: number): DineroEntregado {
  if (!Number.isFinite(monto) || monto <= 0 || monto !== redondear2(monto)) {
    throw invalido('Usa importes mayores a cero con hasta dos decimales.');
  }
  if (!esMetodoBolivares(metodo)) return { metodo, monto_usd: monto, monto_bs: null };
  if (!(tasa > 0)) throw invalido('Esta venta no tiene una tasa histórica para verificar el importe en bolívares.');
  const usd = redondear2(monto / tasa);
  if (usd <= 0) throw invalido('El pago en bolívares es demasiado pequeño para la tasa de la venta.');
  return { metodo, monto_usd: usd, monto_bs: monto };
}

export async function corregirPrecioVenta(env: Entorno, sesion: Sesion, id: string, datos: CorreccionPrecioVenta): Promise<ResultadoCorreccionPrecio> {
  exigirRol(sesion, ['administrador']);
  const db = env.DB;
  const fila = await db.prepare(`SELECT local_id, fecha, total, total_bs, metodo_pago, tasa_cambio, comision, promotor_nombre, promotor_cedula, items, pagos, vuelto, revision_precio, cashea_orden
    FROM ventas WHERE id = ?`).bind(id).first<FilaVenta>();
  if (!fila) throw new ErrorApi(404, 'La venta no existe.', 'no_existe');
  if (!await localAccesible(env, sesion, fila.local_id)) throw new ErrorApi(403, 'No tienes acceso al local de la venta.', 'sin_permiso');
  if (fila.cashea_orden) throw conflicto('Tramita los ajustes de esta orden en Cashea y regístralos en Devolución / cambio.', 'venta_cashea');
  if (fila.revision_precio !== datos.revision) throw desactualizada();
  const dia = new Intl.DateTimeFormat('sv-SE', {
    timeZone: env.ZONA_HORARIA ?? 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(fila.fecha));

  const [cuadre, devolucion] = await Promise.all([
    db.prepare("SELECT 1 FROM cuadres_caja WHERE local_id = ? AND fecha = ? AND estado = 'CERRADO'").bind(fila.local_id, dia).first(),
    db.prepare('SELECT 1 FROM devoluciones WHERE venta_id = ? LIMIT 1').bind(id).first(),
  ]);
  if (cuadre) throw conflicto('Reabre el cuadre de esta venta antes de corregir su precio.', 'cuadre_cerrado');
  if (devolucion) throw conflicto('Esta venta ya tiene una devolución o un cambio registrado.', 'venta_con_devolucion');

  const motivo = datos.motivo.trim();
  if (motivo.length < 3 || motivo.length > 200) throw invalido('Escribe el motivo de la corrección.');
  const originales: Venta['items'] = JSON.parse(fila.items);
  if (datos.precios.length !== originales.length || datos.precios.some((p, i) => !Number.isFinite(p) || (p !== originales[i].precio_unitario && (p <= 0 || p !== redondear2(p))))) {
    throw invalido('Escribe un precio mayor a cero con hasta dos decimales por cada producto.');
  }
  if (!originales.some((i, n) => i.precio_unitario !== datos.precios[n])) throw invalido('Cambia el precio de al menos un producto.');
  let diferenciaComision = 0;
  const items = originales.map((item, n) => {
    const precio = datos.precios[n];
    if (item.precio_unitario === precio) return item;
    const base = item.precio_local ?? item.precio_lista;
    if (item.precio_tipo === 'divisas') {
      if (precio < (item.comision_unidad ?? 0)) throw invalido('El precio en divisas no puede ser menor a su comisión.');
    } else if (item.precio_tipo !== 'local' && base !== undefined && (fila.promotor_nombre || fila.promotor_cedula || (fila.comision ?? 0) > 0)) {
      diferenciaComision += (Math.max(0, precio - base) - Math.max(0, item.precio_unitario - base)) * item.cantidad;
    }
    return { ...item, precio_unitario: precio };
  });
  const total = totalDeItems(items);
  const tasa = fila.tasa_cambio ?? 0;
  const pagosPrevios = pagosDeVenta({ ...fila, pagos: fila.pagos ? JSON.parse(fila.pagos) as PagoVenta[] : null });
  const vueltoPrevio = fila.vuelto ? JSON.parse(fila.vuelto) as DineroEntregado : null;
  if (!pagosPrevios.length || pagosPrevios.length !== datos.montos.length || (datos.vuelto != null && !vueltoPrevio)) {
    throw invalido('Conserva las formas de pago y de vuelto registradas en la venta.');
  }
  const importe = (p: DineroEntregado) => esMetodoBolivares(p.metodo) ? p.monto_bs : p.monto_usd;
  const importesIguales = datos.montos.every((monto, n) => monto === importe(pagosPrevios[n]))
    && datos.vuelto === (vueltoPrevio ? importe(vueltoPrevio) : null);
  const conservarPagos = total === fila.total && importesIguales;
  const pagos = conservarPagos ? pagosPrevios : pagosPrevios.map((p, n) => dinero(p.metodo, datos.montos[n], tasa));
  const vuelto = conservarPagos ? vueltoPrevio : datos.vuelto != null && vueltoPrevio ? dinero(vueltoPrevio.metodo, datos.vuelto, tasa) : null;
  const cobrado = redondear2(pagos.reduce((suma, pago) => suma + pago.monto_usd, 0) - (vuelto?.monto_usd ?? 0));
  const tolerancia = pagos.some(p => esMetodoBolivares(p.metodo)) || (vuelto && esMetodoBolivares(vuelto.metodo)) ? 0.011 : 0.001;
  if (!conservarPagos && Math.abs(cobrado - total) > tolerancia) {
    throw invalido('Los montos recibidos, descontando el vuelto, deben coincidir con el nuevo total.');
  }
  if (!conservarPagos && cobrado !== total) {
    const pagoBs = [...pagos].reverse().find(p => esMetodoBolivares(p.metodo));
    if (pagoBs) pagoBs.monto_usd = redondear2(pagoBs.monto_usd + total - cobrado);
  }
  const totalBs = total === fila.total ? (fila.total_bs ?? null) : tasa > 0 && fila.total_bs != null ? redondear2(total * tasa) : null;
  const comision = redondear2(Math.max(0, (fila.comision ?? 0) + diferenciaComision));
  const cambiaComision = comision !== (fila.comision ?? 0);
  if (cambiaComision) {
    const pendiente = await db.prepare(`SELECT id, estado FROM pendientes WHERE venta_id = ? AND tipo = 'COMISION'`)
      .bind(id).all<{ id: string; estado: string }>();
    if (pendiente.results.length !== 1 || pendiente.results[0].estado !== 'PENDIENTE') {
      throw conflicto('Ese precio cambiaría una comisión que ya no está pendiente de pago.', 'comision_no_editable');
    }
  }

  const revision = fila.revision_precio + 1;
  const audit = nuevoId();
  const nuevo = { items, total, total_bs: totalBs, pagos, vuelto, comision, revision_precio: revision };
  const anterior = { precios: originales.map(i => i.precio_unitario), total: fila.total, total_bs: fila.total_bs, pagos: pagosPrevios, vuelto: vueltoPrevio, comision: fila.comision };
  const actualizado = { ...anterior, precios: datos.precios, total, total_bs: totalBs, pagos, vuelto, comision };
  const [escritura] = await db.batch([
    db.prepare(`UPDATE ventas SET items = ?, total = ?, total_bs = ?, pagos = ?, vuelto = ?, comision = ?, revision_precio = ?
      WHERE id = ? AND revision_precio = ?
        AND NOT EXISTS (SELECT 1 FROM cuadres_caja WHERE local_id = ? AND fecha = ? AND estado = 'CERRADO')
        AND NOT EXISTS (SELECT 1 FROM devoluciones WHERE venta_id = ventas.id)
        AND (? = 0 OR (SELECT COUNT(*) FROM pendientes WHERE venta_id = ventas.id AND tipo = 'COMISION' AND estado = 'PENDIENTE') = 1)
      RETURNING id`)
      .bind(JSON.stringify(items), total, totalBs, JSON.stringify(pagos), vuelto ? JSON.stringify(vuelto) : null, comision, revision,
        id, datos.revision, fila.local_id, dia, cambiaComision ? 1 : 0),
    db.prepare(`INSERT INTO ventas_correcciones_precio
      (id, venta_id, revision, fecha, administrador_id, administrador_nombre, motivo, anterior, corregido)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`)
      .bind(audit, id, revision, ahoraISO(), sesion.userId, sesion.nombre, motivo, JSON.stringify(anterior), JSON.stringify(actualizado)),
    ...(cambiaComision ? [db.prepare(`UPDATE pendientes SET monto_usd = ?
      WHERE venta_id = ? AND tipo = 'COMISION' AND estado = 'PENDIENTE'
      AND EXISTS (SELECT 1 FROM ventas_correcciones_precio WHERE id = ?)`).bind(comision, id, audit)] : []),
    ...sentenciasCambio(db, cambiaComision ? ['ventas', 'pendientes'] : ['ventas'], fila.local_id),
  ]);
  if (escritura.results.length !== 1) throw desactualizada();
  return nuevo;
}
