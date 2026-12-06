/* AgroVigilante - ui.js (Christian: interfaz y flujo de captura).
 * Solo presenta y orquesta: NO calcula severidad ni dosis (AgroRules), NO toca IndexedDB
 * directamente (AgroDB) y NO implementa GPS/cámara/compresión (AgroGeo, AgroCam).
 *
 * Contrato con app.js: AgroUI.iniciar(raiz, app) donde app = { estado, tecnicos, instalar() }.
 * Eventos de ventana: 'agro:estado' (conectividad/instalación) y 'agro:sync' (mensajes de sincronización).
 */
(function (root) {
  'use strict';

  var doc = root.document;
  var app = null;
  var raiz = null;
  var vistaActual = 'inicio';
  var contenedor = null;
  var barraRed = null;
  var botonInstalar = null;
  var VISTAS = [
    { id: 'inicio', icono: '🏠', texto: 'Inicio' },
    { id: 'parcelas', icono: '🌾', texto: 'Parcelas' },
    { id: 'guia', icono: '🐛', texto: 'Plagas' },
    { id: 'nuevo', icono: '➕', texto: 'Hallazgo' },
    { id: 'pendientes', icono: '📋', texto: 'Reportes' },
    { id: 'tablero', icono: '📊', texto: 'Tablero' }
  ];
  var ROTULO_SEVERIDAD = { leve: '✔ LEVE', moderado: '▲ MODERADA', critico: '⛔ CRÍTICA' };

  /* ---------- Utilidades DOM (siempre textContent: nada de innerHTML con datos) ---------- */

  function h(etiqueta, atributos) {
    var el = doc.createElement(etiqueta);
    var attrs = atributos || {};
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === false || v === null || v === undefined) { return; }
      if (k === 'texto') { el.textContent = v; }
      else if (k.indexOf('on') === 0) { el.addEventListener(k.slice(2), v); }
      else if (k === 'class') { el.className = v; }
      else if (k === 'value') { el.value = v; }
      else { el.setAttribute(k, v === true ? '' : v); }
    });
    for (var i = 2; i < arguments.length; i++) {
      var hijo = arguments[i];
      if (hijo === null || hijo === undefined || hijo === false) { continue; }
      el.appendChild(typeof hijo === 'string' ? doc.createTextNode(hijo) : hijo);
    }
    return el;
  }
  function vaciar(el) { while (el.firstChild) { el.removeChild(el.firstChild); } }

  function aviso(texto, esError) {
    var t = h('div', { class: 'toast' + (esError ? ' error' : ''), role: 'status', texto: (esError ? '⚠ ' : '✔ ') + texto });
    doc.body.appendChild(t);
    root.setTimeout(function () { if (t.parentNode) { t.parentNode.removeChild(t); } }, 4500);
  }

  function fechaLegible(iso) {
    try { return new Date(iso).toLocaleString('es-MX'); } catch (e) { return iso; }
  }

  function insigniaSeveridad(sev) { return h('span', { class: 'insignia ' + sev, texto: ROTULO_SEVERIDAD[sev] || sev }); }

  /* ---------- Estructura general ---------- */

  function dibujarEstadoRed() {
    var e = app.estado;
    barraRed.className = 'estado-red' + (e.online ? '' : ' offline');
    barraRed.textContent = e.online ? '● En línea' : '○ Sin conexión (modo offline)';
    botonInstalar.hidden = !e.puedeInstalar;
  }

  function montarEsqueleto() {
    vaciar(raiz);
    barraRed = h('span', { class: 'estado-red', 'aria-live': 'polite' });
    botonInstalar = h('button', { class: 'btn sec', hidden: true, texto: 'Instalar app', onclick: function () { app.instalar(); } });
    contenedor = h('main', { id: 'vista' });
    var nav = h('nav', { class: 'nav', 'aria-label': 'Secciones' });
    VISTAS.forEach(function (v) {
      var b = h('button', { 'data-vista': v.id, onclick: function () { irA(v.id); } },
        h('span', { class: 'icono', texto: v.icono }), v.texto);
      nav.appendChild(b);
    });
    raiz.appendChild(h('div', { class: 'app' },
      h('header', { class: 'cabecera' }, h('h1', { texto: '🌱 AgroVigilante' }), barraRed, botonInstalar),
      contenedor, nav));
    dibujarEstadoRed();
  }

  function irA(id) {
    root.AgroCam.detener(); // nunca dejar la cámara encendida al cambiar de pantalla
    vistaActual = id;
    Array.prototype.forEach.call(raiz.querySelectorAll('.nav button'), function (b) {
      if (b.getAttribute('data-vista') === id) { b.setAttribute('aria-current', 'page'); } else { b.removeAttribute('aria-current'); }
    });
    vaciar(contenedor);
    var vista = { inicio: vistaInicio, parcelas: vistaParcelas, guia: vistaGuia, nuevo: vistaNuevo, pendientes: vistaPendientes, tablero: vistaTablero }[id];
    vista(contenedor);
    root.scrollTo(0, 0);
  }

  /* ---------- Inicio ---------- */

  function vistaInicio(el) {
    el.appendChild(h('h2', { texto: 'Inspección fitosanitaria' }));
    el.appendChild(h('div', { class: 'tarjeta ' + (app.estado.online ? 'ok' : 'aviso') },
      h('h3', { texto: app.estado.online ? '✔ Conectado' : '⚠ Sin conexión' }),
      h('p', { texto: app.estado.online
        ? 'Tus reportes se envían solos. También puedes trabajar sin señal.'
        : 'Puedes consultar el catálogo y registrar hallazgos. Se enviarán cuando vuelva la conexión.' })));
    if (app.estado.esIOS && !app.estado.instalada) {
      el.appendChild(h('div', { class: 'tarjeta pre-permiso' }, h('h3', { texto: 'Instalar en iPhone o iPad' }),
        h('ol', { class: 'pasos' }, h('li', { texto: 'Abre esta página en Safari.' }),
          h('li', { texto: 'Toca el botón Compartir (cuadro con flecha).' }),
          h('li', { texto: 'Elige "Agregar a inicio".' }))));
    } else if (app.estado.puedeInstalar) {
      el.appendChild(h('div', { class: 'tarjeta pre-permiso' }, h('h3', { texto: 'Instala la app' }),
        h('p', { texto: 'Se abrirá como aplicación y funcionará sin internet.' }),
        h('button', { class: 'btn', texto: 'Instalar AgroVigilante', onclick: function () { app.instalar(); } })));
    } else if (app.estado.instalada) {
      el.appendChild(h('div', { class: 'tarjeta ok', texto: '✔ App instalada' }));
    }
    var datos = h('div', { class: 'kpis' });
    el.appendChild(datos);
    root.AgroDB.obtenerHallazgos().then(function (lista) {
      var pend = lista.filter(function (x) { return x.estadoSync === 'pendiente'; }).length;
      [['Reportes', lista.length], ['Pendientes de envío', pend]].forEach(function (k) {
        datos.appendChild(h('div', { class: 'kpi' }, h('b', { texto: String(k[1]) }), k[0]));
      });
    });
    el.appendChild(h('button', { class: 'btn', texto: '➕ Registrar hallazgo', onclick: function () { irA('nuevo'); } }));
  }

  /* ---------- Parcelas y guía ---------- */

  function vistaParcelas(el) {
    el.appendChild(h('h2', { texto: 'Parcelas' }));
    root.AgroDB.obtenerParcelas().then(function (lista) {
      if (!lista.length) { el.appendChild(h('div', { class: 'tarjeta aviso', texto: 'Aún no hay parcelas guardadas. Conéctate una vez para descargarlas.' })); }
      lista.forEach(function (p) {
        el.appendChild(h('div', { class: 'tarjeta' }, h('h3', { texto: p.nombrePredio + ' (' + p.idParcela + ')' }),
          h('div', { texto: 'Productor: ' + p.productorTitular }),
          h('div', { texto: 'Cultivo: ' + p.tipoCultivo + ' · ' + p.superficieHectareas + ' ha' }),
          h('div', { class: 'pequeno', texto: 'Radio máximo del predio: ' + p.radioMaxMetros + ' m' })));
      });
    });
  }

  function vistaGuia(el) {
    el.appendChild(h('h2', { texto: 'Guía visual de plagas' }));
    root.AgroDB.obtenerPlagas().then(function (lista) {
      lista.forEach(function (p) {
        el.appendChild(h('div', { class: 'tarjeta guia' },
          h('img', { src: p.imagenReferenciaUrl, alt: 'Referencia de ' + p.nombreComun, loading: 'lazy' }),
          h('div', null, h('h3', { texto: p.nombreComun }),
            h('div', { class: 'pequeno', texto: p.nombreCientifico + ' · ' + p.cultivoAfectado }),
            p.esCuarentenaria ? h('div', { class: 'insignia critico', texto: '⛔ CUARENTENARIA' }) : null,
            h('div', { class: 'pequeno', texto: 'Insumo: ' + p.insumoRecomendado + ' (' + p.dosisPorHectarea + ' por ha)' }))));
      });
    });
  }

  /* ---------- Nuevo hallazgo ---------- */

  function vistaNuevo(el) {
    var f = { parcelaId: '', tecnicoId: '', plagaCodigo: '', porcentaje: '', hectareas: '', ubicacion: null, surco: '', fotos: [], conf: {} };
    var parcelas = [], plagas = [];
    var resumen = h('div', { 'aria-live': 'polite' });
    var errores = h('div');
    var zonaUbic = h('div');
    var zonaFotos = h('div');
    var zonaConf = h('div');
    var enviar = h('button', { class: 'btn', texto: 'Guardar reporte', disabled: true });
    var video = h('video', { class: 'camara', autoplay: true, playsinline: true, muted: true, hidden: true });
    var camaraBotones = h('div', { hidden: true });

    function opciones(lista, valor, etiqueta, vacio) {
      var s = [h('option', { value: '', texto: vacio })];
      lista.forEach(function (x) { s.push(h('option', { value: x[valor], texto: etiqueta(x) })); });
      return s;
    }
    function selector(id, vacio, lista, valor, etiqueta, clave) {
      var sel = h('select', { id: id, onchange: function (e) { f[clave] = e.target.value; refrescar(); } });
      opciones(lista, valor, etiqueta, vacio).forEach(function (o) { sel.appendChild(o); });
      return sel;
    }

    function entrada() {
      return {
        parcela: parcelas.filter(function (p) { return p.idParcela === f.parcelaId; })[0],
        plaga: plagas.filter(function (p) { return p.codigoPlaga === f.plagaCodigo; })[0],
        idTecnico: f.tecnicoId, porcentajeAfectacion: f.porcentaje, ubicacion: f.ubicacion,
        surcoCuadrante: f.surco, fotos: f.fotos, confirmaciones: f.conf, hectareasATratar: f.hectareas
      };
    }

    function refrescar() {
      var r = root.AgroRules.procesarHallazgo(entrada());
      vaciar(resumen); vaciar(errores); vaciar(zonaConf);
      if (r.severidad) {
        resumen.appendChild(h('div', { class: 'tarjeta' }, h('h3', { texto: 'Resultado del análisis' }),
          insigniaSeveridad(r.severidad),
          r.validacionParcela !== 'sin_validar' ? h('div', { texto: 'Ubicación: ' + (r.validacionParcela === 'dentro_predio' ? '✔ dentro del predio' : '⚠ fuera del predio') + ' (' + r.distanciaMetros + ' m del centro)' }) : null,
          r.severidad !== 'leve' ? h('div', { class: 'pequeno', texto: 'Se generará una orden de tratamiento automática.' }) : null));
      }
      if (r.alertaRoja) {
        resumen.appendChild(h('div', { class: 'tarjeta alerta-roja', role: 'alert', texto: '⛔ ALERTA CUARENTENARIA: plaga de control oficial. Severidad crítica sin importar el porcentaje.' }));
      }
      var codigos = r.errores.map(function (x) { return x.codigo; });
      if (codigos.indexOf('CONFIRMAR_BAJA_PRECISION') !== -1 || (f.ubicacion && f.ubicacion.estado === 'baja_precision')) {
        zonaConf.appendChild(casilla('bajaPrecision', 'El GPS tiene baja precisión (más de 25 m). Confirmo esta lectura.'));
      }
      if (codigos.indexOf('CONFIRMAR_FOCO_COLINDANTE') !== -1 || r.validacionParcela === 'fuera_predio') {
        zonaConf.appendChild(casilla('focoColindante', 'El foco está fuera del predio. Confirmo que puede ser un foco colindante.'));
      }
      r.errores.forEach(function (x) { errores.appendChild(h('div', { class: 'error-campo', texto: x.mensaje })); });
      enviar.disabled = !r.ok;
      return r;
    }

    function casilla(clave, texto) {
      var c = h('input', { type: 'checkbox', onchange: function (e) { f.conf[clave] = e.target.checked; refrescar(); } });
      c.checked = !!f.conf[clave];
      return h('label', { class: 'fila-check' }, c, h('span', { texto: texto }));
    }

    /* Ubicación: pre-permiso -> acción explícita -> AgroGeo */
    function dibujarUbicacion() {
      vaciar(zonaUbic);
      if (!f.ubicacion) {
        zonaUbic.appendChild(h('div', { class: 'tarjeta pre-permiso' }, h('h3', { texto: '📍 ¿Para qué usamos tu ubicación?' }),
          h('p', { texto: 'Para guardar el punto exacto del foco y guiar después a la cuadrilla. Solo se pide ahora y no se comparte con terceros.' }),
          h('button', { class: 'btn', type: 'button', texto: 'Entiendo, usar mi ubicación', onclick: function (e) {
            e.target.disabled = true; e.target.textContent = 'Buscando GPS…';
            root.AgroGeo.obtenerUbicacion().then(function (u) { f.ubicacion = u; dibujarUbicacion(); refrescar(); });
          } })));
        zonaUbic.appendChild(h('label', { for: 'surco', texto: 'Plan B: surco o cuadrante (si no hay GPS)' }));
        zonaUbic.appendChild(h('input', { id: 'surco', type: 'text', placeholder: 'Ej. Surco 14', value: f.surco, oninput: function (e) { f.surco = e.target.value; refrescar(); } }));
        return;
      }
      var u = f.ubicacion;
      if (u.estado === 'fallo') {
        zonaUbic.appendChild(h('div', { class: 'tarjeta aviso' }, h('h3', { texto: '⚠ No se pudo obtener el GPS' }), h('p', { texto: u.motivo }),
          h('label', { for: 'surco2', texto: 'Plan B: número de surco o cuadrante' }),
          h('input', { id: 'surco2', type: 'text', placeholder: 'Ej. Cuadrante C-3', value: f.surco, oninput: function (e) { f.surco = e.target.value; refrescar(); } })));
      } else {
        zonaUbic.appendChild(h('div', { class: 'tarjeta ' + (u.estado === 'ok' ? 'ok' : 'aviso') },
          h('h3', { texto: u.estado === 'ok' ? '✔ Ubicación obtenida' : '⚠ Ubicación con baja precisión' }),
          h('div', { texto: u.lat.toFixed(6) + ', ' + u.lng.toFixed(6) }),
          h('div', { texto: 'Precisión: ±' + Math.round(u.precisionMetros) + ' m' })));
      }
      zonaUbic.appendChild(h('button', { class: 'btn sec', type: 'button', texto: 'Volver a intentar ubicación', onclick: function () { f.ubicacion = null; f.conf = {}; dibujarUbicacion(); refrescar(); } }));
    }

    /* Fotos: pre-permiso -> acción explícita -> AgroCam */
    function dibujarFotos() {
      vaciar(zonaFotos);
      zonaFotos.appendChild(h('h3', { texto: '📷 Evidencia fotográfica (' + f.fotos.length + '/2)' }));
      var galeria = h('div', { class: 'fotos' });
      f.fotos.forEach(function (foto, i) {
        galeria.appendChild(h('figure', null, h('img', { src: foto.dataUrl, alt: 'Foto ' + foto.tipo }),
          h('figcaption', { texto: foto.tipo + ' · ' + foto.ancho + 'x' + foto.alto + ' · ' + Math.round(foto.bytes / 1024) + ' KB' }),
          h('button', { class: 'btn peligro', type: 'button', texto: 'Quitar', onclick: function () { f.fotos.splice(i, 1); dibujarFotos(); refrescar(); } })));
      });
      zonaFotos.appendChild(galeria);
      if (f.fotos.length < 2 && !root.AgroCam.estaActiva()) {
        zonaFotos.appendChild(h('div', { class: 'tarjeta pre-permiso' }, h('h3', { texto: '¿Para qué usamos la cámara?' }),
          h('p', { texto: 'Para tomar en el momento una foto de detalle de la hoja o tallo y una panorámica del surco. El agrónomo las usa para valorar la severidad. No se usan fotos del carrete.' }),
          h('button', { class: 'btn', type: 'button', texto: 'Entiendo, abrir cámara', onclick: function () {
            video.hidden = false; camaraBotones.hidden = false;
            root.AgroCam.iniciar(video).then(dibujarFotos).catch(function (err) {
              video.hidden = true; camaraBotones.hidden = true; aviso(err.message, true); dibujarFotos();
            });
          } })));
      }
      if (root.AgroCam.estaActiva()) {
        vaciar(camaraBotones);
        var tipo = f.fotos.length === 0 ? 'detalle' : 'panoramica';
        camaraBotones.appendChild(h('button', { class: 'btn', type: 'button', texto: f.fotos.length === 0 ? '📸 Tomar foto de detalle' : '📸 Tomar panorámica', onclick: function () {
          root.AgroCam.capturar(tipo).then(function (foto) {
            f.fotos.push(foto);
            if (f.fotos.length >= 2) { root.AgroCam.detener(); video.hidden = true; camaraBotones.hidden = true; }
            dibujarFotos(); refrescar();
          }).catch(function (err) { aviso(err.message, true); });
        } }));
        camaraBotones.appendChild(h('button', { class: 'btn sec', type: 'button', texto: 'Cerrar cámara', onclick: function () {
          root.AgroCam.detener(); video.hidden = true; camaraBotones.hidden = true; dibujarFotos();
        } }));
      }
    }

    enviar.addEventListener('click', function () {
      var r = refrescar();
      if (!r.ok) { return; }
      enviar.disabled = true;
      root.AgroDB.guardarReporteConOrden(r.reporte, r.orden).then(function () {
        root.AgroCam.detener();
        aviso('Reporte ' + r.reporte.folioHallazgo + ' guardado como pendiente.', false);
        irA('pendientes');
        return root.AgroSync.solicitar();
      }).catch(function (err) {
        aviso(err.message, true); // no se borra lo capturado
        refrescar();
      });
    });

    el.appendChild(h('h2', { texto: 'Nuevo hallazgo' }));
    var form = h('form', { novalidate: true, onsubmit: function (e) { e.preventDefault(); } });
    el.appendChild(form);
    Promise.all([root.AgroDB.obtenerParcelas(), root.AgroDB.obtenerPlagas()]).then(function (r) {
      parcelas = r[0]; plagas = r[1];
      if (!parcelas.length || !plagas.length) {
        form.appendChild(h('div', { class: 'tarjeta aviso', texto: 'Faltan parcelas o plagas en el dispositivo. Conéctate una vez para descargarlas.' }));
        return;
      }
      form.appendChild(h('label', { for: 'parcela', texto: 'Parcela' }));
      form.appendChild(selector('parcela', 'Selecciona parcela…', parcelas, 'idParcela', function (p) { return p.nombrePredio + ' · ' + p.tipoCultivo; }, 'parcelaId'));
      form.appendChild(h('label', { for: 'tecnico', texto: 'Técnico' }));
      form.appendChild(selector('tecnico', 'Selecciona técnico…', app.tecnicos, 'idTecnico', function (t) { return t.nombreCompleto; }, 'tecnicoId'));
      form.appendChild(h('label', { for: 'plaga', texto: 'Tipo de plaga' }));
      form.appendChild(selector('plaga', 'Selecciona plaga…', plagas, 'codigoPlaga', function (p) { return p.nombreComun + (p.esCuarentenaria ? ' (cuarentenaria)' : ''); }, 'plagaCodigo'));
      form.appendChild(h('label', { for: 'pct', texto: 'Porcentaje de afectación (1 a 100)' }));
      form.appendChild(h('input', { id: 'pct', type: 'number', inputmode: 'decimal', min: '1', max: '100', oninput: function (e) { f.porcentaje = e.target.value; refrescar(); } }));
      form.appendChild(h('label', { for: 'ha', texto: 'Hectáreas a tratar (opcional; vacío = toda la parcela)' }));
      form.appendChild(h('input', { id: 'ha', type: 'number', inputmode: 'decimal', min: '0', step: '0.1', oninput: function (e) { f.hectareas = e.target.value; refrescar(); } }));
      form.appendChild(h('h3', { texto: ' ' }));
      form.appendChild(zonaUbic);
      form.appendChild(zonaConf);
      form.appendChild(zonaFotos);
      form.appendChild(video);
      form.appendChild(camaraBotones);
      form.appendChild(resumen);
      form.appendChild(errores);
      form.appendChild(enviar);
      dibujarUbicacion(); dibujarFotos(); refrescar();
    });
  }

  /* ---------- Reportes ---------- */

  function vistaPendientes(el) {
    el.appendChild(h('h2', { texto: 'Mis reportes' }));
    el.appendChild(h('button', { class: 'btn sec', texto: '⟳ Sincronizar ahora', onclick: function () {
      if (!app.estado.online) { aviso('Sin conexión: se enviarán al reconectar.', true); return; }
      root.AgroSync.sincronizarPendientes().then(function () { irA('pendientes'); }).catch(function (e) { aviso(e.message, true); });
    } }));
    var lista = h('div');
    el.appendChild(lista);
    Promise.all([root.AgroDB.obtenerHallazgos(), root.AgroDB.obtenerOrdenes(), root.AgroDB.obtenerPlagas()]).then(function (r) {
      var ordenPorFolio = {};
      r[1].forEach(function (o) { ordenPorFolio[o.folioHallazgoOrigen] = o; });
      var plagas = {};
      r[2].forEach(function (p) { plagas[p.codigoPlaga] = p; });
      var hallazgos = r[0].sort(function (a, b) { return a.timestampCaptura < b.timestampCaptura ? 1 : -1; });
      if (!hallazgos.length) { lista.appendChild(h('div', { class: 'tarjeta', texto: 'Todavía no hay reportes.' })); }
      hallazgos.forEach(function (x) {
        var orden = ordenPorFolio[x.folioHallazgo];
        var tarjeta = h('div', { class: 'tarjeta' + (x.requiereCuarentena ? ' alerta-roja' : '') },
          h('h3', { texto: x.folioHallazgo }),
          h('div', { texto: (plagas[x.codigoPlaga] ? plagas[x.codigoPlaga].nombreComun : x.codigoPlaga) + ' · ' + x.idParcela + ' · ' + x.porcentajeAfectacion + '%' }),
          h('div', { class: 'pequeno', texto: fechaLegible(x.timestampCaptura) }),
          insigniaSeveridad(x.severidad), ' ',
          h('span', { class: 'insignia ' + x.estadoSync, texto: x.estadoSync === 'pendiente' ? '⏳ PENDIENTE DE ENVÍO' : '✔ SINCRONIZADO' }),
          x.requiereCuarentena ? h('div', { texto: '⛔ Requiere cuarentena' }) : null,
          x.estadoSync === 'sincronizado' ? h('div', { class: 'pequeno', texto: '🔒 Datos originales bloqueados: ya no se pueden editar.' }) : null);
        if (orden) {
          var sel = h('select', { 'aria-label': 'Estatus de aplicación', onchange: function (e) {
            root.AgroDB.actualizarEstatusAplicacion(orden.folioOrden, e.target.value).then(function () { aviso('Estatus actualizado.', false); }).catch(function (err) { aviso(err.message, true); });
          } });
          root.AgroDB.ESTATUS_APLICACION.forEach(function (s) { var o = h('option', { value: s, texto: s.replace('_', ' ') }); if (s === orden.estatusAplicacion) { o.selected = true; } sel.appendChild(o); });
          tarjeta.appendChild(h('div', { class: 'tarjeta' }, h('h3', { texto: 'Orden ' + orden.folioOrden }),
            h('div', { texto: orden.cantidadTotalInsumo + ' de ' + orden.insumoSugerido + ' en ' + orden.hectareasATratar + ' ha' }), sel));
        }
        lista.appendChild(tarjeta);
      });
    });
  }

  /* ---------- Tablero ---------- */

  function vistaTablero(el) {
    el.appendChild(h('h2', { texto: 'Tablero de contingencias' }));
    root.AgroDash.cargarResumen().then(function (d) {
      var l = d.local;
      el.appendChild(h('div', { class: 'kpis' },
        h('div', { class: 'kpi' }, h('b', { texto: String(l.pendientes) }), '⏳ Pendientes'),
        h('div', { class: 'kpi' }, h('b', { texto: String(l.sincronizados) }), '✔ Sincronizados'),
        h('div', { class: 'kpi' }, h('b', { texto: String(l.porSeveridad.critico) }), '⛔ Críticos'),
        h('div', { class: 'kpi' }, h('b', { texto: String(l.ordenesPorAplicar) }), '🧪 Órdenes por aplicar')));
      el.appendChild(h('h3', { texto: ' ' }));
      el.appendChild(h('h3', { texto: 'Mis contingencias por cultivo' }));
      var cultivos = Object.keys(l.porCultivo);
      if (!cultivos.length) { el.appendChild(h('div', { class: 'tarjeta', texto: 'Sin reportes locales.' })); }
      cultivos.forEach(function (c) {
        var x = l.porCultivo[c];
        el.appendChild(h('div', { class: 'tarjeta' }, h('h3', { texto: c }), h('div', { texto: x.activas + ' activas · ' + x.criticas + ' críticas · ' + x.cuarentenarias + ' cuarentenarias' })));
      });
      el.appendChild(h('h3', { texto: 'Resumen regional' }));
      if (!d.regionalDisponible) {
        el.appendChild(h('div', { class: 'tarjeta aviso', texto: 'Boletín regional no disponible sin conexión y sin copia previa.' }));
      } else {
        d.regional.contingencias.forEach(function (c) {
          el.appendChild(h('div', { class: 'tarjeta' }, h('h3', { texto: c.zona + ' · ' + c.cultivo }), h('div', { texto: c.activas + ' activas · ' + c.criticas + ' críticas' })));
        });
        el.appendChild(h('p', { class: 'pequeno', texto: 'Fuente: ' + d.regional.fuente + ' · ' + fechaLegible(d.regional.actualizado) }));
        if (d.consolidados) { el.appendChild(h('p', { class: 'pequeno', texto: 'Consolidados recibidos: ' + d.consolidados.recibidos + ' (' + d.consolidados.fuente + ')' })); }
      }
    });
  }

  /* ---------- Arranque ---------- */

  function iniciar(el, appRef) {
    raiz = el; app = appRef;
    montarEsqueleto();
    irA('inicio');
    root.addEventListener('agro:estado', function () {
      dibujarEstadoRed();
      if (vistaActual === 'inicio') { irA('inicio'); }
    });
    root.addEventListener('agro:sync', function (e) {
      var m = e.detail || {};
      if (m.tipo === 'SYNC_COMPLETADA' && m.sincronizados.length) { aviso(m.sincronizados.length + ' reporte(s) sincronizado(s).', false); }
      if (m.tipo === 'SYNC_COMPLETADA' && m.fallidos.length) { aviso(m.fallidos.length + ' reporte(s) siguen pendientes; se reintentará.', true); }
      if ((vistaActual === 'pendientes' || vistaActual === 'tablero' || vistaActual === 'inicio') && m.tipo === 'SYNC_COMPLETADA') { irA(vistaActual); }
    });
  }

  root.AgroUI = { iniciar: iniciar };
})(typeof self !== 'undefined' ? self : this);
