# Clubertool

EscÃ¡ner web local que abre una pÃ¡gina a travÃ©s de Tor, analiza lo que carga por debajo y muestra una vista previa de la portada y de las pÃ¡ginas internas que descubre.

No usa frameworks ni instala dependencias: funciona con Node.js, Chrome/Edge en modo headless y el protocolo DevTools.

## VersiÃ³n ejecutable (recomendada)

`dist\Clubertool.exe` es un Ãºnico archivo que ya incluye el motor Tor, Node.js y todos los recursos de la aplicaciÃ³n. **No hay que instalar nada**.

1. Ten **Google Chrome** o **Microsoft Edge** instalado (Windows ya trae Edge).
2. Haz doble clic en `dist\Clubertool.exe`.
3. Espera unos segundos la primera vez: el programa se descomprime en `%LOCALAPPDATA%\Clubertool` y abre el panel en el navegador.

El icono de Clubertool queda en la bandeja del sistema. Desde ahÃ­ puedes volver a abrir el panel, abrir la carpeta de datos o **Detener y salir** (tambiÃ©n cierra Tor y Chrome).

- La aplicaciÃ³n se actualiza sola cuando ejecutas una versiÃ³n nueva del `.exe`.
- El registro de diagnÃ³stico estÃ¡ en `%LOCALAPPDATA%\Clubertool\clubertool.log`.
- La configuraciÃ³n opcional se edita en `%LOCALAPPDATA%\Clubertool\.env`.
- Al ser un ejecutable sin firma digital, Windows SmartScreen puede pedir confirmaciÃ³n la primera vez: pulsa **MÃ¡s informaciÃ³n â†’ Ejecutar de todas formas**.

### Construir el ejecutable

Requisitos: Windows 10/11 (con .NET Framework 4.8, incluido de serie), Node.js instalado para compilar y el paquete de Tor en `tools\tor\`.

```bat
Construir ejecutable.bat
```

El resultado se guarda en `dist\Clubertool.exe`. El script copia Node, la aplicaciÃ³n y el motor Tor, comprime todo y compila un lanzador nativo de Windows que extrae el paquete en `%LOCALAPPDATA%\Clubertool`.

## Desarrollo

1. Instala **Node.js 20 o superior**.
2. Ten **Google Chrome** o **Microsoft Edge** instalado.
3. Haz doble clic en `Iniciar Clubertool.bat` o ejecuta:

```bat
node server.js
```

El panel se abre en `http://127.0.0.1:7777`. Si el puerto estÃ¡ ocupado, prueba con el siguiente.

Tor se inicia automáticamente al abrir Clubertool. Si no hay un proxy SOCKS5 en `9050`/`9150`/`9250`, usa el motor Tor de `tools\tor\`; si no se puede iniciar, muestra un aviso en la parte superior.

## QuÃ© analiza

- **Rastreadores**: publicidad, analÃ­tica, redes sociales, fingerprinting, tag managers y cookies de terceros.
- **Amenazas**: mineros de criptomonedas, ofuscaciÃ³n agresiva, `eval`/`atob`, iframes ocultos, formularios de contraseÃ±a hacia dominios externos, enlaces a ejecutables y contenido mixto.
- **Peticiones y dominios**: peticiones totales, hosts externos, cookies, redirecciones, certificado TLS y errores de red.
- **PÃ¡ginas internas**: descubre rutas en `robots.txt`, `sitemap.xml` y enlaces internos. Cada pÃ¡gina se previsualiza bajo demanda, tambiÃ©n por Tor.
- **ReputaciÃ³n**: URLhaus y Google Safe Browsing si se configuran las claves.

Cada escaneo genera una captura de la pÃ¡gina. Las capturas se guardan Ãºnicamente en la memoria RAM del servidor y se descartan automÃ¡ticamente a los 30 minutos. No se escriben en disco.

## ConfiguraciÃ³n opcional

Copia `.env.example` como `.env` y rellena lo que quieras usar. En la versiÃ³n ejecutable, el archivo es `%LOCALAPPDATA%\Clubertool\.env`.

| Variable | Uso |
| --- | --- |
| `URLHAUS_AUTH_KEY` | Consulta el dominio en la lista de malware de URLhaus. Sin clave, la consulta queda desactivada. |
| `GOOGLE_SAFE_BROWSING_KEY` | Consulta Google Safe Browsing. |
| `PORT` | Puerto del panel. Por defecto `7777`. |
| `CLUBERTOOL_NO_OPEN` | Con `1`, no abre el navegador automÃ¡ticamente al arrancar. |

## CÃ³mo funciona Tor

- El ejecutable incluye `tor.exe` y sus datos en `tools\tor\`.
- Si ya hay un SOCKS5 externo en los puertos `9050`, `9150` o `9250`, lo reutiliza.
- Tor se inicia automáticamente al abrir la aplicación y muestra un aviso claro si no puede arrancar.
- Chrome resuelve el DNS a travÃ©s de Tor, por lo que tambiÃ©n puede abrir direcciones `.onion`.
- La IP de salida se verifica contra `check.torproject.org` y se muestra junto al campo de URL.

## API

| MÃ©todo | Ruta | DescripciÃ³n |
| --- | --- | --- |
| `GET` | `/api/status` | Estado de Tor, navegador y capturas en RAM. |
| `POST` | `/api/scan` | Inicia un escaneo: `{ "url": "...", "mode": "tor" \| "direct", "quick": false }`. |
| `GET` | `/api/job/:id` | Progreso y resultado del trabajo. |
| `GET` | `/api/shot/:id` | Captura PNG en memoria. |
| `DELETE` | `/api/shots` | VacÃ­a las capturas en RAM. |
| `POST` | `/api/tor/start` | Arranca Tor. |
| `POST` | `/api/tor/setup` | Descarga Tor si falta. |
| `POST` | `/api/tor/stop` | Detiene Tor. |
| `POST` | `/api/tor/check` | Comprueba la IP de salida. |

## Estructura

```
public/            Interfaz (HTML, CSS y JS sin build)
src/browser.js     Lanzamiento de Chrome/Edge headless
src/cdp.js         Cliente mÃ­nimo del protocolo DevTools
src/page.js        ExtracciÃ³n de DOM, red y capturas
src/scan.js        Motor de anÃ¡lisis y reputaciÃ³n
src/tor.js         DetecciÃ³n, descarga y arranque de Tor
src/socks.js       Cliente SOCKS5 nativo
src/trackers.js    Base de datos de rastreadores
src/shots.js       Capturas en memoria con caducidad
src/jobs.js        Cola de trabajos y progreso
server.js          Servidor HTTP y API
build/             Lanzador y script de compilaciÃ³n del ejecutable
dist/              Clubertool.exe listo para usar
```

## Notas

- Un resultado limpio no garantiza que un sitio sea seguro: el anÃ¡lisis es heurÃ­stico y no sustituye a un antivirus.
- No se envÃ­an datos a ningÃºn servicio salvo las consultas de reputaciÃ³n que configures.
- El proyecto estÃ¡ pensado para uso local. No lo expongas directamente a Internet.
- Clubertool incluye Node.js (licencia MIT) y Tor (licencia BSD 3-clause); consulta `LICENCIAS.txt`.
