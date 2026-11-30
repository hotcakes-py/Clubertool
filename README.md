# Clubertool

Escaneador web local que abre una pagina a traves de Tor, analiza lo que carga por debajo y muestra una vista previa de la portada y de las paginas internas que va encontrando.

No usa frameworks ni instala dependencias raras: funciona con Node.js, Chrome/Edge en modo headless y el protocolo DevTools.

## Version ejecutable (recomendada)

`dist\Clubertool.exe` es un solo archivo que ya trae el motor Tor, Node.js y todos los recursos. **No hay que instalar nada.**

1. Ten **Google Chrome** o **Microsoft Edge** instalado (Windows ya trae Edge).
2. Haz doble clic en `dist\Clubertool.exe`.
3. La primera vez espera un poco: se descomprime en `%LOCALAPPDATA%\Clubertool` y abre el panel en el navegador.

El icono de Clubertool queda en la bandeja del sistema. Desde ahi puedes volver a abrir el panel, abrir la carpeta de datos o **Detener y salir** (tambien cierra Tor y Chrome).

- El registro de diagnostico esta en `%LOCALAPPDATA%\Clubertool\clubertool.log`.
- La configuracion opcional se edita en `%LOCALAPPDATA%\Clubertool\.env`.
- Como el ejecutable no esta firmado, Windows SmartScreen puede pedir confirmacion la primera vez: pulsa **Mas informacion -> Ejecutar de todas formas**.

### Construir el ejecutable

Requisitos: Windows 10/11 (con .NET Framework 4.8, viene de serie), Node.js para compilar y el paquete de Tor en `tools\tor\`.

```bat
Construir ejecutable.bat
```

El resultado se guarda en `dist\Clubertool.exe`. El script copia Node, la aplicacion y el motor Tor, lo comprime todo y compila un lanzador nativo de Windows que extrae el paquete en `%LOCALAPPDATA%\Clubertool`.

## Desarrollo

1. Instala **Node.js 20 o superior**.
2. Ten **Google Chrome** o **Microsoft Edge** instalado.
3. Haz doble clic en `Iniciar Clubertool.bat` o ejecuta:

```bat
node server.js
```

El panel se abre en `http://127.0.0.1:7777`. Si el puerto esta ocupado, prueba con el siguiente.

Tor se inicia solo al abrir Clubertool. Si no hay un proxy SOCKS5 en `9050`/`9150`/`9250`, usa el motor Tor de `tools\tor\`; si no puede arrancar, muestra un aviso arriba.

## Que analiza

- **Rastreadores**: publicidad, analitica, redes sociales, fingerprinting, tag managers y cookies de terceros.
- **Amenazas**: mineros de criptomonedas, ofuscacion agresiva, `eval`/`atob`, iframes ocultos, formularios de contrasena hacia dominios externos, enlaces a ejecutables y contenido mixto.
- **Peticiones y dominios**: peticiones totales, hosts externos, cookies, redirecciones, certificado TLS y errores de red.
- **Paginas internas**: descubre rutas en `robots.txt`, `sitemap.xml` y enlaces internos. Cada pagina se previsualiza bajo demanda, tambien por Tor.
- **Reputacion**: URLhaus y Google Safe Browsing si configuras las claves.

Cada escaneo genera una captura de la pagina. Las capturas se guardan solo en la memoria RAM del servidor y se descartan solas a los 30 minutos. No se escriben en disco.

## Configuracion opcional

Copia `.env.example` como `.env` y rellena lo que quieras usar. En la version ejecutable, el archivo es `%LOCALAPPDATA%\Clubertool\.env`.

| Variable | Uso |
| --- | --- |
| `URLHAUS_AUTH_KEY` | Consulta el dominio en la lista de malware de URLhaus. Sin clave, la consulta queda desactivada. |
| `GOOGLE_SAFE_BROWSING_KEY` | Consulta Google Safe Browsing. |
| `PORT` | Puerto del panel. Por defecto `7777`. |
| `CLUBERTOOL_NO_OPEN` | Con `1`, no abre el navegador automaticamente al arrancar. |

## Como funciona Tor

- El ejecutable incluye `tor.exe` y sus datos en `tools\tor\`.
- Si ya hay un SOCKS5 externo en los puertos `9050`, `9150` o `9250`, lo reutiliza.
- Tor se inicia automaticamente al abrir la aplicacion y muestra un aviso claro si no puede arrancar.
- Chrome resuelve el DNS a traves de Tor, por lo que tambien puede abrir direcciones `.onion`.
- La IP de salida se verifica contra `check.torproject.org` y se muestra junto al campo de URL.

## API

| Metodo | Ruta | Descripcion |
| --- | --- | --- |
| `GET` | `/api/status` | Estado de Tor, navegador y capturas en RAM. |
| `POST` | `/api/scan` | Inicia un escaneo: `{ "url": "...", "mode": "tor" \| "direct", "quick": false }`. |
| `GET` | `/api/job/:id` | Progreso y resultado del trabajo. |
| `GET` | `/api/shot/:id` | Captura PNG en memoria. |
| `DELETE` | `/api/shots` | Vacia las capturas en RAM. |
| `POST` | `/api/tor/start` | Arranca Tor. |
| `POST` | `/api/tor/setup` | Descarga Tor si falta. |
| `POST` | `/api/tor/stop` | Detiene Tor. |
| `POST` | `/api/tor/check` | Comprueba la IP de salida. |

## Estructura

```
public/            Interfaz (HTML, CSS y JS sin build)
src/browser.js     Lanzamiento de Chrome/Edge headless
src/cdp.js         Cliente minimo del protocolo DevTools
src/page.js        Extraccion de DOM, red y capturas
src/scan.js        Motor de analisis y reputacion
src/tor.js         Deteccion, descarga y arranque de Tor
src/socks.js       Cliente SOCKS5 nativo
src/trackers.js    Base de datos de rastreadores
src/shots.js       Capturas en memoria con caducidad
src/jobs.js        Cola de trabajos y progreso
server.js          Servidor HTTP y API
build/             Lanzador y script de compilacion del ejecutable
dist/              Clubertool.exe listo para usar
```

## Notas

- Un resultado limpio no garantiza que un sitio sea seguro: el analisis es heuristico y no sustituye a un antivirus.
- No se envian datos a ningun servicio salvo las consultas de reputacion que configures.
- El proyecto esta pensado para uso local. No lo expongas directamente a Internet.
- Clubertool incluye Node.js (licencia MIT) y Tor (licencia BSD 3-clause); consulta `LICENCIAS.txt`.