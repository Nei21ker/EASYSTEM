import { afterEach, expect, it, vi } from 'vitest';
import { LOCAL_ACCESORIOS_ID, LOCAL_VIDRIOS_ID } from '../../src/lib/constantes-locales';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('da de baja una sola etiqueta, mantiene su código y no permite retirarla dos veces', async () => {
  vi.resetModules();
  vi.stubEnv('PUBLIC_USAR_API', 'false');
  const datos = new Map<string, string>();
  const almacen = {
    getItem: (k: string) => datos.get(k) ?? null,
    setItem: (k: string, valor: string) => { datos.set(k, valor); },
    removeItem: (k: string) => { datos.delete(k); },
  };
  vi.stubGlobal('localStorage', almacen);
  vi.stubGlobal('window', { localStorage: almacen, addEventListener: () => {}, dispatchEvent: () => true });
  almacen.setItem('easystem:local-activo', LOCAL_ACCESORIOS_ID);
  const auth = await import('../../src/lib/auth');
  await auth.iniciarSesion('admin@edwardaccesorios.com', 'admin123');
  const s = await import('../../src/lib/inventoryService');
  const p = await s.crearProducto({ codigo_barras: '2000000099908', nombre: 'Forro con QR individual', categoria: 'Forros' });
  await s.registrarMovimiento({ producto_id: p.id, tipo: 'ENTRADA', cantidad: 2 });
  const unidades = await s.listarUnidades({ productoId: p.id });
  const datosBaja = { codigo: unidades[0].codigo, productoId: p.id, localId: LOCAL_ACCESORIOS_ID };
  await expect(s.eliminarUnidadDeProducto({ ...datosBaja, localId: LOCAL_VIDRIOS_ID })).rejects.toThrow();
  await s.eliminarUnidadDeProducto(datosBaja);
  const historial = await s.listarUnidades({ productoId: p.id, desdeCodigo: '', limite: 50 });
  expect(historial.map((u) => u.estado).sort()).toEqual(['BAJA', 'DISPONIBLE']);
  expect(historial.find((u) => u.codigo === datosBaja.codigo)?.estado).toBe('BAJA');
  expect((await s.listarProductos()).find((p2) => p2.id === p.id)?.stock_actual).toBe(1);
  await expect(s.eliminarUnidadDeProducto(datosBaja)).rejects.toThrow();
});
