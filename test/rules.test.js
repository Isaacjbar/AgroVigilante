/* Pruebas de las reglas de negocio: node test/rules.test.js */
var assert = require('assert');
var R = require('../business-rules.js');
var parcelas = require('../data/parcelas.json');
var plagas = require('../data/plagas.json');
var par = parcelas[0];
var barr = plagas.filter(function (p) { return p.codigoPlaga === 'PL-BARR'; })[0];
var roya = plagas.filter(function (p) { return p.codigoPlaga === 'PL-ROYA'; })[0];
var foto = { tipo: 'detalle', dataUrl: 'data:image/jpeg;base64,AAAA', ancho: 800, alto: 600, bytes: 3 };
var ubi = { estado: 'ok', lat: par.latitudCentro, lng: par.longitudCentro, precisionMetros: 8 };

function caso(extra) {
  return Object.assign({ parcela: par, plaga: barr, idTecnico: 'TEC-01', porcentajeAfectacion: 10,
    ubicacion: ubi, fotos: [foto], confirmaciones: {} }, extra || {});
}
function codigos(r) { return r.errores.map(function (e) { return e.codigo; }); }

// RN-05 severidad (límites)
assert.strictEqual(R.clasificarSeveridad(1, barr).severidad, 'leve');
assert.strictEqual(R.clasificarSeveridad(15, barr).severidad, 'leve');
assert.strictEqual(R.clasificarSeveridad(16, barr).severidad, 'moderado');
assert.strictEqual(R.clasificarSeveridad(40, barr).severidad, 'moderado');
assert.strictEqual(R.clasificarSeveridad(41, barr).severidad, 'critico');
var q = R.clasificarSeveridad(2, roya);
assert.deepStrictEqual([q.severidad, q.requiereCuarentena, q.alertaRoja], ['critico', true, true]);

// RN-06 orden
var leve = R.procesarHallazgo(caso());
assert.ok(leve.ok && leve.orden === null, 'leve no genera orden');
var mod = R.procesarHallazgo(caso({ porcentajeAfectacion: 30 }));
assert.strictEqual(mod.orden.cantidadTotalInsumo, par.superficieHectareas * barr.dosisPorHectarea);
assert.strictEqual(mod.orden.estatusAplicacion, 'pendiente_aplicar');
assert.ok(Object.isFrozen(mod.orden), 'orden inmutable');
var parcial = R.procesarHallazgo(caso({ porcentajeAfectacion: 30, hectareasATratar: 2 }));
assert.strictEqual(parcial.orden.cantidadTotalInsumo, 2 * barr.dosisPorHectarea);
assert.ok(codigos(R.procesarHallazgo(caso({ porcentajeAfectacion: 30, hectareasATratar: 99 }))).indexOf('HECTAREAS_INVALIDAS') !== -1);
var cuar = R.procesarHallazgo(caso({ plaga: roya, porcentajeAfectacion: 2 }));
assert.ok(cuar.ok && cuar.severidad === 'critico' && cuar.orden.requiereCuarentena && cuar.reporte.requiereCuarentena);

// RN-01 precisión y plan B
var baja = Object.assign({}, ubi, { estado: 'baja_precision', precisionMetros: 40 });
assert.deepStrictEqual(codigos(R.procesarHallazgo(caso({ ubicacion: baja }))), ['CONFIRMAR_BAJA_PRECISION']);
var okBaja = R.procesarHallazgo(caso({ ubicacion: baja, confirmaciones: { bajaPrecision: true } }));
assert.ok(okBaja.ok && okBaja.reporte.banderas.indexOf('baja_precision_gps') !== -1);
assert.deepStrictEqual(codigos(R.procesarHallazgo(caso({ ubicacion: { estado: 'fallo', requierePlanB: true } }))), ['FALTA_UBICACION']);
var planB = R.procesarHallazgo(caso({ ubicacion: { estado: 'fallo' }, surcoCuadrante: 'Surco 14' }));
assert.ok(planB.ok && planB.reporte.coordenadasFoco === null && planB.reporte.surcoCuadrante === 'Surco 14');

// RN-02 pertenencia
var lejos = Object.assign({}, ubi, { lat: par.latitudCentro + 0.02 });
assert.deepStrictEqual(codigos(R.procesarHallazgo(caso({ ubicacion: lejos }))), ['CONFIRMAR_FOCO_COLINDANTE']);
var colind = R.procesarHallazgo(caso({ ubicacion: lejos, confirmaciones: { focoColindante: true } }));
assert.ok(colind.ok && colind.reporte.validacionParcela === 'fuera_predio');
assert.strictEqual(R.procesarHallazgo(caso()).reporte.validacionParcela, 'dentro_predio');

// RN-03 fotos y validaciones
assert.deepStrictEqual(codigos(R.procesarHallazgo(caso({ fotos: [] }))), ['FALTA_FOTO']);
assert.deepStrictEqual(codigos(R.procesarHallazgo(caso({ fotos: [foto, foto, foto] }))), ['DEMASIADAS_FOTOS']);
assert.ok(codigos(R.procesarHallazgo(caso({ porcentajeAfectacion: 0 }))).indexOf('PORCENTAJE_INVALIDO') !== -1);
assert.ok(codigos(R.procesarHallazgo(caso({ porcentajeAfectacion: 101 }))).indexOf('PORCENTAJE_INVALIDO') !== -1);
console.log('reglas: todas las pruebas pasaron');
