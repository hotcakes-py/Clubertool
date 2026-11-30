import { EventEmitter } from 'node:events';

/**
 * Cliente mínimo del Chrome DevTools Protocol sobre el WebSocket nativo de Node.
 * No usa dependencias externas.
 */
export class CDP extends EventEmitter {
  constructor(url) {
    super();
    this.url = url;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    this.defaultTimeout = 60000;
  }

  async connect(timeoutMs = 15000) {
    if (this.ws) return this;

    const ws = new WebSocket(this.url);
    this.ws = ws;

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Tiempo de espera agotado conectando con Chrome')), timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('No se pudo conectar al WebSocket de Chrome'));
      }, { once: true });
    });

    ws.addEventListener('message', (event) => {
      let msg;
      try {
        const raw = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8');
        msg = JSON.parse(raw);
      } catch {
        return;
      }

      if (msg.id) {
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        this.pending.delete(msg.id);
        if (msg.error) {
          const err = new Error(msg.error.message || 'Error de CDP');
          err.code = msg.error.code;
          pending.reject(err);
        } else {
          pending.resolve(msg.result);
        }
      } else if (msg.method) {
        this.emit('event', msg);
      }
    }, { once: false });

    ws.addEventListener('close', () => {
      this.closed = true;
      for (const pending of this.pending.values()) {
        pending.reject(new Error('La conexión con Chrome se cerró'));
      }
      this.pending.clear();
      this.emit('disconnected');
    });

    return this;
  }

  send(method, params = {}, sessionId, timeoutMs = this.defaultTimeout) {
    if (!this.ws || this.closed) return Promise.reject(new Error('CDP no está conectado'));

    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Tiempo de espera agotado en ${method}`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        }
      });

      try {
        this.ws.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      /* ignorado */
    }
    this.ws = null;
    this.closed = true;
  }
}
