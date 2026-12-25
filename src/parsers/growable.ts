/** Стовпець чисел, що росте без повторного копіювання на кожному елементі. */
export class GrowF64 {
  data: Float64Array;
  length = 0;
  constructor(capacity = 1024) {
    this.data = new Float64Array(capacity);
  }
  push(v: number): void {
    if (this.length === this.data.length) {
      const next = new Float64Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = v;
  }
  done(): Float64Array {
    return this.data.slice(0, this.length);
  }
}

/** Те саме для значень каналів: Float32 удвічі економніший і достатній для відображення. */
export class GrowI32 {
  data: Int32Array;
  length = 0;
  constructor(capacity = 1024) {
    this.data = new Int32Array(capacity);
  }
  push(v: number): void {
    if (this.length === this.data.length) {
      const next = new Int32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = v;
  }
}

export type Progress = (fraction: number) => void;

export class ParseError extends Error {
  /** Ключ перекладу, а не текст: парсер не знає про мову інтерфейсу. */
  readonly code: 'empty' | 'unknown-format' | 'no-messages' | 'no-session' | 'bad-header';
  constructor(code: ParseError['code'], detail = '') {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
  }
}
