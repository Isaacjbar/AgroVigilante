/* AgroVigilante - db-helper.js (Oscar: persistencia local).
 * Wrapper de IndexedDB con promesas explícitas (sin async/await y sin librerías).
 * Funciona en la página y en el service worker (importScripts).
 *
 * Stores:
 *  - parcelas_productores  (keyPath idParcela)
 *  - catalogo_plagas       (keyPath codigoPlaga)
 *  - outbox_hallazgos      (keyPath folioHallazgo; índices idParcela, estadoSync, timestampCaptura)
 *  - bitacora_tratamientos (keyPath folioOrden; índices folioHallazgoOrigen, estatusAplicacion)
 *
 * RN-07: un hallazgo 'sincronizado' no se puede modificar. La única escritura permitida sobre
 * él es marcarlo como sincronizado (una vez) y la única escritura sobre la orden es
 * actualizarEstatusAplicacion().
 */
(function (root) {
  'use strict';

  var DB_NOMBRE = 'agrovigilante';
  var DB_VERSION = 1;
  var STORES = {
    parcelas: 'parcelas_productores',
    plagas: 'catalogo_plagas',
    outbox: 'outbox_hallazgos',
    ordenes: 'bitacora_tratamientos'
  };
  var ESTADOS_SYNC = ['pendiente', 'sincronizado'];
  var ESTATUS_APLICACION = ['pendiente_aplicar', 'en_aplicacion', 'aplicada'];
  var dbPromesa = null;

  function crearError(codigo, mensaje, causa) {
    var e = new Error(mensaje);
    e.codigo = codigo;
    if (causa) { e.causa = causa; }
    return e;
  }

  function traducirError(error, contexto) {
    var nombre = error && error.name;
    if (nombre === 'QuotaExceededError') {
      return crearError('CUOTA_EXCEDIDA', 'No hay espacio en el dispositivo para guardar ' + contexto + '.', error);
    }
    if (nombre === 'ConstraintError') {
      return crearError('DUPLICADO', 'Ya existe un registro con el mismo folio (' + contexto + ').', error);
    }
    return crearError('DB_ERROR', 'Error de IndexedDB en ' + contexto + ': ' + (error && (error.message || nombre) || 'desconocido'), error);
  }

  function abrir() {
    if (dbPromesa) { return dbPromesa; }
    dbPromesa = new Promise(function (resolve, reject) {
      if (!root.indexedDB) { reject(crearError('SIN_INDEXEDDB', 'Este navegador no soporta IndexedDB.')); return; }
      var req = root.indexedDB.open(DB_NOMBRE, DB_VERSION);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains(STORES.parcelas)) {
          db.createObjectStore(STORES.parcelas, { keyPath: 'idParcela' });
        }
        if (!db.objectStoreNames.contains(STORES.plagas)) {
          db.createObjectStore(STORES.plagas, { keyPath: 'codigoPlaga' });
        }
        if (!db.objectStoreNames.contains(STORES.outbox)) {
          var outbox = db.createObjectStore(STORES.outbox, { keyPath: 'folioHallazgo' });
          outbox.createIndex('idParcela', 'idParcela', { unique: false });
          outbox.createIndex('estadoSync', 'estadoSync', { unique: false });
          outbox.createIndex('timestampCaptura', 'timestampCaptura', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.ordenes)) {
          var ordenes = db.createObjectStore(STORES.ordenes, { keyPath: 'folioOrden' });
          ordenes.createIndex('folioHallazgoOrigen', 'folioHallazgoOrigen', { unique: true });
          ordenes.createIndex('estatusAplicacion', 'estatusAplicacion', { unique: false });
        }
      };
      req.onsuccess = function () {
        var db = req.result;
        db.onversionchange = function () { db.close(); dbPromesa = null; };
        resolve(db);
      };
      req.onerror = function () { dbPromesa = null; reject(traducirError(req.error, 'la apertura de la base')); };
      req.onblocked = function () { reject(crearError('DB_BLOQUEADA', 'Cierra otras pestañas de AgroVigilante para actualizar la base.')); };
    });
    return dbPromesa;
  }

  /* Ejecuta fn(stores) dentro de una transacción y resuelve con su resultado al completar. */
  function transaccion(nombres, modo, contexto, fn) {
    return abrir().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx, resultado;
        try { tx = db.transaction(nombres, modo); } catch (e) { reject(traducirError(e, contexto)); return; }
        var mapa = {};
        nombres.forEach(function (n) { mapa[n] = tx.objectStore(n); });
        tx.oncomplete = function () { resolve(resultado); };
        tx.onerror = function (e) { reject(traducirError((e && e.target && e.target.error) || tx.error, contexto)); };
        tx.onabort = function () { reject(traducirError(tx.error || { name: 'AbortError', message: 'transacción cancelada' }, contexto)); };
        try {
          fn(mapa, function (valor) { resultado = valor; }, function (error) {
            reject(error);
            try { tx.abort(); } catch (e) { /* ya cerrada */ }
          });
        } catch (e) { reject(traducirError(e, contexto)); try { tx.abort(); } catch (e2) { /* nada */ } }
      });
    });
  }

  function pedir(req, alExito) {
    req.onsuccess = function () { alExito(req.result); };
  }

  /* ---------- Catálogos ---------- */

  function guardarLista(store, lista, contexto) {
    return transaccion([store], 'readwrite', contexto, function (s) {
      lista.forEach(function (item) { s[store].put(item); });
    }).then(function () { return lista.length; });
  }
  function leerTodos(store, contexto) {
    return transaccion([store], 'readonly', contexto, function (s, fijar) { pedir(s[store].getAll(), fijar); })
      .then(function (r) { return r || []; });
  }
  function leerUno(store, clave, contexto) {
    return transaccion([store], 'readonly', contexto, function (s, fijar) { pedir(s[store].get(clave), fijar); })
      .then(function (r) { return r || null; });
  }

  function guardarParcelas(lista) { return guardarLista(STORES.parcelas, lista, 'parcelas'); }
  function guardarPlagas(lista) { return guardarLista(STORES.plagas, lista, 'catálogo de plagas'); }
  function obtenerParcelas() { return leerTodos(STORES.parcelas, 'parcelas'); }
  function obtenerPlagas() { return leerTodos(STORES.plagas, 'plagas'); }
  function obtenerParcela(id) { return leerUno(STORES.parcelas, id, 'parcela'); }
  function obtenerPlaga(codigo) { return leerUno(STORES.plagas, codigo, 'plaga'); }

  /* ---------- Outbox de hallazgos y bitácora de tratamientos ---------- */

  /* Guarda reporte y orden en UNA transacción: nunca queda uno sin el otro. */
  function guardarReporteConOrden(hallazgo, orden) {
    if (!hallazgo || !hallazgo.folioHallazgo) {
      return Promise.reject(crearError('DATOS_INVALIDOS', 'El hallazgo necesita folioHallazgo.'));
    }
    if (hallazgo.estadoSync !== 'pendiente') {
      return Promise.reject(crearError('DATOS_INVALIDOS', 'Un hallazgo nuevo debe guardarse como pendiente.'));
    }
    if (orden && orden.folioHallazgoOrigen !== hallazgo.folioHallazgo) {
      return Promise.reject(crearError('DATOS_INVALIDOS', 'La orden no corresponde al hallazgo.'));
    }
    var stores = orden ? [STORES.outbox, STORES.ordenes] : [STORES.outbox];
    return transaccion(stores, 'readwrite', hallazgo.folioHallazgo, function (s) {
      s[STORES.outbox].add(hallazgo);
      if (orden) { s[STORES.ordenes].add(orden); }
    }).then(function () { return { folioHallazgo: hallazgo.folioHallazgo, folioOrden: orden ? orden.folioOrden : null }; });
  }

  function guardarHallazgo(hallazgo) { return guardarReporteConOrden(hallazgo, null); }

  function obtenerHallazgos() { return leerTodos(STORES.outbox, 'hallazgos'); }
  function obtenerHallazgo(folio) { return leerUno(STORES.outbox, folio, 'hallazgo'); }
  function obtenerHallazgosPendientes() {
    return transaccion([STORES.outbox], 'readonly', 'pendientes', function (s, fijar) {
      pedir(s[STORES.outbox].index('estadoSync').getAll('pendiente'), fijar);
    }).then(function (r) { return r || []; });
  }

  /* Edición de un hallazgo todavía pendiente. Rechaza si ya fue sincronizado (RN-07). */
  function editarHallazgo(folio, cambios) {
    var prohibidos = ['folioHallazgo', 'estadoSync', 'sincronizadoEn'];
    var invalido = Object.keys(cambios || {}).filter(function (k) { return prohibidos.indexOf(k) !== -1; });
    if (invalido.length) {
      return Promise.reject(crearError('DATOS_INVALIDOS', 'No se pueden editar los campos: ' + invalido.join(', ')));
    }
    return transaccion([STORES.outbox], 'readwrite', folio, function (s, fijar, fallar) {
      pedir(s[STORES.outbox].get(folio), function (actual) {
        if (!actual) { fallar(crearError('NO_ENCONTRADO', 'No existe el hallazgo ' + folio)); return; }
        if (actual.estadoSync === 'sincronizado') {
          fallar(crearError('INMUTABLE', 'RN-07: el hallazgo ' + folio + ' ya está sincronizado y no se puede editar.'));
          return;
        }
        var nuevo = Object.assign({}, actual, cambios);
        s[STORES.outbox].put(nuevo);
        fijar(nuevo);
      });
    });
  }

  /* Único cambio permitido de estado: pendiente -> sincronizado. Los datos originales no se tocan. */
  function actualizarEstadoHallazgo(folio, estado) {
    if (ESTADOS_SYNC.indexOf(estado) === -1) {
      return Promise.reject(crearError('DATOS_INVALIDOS', 'Estado no permitido: ' + estado));
    }
    return transaccion([STORES.outbox], 'readwrite', folio, function (s, fijar, fallar) {
      pedir(s[STORES.outbox].get(folio), function (actual) {
        if (!actual) { fallar(crearError('NO_ENCONTRADO', 'No existe el hallazgo ' + folio)); return; }
        if (actual.estadoSync === estado) { fijar(actual); return; }
        if (actual.estadoSync === 'sincronizado') {
          fallar(crearError('INMUTABLE', 'RN-07: un hallazgo sincronizado no regresa a pendiente.'));
          return;
        }
        var nuevo = Object.assign({}, actual, { estadoSync: estado, sincronizadoEn: new Date().toISOString() });
        s[STORES.outbox].put(nuevo);
        fijar(nuevo);
      });
    });
  }

  function obtenerOrdenes() { return leerTodos(STORES.ordenes, 'órdenes'); }
  function obtenerOrden(folioOrden) { return leerUno(STORES.ordenes, folioOrden, 'orden'); }
  function obtenerOrdenPorHallazgo(folioHallazgo) {
    return transaccion([STORES.ordenes], 'readonly', 'orden por hallazgo', function (s, fijar) {
      pedir(s[STORES.ordenes].index('folioHallazgoOrigen').get(folioHallazgo), fijar);
    }).then(function (r) { return r || null; });
  }

  /* Solo cambia estatusAplicacion; cantidad y hectáreas calculadas no se pueden alterar. */
  function actualizarEstatusAplicacion(folioOrden, estatus) {
    if (ESTATUS_APLICACION.indexOf(estatus) === -1) {
      return Promise.reject(crearError('DATOS_INVALIDOS', 'Estatus no permitido: ' + estatus));
    }
    return transaccion([STORES.ordenes], 'readwrite', folioOrden, function (s, fijar, fallar) {
      pedir(s[STORES.ordenes].get(folioOrden), function (actual) {
        if (!actual) { fallar(crearError('NO_ENCONTRADO', 'No existe la orden ' + folioOrden)); return; }
        var nueva = Object.assign({}, actual, { estatusAplicacion: estatus });
        s[STORES.ordenes].put(nueva);
        fijar(nueva);
      });
    });
  }

  function generarFolio(prefijo) {
    var aleatorio = Math.floor(Math.random() * 0xffff).toString(36).toUpperCase();
    return prefijo + '-' + Date.now().toString(36).toUpperCase() + aleatorio;
  }

  root.AgroDB = {
    STORES: STORES,
    ESTATUS_APLICACION: ESTATUS_APLICACION,
    abrir: abrir,
    guardarParcelas: guardarParcelas, guardarPlagas: guardarPlagas,
    obtenerParcelas: obtenerParcelas, obtenerPlagas: obtenerPlagas,
    obtenerParcela: obtenerParcela, obtenerPlaga: obtenerPlaga,
    guardarHallazgo: guardarHallazgo, guardarReporteConOrden: guardarReporteConOrden,
    obtenerHallazgos: obtenerHallazgos, obtenerHallazgo: obtenerHallazgo,
    obtenerHallazgosPendientes: obtenerHallazgosPendientes,
    editarHallazgo: editarHallazgo, actualizarEstadoHallazgo: actualizarEstadoHallazgo,
    obtenerOrdenes: obtenerOrdenes, obtenerOrden: obtenerOrden,
    obtenerOrdenPorHallazgo: obtenerOrdenPorHallazgo,
    actualizarEstatusAplicacion: actualizarEstatusAplicacion,
    generarFolio: generarFolio
  };
})(typeof self !== 'undefined' ? self : this);
