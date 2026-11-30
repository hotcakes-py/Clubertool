import crypto from 'node:crypto';

/**
 * Cola de trabajos en memoria con progreso paso a paso.
 * Permite que la interfaz muestre el avance sin bloquear la petición HTTP.
 */
export class JobQueue {
  constructor({ concurrency = 2, keep = 40 } = {}) {
    this.concurrency = concurrency;
    this.keep = keep;
    this.jobs = new Map();
    this.queue = [];
    this.active = 0;
  }

  create(meta, runner) {
    const id = crypto.randomUUID();
    const now = Date.now();
    const job = {
      id,
      ...meta,
      status: 'queued',
      createdAt: now,
      startedAt: null,
      finishedAt: null,
      progress: 0,
      step: { key: 'cola', label: 'En cola…', state: 'pending', at: now },
      steps: [],
      result: null,
      error: null,
      code: null
    };

    this.jobs.set(id, job);
    this.queue.push({ job, runner });
    this.#prune();
    this.#pump();
    return id;
  }

  get(id) {
    return this.jobs.get(id) || null;
  }

  #pump() {
    while (this.active < this.concurrency && this.queue.length > 0) {
      const item = this.queue.shift();
      this.active++;
      this.#run(item).finally(() => {
        this.active--;
        this.#pump();
      });
    }
  }

  async #run({ job, runner }) {
    job.status = 'running';
    job.startedAt = Date.now();

    const step = (key, label, progress) => {
      if (job.status !== 'running') return;

      const last = job.steps[job.steps.length - 1];
      if (last && last.key === key && last.state === 'active') {
        last.label = label;
        last.at = Date.now();
        job.step = last;
        if (typeof progress === 'number') job.progress = Math.max(job.progress, Math.min(99, progress));
        return;
      }

      for (const existing of job.steps) {
        if (existing.state === 'active') existing.state = 'done';
      }

      if (typeof progress === 'number') job.progress = Math.max(job.progress, Math.min(99, progress));

      const entry = { key, label, state: 'active', at: Date.now() };
      job.steps.push(entry);
      if (job.steps.length > 30) job.steps.splice(0, job.steps.length - 30);
      job.step = entry;
    };

    try {
      const result = await runner({ step, job });
      job.result = result;
      job.status = 'done';
      job.progress = 100;
      job.finishedAt = Date.now();
      for (const existing of job.steps) {
        if (existing.state === 'active') existing.state = 'done';
      }
      job.step = { key: 'listo', label: 'Análisis completado', state: 'done', at: Date.now() };
      job.steps.push(job.step);
    } catch (error) {
      job.status = 'error';
      job.error = error?.message || String(error);
      job.code = error?.code || null;
      job.finishedAt = Date.now();
      for (const existing of job.steps) {
        if (existing.state === 'active') existing.state = 'error';
      }
      job.step = { key: 'error', label: job.error, state: 'error', at: Date.now() };
      job.steps.push(job.step);
      if (process.env.CLUBERTOOL_DEBUG) console.error('[scan]', error);
    }
  }

  #prune() {
    if (this.jobs.size <= this.keep) return;
    const finished = [...this.jobs.values()]
      .filter((job) => job.status === 'done' || job.status === 'error')
      .sort((a, b) => a.createdAt - b.createdAt);

    while (this.jobs.size > this.keep && finished.length > 0) {
      this.jobs.delete(finished.shift().id);
    }
  }
}
