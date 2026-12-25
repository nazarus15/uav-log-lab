export interface Change {
  what: string;
  risk: string;
  success: string;
  rollback: string;
}

export interface RuleText {
  title: string;
  /** Що це означає простими словами. */
  means: string;
  /** Чому саме така впевненість, за ключем `why`. */
  why: Record<string, string>;
  causes: string[];
  /** Перевірки від найдешевшої. */
  checks: string[];
  /** Кандидат на одну невелику зміну налаштувань. */
  change?: Change;
  /** Заміни для окремих випадків, за ключем `alt` діагнозу. */
  alt?: Record<string, Partial<Pick<RuleText, 'means' | 'causes' | 'checks' | 'change'>>>;
}
