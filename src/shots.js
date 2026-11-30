import crypto from 'node:crypto';

/**
 * Almacén de capturas EN MEMORIA. Nada se escribe al disco.
 * Las capturas se descartan solas por antigüedad o cuando se llena el cupo.
 */
class ShotStore {
  constructor({ maxBytes = 96 * 1024 * 1024, ttlMs = 30 * 60 * 1000, maxItems = 80 } = {}) {
    this.maxBytes = maxBytes;
    this.ttlMs = ttlMs;
    this.maxItems = maxItems;
    this.items = new Map();
    this.bytes = 0;
  }

  put(buffer, meta = {}) {
    const id = crypto.randomUUID();
    this.items.set(id, {
      id,
      buffer,
      createdAt: Date.now(),
      meta
    });
    this.bytes += buffer.length;
    this.#prune();
    return id;
  }

  get(id) {
    const item = this.items.get(id);
    if (!item) return null;
    if (Date.now() - item.createdAt > this.ttlMs) {
      this.items.delete(id);
      this.bytes -= item.buffer.length;
      return null;
    }
    return item;
  }

  clear() {
    this.items.clear();
    this.bytes = 0;
  }

  stats() {
    return { count: this.items.size, bytes: this.bytes };
  }

  #prune() {
    const now = Date.now();
    for (const [id, item] of this.items) {
      if (now - item.createdAt > this.ttlMs) {
        this.items.delete(id);
        this.bytes -= item.buffer.length;
      }
    }
    while (this.items.size > this.maxItems) {
      const oldest = this.items.keys().next().value;
      const item = this.items.get(oldest);
      this.items.delete(oldest);
      this.bytes -= item.buffer.length;
    }
    while (this.bytes > this.maxBytes && this.items.size > 0) {
      const oldest = this.items.keys().next().value;
      const item = this.items.get(oldest);
      this.items.delete(oldest);
      this.bytes -= item.buffer.length;
    }
  }
}

export const shots = new ShotStore();
