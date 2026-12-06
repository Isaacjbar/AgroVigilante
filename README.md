# AgroVigilante

PWA offline-first para inspección y reporte de incidencias fitosanitarias en parcelas agrícolas.
JavaScript vanilla, sin frameworks ni librerías PWA/BD (sin Workbox, Dexie, PouchDB ni idb) y **sin `async`/`await`**: toda la asincronía usa `new Promise()`, `.then()`, `.catch()` y `Promise.all()`.

Enunciado y reparto completos: [`context/Context.md`](context/Context.md).

## Ejecución local

```bash
python3 -m http.server 8080 --bind 127.0.0.1
# abrir http://127.0.0.1:8080/  (localhost cuenta como origen seguro para service worker y cámara)
node test/rules.test.js   # pruebas de las reglas de negocio
URL=http://127.0.0.1:8080/ node test/e2e.cjs   # E2E a click (requiere playwright-core y ffmpeg)
```

## Despliegue en GitHub Pages

Settings → Pages → Source: `main` / root. Todas las rutas son relativas (`./`), así que funciona bajo `https://<usuario>.github.io/<repo>/`. El `scope` del manifest y del service worker es `./`.

## Módulos y archivos

| Archivo | Responsabilidad |
|---|---|
| `manifest.json`, `icons/`, `index.html` | Instalación (standalone, iconos 192/512, `apple-touch-icon`) |
| `sw.js` | App Shell, estrategias de caché, evento `sync` |
| `app.js` | Registro del SW, `beforeinstallprompt`, instrucciones iOS, conectividad, carga de catálogos |
| `db-helper.js` | IndexedDB con promesas, Outbox transaccional, RN-07 |
| `geo-helper.js`, `camera-helper.js` | GPS (RN-01) y cámara + compresión (RN-03, RN-04) |
| `business-rules.js` | RN-02, RN-05, RN-06 (funciones puras, con pruebas) |
| `sync-helper.js`, `dashboard.js` | Sincronización y tablero regional |
| `ui.js`, `styles.css` | Interfaz y flujo de captura |

## IndexedDB (`agrovigilante`, versión 1)

| Store | Clave | Índices |
|---|---|---|
| `parcelas_productores` | `idParcela` | |
| `catalogo_plagas` | `codigoPlaga` | |
| `outbox_hallazgos` | `folioHallazgo` | `idParcela`, `estadoSync`, `timestampCaptura` |
| `bitacora_tratamientos` | `folioOrden` | `folioHallazgoOrigen` (único), `estatusAplicacion` |

- `ReporteCampo` (`outbox_hallazgos`): `folioHallazgo`, `idParcela`, `idTecnico`, `codigoPlaga`, `cultivo`, `timestampCaptura`, `coordenadasFoco {lat,lng,precisionMetros}` (o `null` con plan B), `surcoCuadrante`, `validacionParcela` (`dentro_predio`/`fuera_predio`/`sin_validar`), `porcentajeAfectacion`, `severidad`, `requiereCuarentena`, `banderas[]` (`baja_precision_gps`, `foco_colindante_confirmado`), `fotos[]` (`{tipo, dataUrl JPEG 0.7, ancho, alto, bytes}`), `estadoSync` (`pendiente`/`sincronizado`).
- `OrdenTratamiento` (`bitacora_tratamientos`): `folioOrden`, `folioHallazgoOrigen`, `hectareasATratar`, `insumoSugerido`, `cantidadTotalInsumo`, `requiereCuarentena`, `estatusAplicacion` (`pendiente_aplicar` → `en_aplicacion` → `aplicada`).
- Reporte y orden se guardan en **una sola transacción**.
- Campos adicionales respecto al enunciado: `cultivo`, `surcoCuadrante`, `banderas`, `sincronizadoEn`.

## Reglas fitosanitarias

| Regla | Implementación |
|---|---|
| RN-01 | `enableHighAccuracy: true`; `accuracy > 25 m` exige confirmación y guarda `baja_precision_gps`; si el GPS falla se pide surco/cuadrante (no se inventan coordenadas) |
| RN-02 | Distancia haversine al centroide; mayor a `radioMaxMetros` → `fuera_predio` y confirmación de foco colindante. Se calcula con cualquier coordenada obtenida (también con baja precisión confirmada) |
| RN-03 | 1 a 2 fotos en vivo; no hay selector de archivos |
| RN-04 | Canvas oculto, máx. 800 px de ancho, JPEG calidad 0.7 |
| RN-05 | 1–15 % leve, 16–40 % moderado, >40 % crítico; plaga cuarentenaria → crítico + alerta roja + `requiereCuarentena` |
| RN-06 | Moderado/crítico generan orden: `hectareasATratar × dosisPorHectarea` (por defecto toda la superficie; si se indica un área afectada, esa). La orden se crea congelada; solo cambia `estatusAplicacion` |
| RN-07 | Tras `sincronizado`, `editarHallazgo` rechaza con `INMUTABLE`; no hay camino de vuelta a `pendiente` |

## Estrategias de caché (`sw.js`)

- **App Shell**: Cache First, precargado en `install`.
- **Parcelas, técnicos, plagas e imágenes de referencia**: Cache First con TTL de 24 h (cabecera `x-sw-timestamp`). Si el TTL venció y no hay red se sirve la copia vencida antes que una pantalla vacía.
- **Imágenes de referencia**: máximo 30, expulsión FIFO por `x-sw-timestamp`.
- **Boletín regional y reportes consolidados**: Network First con respaldo de caché.
- **Actualizaciones:** como el App Shell es Cache First, hay que subir `VERSION` en `sw.js` en cada despliegue; `activate` borra las cachés de versiones anteriores.
- Los errores de cuota al cachear se capturan sin romper la app.

## Sincronización

1. Al guardar, la app registra `sync-hallazgos` (Background Sync). `sw.js` procesa el evento `sync`, incluso con la app cerrada.
2. Sin `SyncManager` (Safari/iOS) se usa `window.addEventListener('online')`.
3. Un lock (`navigator.locks`, o bandera en memoria) evita envíos duplicados si coinciden ambos eventos; además el servidor simulado es idempotente por folio.
4. Un reporte pasa a `sincronizado` solo con respuesta válida; si falla sigue `pendiente` y se reintenta.
5. Mensajes `postMessage` al cliente: `SYNC_INICIADA`, `SYNC_COMPLETADA {sincronizados, fallidos}`, `SYNC_ERROR`.

**Limitación:** GitHub Pages no tiene backend. El servidor y los archivos `data/boletin-regional.json` y `data/reportes-consolidados.json` son **simulados**; la interfaz indica su fuente. Para un backend real se reemplaza `AgroSync.enviarAlServidor`.

## Privacidad

No se pide ubicación ni cámara al iniciar. Cada una se solicita tras una tarjeta de pre-permiso y una acción explícita. Los `MediaStreamTrack` se detienen con `track.stop()` al capturar, cancelar o cambiar de pantalla.

## Autoría

El módulo de geolocalización y cámara (asignado a José Leonardo en `context/04-Leonardo.md`) quedó a cargo de Isaac. Reparto de commits entre Isaac (PWA, helpers de hardware, integración), Oscar (IndexedDB y datos), Christian (interfaz) y Alexis (reglas, sincronización y tablero).
