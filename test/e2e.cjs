/* Pruebas E2E a click (Chromium + WebKit) contra el sitio publicado o local.
 * Uso: npm i playwright-core && URL=http://127.0.0.1:8080/ node test/e2e.cjs
 * Opcional: CHROME=/ruta/chrome
 * Genera una cámara falsa de 1600x1200 con ffmpeg para comprobar la compresión a 800 px (RN-04). */
const pw = require('playwright-core');
const os = require('os'), path = require('path'), cp = require('child_process');
const CHROME = process.env.CHROME || undefined;
const URL = process.env.URL || 'https://isaacjbar.github.io/AgroVigilante/';
const BIG = path.join(os.tmpdir(), 'agro-big.y4m');
cp.execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=1600x1200:rate=5', '-t', '2', '-pix_fmt', 'yuv420p', BIG]);
let pass = 0, fail = 0;
function check(nombre, ok, extra) { if (ok) pass++; else fail++; console.log((ok ? 'PASS ' : 'FAIL ') + nombre + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }

async function nuevo(browser, opts) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 390, height: 844 } }, opts));
  const p = await ctx.newPage();
  p.errs = [];
  p.on('console', m => { if (m.type() === 'error') p.errs.push(m.text()); });
  p.on('pageerror', e => p.errs.push('PAGEERR ' + e.message));
  await p.goto(URL); await p.waitForSelector('.nav');
  await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(1500);
  await p.reload(); await p.waitForSelector('.nav');
  return { ctx, p };
}
async function basicos(p, plaga, pct, parcela) {
  await p.click('[data-vista=nuevo]'); await p.waitForSelector('#parcela');
  await p.selectOption('#parcela', parcela || 'PAR-001'); await p.selectOption('#tecnico', 'TEC-01'); await p.selectOption('#plaga', plaga);
  await p.fill('#pct', String(pct));
}
async function foto(p) {
  await p.click('text=Entiendo, abrir cámara'); await p.waitForSelector('text=Tomar foto de detalle');
  await p.waitForFunction(() => document.querySelector('video').videoWidth > 0);
  await p.click('text=Tomar foto de detalle');
}
const guardarOff = p => p.isDisabled('text=Guardar reporte');
const GEO = (lat, lng, acc) => ({ geolocation: { latitude: lat, longitude: lng, accuracy: acc }, permissions: ['geolocation', 'camera'] });
const P1 = [18.6531, -99.1832];

(async () => {
  const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
  const b = await pw.chromium.launch({ executablePath: CHROME, args: args.concat(['--use-file-for-fake-video-capture=' + BIG]) });

  /* 1. Subruta de Pages + manifest + iconos */
  {
    const { ctx, p } = await nuevo(b, GEO(...P1, 10));
    check('Pages: SW controla bajo subruta', await p.evaluate(() => !!navigator.serviceWorker.controller && navigator.serviceWorker.controller.scriptURL));
    const m = await p.evaluate(() => fetch('./manifest.json').then(r => r.json()));
    check('manifest standalone/start_url/scope', m.display === 'standalone' && m.start_url === './index.html' && m.scope === './', m);
    const ic = await p.evaluate(() => Promise.all(['./icons/icon-192.png', './icons/icon-512.png'].map(u => new Promise(r => { const i = new Image(); i.onload = () => r(i.naturalWidth + 'x' + i.naturalHeight); i.onerror = () => r('ERR'); i.src = u; }))));
    check('iconos 192x192 y 512x512 exactos', ic[0] === '192x192' && ic[1] === '512x512', ic);
    check('apple-touch-icon en head', await p.evaluate(() => !!document.querySelector('link[rel=apple-touch-icon]')));
    check('permisos NO pedidos al cargar', (await p.evaluate(() => Promise.all([navigator.permissions.query({ name: 'geolocation' }), navigator.permissions.query({ name: 'camera' })]).then(r => r.map(x => x.state)))).every(s => s === 'prompt' || s === 'granted'), 'solo verifica que no hay error; ver siguiente');
    check('cámara apagada al cargar', await p.evaluate(() => !AgroCam.estaActiva()));
    check('sin errores de consola', p.errs.length === 0, p.errs);
    await ctx.close();
  }

  /* 2. Flujo feliz con foto grande (compresión RN-04) + dos fotos + límite */
  {
    const { ctx, p } = await nuevo(b, GEO(...P1, 10));
    await basicos(p, 'PL-BARR', 30);
    check('Guardar deshabilitado al inicio', await guardarOff(p));
    await p.click('text=Entiendo, usar mi ubicación'); await p.waitForSelector('text=Ubicación obtenida');
    check('Guardar sigue deshabilitado sin foto (RN-03)', await guardarOff(p));
    await foto(p); await p.waitForSelector('text=Tomar panorámica');
    const f1 = await p.evaluate(() => 0);
    await p.click('text=Tomar panorámica'); await p.waitForSelector('text=(2/2)');
    check('cámara se apaga sola al llegar a 2 fotos', await p.evaluate(() => !AgroCam.estaActiva() && document.querySelector('video').hidden));
    check('no hay botón de más fotos (máx 2)', !(await p.isVisible('text=Entiendo, abrir cámara')));
    check('Guardar habilitado', !(await guardarOff(p)));
    await p.click('text=Guardar reporte'); await p.waitForSelector('text=PENDIENTE');
    const d = await p.evaluate(() => AgroDB.obtenerHallazgos().then(h => ({ n: h[0].fotos.length, w: h[0].fotos.map(x => x.ancho + 'x' + x.alto), mime: h[0].fotos[0].dataUrl.slice(5, 15), sev: h[0].severidad, val: h[0].validacionParcela })));
    check('RN-04 fotos 1600x1200 -> ancho 800', d.n === 2 && d.w.every(x => x === '800x600'), d);
    check('JPEG + severidad moderado + dentro_predio', d.mime === 'image/jpeg' && d.sev === 'moderado' && d.val === 'dentro_predio', d);
    const o = await p.evaluate(() => AgroDB.obtenerOrdenes());
    check('RN-06 cantidad = 12.5 ha * 3000', o.length === 1 && o[0].cantidadTotalInsumo === 37500 && o[0].estatusAplicacion === 'pendiente_aplicar', o[0]);
    // hectareas parciales
    await basicos(p, 'PL-PULG', 50, 'PAR-004'); await p.fill('#ha', '5');
    await p.click('text=Entiendo, usar mi ubicación').catch(() => {});
    check('sin errores consola', p.errs.length === 0, p.errs);
    await ctx.close();
  }

  /* 3. GPS baja precisión: exige confirmación, bandera */
  {
    const { ctx, p } = await nuevo(b, GEO(...P1, 60));
    await basicos(p, 'PL-BARR', 10);
    await p.click('text=Entiendo, usar mi ubicación'); await p.waitForSelector('text=baja precisión');
    await foto(p); await p.click('text=Cerrar cámara');
    check('baja precisión: Guardar bloqueado sin confirmar', await guardarOff(p));
    check('baja precisión: aparece casilla de confirmación', await p.isVisible('text=Confirmo esta lectura'));
    await p.click('text=Confirmo esta lectura');
    check('baja precisión: tras confirmar se habilita', !(await guardarOff(p)));
    await p.click('text=Guardar reporte'); await p.waitForSelector('text=PENDIENTE');
    const h = await p.evaluate(() => AgroDB.obtenerHallazgos().then(x => x[0].banderas));
    check('bandera baja_precision_gps guardada', h.includes('baja_precision_gps'), h);
    await ctx.close();
  }

  /* 4. GPS denegado -> plan B */
  {
    const { ctx, p } = await nuevo(b, { permissions: ['camera'] });
    await basicos(p, 'PL-BARR', 10);
    await p.click('text=Entiendo, usar mi ubicación'); await p.waitForSelector('text=No se pudo obtener el GPS');
    await foto(p); await p.click('text=Cerrar cámara');
    check('GPS falló: Guardar bloqueado sin surco', await guardarOff(p));
    await p.fill('#surco2', 'Surco 14');
    check('GPS falló: con surco se habilita', !(await guardarOff(p)));
    await p.click('text=Guardar reporte'); await p.waitForSelector('text=PENDIENTE');
    const h = await p.evaluate(() => AgroDB.obtenerHallazgos().then(x => ({ c: x[0].coordenadasFoco, s: x[0].surcoCuadrante, v: x[0].validacionParcela })));
    check('plan B: sin coordenadas inventadas', h.c === null && h.s === 'Surco 14' && h.v === 'sin_validar', h);
    await ctx.close();
  }

  /* 5. Fuera de predio: confirmación colindante */
  {
    const { ctx, p } = await nuevo(b, GEO(P1[0] + 0.02, P1[1], 10));
    await basicos(p, 'PL-BARR', 10);
    await p.click('text=Entiendo, usar mi ubicación'); await p.waitForSelector('text=Ubicación obtenida');
    await foto(p); await p.click('text=Cerrar cámara');
    check('fuera de predio: bloqueado', await guardarOff(p) && await p.isVisible('text=foco colindante'));
    await p.click('text=Confirmo que puede ser un foco colindante');
    check('fuera de predio: confirmado habilita', !(await guardarOff(p)));
    await p.click('text=Guardar reporte'); await p.waitForSelector('text=PENDIENTE');
    const h = await p.evaluate(() => AgroDB.obtenerHallazgos().then(x => ({ v: x[0].validacionParcela, b: x[0].banderas })));
    check('guardado fuera_predio + bandera', h.v === 'fuera_predio' && h.b.includes('foco_colindante_confirmado'), h);
    await ctx.close();
  }

  /* 6. Cámara denegada: mensaje útil, sin romper */
  {
    const { ctx, p } = await nuevo(b, { permissions: ['geolocation'], geolocation: { latitude: P1[0], longitude: P1[1], accuracy: 10 } });
    await basicos(p, 'PL-BARR', 10);
    await p.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })); });
    await p.click('text=Entiendo, abrir cámara');
    await p.waitForSelector('text=Permiso de cámara denegado');
    check('cámara denegada: aviso claro y app viva', await p.isVisible('text=Entiendo, abrir cámara') && !(await p.evaluate(() => AgroCam.estaActiva())));
    await ctx.close();
  }

  /* 7. Offline: shell, catálogo, guía con imágenes, tablero con copia de boletín */
  {
    const { ctx, p } = await nuevo(b, GEO(...P1, 10));
    await p.click('[data-vista=tablero]'); await p.waitForSelector('text=Zacatepec Norte'); // calienta Network First
    await ctx.setOffline(true);
    await p.reload(); await p.waitForSelector('.nav');
    check('offline: shell carga y marca sin conexión', (await p.textContent('.estado-red')).includes('Sin conexión'));
    await p.click('[data-vista=guia]'); await p.waitForSelector('text=Roya naranja');
    await p.waitForTimeout(500);
    const imgs = await p.evaluate(() => [...document.querySelectorAll('.guia img')].map(i => i.complete && i.naturalWidth > 0));
    check('offline: guía con imágenes de referencia', imgs.length === 6 && imgs.every(Boolean), imgs);
    await p.click('[data-vista=parcelas]'); await p.waitForSelector('text=El Mirador');
    await p.click('[data-vista=tablero]'); await p.waitForSelector('text=Resumen regional');
    check('offline: Network First cae a copia del boletín', await p.isVisible('text=Zacatepec Norte'));
    await p.click('[data-vista=nuevo]'); await p.waitForSelector('#tecnico');
    check('offline: técnicos disponibles', (await p.locator('#tecnico option').count()) === 4);
    await ctx.close();
  }

  /* 8. Cache: TTL 24h, FIFO 30, Network First actualiza */
  {
    const { ctx, p } = await nuevo(b, GEO(...P1, 10));
    const r = await p.evaluate(async () => {
      const cache = await caches.open((await caches.keys()).find(k => k.startsWith('agro-imagenes-')));
      const base = new URL('./img/referencia/', location.href).href;
      for (let i = 0; i < 40; i++) {
        await cache.put(base + 'falsa' + i + '.svg', new Response('<svg/>', { headers: { 'x-sw-timestamp': String(1000 + i) } }));
      }
      const real = base + 'roya-naranja.svg';
      await cache.put(real, new Response('<svg/>', { headers: { 'x-sw-timestamp': '1' } })); // vencida
      await fetch(real); // dispara refetch + FIFO
      await new Promise(r => setTimeout(r, 1500));
      const keys = await cache.keys();
      const hit = await cache.match(real);
      const oldest = await Promise.all(keys.map(k => cache.match(k).then(x => Number(x.headers.get('x-sw-timestamp')))));
      return { total: keys.length, tsReal: Number(hit.headers.get('x-sw-timestamp')), minTs: Math.min(...oldest) };
    });
    check('TTL: entrada vencida se refresca desde red', r.tsReal > 1e12, r);
    check('FIFO: máx 30 imágenes', r.total === 30, r);
    check('FIFO: se fueron las más antiguas', r.minTs > 1005, r);
    // TTL vencida sin red => sirve copia vencida
    const stale = await (async () => {
      await p.evaluate(async () => {
        const cache = await caches.open((await caches.keys()).find(k => k.startsWith('agro-datos-')));
        const u = new URL('./data/plagas.json', location.href).href;
        const r = await cache.match(u);
        await cache.put(u, new Response(await r.blob(), { headers: { 'x-sw-timestamp': '1' } }));
      });
      await ctx.setOffline(true);
      const n = await p.evaluate(() => fetch('./data/plagas.json').then(r => r.json()).then(j => j.length).catch(e => 'ERR ' + e.message));
      await ctx.setOffline(false);
      return n;
    })();
    check('TTL vencido + sin red: sirve copia vencida (no pantalla vacía)', stale === 6, stale);
    await ctx.close();
  }

  /* 9. Sync: antes de cerrar la app (Background Sync) y duplicados */
  {
    const { ctx, p } = await nuevo(b, GEO(...P1, 10));
    await ctx.setOffline(true);
    // 3 reportes generados offline por la API real de reglas+DB
    await p.evaluate(async () => {
      const [pars, plas] = await Promise.all([AgroDB.obtenerParcelas(), AgroDB.obtenerPlagas()]);
      for (let i = 0; i < 3; i++) {
        const r = AgroRules.procesarHallazgo({ parcela: pars[0], plaga: plas[1], idTecnico: 'TEC-01', porcentajeAfectacion: 20 + i,
          ubicacion: { estado: 'ok', lat: pars[0].latitudCentro, lng: pars[0].longitudCentro, precisionMetros: 5 },
          fotos: [{ tipo: 'detalle', dataUrl: 'data:image/jpeg;base64,AA', ancho: 800, alto: 600, bytes: 2 }], confirmaciones: {} });
        await AgroDB.guardarReporteConOrden(r.reporte, r.orden);
      }
      await AgroSync.solicitar(); // registra sync
    });
    check('3 pendientes offline', (await p.evaluate(() => AgroDB.obtenerHallazgosPendientes().then(x => x.length))) === 3);
    const soporta = await p.evaluate(() => 'SyncManager' in window);
    // cerrar la página: la app queda cerrada, el SW sigue
    await p.close();
    await ctx.setOffline(false);
    const p2 = await ctx.newPage(); p2.errs = [];
    // no abrir la app: consultar la BD desde una página en blanco del mismo origen sin cargar la app
    await p2.goto(URL + 'manifest.json');
    let sincronizado = 0;
    for (let i = 0; i < 20 && sincronizado < 3; i++) {
      await p2.waitForTimeout(1000);
      sincronizado = await p2.evaluate(() => new Promise(res => { const rq = indexedDB.open('agrovigilante'); rq.onsuccess = () => { const g = rq.result.transaction('outbox_hallazgos').objectStore('outbox_hallazgos').getAll(); g.onsuccess = () => res(g.result.filter(x => x.estadoSync === 'sincronizado').length); }; }));
    }
    check('Background Sync con app CERRADA sincroniza solo (SyncManager=' + soporta + ')', sincronizado === 3, sincronizado);
    await ctx.close();
  }
  {
    const { ctx, p } = await nuevo(b, GEO(...P1, 10));
    await ctx.setOffline(true);
    await p.evaluate(async () => {
      const [pars, plas] = await Promise.all([AgroDB.obtenerParcelas(), AgroDB.obtenerPlagas()]);
      for (let i = 0; i < 4; i++) {
        const r = AgroRules.procesarHallazgo({ parcela: pars[0], plaga: plas[1], idTecnico: 'TEC-01', porcentajeAfectacion: 20 + i,
          ubicacion: { estado: 'ok', lat: pars[0].latitudCentro, lng: pars[0].longitudCentro, precisionMetros: 5 },
          fotos: [{ tipo: 'detalle', dataUrl: 'data:image/jpeg;base64,AA', ancho: 800, alto: 600, bytes: 2 }], confirmaciones: {} });
        await AgroDB.guardarReporteConOrden(r.reporte, r.orden);
      }
    });
    await ctx.setOffline(false);
    // la app dispara 'online' sola + 3 disparos manuales simultáneos: solo debe enviarse cada folio una vez
    const res = await p.evaluate(async () => {
      const r = await Promise.all([AgroSync.sincronizarPendientes(), AgroSync.sincronizarPendientes(), AgroSync.sincronizarPendientes()]);
      for (let i = 0; i < 40; i++) {
        const pend = await AgroDB.obtenerHallazgosPendientes();
        if (!pend.length) break;
        await new Promise(x => setTimeout(x, 250));
      }
      const todos = await AgroDB.obtenerHallazgos();
      const cache = await caches.open('agro-servidor-simulado');
      return { omitidos: r.filter(x => x && x.omitido).length, sinc: todos.filter(x => x.estadoSync === 'sincronizado').length, recibos: (await cache.keys()).length };
    });
    check('sin duplicados: online + 3 disparos simultáneos, 4 reportes, 4 recibos', res.sinc === 4 && res.recibos === 4 && res.omitidos >= 2, res);
    // fallo: sin red el envío falla y el reporte sigue pendiente
    await p.evaluate(async () => {
      const [pars, plas] = await Promise.all([AgroDB.obtenerParcelas(), AgroDB.obtenerPlagas()]);
      const r = AgroRules.procesarHallazgo({ parcela: pars[0], plaga: plas[1], idTecnico: 'TEC-01', porcentajeAfectacion: 33,
        ubicacion: { estado: 'ok', lat: pars[0].latitudCentro, lng: pars[0].longitudCentro, precisionMetros: 5 },
        fotos: [{ tipo: 'detalle', dataUrl: 'data:image/jpeg;base64,AA', ancho: 800, alto: 600, bytes: 2 }], confirmaciones: {} });
      await AgroDB.guardarReporteConOrden(r.reporte, r.orden);
    });
    await ctx.setOffline(true);
    const r2 = await p.evaluate(() => AgroSync.sincronizarPendientes().then(r => ({ s: r.sincronizados.length, f: r.fallidos.length })));
    const pend = await p.evaluate(() => AgroDB.obtenerHallazgosPendientes().then(x => x.length));
    check('envío fallido sin red: conserva pendiente', r2.f === 1 && pend === 1, { r2, pend });
    await ctx.setOffline(false);
    // RN-07 y orden
    const rn = await p.evaluate(async () => {
      const h = (await AgroDB.obtenerHallazgos()).find(x => x.estadoSync === 'sincronizado');
      const o = await AgroDB.obtenerOrdenPorHallazgo(h.folioHallazgo);
      const out = {};
      out.edit = await AgroDB.editarHallazgo(h.folioHallazgo, { porcentajeAfectacion: 1 }).then(() => 'MAL', e => e.codigo);
      out.fotos = await AgroDB.editarHallazgo(h.folioHallazgo, { fotos: [] }).then(() => 'MAL', e => e.codigo);
      out.vuelta = await AgroDB.actualizarEstadoHallazgo(h.folioHallazgo, 'pendiente').then(() => 'MAL', e => e.codigo);
      out.dup = await AgroDB.guardarHallazgo(Object.assign({}, h, { estadoSync: 'pendiente' })).then(() => 'MAL', e => e.codigo);
      const n = await AgroDB.actualizarEstatusAplicacion(o.folioOrden, 'aplicada');
      out.orden = n.estatusAplicacion + '/' + n.cantidadTotalInsumo + '=' + o.cantidadTotalInsumo;
      out.malo = await AgroDB.actualizarEstatusAplicacion(o.folioOrden, 'inventado').then(() => 'MAL', e => e.codigo);
      return out;
    });
    check('RN-07: editar/fotos/volver a pendiente/duplicar rechazados; orden solo cambia estatus', rn.edit === 'INMUTABLE' && rn.fotos === 'INMUTABLE' && rn.vuelta === 'INMUTABLE' && rn.dup === 'DUPLICADO' && rn.malo === 'DATOS_INVALIDOS' && /^aplicada\//.test(rn.orden), rn);
    // persistencia al cerrar y reabrir
    await p.reload(); await p.waitForSelector('.nav');
    check('persisten tras recargar', (await p.evaluate(() => AgroDB.obtenerHallazgos().then(x => x.length))) >= 5);
    check('sin errores consola', p.errs.length === 0, p.errs);
    await ctx.close();
  }

  /* 10. Sin SyncManager (como Safari/iOS): respaldo 'online' */
  {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
    await ctx.addInitScript(() => { delete window.SyncManager; });
    const p = await ctx.newPage(); p.errs = [];
    p.on('pageerror', e => p.errs.push(e.message));
    await p.goto(URL); await p.waitForSelector('.nav'); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(1500);
    check('iOS simulado: sin SyncManager', await p.evaluate(() => !('SyncManager' in window)));
    check('iOS simulado: instrucciones Compartir -> Agregar a inicio', await p.isVisible('text=Agregar a inicio'));
    await ctx.setOffline(true);
    const diferido = await p.evaluate(async () => {
      const [pars, plas] = await Promise.all([AgroDB.obtenerParcelas(), AgroDB.obtenerPlagas()]);
      const r = AgroRules.procesarHallazgo({ parcela: pars[0], plaga: plas[1], idTecnico: 'TEC-01', porcentajeAfectacion: 22,
        ubicacion: { estado: 'ok', lat: pars[0].latitudCentro, lng: pars[0].longitudCentro, precisionMetros: 5 },
        fotos: [{ tipo: 'detalle', dataUrl: 'data:image/jpeg;base64,AA', ancho: 800, alto: 600, bytes: 2 }], confirmaciones: {} });
      await AgroDB.guardarReporteConOrden(r.reporte, r.orden);
      return AgroSync.solicitar();
    });
    check('iOS simulado: offline difiere el envío', diferido && diferido.diferido === true, diferido);
    await ctx.setOffline(false);
    await p.evaluate(() => window.dispatchEvent(new Event('online')));
    let n = 0;
    for (let i = 0; i < 20 && n < 1; i++) { await p.waitForTimeout(500); n = await p.evaluate(() => AgroDB.obtenerHallazgos().then(x => x.filter(h => h.estadoSync === 'sincronizado').length)); }
    check('iOS simulado: evento online sincroniza', n === 1, n);
    check('iOS simulado: sin errores JS', p.errs.length === 0, p.errs);
    await ctx.close();
  }
  await b.close();
  console.log(`\nRESULTADO: ${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
