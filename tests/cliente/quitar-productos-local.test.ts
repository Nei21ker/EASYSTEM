import { afterEach, expect, it, vi } from 'vitest';
import { LOCAL_ACCESORIOS_ID, LOCAL_SERVICIO_TECNICO_ID } from '../../src/lib/constantes-locales';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('quita una ficha local vacía y conserva el inventario y el historial del producto', async () => {
  const datos = new Map<string, string>();
  const almacen = { getItem: (clave: string) => datos.get(clave) ?? null, setItem: (clave: string, valor: string) => datos.set(clave, valor) };
  vi.stubGlobal('localStorage', almacen);
  vi.stubGlobal('window', { localStorage: almacen, addEventListener: () => {}, dispatchEvent: () => true });
  vi.stubEnv('PUBLIC_USAR_API', 'false');
  localStorage.setItem('easystem:local-activo', LOCAL_SERVICIO_TECNICO_ID);
  const auth = await import('../../src/lib/auth');
  await auth.iniciarSesion('admin@edwardaccesorios.com', 'admin123');
  const s = await import('../../src/lib/inventoryService');
  const p = await s.crearProducto({ codigo_barras: '2000000099908', nombre: 'Forro que vuelve a Accesorios', categoria: 'Forros', precio_venta: 6 });
  await s.registrarMovimiento({ producto_id: p.id, tipo: 'ENTRADA', cantidad: 2, local_id: LOCAL_ACCESORIOS_ID });
  expect((await s.listarProductos()).some((producto) => producto.id === p.id)).toBe(true);
  expect(await s.quitarProductosDelLocal(LOCAL_SERVICIO_TECNICO_ID, [p.id])).toMatchObject({ eliminados: [p.id], bloqueados: [] });
  expect((await s.listarProductos()).some((producto) => producto.id === p.id)).toBe(false);
  expect((await s.listarProductos({ localId: LOCAL_ACCESORIOS_ID })).find((producto) => producto.id === p.id)?.stock_actual).toBe(2);
  expect(await s.quitarProductosDelLocal(LOCAL_ACCESORIOS_ID, [p.id])).toMatchObject({ eliminados: [], bloqueados: [{ id: p.id }] });
});

it('retira unidades con etiqueta y por cantidad, conserva otros locales y rechaza un stock que cambió', async () => {
  vi.resetModules();
  const datos = new Map<string, string>();
  const almacen = { getItem: (clave: string) => datos.get(clave) ?? null, setItem: (clave: string, valor: string) => datos.set(clave, valor) };
  vi.stubGlobal('localStorage', almacen);
  vi.stubGlobal('window', { localStorage: almacen, addEventListener: () => {}, dispatchEvent: () => true });
  vi.stubEnv('PUBLIC_USAR_API', 'false');
  localStorage.setItem('easystem:local-activo', LOCAL_SERVICIO_TECNICO_ID);
  const auth = await import('../../src/lib/auth');
  await auth.iniciarSesion('admin@edwardaccesorios.com', 'admin123');
  const s = await import('../../src/lib/inventoryService');
  const localId = LOCAL_SERVICIO_TECNICO_ID;
  const p = await s.crearProducto({ codigo_barras:'2000000099908', nombre:'Forro con etiqueta', categoria:'Forros', precio_venta:6, control_por_cantidad:0 });
  const q = await s.crearProducto({ codigo_barras:'2000000099915', nombre:'Forro por cantidad', categoria:'Forros', precio_venta:6, control_por_cantidad:1 });
  for (const producto of [p, q]) {
    await s.registrarMovimiento({ producto_id:producto.id, tipo:'ENTRADA', cantidad:3, local_id:localId });
    await s.registrarMovimiento({ producto_id:producto.id, tipo:'ENTRADA', cantidad:2, local_id:LOCAL_ACCESORIOS_ID });
  }
  const seleccion = [p.id, q.id];
  const retirar = () => s.quitarProductosDelLocal(localId, seleccion, [{ id:p.id, stock:3 }, { id:q.id, stock:2 }]);
  expect(await retirar()).toMatchObject({ eliminados:[p.id], unidadesRetiradas:3, bloqueados:[{ id:q.id }] });
  expect((await s.listarProductos()).find(producto => producto.id === q.id)?.stock_actual).toBe(3);
  expect(await s.quitarProductosDelLocal(localId, [q.id], [{ id:q.id, stock:3 }])).toMatchObject({ eliminados:[q.id], unidadesRetiradas:3 });
  expect((await s.listarProductos()).some(producto => seleccion.includes(producto.id))).toBe(false);
  expect((await s.listarProductos({ localId:LOCAL_ACCESORIOS_ID })).filter(producto => seleccion.includes(producto.id)).map(p => p.stock_actual)).toEqual([2,2]);
  expect(await s.listarUnidades({ productoId:p.id, localId, estado:'BAJA' })).toHaveLength(3);
  expect((await s.listarMovimientos()).filter(m => seleccion.includes(m.producto_id) && m.tipo === 'BAJA')).toHaveLength(2);
  expect(await retirar()).toMatchObject({ eliminados:[], unidadesRetiradas:0 });
});
