// Service worker de EASYSTEM: hace que la app abra rápido en una red débil y siga abriendo sin conexión.
//
//   · /api/*            → NUNCA pasa por aquí (los datos son del servidor y de la caché del navegador con ETag).
//   · /_astro, /img, íconos → primero la caché (los archivos tienen el hash en el nombre: nunca cambian).
//   · Páginas (HTML)    → primero la red (siempre lo más nuevo); si tarda más de 3 s o no hay conexión, la última copia guardada.
//
// Subir VERSION borra las copias anteriores. Las páginas no llevan datos de ningún usuario (se arman en el navegador con la API).
const VERSION = 'v2';
const CACHE_ESTATICO = `easystem-estatico-${VERSION}`;
const CACHE_PAGINAS = `easystem-paginas-${VERSION}`;
const ESPERA_RED_MS = 3000;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    (async () => {
      for (const nombre of await caches.keys()) {
        if (/^easystem-(estatico|paginas)-/.test(nombre) && nombre !== CACHE_ESTATICO && nombre !== CACHE_PAGINAS) await caches.delete(nombre);
      }
      await self.clients.claim();
    })()
  );
});

const esEstatico = (ruta) => /^\/(_astro|img)\//.test(ruta) || /^\/(logo\.png|app-(192|512)\.png|favicon\.ico|favicon-32\.png|apple-touch-icon\.png)$/.test(ruta);

async function primeroCache(peticion) {
  const cache = await caches.open(CACHE_ESTATICO);
  const guardada = await cache.match(peticion);
  if (guardada) return guardada;
  const respuesta = await fetch(peticion);
  if (respuesta.ok) cache.put(peticion, respuesta.clone());
  return respuesta;
}

/** Se guarda solo una página completa y válida (no redirecciones, errores ni otra cosa que HTML). */
async function guardarPagina(url, respuesta) {
  const tipo = respuesta.headers.get('content-type') || '';
  if (!respuesta.ok || respuesta.redirected || !tipo.includes('text/html')) return;
  const copia = respuesta.clone();
  const cache = await caches.open(CACHE_PAGINAS);
  await cache.put(url.origin + url.pathname, copia);
}

async function primeroRed(red, url) {
  const cache = await caches.open(CACHE_PAGINAS);
  const guardada = await cache.match(url.origin + url.pathname);
  if (!guardada) return red;
  // En Mercancía espera la versión actual mientras haya conexión. La copia solo se usa si falla la red.
  if (/^\/ingreso(?:\.html)?\/?$/.test(url.pathname)) return red.catch(() => guardada);
  // Con copia guardada: la red tiene 3 s; si tarda o falla, se abre la copia (y la red sigue en segundo plano actualizándola)
  const limite = new Promise((resolver) => setTimeout(() => resolver(guardada), ESPERA_RED_MS));
  return Promise.race([red.catch(() => guardada), limite]);
}

// La primera apertura puede haber cargado sus scripts antes de que el worker tomara el control.
// La página envía los recursos que ya usó para preparar la apertura desde el ícono durante un corte.
self.addEventListener('message', (evento) => {
  if (evento.data?.tipo !== 'preparar-ventas' || !evento.ports[0]) return;
  const puerto = evento.ports[0];
  evento.waitUntil((async () => {
    try {
      const recursos = evento.data.recursos
        .map((recurso) => new URL(recurso, self.location.origin))
        .filter((url) => url.origin === self.location.origin && url.pathname.startsWith('/_astro/'));
      const cache = await caches.open(CACHE_ESTATICO);
      await Promise.all([...new Set(recursos.map((url) => url.href))].map(async (url) => {
        if (await cache.match(url)) return;
        const respuesta = await fetch(url);
        if (!respuesta.ok) throw new Error('Recurso de Ventas no disponible.');
        await cache.put(url, respuesta);
      }));
      const venta = new URL('/ventas', self.location.origin);
      const respuesta = await fetch(venta);
      if (!respuesta.ok) throw new Error('Ventas no está disponible.');
      await guardarPagina(venta, respuesta);
      puerto.postMessage(true);
    } catch {
      puerto.postMessage(false);
    }
  })());
});

self.addEventListener('fetch', (evento) => {
  const peticion = evento.request;
  if (peticion.method !== 'GET') return;
  const url = new URL(peticion.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (esEstatico(url.pathname)) {
    evento.respondWith(primeroCache(peticion));
  } else if (peticion.mode === 'navigate') {
    const red = fetch(peticion, { cache: 'no-cache' });
    // Aunque se devuelva la copia offline al vencer el plazo, completa la actualización.
    evento.waitUntil(red.then((respuesta) => guardarPagina(url, respuesta)).catch(() => {}));
    evento.respondWith(primeroRed(red, url));
  }
});
