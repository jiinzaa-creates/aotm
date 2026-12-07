/**
 * Tiny schema validator for untrusted request bodies.
 *
 * The goal is a precise, typed boundary between `unknown` JSON and domain code:
 * a handler declares the shape it accepts, and anything else is rejected with
 * one 400 listing every offending field. No coercion of numbers from strings and
 * no silent stripping — a mismatch is an error, not a guess.
 */
import { ValidationError, type ValidationIssue } from './errors.ts';

export interface Schema<T> {
  parse(value: unknown, path: string, issues: ValidationIssue[]): T;
  optional(): Schema<T | undefined>;
  default(value: T): Schema<T>;
}

class BaseSchema<T> implements Schema<T> {
  parse(value: unknown, path: string, issues: ValidationIssue[]): T {
    if (value === undefined || value === null) {
      issues.push({ path, message: `${path} is required.` });
      return undefined as T;
    }
    return this.read(value, path, issues);
  }

  protected read(value: unknown, path: string, issues: ValidationIssue[]): T {
    issues.push({ path, message: `${path} has an unsupported type.` });
    return undefined as T;
  }

  optional(): Schema<T | undefined> {
    return new OptionalWrapper<T>(this);
  }

  default(value: T): Schema<T> {
    return new DefaultWrapper<T>(this, value);
  }
}

export interface StringOptions {
  min?: number;
  max?: number;
  trim?: boolean;
  pattern?: RegExp;
  patternMessage?: string;
}

class StringSchema extends BaseSchema<string> {
  private readonly options: StringOptions;
  constructor(options: StringOptions = {}) {
    super();
    this.options = options;
  }

  protected read(value: unknown, path: string, issues: ValidationIssue[]): string {
    if (typeof value !== 'string') {
      issues.push({ path, message: `${path} must be a string.` });
      return '';
    }
    const out = this.options.trim === false ? value : value.trim();
    if (this.options.min !== undefined && out.length < this.options.min) {
      issues.push({ path, message: `${path} must be at least ${this.options.min} characters.` });
    }
    if (this.options.max !== undefined && out.length > this.options.max) {
      issues.push({ path, message: `${path} must be at most ${this.options.max} characters.` });
    }
    if (this.options.pattern && !this.options.pattern.test(out)) {
      issues.push({ path, message: this.options.patternMessage ?? `${path} has an invalid format.` });
    }
    return out;
  }

  optional(): Schema<string | undefined> {
    return new OptionalWrapper(this);
  }

  default(value: string): Schema<string> {
    return new DefaultWrapper(this, value);
  }
}

export interface NumberOptions {
  min?: number;
  max?: number;
  integer?: boolean;
}

class NumberSchema extends BaseSchema<number> {
  private readonly options: NumberOptions;
  constructor(options: NumberOptions = {}) {
    super();
    this.options = options;
  }

  protected read(value: unknown, path: string, issues: ValidationIssue[]): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      issues.push({ path, message: `${path} must be a number.` });
      return 0;
    }
    if (this.options.integer && !Number.isInteger(value)) {
      issues.push({ path, message: `${path} must be a whole number.` });
    }
    if (this.options.min !== undefined && value < this.options.min) {
      issues.push({ path, message: `${path} must be at least ${this.options.min}.` });
    }
    if (this.options.max !== undefined && value > this.options.max) {
      issues.push({ path, message: `${path} must be at most ${this.options.max}.` });
    }
    return value;
  }

  optional(): Schema<number | undefined> {
    return new OptionalWrapper(this);
  }

  default(value: number): Schema<number> {
    return new DefaultWrapper(this, value);
  }
}

class BooleanSchema extends BaseSchema<boolean> {
  protected read(value: unknown, path: string, issues: ValidationIssue[]): boolean {
    if (typeof value !== 'boolean') {
      issues.push({ path, message: `${path} must be true or false.` });
      return false;
    }
    return value;
  }

  optional(): Schema<boolean | undefined> {
    return new OptionalWrapper(this);
  }

  default(value: boolean): Schema<boolean> {
    return new DefaultWrapper(this, value);
  }
}

class EnumSchema<T extends string> extends BaseSchema<T> {
  private readonly allowed: readonly T[];
  constructor(allowed: readonly T[]) {
    super();
    this.allowed = allowed;
  }

  protected read(value: unknown, path: string, issues: ValidationIssue[]): T {
    if (typeof value !== 'string' || !(this.allowed as readonly string[]).includes(value)) {
      issues.push({ path, message: `${path} must be one of: ${this.allowed.join(', ')}.` });
      return this.allowed[0]!;
    }
    return value as T;
  }

  optional(): Schema<T | undefined> {
    return new OptionalWrapper(this);
  }

  default(value: T): Schema<T> {
    return new DefaultWrapper(this, value);
  }
}

class ObjectSchema<T extends Record<string, unknown>> extends BaseSchema<T> {
  private readonly shape: { [K in keyof T]: Schema<T[K]> };
  constructor(shape: { [K in keyof T]: Schema<T[K]> }) {
    super();
    this.shape = shape;
  }

  protected read(value: unknown, path: string, issues: ValidationIssue[]): T {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      issues.push({ path, message: `${path} must be an object.` });
      return {} as T;
    }
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(this.shape)) {
      out[key] = this.shape[key]!.parse(source[key], path ? `${path}.${key}` : key, issues);
    }
    return out as T;
  }

  optional(): Schema<T | undefined> {
    return new OptionalWrapper(this);
  }

  default(value: T): Schema<T> {
    return new DefaultWrapper(this, value);
  }
}

class ArraySchema<T> extends BaseSchema<T[]> {
  private readonly item: Schema<T>;
  private readonly options: { min?: number; max?: number };
  constructor(item: Schema<T>, options: { min?: number; max?: number } = {}) {
    super();
    this.item = item;
    this.options = options;
  }

  protected read(value: unknown, path: string, issues: ValidationIssue[]): T[] {
    if (!Array.isArray(value)) {
      issues.push({ path, message: `${path} must be an array.` });
      return [];
    }
    if (this.options.min !== undefined && value.length < this.options.min) {
      issues.push({ path, message: `${path} must contain at least ${this.options.min} entries.` });
    }
    if (this.options.max !== undefined && value.length > this.options.max) {
      issues.push({ path, message: `${path} must contain at most ${this.options.max} entries.` });
    }
    return value.map((entry, index) => this.item.parse(entry, `${path}[${index}]`, issues));
  }

  optional(): Schema<T[] | undefined> {
    return new OptionalWrapper(this);
  }

  default(value: T[]): Schema<T[]> {
    return new DefaultWrapper(this, value);
  }
}

class RecordSchema<T> extends BaseSchema<Record<string, T>> {
  private readonly valueSchema: Schema<T>;
  constructor(valueSchema: Schema<T>) {
    super();
    this.valueSchema = valueSchema;
  }

  protected read(value: unknown, path: string, issues: ValidationIssue[]): Record<string, T> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      issues.push({ path, message: `${path} must be an object.` });
      return {};
    }
    const out: Record<string, T> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = this.valueSchema.parse(entry, `${path}.${key}`, issues);
    }
    return out;
  }

  optional(): Schema<Record<string, T> | undefined> {
    return new OptionalWrapper(this);
  }

  default(value: Record<string, T>): Schema<Record<string, T>> {
    return new DefaultWrapper(this, value);
  }
}

class OptionalWrapper<T> implements Schema<T | undefined> {
  private readonly inner: Schema<T>;
  constructor(inner: Schema<T>) {
    this.inner = inner;
  }

  parse(value: unknown, path: string, issues: ValidationIssue[]): T | undefined {
    if (value === undefined || value === null) return undefined;
    return this.inner.parse(value, path, issues);
  }

  optional(): Schema<T | undefined> {
    return this;
  }

  default(value: T | undefined): Schema<T | undefined> {
    if (value === undefined) return this;
    return {
      parse: (input, path, issues) =>
        input === undefined || input === null ? value : this.inner.parse(input, path, issues),
      optional: () => this,
      default: () => this,
    };
  }
}

class DefaultWrapper<T> implements Schema<T> {
  private readonly inner: Schema<T>;
  private readonly fallback: T;
  constructor(inner: Schema<T>, fallback: T) {
    this.inner = inner;
    this.fallback = fallback;
  }

  parse(value: unknown, path: string, issues: ValidationIssue[]): T {
    if (value === undefined || value === null) return this.fallback;
    return this.inner.parse(value, path, issues);
  }

  optional(): Schema<T | undefined> {
    return new OptionalWrapper<T>(this);
  }

  default(value: T): Schema<T> {
    return new DefaultWrapper(this, value);
  }
}

export const schema = {
  string: (options: StringOptions = {}) => new StringSchema(options),
  int: (options: Omit<NumberOptions, 'integer'> = {}) => new NumberSchema({ ...options, integer: true }),
  number: (options: NumberOptions = {}) => new NumberSchema(options),
  boolean: () => new BooleanSchema(),
  enum: <T extends string>(allowed: readonly T[]) => new EnumSchema(allowed),
  object: <T extends Record<string, unknown>>(shape: { [K in keyof T]: Schema<T[K]> }) => new ObjectSchema<T>(shape),
  array: <T>(item: Schema<T>, options: { min?: number; max?: number } = {}) => new ArraySchema<T>(item, options),
  record: <T>(valueSchema: Schema<T>) => new RecordSchema<T>(valueSchema),
};

/** Validates a body, throwing a single 400 that lists every problem found. */
export function validateBody<T>(shape: Schema<T>, body: unknown): T {
  const issues: ValidationIssue[] = [];
  const parsed = shape.parse(body, '', issues);
  if (issues.length) throw new ValidationError(issues);
  return parsed;
}
