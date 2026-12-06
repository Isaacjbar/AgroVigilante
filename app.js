/* AgroVigilante - app.js (Isaac: arranque, instalación y conectividad).
 * Registra el service worker, expone el estado de red/instalación a la interfaz y carga los
 * catálogos en IndexedDB. No pide ubicación ni cámara al iniciar.
 *
 * Contrato con la interfaz (Christian):
 *   app.estado = { online, instalada, puedeInstalar, esIOS }
 *   app.tecnicos = [...]  ;  app.instalar() -> dispara el aviso nativo de instalación
 *   Eventos en window: 'agro:estado' y 'agro:sync' (detail = mensaje de sync-helper.js)
 */
(function (root) {
  'use strict';

  var nav = root.navigator;
  var promptDiferido = null;

  function esStandalone() {
    return (root.matchMedia && root.matchMedia('(display-mode: standalone)').matches) || nav.standalone === true;
  }

  var app = {
    estado: {
      online: nav.onLine,
      instalada: esStandalone(),
      puedeInstalar: false,
      esIOS: /iphone|ipad|ipod/i.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
    },
    tecnicos: [],
    instalar: function () {
      if (!promptDiferido) { return Promise.resolve(null); }
      promptDiferido.prompt();
      return promptDiferido.userChoice.then(function (r) {
        promptDiferido = null;
        app.estado.puedeInstalar = false;
        emitir('agro:estado');
        return r;
      });
    }
  };

  function emitir(nombre, detalle) {
    root.dispatchEvent(new root.CustomEvent(nombre, { detail: detalle }));
  }

  /* Instalación: Android/Chrome ofrece aviso directo; iOS recibe instrucciones manuales. */
  root.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    promptDiferido = e;
    app.estado.puedeInstalar = true;
    emitir('agro:estado');
  });
  root.addEventListener('appinstalled', function () {
    app.estado.instalada = true; app.estado.puedeInstalar = false; promptDiferido = null;
    emitir('agro:estado');
  });

  /* Conectividad. 'online' es además el respaldo de sincronización en Safari/iOS (sin SyncManager);
     el lock de sync-helper evita envíos duplicados si coincide con el evento 'sync'. */
  root.addEventListener('offline', function () { app.estado.online = false; emitir('agro:estado'); });
  root.addEventListener('online', function () {
    app.estado.online = true;
    emitir('agro:estado');
    root.AgroSync.sincronizarPendientes().catch(function () { /* quedan pendientes */ });
  });

  function registrarServiceWorker() {
    if (!('serviceWorker' in nav)) { return Promise.resolve(null); }
    nav.serviceWorker.addEventListener('message', function (e) { emitir('agro:sync', e.data); });
    return nav.serviceWorker.register('./sw.js').catch(function (e) {
      console.warn('No se pudo registrar el service worker:', e);
      return null;
    });
  }
  root.AgroSync.alMensaje(function (m) { emitir('agro:sync', m); });

  function pedirJson(ruta) {
    return root.fetch(ruta).then(function (r) { if (!r.ok) { throw new Error(ruta + ' ' + r.status); } return r.json(); });
  }

  /* Catálogos: se leen por la caché del SW (TTL 24 h) y se persisten en IndexedDB para uso offline. */
  function cargarCatalogos() {
    return Promise.all([
      pedirJson('./data/parcelas.json').then(root.AgroDB.guardarParcelas).catch(function () {}),
      pedirJson('./data/plagas.json').then(root.AgroDB.guardarPlagas).catch(function () {}),
      pedirJson('./data/tecnicos.json').then(function (t) { app.tecnicos = t; }).catch(function () {})
    ]);
  }

  function arrancar() {
    registrarServiceWorker()
      .then(cargarCatalogos)
      .then(function () {
        root.AgroUI.iniciar(root.document.getElementById('app'), app);
        if (app.estado.online) { root.AgroSync.sincronizarPendientes().catch(function () {}); }
      })
      .catch(function (e) {
        root.document.getElementById('app').textContent = 'No se pudo iniciar AgroVigilante: ' + e.message;
      });
  }

  root.AgroApp = app;
  if (root.document.readyState === 'loading') { root.document.addEventListener('DOMContentLoaded', arrancar); } else { arrancar(); }
})(window);
