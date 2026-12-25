/**
 * Each stage returns { value, diagnostics } to report errors without throwing (ARCHITECTURE §4.3).
 * Codes are stable. Messages use the selected language, which defaults to English.
 */
export type DiagnosticLevel = 'error' | 'warn' | 'info';

export interface Diagnostic {
  level: DiagnosticLevel;
  code: string;
  message: string;
  /** Location in the configuration, such as proxies[3] or rules[12]. */
  path?: string;
  params?: Record<string, string | number>;
}

export interface Result<T> {
  value: T;
  diagnostics: Diagnostic[];
}

export class DiagnosticBag {
  readonly items: Diagnostic[] = [];

  add(
    level: DiagnosticLevel,
    code: string,
    message: string,
    path?: string,
    params?: Record<string, string | number>,
  ): void {
    const item: Diagnostic = { level, code, message };
    if (path !== undefined) item.path = path;
    if (params !== undefined) item.params = params;
    this.items.push(item);
  }

  error(code: string, message: string, path?: string, params?: Record<string, string | number>) {
    this.add('error', code, message, path, params);
  }

  warn(code: string, message: string, path?: string, params?: Record<string, string | number>) {
    this.add('warn', code, message, path, params);
  }

  info(code: string, message: string, path?: string, params?: Record<string, string | number>) {
    this.add('info', code, message, path, params);
  }

  merge(other: readonly Diagnostic[]): void {
    this.items.push(...other);
  }

  get hasErrors(): boolean {
    return this.items.some((d) => d.level === 'error');
  }
}
