/* AgroVigilante - geo-helper.js
 * Geolocalización con consentimiento previo (RN-01). Nunca se invoca al cargar la app:
 * la interfaz muestra primero la tarjeta de pre-permiso y llama a obtenerUbicacion()
 * solo tras una acción explícita del técnico.
 *
 * Contrato: obtenerUbicacion() SIEMPRE resuelve con un objeto:
 *   { estado: 'ok' | 'baja_precision' | 'fallo',
 *     lat, lng, precisionMetros, timestamp,      // si estado != 'fallo'
 *     requierePlanB: true, motivo }              // si estado == 'fallo'
 * 'baja_precision' (accuracy > 25 m) exige confirmación explícita; si se confirma se guarda
 * la bandera baja_precision_gps. Con 'fallo' la interfaz pide surco/cuadrante: no se inventan coordenadas.
 */
(function (root) {
  'use strict';

  var UMBRAL_PRECISION_METROS = 25;
  var OPCIONES = { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 };

  function motivoDeError(error) {
    if (!error) { return 'No se pudo obtener la ubicación.'; }
    if (error.code === 1) { return 'Permiso de ubicación denegado. Puedes registrar el surco o cuadrante manualmente.'; }
    if (error.code === 2) { return 'No hay señal de GPS disponible en este momento.'; }
    if (error.code === 3) { return 'El GPS tardó demasiado en responder.'; }
    return error.message || 'No se pudo obtener la ubicación.';
  }

  function obtenerUbicacion() {
    return new Promise(function (resolve) {
      if (!root.navigator || !root.navigator.geolocation) {
        resolve({ estado: 'fallo', requierePlanB: true, motivo: 'Este dispositivo no soporta geolocalización.' });
        return;
      }
      root.navigator.geolocation.getCurrentPosition(function (pos) {
        var precision = pos.coords.accuracy;
        resolve({
          estado: precision > UMBRAL_PRECISION_METROS ? 'baja_precision' : 'ok',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          precisionMetros: precision,
          timestamp: pos.timestamp || Date.now()
        });
      }, function (error) {
        resolve({ estado: 'fallo', requierePlanB: true, motivo: motivoDeError(error) });
      }, OPCIONES);
    });
  }

  root.AgroGeo = {
    UMBRAL_PRECISION_METROS: UMBRAL_PRECISION_METROS,
    obtenerUbicacion: obtenerUbicacion
  };
})(typeof self !== 'undefined' ? self : this);
