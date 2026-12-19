import { LIMITE_CORRECCION, type AltaCorreccion, type EstadoCorrecciones, type GrupoCorreccion, type PiezaPendienteCorreccion, type ReingresoCorreccion } from '../../types/correcciones';
import { normalizarPreciosCaja } from '../../utils/precioBs';
import { exigirRol, localAccesible, type Sesion } from '../authz';
import { sentenciasCambio } from '../cambios';
import type { Entorno } from '../entorno';
import { ErrorApi } from '../errores';
import { ahoraISO, nuevoId } from '../util';
import { crearProductosRapidos } from './catalogo';
import { marcas, registrarEntradaProductoNuevo, registrarMovimientos } from './movimientos';
import { tasaVigente } from './tasas';
import { darDeBajaParaCorreccion } from './traslados';

const LIMITE_PENDIENTES = 250;
const faltaPieza = () => new ErrorApi(409, 'Alguna pieza ya se reingresó o no está pendiente en este local. Actualiza la lista.', 'pieza_no_pendiente');

async function exigirAcceso(env: Entorno, sesion: Sesion, localId: string) {
  exigirRol(sesion, ['administrador', 'gerente']);
  if (!await localAccesible(env, sesion, localId)) throw new ErrorApi(403, 'Elige un local al que tengas acceso.', 'sin_permiso');
}

function validarSeleccion(codigos: string[]) {
  if (!codigos.length || codigos.length > LIMITE_CORRECCION || new Set(codigos).size !== codigos.length) {
    throw new ErrorApi(400, `Selecciona de 1 a ${LIMITE_CORRECCION} piezas distintas.`, 'datos_invalidos');
  }
}

export async function listarCorrecciones(env: Entorno, sesion: Sesion, localId: string): Promise<EstadoCorrecciones> {
  await exigirAcceso(env, sesion, localId);
  const [pendientes, grupos] = await Promise.all([
    env.DB.prepare(`SELECT codigo, producto_origen FROM correcciones_piezas
      WHERE local_id = ? AND grupo_id IS NULL ORDER BY retirado_en, codigo LIMIT ?`)
      .bind(localId, LIMITE_PENDIENTES + 1).all<PiezaPendienteCorreccion>(),
    env.DB.prepare(`SELECT id, producto_nombre, codigos, fecha FROM correcciones_grupos
      WHERE local_id = ? ORDER BY fecha DESC, id DESC LIMIT 20`).bind(localId)
      .all<Omit<GrupoCorreccion, 'codigos'> & { codigos: string }>(),
  ]);
  return {
    pendientes: pendientes.results.slice(0, LIMITE_PENDIENTES),
    grupos: grupos.results.map(g => ({ ...g, codigos: JSON.parse(g.codigos) as string[] })),
    masPendientes: pendientes.results.length > LIMITE_PENDIENTES,
  };
}

export async function retirarParaCorreccion(env: Entorno, sesion: Sesion, localId: string, codigos: string[]) {
  await exigirAcceso(env, sesion, localId);
  validarSeleccion(codigos);
  return darDeBajaParaCorreccion(env, sesion, localId, codigos, (unidades, fecha) =>
    unidades.map(u => env.DB.prepare(`INSERT INTO correcciones_piezas
      (codigo, local_id, producto_origen, retirado_en, retirado_por, retirado_nombre) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(u.codigo, localId, u.producto_nombre, fecha, sesion.userId, sesion.nombre)));
}

async function exigirPendientes(env: Entorno, localId: string, codigos: string[]) {
  const fila = await env.DB.prepare(`SELECT COUNT(*) AS n FROM correcciones_piezas WHERE local_id = ?
    AND grupo_id IS NULL AND codigo IN (${marcas(codigos.length)})`).bind(localId, ...codigos).first<{ n: number }>();
  if (fila?.n !== codigos.length) throw faltaPieza();
}

function guardarGrupo(
  env: Entorno, sesion: Sesion, localId: string, productoId: string, grupo: GrupoCorreccion, codigos: string[],
) {
  const db = env.DB;
  return [
    db.prepare(`INSERT INTO correcciones_grupos
      (id, local_id, producto_id, producto_nombre, codigos, fecha, por_id, por_nombre) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(grupo.id, localId, productoId, grupo.producto_nombre, JSON.stringify(grupo.codigos), grupo.fecha, sesion.userId, sesion.nombre),
    ...codigos.map((codigo, i) => db.prepare('UPDATE correcciones_piezas SET grupo_id = ?, codigo_nuevo = ? WHERE codigo = ? AND local_id = ?')
      .bind(grupo.id, grupo.codigos[i], codigo, localId)),
  ];
}

/** Alta del catálogo, compatibilidad, inventario y QR de corrección se guardan juntos. */
export async function crearProductoDeCorreccion(env: Entorno, sesion: Sesion, datos: AltaCorreccion): Promise<GrupoCorreccion> {
  const { localId, codigos, nombre, categoria, modeloId, moneda } = datos;
  await exigirAcceso(env, sesion, localId);
  validarSeleccion(codigos);
  await exigirPendientes(env, localId, codigos);
  let precio: number;
  try {
    precio = normalizarPreciosCaja(moneda, [{ id: nombre, precio: datos.precio }])[0].precio;
  } catch (err) {
    throw new ErrorApi(400, (err as Error).message, 'datos_invalidos');
  }
  if (modeloId && !await env.DB.prepare('SELECT 1 FROM modelos_telefono WHERE id = ?').bind(modeloId).first()) {
    throw new ErrorApi(400, 'El modelo elegido ya no existe en el catálogo.', 'modelo_invalido');
  }

  const grupo: GrupoCorreccion = { id: nuevoId(), producto_nombre: nombre.trim(), codigos: [], fecha: ahoraISO() };
  try {
    await crearProductosRapidos(env, sesion, [{
      nombre, categoria, moneda_precio: moneda,
      precio_venta: moneda === 'USD' ? precio : 0,
      precio_bs: moneda === 'BS' ? precio : null,
    }], async ([producto], sentencias) => {
      if (modeloId) {
        sentencias.push(env.DB.prepare('INSERT INTO compatibilidades (id, producto_id, modelo_id) VALUES (?, ?, ?)')
          .bind(nuevoId(), producto.id, modeloId), ...sentenciasCambio(env.DB, ['compatibilidades'], null));
      }
      const resultado = await registrarEntradaProductoNuevo(env, sesion, { producto, sentencias }, {
        localId, cantidad: codigos.length, motivo: 'Reingreso por corrección de producto',
      }, ([mov]) => guardarGrupo(env, sesion, localId, producto.id, { ...grupo, codigos: mov.unidadCodigos }, codigos));
      grupo.codigos = resultado.unidadCodigos;
    });
    return grupo;
  } catch (err) {
    if (err instanceof Error && err.message.includes('La pieza ya fue reingresada')) throw faltaPieza();
    if (modeloId && err instanceof Error && /FOREIGN KEY constraint failed/.test(err.message)) {
      throw new ErrorApi(400, 'El modelo elegido ya no existe en el catálogo.', 'modelo_invalido');
    }
    throw err;
  }
}

export async function reingresarCorreccion(env: Entorno, sesion: Sesion, datos: ReingresoCorreccion): Promise<GrupoCorreccion> {
  const { localId, codigos, productoId, moneda } = datos;
  await exigirAcceso(env, sesion, localId);
  validarSeleccion(codigos);
  let precio: number;
  try {
    precio = normalizarPreciosCaja(moneda, [{ id: productoId, precio: datos.precio }])[0].precio;
  } catch (err) {
    throw new ErrorApi(400, (err as Error).message, 'datos_invalidos');
  }

  const db = env.DB;
  const [, producto] = await Promise.all([
    exigirPendientes(env, localId, codigos),
    db.prepare('SELECT nombre, precio_venta, moneda_precio, precio_bs, control_por_cantidad FROM productos WHERE id = ?')
      .bind(productoId).first<{ nombre: string; precio_venta: number; moneda_precio: string; precio_bs: number | null; control_por_cantidad: number }>(),
  ]);

  if (!producto || producto.control_por_cantidad) {
    throw new ErrorApi(400, 'Elige un producto que lleve una etiqueta por pieza.', 'producto_invalido');
  }
  const cambiaPrecio = moneda !== producto.moneda_precio || precio !== (moneda === 'BS' ? producto.precio_bs : producto.precio_venta);
  if (cambiaPrecio && !datos.confirmarPrecio) {
    throw new ErrorApi(409, 'Confirma que quieres actualizar el precio del catálogo de todos los locales.', 'confirmar_precio');
  }
  if (cambiaPrecio && moneda === 'BS' && !await tasaVigente(env)) {
    throw new ErrorApi(409, 'Registra la tasa del dólar antes de fijar el precio en bolívares.', 'sin_tasa');
  }

  const id = nuevoId();
  const fecha = ahoraISO();
  try {
    const [resultado] = await registrarMovimientos(env, sesion, [{
      productoId, localId, tipo: 'CAMBIO_ENTRADA', cantidad: codigos.length, motivo: 'Reingreso por corrección de producto',
    }], ([mov]) => {
      const grupo = { id, producto_nombre: producto.nombre, codigos: mov.unidadCodigos, fecha };
      const sentencias = guardarGrupo(env, sesion, localId, productoId, grupo, codigos);
      if (cambiaPrecio) {
        const actualizar = moneda === 'BS'
          ? db.prepare(`UPDATE productos SET moneda_precio = 'BS', precio_bs = ?, precio_venta = round(? /
              (SELECT tasa FROM tasas_cambio ORDER BY created_at DESC, rowid DESC LIMIT 1), 6) WHERE id = ?`).bind(precio, precio, productoId)
          : db.prepare("UPDATE productos SET moneda_precio = 'USD', precio_bs = NULL, precio_venta = ? WHERE id = ?").bind(precio, productoId);
        sentencias.push(actualizar, ...sentenciasCambio(db, ['productos'], null));
      }
      return sentencias;
    });
    return { id, producto_nombre: producto.nombre, codigos: resultado.unidadCodigos, fecha };
  } catch (err) {
    if (err instanceof Error && err.message.includes('La pieza ya fue reingresada')) throw faltaPieza();
    throw err;
  }
}
