import type { Api, Reply } from './protocol.ts';

export class LogError extends Error {
  readonly code: string;
  constructor(code: string, detail: string) {
    super(detail);
    this.code = code;
  }
}

interface Pending {
  resolve: (v: never) => void;
  reject: (e: Error) => void;
  progress: ((f: number) => void) | undefined;
}

/** Один екземпляр — один воркер — один лог. */
export class LogClient {
  private readonly worker = new Worker(new URL('./log.worker.ts', import.meta.url), { type: 'module' });
  private readonly pending = new Map<number, Pending>();
  private seq = 0;

  constructor() {
    this.worker.onmessage = (e: MessageEvent<Reply>) => {
      const r = e.data;
      const p = this.pending.get(r.id);
      if (!p) return;
      if ('progress' in r) {
        p.progress?.(r.progress);
        return;
      }
      this.pending.delete(r.id);
      if (r.ok) p.resolve(r.value as never);
      else p.reject(new LogError(r.code, r.detail));
    };
    this.worker.onerror = (e) => this.fail(new LogError('internal', e.message));
  }

  call<K extends keyof Api>(call: K, args: Api[K]['in'], progress?: (f: number) => void): Promise<Api[K]['out']> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as Pending['resolve'], reject, progress });
      this.worker.postMessage({ id, call, args });
    });
  }

  stop(): void {
    this.worker.terminate();
    this.fail(new LogError('cancelled', ''));
  }

  private fail(e: Error): void {
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }
}
