/* AgroVigilante - camera-helper.js
 * Cámara en vivo con compresión (RN-03 y RN-04). La interfaz muestra primero el pre-permiso
 * y llama a iniciar() solo tras una acción explícita. No hay selector de archivos del carrete.
 *
 * Contrato:
 *   iniciar(videoEl)      -> Promise<void>   abre getUserMedia y reproduce en <video>
 *   capturar(tipo)        -> Promise<foto>   tipo: 'detalle' | 'panoramica'
 *   detener()             -> void            track.stop() a todos los tracks
 *   foto = { tipo, dataUrl (JPEG calidad 0.7), ancho, alto, bytes, timestamp }
 */
(function (root) {
  'use strict';

  var ANCHO_MAX = 800;
  var CALIDAD_JPEG = 0.7;
  var MAX_FOTOS = 2;
  var flujo = null;
  var video = null;
  var canvasOculto = null;

  function mensajeDeError(error) {
    var nombre = error && error.name;
    if (nombre === 'NotAllowedError' || nombre === 'SecurityError') { return 'Permiso de cámara denegado. Actívalo en los ajustes del navegador para tomar la evidencia.'; }
    if (nombre === 'NotFoundError' || nombre === 'OverconstrainedError') { return 'No se encontró una cámara disponible en este dispositivo.'; }
    if (nombre === 'NotReadableError') { return 'La cámara está siendo usada por otra aplicación.'; }
    return 'No se pudo abrir la cámara: ' + ((error && error.message) || 'error desconocido');
  }

  function detener() {
    if (flujo) {
      flujo.getTracks().forEach(function (track) { track.stop(); });
      flujo = null;
    }
    if (video) {
      video.pause();
      video.srcObject = null;
      video = null;
    }
  }

  function iniciar(videoEl) {
    detener();
    return new Promise(function (resolve, reject) {
      if (!root.navigator || !root.navigator.mediaDevices || !root.navigator.mediaDevices.getUserMedia) {
        reject(new Error('Este navegador no soporta cámara (se requiere HTTPS).'));
        return;
      }
      root.navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        .then(function (stream) {
          flujo = stream;
          video = videoEl;
          // Atributos requeridos por iOS/Safari.
          video.setAttribute('autoplay', '');
          video.setAttribute('playsinline', '');
          video.setAttribute('muted', '');
          video.muted = true;
          video.srcObject = stream;
          return video.play();
        })
        .then(function () { resolve(); })
        .catch(function (error) { detener(); reject(new Error(mensajeDeError(error))); });
    });
  }

  /* Redimensiona a máx. 800 px de ancho en un canvas oculto y convierte a JPEG 0.7. */
  function comprimir(fuente, anchoOrigen, altoOrigen) {
    var ancho = Math.min(ANCHO_MAX, anchoOrigen);
    var alto = Math.round(altoOrigen * (ancho / anchoOrigen));
    if (!canvasOculto) { canvasOculto = document.createElement('canvas'); }
    canvasOculto.width = ancho;
    canvasOculto.height = alto;
    canvasOculto.getContext('2d').drawImage(fuente, 0, 0, ancho, alto);
    var dataUrl = canvasOculto.toDataURL('image/jpeg', CALIDAD_JPEG);
    return { dataUrl: dataUrl, ancho: ancho, alto: alto, bytes: Math.round((dataUrl.length - 23) * 0.75) };
  }

  function capturar(tipo) {
    return new Promise(function (resolve, reject) {
      if (!video || !flujo || !video.videoWidth) {
        reject(new Error('La cámara no está lista. Espera a ver la imagen e inténtalo de nuevo.'));
        return;
      }
      var resultado = comprimir(video, video.videoWidth, video.videoHeight);
      resolve({
        tipo: tipo || 'detalle', dataUrl: resultado.dataUrl, ancho: resultado.ancho,
        alto: resultado.alto, bytes: resultado.bytes, timestamp: Date.now()
      });
    });
  }

  root.AgroCam = {
    ANCHO_MAX: ANCHO_MAX, CALIDAD_JPEG: CALIDAD_JPEG, MAX_FOTOS: MAX_FOTOS,
    iniciar: iniciar, capturar: capturar, detener: detener, estaActiva: function () { return !!flujo; }
  };
})(typeof self !== 'undefined' ? self : this);
