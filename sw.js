/* AgroVigilante - Service Worker (Isaac: ciclo de vida y caché).
 * Estrategias:
 *  - App Shell: Cache First (precargado en install).
 *  - Parcelas, técnicos, plagas e imágenes de referencia: Cache First con TTL de 24 h
 *    (cabecera x-sw-timestamp) y máximo 30 imágenes con expulsión FIFO.
 *  - Boletines regionales y reportes consolidados: Network First con respaldo de caché.
 * Todas las rutas son relativas al scope para funcionar en GitHub Pages bajo /<repo>/.
 */
importScripts('./db-helper.js', './sync-helper.js');

var VERSION = 'v2'; // subir en cada despliegue: el App Shell es Cache First
var CACHE_SHELL = 'agro-shell-' + VERSION;
var CACHE_DATOS = 'agro-datos-' + VERSION;
var CACHE_IMAGENES = 'agro-imagenes-' + VERSION;
var CACHE_RED = 'agro-red-' + VERSION;
var TTL_MS = 24 * 60 * 60 * 1000;
var MAX_IMAGENES = 30;
var HEADER_TS = 'x-sw-timestamp';

var APP_SHELL = [
  './', './index.html', './manifest.json', './styles.css',
  './app.js', './ui.js', './db-helper.js', './geo-helper.js', './camera-helper.js',
  './business-rules.js', './sync-helper.js', './dashboard.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];
var DATOS_TTL = ['./data/parcelas.json', './data/tecnicos.json', './data/plagas.json'];
var DATOS_RED = ['./data/boletin-regional.json', './data/reportes-consolidados.json'];
var IMAGENES = [
  './img/referencia/roya-naranja.svg', './img/referencia/barrenador.svg',
  './img/referencia/pulgon.svg', './img/referencia/mosca-blanca.svg',
  './img/referencia/gusano-cogollero.svg', './img/referencia/trips.svg'
];

function absoluta(ruta) { return new URL(ruta, self.registration.scope).href; }

/* ---------- Utilidades de caché ---------- */

function conTimestamp(respuesta) {
  var cabeceras = new Headers(respuesta.headers);
  cabeceras.set(HEADER_TS, String(Date.now()));
  return respuesta.blob().then(function (cuerpo) {
    return new Response(cuerpo, { status: respuesta.status, statusText: respuesta.statusText, headers: cabeceras });
  });
}

function estaVigente(respuesta) {
  var ts = Number(respuesta.headers.get(HEADER_TS));
  return ts > 0 && (Date.now() - ts) < TTL_MS;
}

/* Guarda sin dejar que un error de cuota rompa la app. */
function guardarSeguro(nombreCache, peticion, respuesta) {
  return conTimestamp(respuesta)
    .then(function (conTs) {
      return caches.open(nombreCache).then(function (cache) { return cache.put(peticion, conTs); });
    })
    .catch(function (error) { console.warn('[SW] No se pudo cachear', peticion.url || peticion, error && error.name); });
}

/* FIFO: elimina primero las entradas con x-sw-timestamp más antiguo. */
function aplicarFifo(nombreCache, maximo) {
  return caches.open(nombreCache).then(function (cache) {
    return cache.keys().then(function (claves) {
      if (claves.length <= maximo) { return null; }
      return Promise.all(claves.map(function (clave) {
        return cache.match(clave).then(function (r) {
          return { clave: clave, ts: r ? Number(r.headers.get(HEADER_TS)) || 0 : 0 };
        });
      })).then(function (items) {
        items.sort(function (a, b) { return a.ts - b.ts; });
        var sobrantes = items.slice(0, items.length - maximo);
        return Promise.all(sobrantes.map(function (it) { return cache.delete(it.clave); }));
      });
    });
  }).catch(function (e) { console.warn('[SW] FIFO falló', e); });
}

/* ---------- Estrategias ---------- */

function cacheFirst(peticion, nombreCache) {
  return caches.open(nombreCache).then(function (cache) {
    return cache.match(peticion).then(function (enCache) {
      if (enCache) { return enCache; }
      return fetch(peticion).then(function (red) {
        if (red && red.ok) { cache.put(peticion, red.clone()).catch(function () {}); }
        return red;
      });
    });
  });
}

function cacheFirstConTtl(peticion, nombreCache, limite) {
  return caches.open(nombreCache).then(function (cache) {
    return cache.match(peticion).then(function (enCache) {
      if (enCache && estaVigente(enCache)) { return enCache; }
      return fetch(peticion).then(function (red) {
        if (!red || !red.ok) { return enCache || red; }
        var copia = red.clone();
        guardarSeguro(nombreCache, peticion, copia).then(function () {
          return limite ? aplicarFifo(nombreCache, limite) : null;
        });
        return red;
      }).catch(function () {
        // Sin red: devolver la copia vencida antes que dejar la pantalla vacía.
        if (enCache) { return enCache; }
        return respuestaOffline();
      });
    });
  });
}

function networkFirst(peticion, nombreCache) {
  return fetch(peticion).then(function (red) {
    if (red && red.ok) {
      var copia = red.clone();
      guardarSeguro(nombreCache, peticion, copia);
    }
    return red;
  }).catch(function () {
    return caches.open(nombreCache).then(function (cache) {
      return cache.match(peticion).then(function (r) { return r || respuestaOffline(); });
    });
  });
}

function respuestaOffline() {
  return new Response(JSON.stringify({ offline: true }), {
    status: 503, headers: { 'Content-Type': 'application/json' }
  });
}

function tipoDeRecurso(url) {
  var ruta = url.href;
  if (DATOS_TTL.some(function (d) { return ruta === absoluta(d); })) { return 'datos-ttl'; }
  if (DATOS_RED.some(function (d) { return ruta === absoluta(d); })) { return 'red'; }
  if (ruta.indexOf(absoluta('./img/referencia/')) === 0) { return 'imagen'; }
  return 'shell';
}

/* ---------- Ciclo de vida ---------- */

self.addEventListener('install', function (evento) {
  evento.waitUntil(
    caches.open(CACHE_SHELL)
      .then(function (cache) { return cache.addAll(APP_SHELL.map(absoluta)); })
      .then(function () {
        // Precarga best-effort del catálogo para el primer uso offline.
        return Promise.all(DATOS_TTL.map(function (r) {
          return fetch(absoluta(r)).then(function (resp) { return resp.ok ? guardarSeguro(CACHE_DATOS, absoluta(r), resp) : null; });
        }).concat(IMAGENES.map(function (r) {
          return fetch(absoluta(r)).then(function (resp) { return resp.ok ? guardarSeguro(CACHE_IMAGENES, absoluta(r), resp) : null; });
        }))).catch(function () {});
      })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (evento) {
  var vigentes = [CACHE_SHELL, CACHE_DATOS, CACHE_IMAGENES, CACHE_RED];
  evento.waitUntil(
    caches.keys()
      .then(function (nombres) {
        return Promise.all(nombres.filter(function (n) {
          return n.indexOf('agro-') === 0 && n.indexOf('agro-servidor') !== 0 && vigentes.indexOf(n) === -1;
        }).map(function (n) { return caches.delete(n); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (evento) {
  var peticion = evento.request;
  if (peticion.method !== 'GET') { return; }
  var url = new URL(peticion.url);
  if (url.origin !== self.location.origin) { return; }

  if (peticion.mode === 'navigate') {
    evento.respondWith(
      caches.match(absoluta('./index.html'), { cacheName: CACHE_SHELL }).then(function (shell) {
        return shell || fetch(peticion);
      })
    );
    return;
  }

  var tipo = tipoDeRecurso(url);
  if (tipo === 'datos-ttl') { evento.respondWith(cacheFirstConTtl(peticion, CACHE_DATOS, 0)); }
  else if (tipo === 'imagen') { evento.respondWith(cacheFirstConTtl(peticion, CACHE_IMAGENES, MAX_IMAGENES)); }
  else if (tipo === 'red') { evento.respondWith(networkFirst(peticion, CACHE_RED)); }
  else { evento.respondWith(cacheFirst(peticion, CACHE_SHELL)); }
});

self.addEventListener('message', function (evento) {
  var datos = evento.data || {};
  if (datos.tipo === 'SKIP_WAITING') { self.skipWaiting(); }
  if (datos.tipo === 'SYNC_AHORA') { evento.waitUntil(AgroSync.sincronizarPendientes().catch(function () {})); }
});

/* ---------- Background Sync (lógica en sync-helper.js, Alexis) ---------- */

self.addEventListener('sync', function (evento) {
  if (evento.tag !== AgroSync.TAG) { return; }
  evento.waitUntil(AgroSync.sincronizarPendientes().then(function (r) {
    // Si algo falló, rechazar para que el navegador reintente más tarde.
    if (r && r.fallidos && r.fallidos.length) { throw new Error('Quedan hallazgos pendientes'); }
  }));
});
