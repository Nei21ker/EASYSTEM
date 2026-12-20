# EASYSTEM

Sistema de inventario, ventas, servicio técnico, caja y nómina para Edward Accesorios.
Astro estático, Tailwind v4 y TypeScript. La API corre en Cloudflare Workers con D1 (SQLite), R2 y Better-Auth con Drizzle.
`PUBLIC_USAR_API=true` activa la API. Con cualquier otro valor, la interfaz usa el demo en LocalStorage.
Consulta `README.md` para puesta en marcha y busca secciones puntuales en `CLAUDE.md` para reglas históricas. Confirma los detalles con el código y las pruebas actuales.
Lee [docs/reglas-negocio.md](docs/reglas-negocio.md) solo cuando modifiques lógica de negocio.

## Mapa del repositorio

- `src/pages/` contiene las pantallas. `src/components/` y `src/layouts/` contienen la interfaz compartida.
- `src/lib/inventoryService.ts` y `src/lib/auth.ts` son la entrada de datos y sesión de la interfaz. `lib/db/` adapta llamadas a la API, `lib/api.ts` maneja HTTP y `lib/mock-data.ts` aporta datos demo.
- La cola sin conexión (ventas, movimientos y tasas) vive en `src/lib/inventory/offlineQueue.ts`.
- La validación y el ajuste de pagos y vuelto viven en `src/lib/inventory/paymentHelpers.ts`.
- La nómina y la gestión de personal viven en `src/lib/inventory/payrollService.ts`.
- Las órdenes, los repuestos y los cobros de servicio técnico viven en `src/lib/inventory/servicioTecnicoService.ts`.
- `src/pages/api/` contiene las rutas dinámicas. `src/worker.ts` recibe solicitudes y ejecuta el cron.
- `src/server/` contiene autorización, validación, servicios de negocio (`servicios/`), consultas (`repos/`) y esquema Drizzle (`db/`).
- `src/utils/` reúne utilidades compartidas. `src/types/` define contratos y `src/stores/` mantiene el estado de la interfaz.
- `migrations/` contiene el esquema, los triggers y las migraciones D1. `scripts/` contiene herramientas de administración, semilla y carga.
- `public/` contiene estáticos y `sw.js`. `tests/server/` usa workerd con D1/R2 locales de prueba. `tests/cliente/` y `tests/scripts/` corren en Node.
- Configuración principal en `package.json`, `astro.config.mjs`, `wrangler.jsonc`, `vitest.config.ts`, `tsconfig.json`, `tsconfig.server.json` y `.env.example`.

## Entradas por flujo

Pantallas bajo `src/pages/`, componentes bajo `src/components/` y servicios bajo `src/server/servicios/`.

| Flujo | Primera lectura |
| --- | --- |
| Inicio, navegación, sesión, usuarios y locales | `index.astro`, `login.astro`, `usuarios.astro`, `layout/LocalSwitcher.astro`, `src/lib/navLinks.ts`, `src/server/authz.ts`, `src/server/auth.ts`, servicios `usuarios.ts` y `locales.ts` |
| Catálogo, modelos y fotos | `productos/index.astro`, `modelos/index.astro`, `productos/`, servicios `catalogo.ts` y `archivos.ts` |
| Ingreso, etiquetas, movimientos, bajas y traslados | `ingreso.astro`, `movimientos.astro`, `ingreso/`, `mercancia/`, servicios `movimientos.ts`, `mermas.ts`, `traslados.ts`, `intercambios.ts` y `correcciones.ts` |
| POS, cobros, historial y devoluciones | `ventas.astro`, `historial-ventas.astro`, `ventas/`, `historial/VentasHistorial.astro`, `api/ventas/pos.ts`, servicio `ventas.ts` |
| Órdenes, repuestos, cobro y pago a técnicos | `servicio-tecnico.astro`, `servicio/`, `api/ordenes/`, servicios `ordenes.ts` y `repuestosOrden.ts` |
| Caja, reportes e inversión | `cuadre.astro`, `reportes.astro`, `inversion.astro`, `reportes/CuadreCaja.astro`, servicios `cuadres.ts` e `inversion.ts` |
| Nómina, promotores, pendientes y proveedores | `payroll.astro`, `pendientes.astro`, `nomina/`, `promotores/`, servicios `nomina.ts`, `nominaSemanal.ts`, `promotores.ts`, `pendientes.ts` y `deudasProveedores.ts` |
| Tasa, sincronización y presencia | `layout/TasaDelDia.astro`, `src/stores/tasa.ts`, `src/lib/sondeo.ts`, `src/lib/realtime.ts`, servicios `tasas.ts`, `tasaBcv.ts`, `cambios.ts` y `presencia.ts` |
| Suscripciones, monitoreo y consumo | `admin/`, `api/suscripciones/`, `api/admin/`, `src/server/authz.ts`, servicio `consumoCloudflare.ts` |

## Reglas de implementación

- Mantén las lecturas de pantalla en scripts de navegador y el acceso mediante `inventoryService.ts` o `auth.ts`. Conserva el modo demo en los flujos que lo soportan.
- En la API usa `prerender = false` y `conSesion` salvo las excepciones de `rutas-protegidas.test.ts`. Verifica permisos y alcance por local antes de consultar existencia. Añade cada ruta a `tests/server/matriz-roles.test.ts`.
- Cambia stock mediante movimientos. Usa lotes D1 para escrituras que deban ser atómicas y comprueba el efecto sobre `/api/cambios`. El cuadre usa el día de negocio en `America/Caracas`.
- Reutiliza `CamaraEscaner.astro` mediante `data-abrir-escaner` y el evento `easystem:codigo-escaneado`.

## Comandos locales

Node >= 22.12.0. Ejecuta desde la raíz.

- Demo en PowerShell: `$env:PUBLIC_USAR_API='false'; npm run dev` (puerto 4321).
- Build en servidor: `$env:PUBLIC_USAR_API='true'; npm run build`. Para un build demo usa `'false'`.
- Worker local: `npm run db:local` para migraciones. Con `.dev.vars` local y `PUBLIC_USAR_API=true`, ejecuta `npm run dev:cf`.
- Servidor, un archivo: `npm test -- --project servidor tests/server/nombre-repetido.test.ts --reporter=dot --silent=passed-only`.
- Cliente, un archivo: `npm test -- --project cliente tests/cliente/nombre-repetido.test.ts --reporter=dot --silent=passed-only`.
- Tipos del servidor: `npm run check:server`. Tipos de todo el repo: `npm run check:all`. Suite completa: `npm test`.

## Búsquedas y cambios pequeños

- Empieza con `git status --short` y `rg --files src tests`. Busca símbolos con `rg -n` y lee solo el bloque coincidente, sus llamadas directas y las pruebas relacionadas.
- En `inventoryService.ts` y `ventas.astro`, ubica primero la función o el evento y lee por rangos. Acota también la sección de documentación al flujo.
- Excluye dependencias, salidas y cachés: `node_modules/`, `dist/`, `build/`, `.astro/`, `.wrangler/`, `coverage/` y `worker-configuration.d.ts`.
- Omite `.git/`, `package-lock.json`, otros lockfiles, `*.log*`, `*.tmp`, `backups/`, `datos-controles/`, `datos-servicio-tecnico/`, `.playwright-cli/`, `.superpowers/` y `.kilo/`. Lee `.claude/` y `.vscode/` solo para tareas del editor.
- Consulta `.env.example` para variables. Excluye `.env`, `.env.production` y `.dev.vars` de búsquedas y salidas.
- Mantén el diff limitado al objetivo y conserva los cambios existentes. Corre primero la prueba del flujo. Resume archivos, resultado y errores relevantes sin volcar logs ni diffs completos.
