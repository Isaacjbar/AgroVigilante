/* AgroVigilante - business-rules.js (Alexis: motor de reglas agronómicas).
 * Funciones puras, sin DOM ni IndexedDB. Implementan RN-01 (validación de ubicación),
 * RN-02 (pertenencia al predio), RN-03 (evidencia), RN-05 (severidad / cuarentena) y
 * RN-06 (orden de tratamiento). La interfaz solo llama a estas funciones.
 *
 * procesarHallazgo(entrada) -> { ok, errores[], advertencias[], severidad, requiereCuarentena,
 *                                alertaRoja, validacionParcela, distanciaMetros, reporte, orden }
 * entrada = { parcela, plaga, idTecnico, porcentajeAfectacion, ubicacion, surcoCuadrante,
 *             fotos[], confirmaciones: { bajaPrecision, focoColindante }, hectareasATratar? }
 * hectareasATratar (opcional): área afectada elegida; si no se envía se usa superficieHectareas.
 */
(function (root) {
  'use strict';

  var UMBRAL_PRECISION_METROS = 25;
  var RADIO_TIERRA_M = 6371000;

  function aRadianes(g) { return g * Math.PI / 180; }

  /* Distancia haversine en metros entre dos puntos. */
  function distanciaMetros(lat1, lng1, lat2, lng2) {
    var dLat = aRadianes(lat2 - lat1);
    var dLng = aRadianes(lng2 - lng1);
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(aRadianes(lat1)) * Math.cos(aRadianes(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return RADIO_TIERRA_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  /* RN-02 */
  function validarPertenencia(coordenadas, parcela) {
    var d = distanciaMetros(coordenadas.lat, coordenadas.lng, parcela.latitudCentro, parcela.longitudCentro);
    var dentro = d <= parcela.radioMaxMetros;
    return {
      validacionParcela: dentro ? 'dentro_predio' : 'fuera_predio',
      distanciaMetros: Math.round(d),
      requiereConfirmacion: !dentro
    };
  }

  /* RN-05: 1-15 leve, 16-40 moderado, >40 critico; cuarentenaria siempre critico. */
  function clasificarSeveridad(porcentaje, plaga) {
    var cuarentena = !!(plaga && plaga.esCuarentenaria === true);
    var severidad;
    if (cuarentena || porcentaje > 40) { severidad = 'critico'; }
    else if (porcentaje > 15) { severidad = 'moderado'; }
    else { severidad = 'leve'; }
    return { severidad: severidad, requiereCuarentena: cuarentena, alertaRoja: cuarentena };
  }

  function redondear2(n) { return Math.round(n * 100) / 100; }

  /* RN-06: cantidad = hectáreas a tratar * dosisPorHectarea (no editable). */
  function calcularOrden(folioHallazgo, parcela, plaga, clasificacion, hectareasATratar) {
    var ha = parcela.superficieHectareas;
    if (typeof hectareasATratar === 'number' && hectareasATratar > 0 && hectareasATratar <= parcela.superficieHectareas) {
      ha = hectareasATratar;
    }
    return Object.freeze({
      folioOrden: 'ORD-' + folioHallazgo.replace(/^HAL-/, ''),
      folioHallazgoOrigen: folioHallazgo,
      hectareasATratar: ha,
      insumoSugerido: plaga.insumoRecomendado,
      cantidadTotalInsumo: redondear2(ha * plaga.dosisPorHectarea),
      requiereCuarentena: clasificacion.requiereCuarentena,
      estatusAplicacion: 'pendiente_aplicar'
    });
  }

  function generarFolio() {
    return 'HAL-' + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 0xfff).toString(36).toUpperCase();
  }

  function error(codigo, campo, mensaje) { return { codigo: codigo, campo: campo, mensaje: mensaje }; }

  function procesarHallazgo(entrada) {
    var errores = [];
    var advertencias = [];
    var parcela = entrada.parcela, plaga = entrada.plaga;
    var conf = entrada.confirmaciones || {};
    var ubic = entrada.ubicacion || null;
    var fotos = entrada.fotos || [];
    var pct = Number(entrada.porcentajeAfectacion);
    var banderas = [];

    if (!parcela) { errores.push(error('FALTA_PARCELA', 'parcela', 'Selecciona una parcela.')); }
    if (!plaga) { errores.push(error('FALTA_PLAGA', 'plaga', 'Selecciona el tipo de plaga.')); }
    if (!entrada.idTecnico) { errores.push(error('FALTA_TECNICO', 'tecnico', 'Selecciona al técnico.')); }
    if (!(pct >= 1 && pct <= 100)) {
      errores.push(error('PORCENTAJE_INVALIDO', 'porcentaje', 'El porcentaje de afectación debe estar entre 1 y 100.'));
    }
    if (parcela && entrada.hectareasATratar !== undefined && entrada.hectareasATratar !== null && entrada.hectareasATratar !== '') {
      var h = Number(entrada.hectareasATratar);
      if (!(h > 0 && h <= parcela.superficieHectareas)) {
        errores.push(error('HECTAREAS_INVALIDAS', 'hectareas', 'Las hectáreas a tratar deben ser mayores a 0 y no exceder ' + parcela.superficieHectareas + ' ha.'));
      }
    }

    /* RN-01: ubicación resuelta (GPS o plan B) */
    var coordenadas = null;
    if (ubic && ubic.estado !== 'fallo' && typeof ubic.lat === 'number') {
      coordenadas = { lat: ubic.lat, lng: ubic.lng, precisionMetros: ubic.precisionMetros };
      if (ubic.precisionMetros > UMBRAL_PRECISION_METROS) {
        if (conf.bajaPrecision) { banderas.push('baja_precision_gps'); }
        else {
          errores.push(error('CONFIRMAR_BAJA_PRECISION', 'ubicacion',
            'La precisión del GPS es de ' + Math.round(ubic.precisionMetros) + ' m (más de 25 m). Espera a que se estabilice o confirma la lectura.'));
        }
      }
    } else if (!entrada.surcoCuadrante || !String(entrada.surcoCuadrante).trim()) {
      errores.push(error('FALTA_UBICACION', 'ubicacion',
        ubic && ubic.estado === 'fallo'
          ? 'El GPS falló. Captura el número de surco o cuadrante (plan B).'
          : 'Obtén la ubicación del foco o captura el surco/cuadrante.'));
    }

    /* RN-02 */
    var validacion = 'sin_validar';
    var distancia = null;
    if (coordenadas && parcela) {
      var p = validarPertenencia(coordenadas, parcela);
      validacion = p.validacionParcela;
      distancia = p.distanciaMetros;
      if (p.requiereConfirmacion) {
        if (conf.focoColindante) { banderas.push('foco_colindante_confirmado'); }
        else {
          errores.push(error('CONFIRMAR_FOCO_COLINDANTE', 'ubicacion',
            'El foco está a ' + distancia + ' m del centro, fuera del radio de ' + parcela.radioMaxMetros + ' m. Confirma si es un foco colindante.'));
        }
      }
    }

    /* RN-03 */
    if (fotos.length < 1) { errores.push(error('FALTA_FOTO', 'fotos', 'Captura al menos una fotografía en vivo.')); }
    if (fotos.length > 2) { errores.push(error('DEMASIADAS_FOTOS', 'fotos', 'Máximo dos fotografías.')); }

    /* RN-05 */
    var clasif = (plaga && pct >= 1 && pct <= 100) ? clasificarSeveridad(pct, plaga) : { severidad: null, requiereCuarentena: false, alertaRoja: false };
    if (clasif.alertaRoja) { advertencias.push('Plaga cuarentenaria: severidad crítica y alerta roja.'); }

    var resultado = {
      ok: errores.length === 0, errores: errores, advertencias: advertencias,
      severidad: clasif.severidad, requiereCuarentena: clasif.requiereCuarentena, alertaRoja: clasif.alertaRoja,
      validacionParcela: validacion, distanciaMetros: distancia, reporte: null, orden: null
    };
    if (!resultado.ok) { return resultado; }

    var folio = generarFolio();
    resultado.reporte = {
      folioHallazgo: folio,
      idParcela: parcela.idParcela,
      idTecnico: entrada.idTecnico,
      codigoPlaga: plaga.codigoPlaga,
      cultivo: parcela.tipoCultivo,
      timestampCaptura: new Date().toISOString(),
      coordenadasFoco: coordenadas,
      surcoCuadrante: entrada.surcoCuadrante ? String(entrada.surcoCuadrante).trim() : null,
      validacionParcela: validacion,
      porcentajeAfectacion: pct,
      severidad: clasif.severidad,
      requiereCuarentena: clasif.requiereCuarentena,
      banderas: banderas,
      fotos: fotos.map(function (f) { return Object.assign({}, f); }),
      estadoSync: 'pendiente'
    };
    if (clasif.severidad === 'moderado' || clasif.severidad === 'critico') {
      resultado.orden = calcularOrden(folio, parcela, plaga, clasif,
        entrada.hectareasATratar === '' ? undefined : (entrada.hectareasATratar === undefined || entrada.hectareasATratar === null ? undefined : Number(entrada.hectareasATratar)));
    }
    return resultado;
  }

  var API = {
    UMBRAL_PRECISION_METROS: UMBRAL_PRECISION_METROS,
    distanciaMetros: distanciaMetros,
    validarPertenencia: validarPertenencia,
    clasificarSeveridad: clasificarSeveridad,
    calcularOrden: calcularOrden,
    procesarHallazgo: procesarHallazgo
  };
  root.AgroRules = API;
  if (typeof module !== 'undefined' && module.exports) { module.exports = API; }
})(typeof self !== 'undefined' ? self : this);
