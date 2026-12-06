/* AgroVigilante - sync-helper.js (Alexis: sincronización de la Outbox).
 * Se usa desde el service worker (evento 'sync') y desde la página (respaldo 'online' en iOS).
 *
 * Backend: GitHub Pages no tiene API, así que el servidor es SIMULADO. enviarAlServidor()
 * acepta el reporte, lo guarda en la caché 'agro-servidor-simulado' (idempotente por folio) y
 * devuelve una confirmación. Para un backend real basta con reemplazar esa función por un fetch POST.
 *
 * Duplicados: sincronizarPendientes() toma un lock (Web Locks, o bandera en memoria si no existe),
 * de modo que 'sync' y 'online' simultáneos no envían dos veces. Si un envío falla el hallazgo
 * sigue 'pendiente' y se reintenta.
 *
 * Mensajes postMessage hacia la interfaz (contrato con Isaac y Christian):
 *   { tipo: 'SYNC_INICIADA', pendientes }
 *   { tipo: 'SYNC_COMPLETADA', sincronizados: [folio], fallidos: [{ folio, motivo }] }
 *   { tipo: 'SYNC_ERROR', motivo }
 */
(function (root) {
  'use strict';

  var TAG = 'sync-hallazgos';
  var CACHE_SERVIDOR = 'agro-servidor-simulado';
  var LOCK = 'agro-sync';
  var enCursoLocal = false;
  var oyentes = [];

  function notificar(mensaje) {
    oyentes.forEach(function (fn) { try { fn(mensaje); } catch (e) { /* oyente defectuoso */ } });
    if (root.clients && root.clients.matchAll) {
      return root.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (lista) {
        lista.forEach(function (c) { c.postMessage(mensaje); });
      }).catch(function () {});
    }
    return Promise.resolve();
  }

  function enviarAlServidor(hallazgo, orden) {
    return new Promise(function (resolve, reject) {
      if (root.navigator && root.navigator.onLine === false) { reject(new Error('Sin conexión')); return; }
      var url = new URL('./api/reportes/' + encodeURIComponent(hallazgo.folioHallazgo), root.location.href).href;
      caches.open(CACHE_SERVIDOR).then(function (cache) {
        return cache.match(url).then(function (existente) {
          if (existente) { return existente.json(); } // idempotente: ya fue recibido
          return new Promise(function (ok) { setTimeout(ok, 300); }).then(function () {
            var recibo = { ok: true, folio: hallazgo.folioHallazgo, folioOrden: orden ? orden.folioOrden : null, recibidoEn: new Date().toISOString() };
            return cache.put(url, new Response(JSON.stringify(recibo), { headers: { 'Content-Type': 'application/json' } }))
              .then(function () { return recibo; });
          });
        });
      }).then(resolve).catch(reject);
    });
  }

  function enviarUno(hallazgo) {
    return root.AgroDB.obtenerOrdenPorHallazgo(hallazgo.folioHallazgo).then(function (orden) {
      return enviarAlServidor(hallazgo, orden);
    }).then(function (recibo) {
      if (!recibo || recibo.ok !== true || recibo.folio !== hallazgo.folioHallazgo) {
        throw new Error('Respuesta inválida del servidor');
      }
      // Solo ante respuesta válida pasa a 'sincronizado'.
      return root.AgroDB.actualizarEstadoHallazgo(hallazgo.folioHallazgo, 'sincronizado');
    });
  }

  function procesarCola() {
    return root.AgroDB.obtenerHallazgosPendientes().then(function (pendientes) {
      var resultado = { sincronizados: [], fallidos: [] };
      if (!pendientes.length) { return resultado; }
      return notificar({ tipo: 'SYNC_INICIADA', pendientes: pendientes.length }).then(function () {
        // Secuencial: conserva el orden y el estado de cada folio ante fallos.
        return pendientes.reduce(function (cadena, h) {
          return cadena.then(function () {
            return enviarUno(h).then(function () { resultado.sincronizados.push(h.folioHallazgo); })
              .catch(function (e) { resultado.fallidos.push({ folio: h.folioHallazgo, motivo: e.message }); });
          });
        }, Promise.resolve()).then(function () {
          return notificar({ tipo: 'SYNC_COMPLETADA', sincronizados: resultado.sincronizados, fallidos: resultado.fallidos });
        }).then(function () { return resultado; });
      });
    }).catch(function (e) {
      return notificar({ tipo: 'SYNC_ERROR', motivo: e.message }).then(function () { throw e; });
    });
  }

  /* Punto de entrada único; evita corridas simultáneas entre sync y online. */
  function sincronizarPendientes() {
    var locks = root.navigator && root.navigator.locks;
    if (locks && locks.request) {
      return locks.request(LOCK, { ifAvailable: true }, function (lock) {
        return lock ? procesarCola() : { omitido: true, sincronizados: [], fallidos: [] };
      });
    }
    if (enCursoLocal) { return Promise.resolve({ omitido: true, sincronizados: [], fallidos: [] }); }
    enCursoLocal = true;
    return procesarCola().then(function (r) { enCursoLocal = false; return r; },
      function (e) { enCursoLocal = false; throw e; });
  }

  /* Desde la página: registra Background Sync o, sin SyncManager, sincroniza ya si hay red. */
  function solicitar() {
    var nav = root.navigator;
    if (!nav || !nav.serviceWorker || !('SyncManager' in root)) {
      return nav && nav.onLine ? sincronizarPendientes() : Promise.resolve({ diferido: true });
    }
    return nav.serviceWorker.ready.then(function (reg) { return reg.sync.register(TAG); })
      .then(function () { return { registrado: true }; })
      .catch(function () { return nav.onLine ? sincronizarPendientes() : { diferido: true }; });
  }

  function alMensaje(fn) { oyentes.push(fn); }

  root.AgroSync = {
    TAG: TAG,
    enviarAlServidor: enviarAlServidor,
    sincronizarPendientes: sincronizarPendientes,
    solicitar: solicitar,
    alMensaje: alMensaje
  };
})(typeof self !== 'undefined' ? self : this);
