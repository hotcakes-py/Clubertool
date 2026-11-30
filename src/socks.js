import net from 'node:net';
import tls from 'node:tls';

/**
 * Cliente SOCKS5 mínimo (sin dependencias) para comprobar la salida de Tor
 * sin necesidad de arrancar el navegador.
 */
export function socks5Connect(proxyPort, host, port, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port: proxyPort });
    let stage = 0;
    let buffer = Buffer.alloc(0);
    let done = false;

    const timer = setTimeout(() => fail(new Error('Tiempo de espera agotado en SOCKS5')), timeoutMs);

    function cleanup() {
      clearTimeout(timer);
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
    }

    function fail(error) {
      if (done) return;
      done = true;
      cleanup();
      socket.destroy();
      reject(error);
    }

    function succeed() {
      if (done) return;
      done = true;
      cleanup();
      resolve(socket);
    }

    function onError(error) {
      fail(error);
    }

    function onClose() {
      fail(new Error('El proxy SOCKS5 cerró la conexión'));
    }

    function onData(chunk) {
      buffer = Buffer.concat([buffer, chunk]);

      if (stage === 0) {
        if (buffer.length < 2) return;
        if (buffer[0] !== 0x05 || buffer[1] !== 0x00) {
          fail(new Error('El proxy no aceptó la autenticación SOCKS5'));
          return;
        }
        buffer = buffer.subarray(2);

        const hostname = host.replace(/^\[|\]$/g, '');
        const hostBuffer = Buffer.from(hostname, 'utf8');
        if (hostBuffer.length > 255) {
          fail(new Error('Nombre de host demasiado largo para SOCKS5'));
          return;
        }

        const request = Buffer.alloc(4 + 1 + hostBuffer.length + 2);
        request[0] = 0x05; // versión
        request[1] = 0x01; // CONNECT
        request[2] = 0x00; // reservado
        request[3] = 0x03; // dominio
        request[4] = hostBuffer.length;
        hostBuffer.copy(request, 5);
        request.writeUInt16BE(port, 5 + hostBuffer.length);
        socket.write(request);
        stage = 1;
        return;
      }

      if (stage === 1) {
        if (buffer.length < 5) return;
        if (buffer[1] !== 0x00) {
          const errors = {
            1: 'fallo general',
            2: 'conexión no permitida',
            3: 'red inalcanzable',
            4: 'host inalcanzable',
            5: 'conexión rechazada',
            6: 'TTL expirado',
            7: 'comando no soportado',
            8: 'tipo de dirección no soportado'
          };
          fail(new Error(`SOCKS5: ${errors[buffer[1]] || `error ${buffer[1]}`}`));
          return;
        }

        const type = buffer[3];
        let length;
        if (type === 0x01) length = 4 + 4 + 2;
        else if (type === 0x04) length = 4 + 16 + 2;
        else length = 4 + 1 + buffer[4] + 2;

        if (buffer.length < length) return;
        const remainder = buffer.subarray(length);
        if (remainder.length) socket.unshift(remainder);
        succeed();
      }
    }

    socket.once('connect', () => {
      socket.write(Buffer.from([0x05, 0x01, 0x00]));
    });
    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('close', onClose);
  });
}

function dechunk(buffer) {
  const chunks = [];
  let offset = 0;
  while (offset < buffer.length) {
    const lineEnd = buffer.indexOf('\r\n', offset);
    if (lineEnd === -1) break;
    const size = parseInt(buffer.subarray(offset, lineEnd).toString('ascii').split(';')[0], 16);
    if (!Number.isFinite(size) || size === 0) break;
    const start = lineEnd + 2;
    chunks.push(buffer.subarray(start, start + size));
    offset = start + size + 2;
  }
  return Buffer.concat(chunks);
}

export async function socksHttpsRequest({
  proxyPort,
  host,
  path = '/',
  method = 'GET',
  body = null,
  headers = {},
  timeoutMs = 20000
}) {
  const rawSocket = await socks5Connect(proxyPort, host, 443, timeoutMs);

  const socket = tls.connect({
    socket: rawSocket,
    servername: host.replace(/^\[|\]$/g, ''),
    rejectUnauthorized: false
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Tiempo de espera agotado en TLS')), timeoutMs);
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  }).catch((error) => {
    socket.destroy();
    throw error;
  });

  const lines = [
    `${method} ${path} HTTP/1.1`,
    `Host: ${host}`,
    'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) TorScan/1.0',
    'Accept: application/json, text/plain, */*',
    'Accept-Language: en-US,en;q=0.8',
    'Connection: close'
  ];
  for (const [key, value] of Object.entries(headers)) lines.push(`${key}: ${value}`);
  if (body != null) lines.push(`Content-Length: ${Buffer.byteLength(body)}`);
  lines.push('', body ?? '');

  socket.write(lines.join('\r\n'));

  const raw = await new Promise((resolve, reject) => {
    const chunks = [];
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(Buffer.concat(chunks));
    }, timeoutMs);

    socket.on('data', (chunk) => chunks.push(chunk));
    socket.once('end', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

  const headerEnd = raw.indexOf('\r\n\r\n');
  if (headerEnd === -1) throw new Error('Respuesta HTTP no válida');

  const head = raw.subarray(0, headerEnd).toString('utf8');
  let payload = raw.subarray(headerEnd + 4);
  const status = Number(head.match(/^HTTP\/\d(?:\.\d)?\s+(\d{3})/)?.[1] || 0);

  if (/transfer-encoding:\s*chunked/i.test(head)) {
    payload = dechunk(payload);
  } else if (/content-encoding:\s*gzip/i.test(head)) {
    const { gunzipSync } = await import('node:zlib');
    try {
      payload = gunzipSync(payload);
    } catch {
      /* dejamos el cuerpo tal cual */
    }
  }

  return { status, headers: head, body: payload.toString('utf8') };
}
