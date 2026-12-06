/* AgroVigilante - dashboard.js (Alexis: tablero regional).
 * cargarResumen() combina lo local (IndexedDB) con el boletín regional y los reportes
 * consolidados (Network First en el service worker). Esos dos archivos son SIMULADOS
 * (archivos estáticos): el resumen indica su fuente para no confundirlos con datos reales.
 */
(function (root) {
  'use strict';

  function leerJson(ruta) {
    return fetch(ruta).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }

  function resumenLocal(hallazgos, ordenes) {
    var porCultivo = {};
    var porSeveridad = { leve: 0, moderado: 0, critico: 0 };
    hallazgos.forEach(function (h) {
      var c = h.cultivo || 'sin_cultivo';
      if (!porCultivo[c]) { porCultivo[c] = { activas: 0, criticas: 0, cuarentenarias: 0 }; }
      porCultivo[c].activas += 1;
      if (h.severidad === 'critico') { porCultivo[c].criticas += 1; }
      if (h.requiereCuarentena) { porCultivo[c].cuarentenarias += 1; }
      porSeveridad[h.severidad] = (porSeveridad[h.severidad] || 0) + 1;
    });
    return {
      porCultivo: porCultivo,
      porSeveridad: porSeveridad,
      pendientes: hallazgos.filter(function (h) { return h.estadoSync === 'pendiente'; }).length,
      sincronizados: hallazgos.filter(function (h) { return h.estadoSync === 'sincronizado'; }).length,
      ordenesPorAplicar: ordenes.filter(function (o) { return o.estatusAplicacion === 'pendiente_aplicar'; }).length
    };
  }

  function cargarResumen() {
    return Promise.all([
      root.AgroDB.obtenerHallazgos(), root.AgroDB.obtenerOrdenes(),
      leerJson('./data/boletin-regional.json'), leerJson('./data/reportes-consolidados.json')
    ]).then(function (r) {
      return {
        local: resumenLocal(r[0], r[1]),
        regional: r[2],
        consolidados: r[3],
        regionalDisponible: !!r[2]
      };
    });
  }

  root.AgroDash = { cargarResumen: cargarResumen, resumenLocal: resumenLocal };
})(typeof self !== 'undefined' ? self : this);
