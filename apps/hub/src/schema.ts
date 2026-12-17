// protocol.v1.json이 쓰는 JSON Schema의 작은 부분만 보는 검사기 (라이브러리 없이).
// type · properties · required · additionalProperties(false) · enum · minLength · maxLength · minimum · maximum ·
// items · maxItems · format(uuid) · oneOf · $ref(#/$defs/…). 그 밖의 칸은 모른다고 멈춘다 (조용히 넘기지 않는다)

export interface Schema {
  readonly type?: string | readonly string[];
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly enum?: readonly unknown[];
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly items?: Schema;
  readonly maxItems?: number;
  readonly format?: string;
  readonly oneOf?: readonly Schema[];
  readonly $ref?: string;
  readonly $comment?: string;
}

const KNOWN = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  'enum',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'items',
  'maxItems',
  'format',
  'oneOf',
  '$ref',
  '$comment',
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 검사기 하나 = 스키마 파일 하나 ($defs를 안다) */
export class SchemaCheck {
  constructor(private readonly defs: Readonly<Record<string, Schema>>) {}

  /** 어긋난 곳의 목록. 비면 맞다 */
  problems(schema: Schema, value: unknown, at = '$'): string[] {
    const out: string[] = [];
    this.walk(schema, value, at, out);
    return out;
  }

  private walk(schema: Schema, value: unknown, at: string, out: string[]): void {
    for (const key of Object.keys(schema))
      if (!KNOWN.has(key)) throw new Error(`스키마의 모르는 칸이에요: ${key} (${at})`);
    if (schema.$ref) {
      this.walk(this.ref(schema.$ref), value, at, out);
      return;
    }
    if (schema.oneOf) {
      const fits = schema.oneOf.filter((s) => this.problems(s, value, at).length === 0).length;
      if (fits !== 1) out.push(`${at}: 맞는 모양이 ${fits}개예요 (하나여야 해요)`);
      return;
    }
    if (schema.enum && !schema.enum.includes(value)) {
      out.push(`${at}: ${schema.enum.join(' · ')} 중 하나여야 해요`);
      return;
    }
    if (schema.type !== undefined) {
      const types = typeof schema.type === 'string' ? [schema.type] : schema.type;
      if (!types.some((t) => SchemaCheck.is(t, value))) {
        out.push(`${at}: ${types.join(' · ')}여야 해요`);
        return;
      }
    }
    if (typeof value === 'string') this.text(schema, value, at, out);
    if (typeof value === 'number') this.number(schema, value, at, out);
    if (Array.isArray(value)) this.list(schema, value, at, out);
    else if (typeof value === 'object' && value !== null)
      this.object(schema, value as Record<string, unknown>, at, out);
  }

  private text(schema: Schema, value: string, at: string, out: string[]): void {
    if (schema.minLength !== undefined && value.length < schema.minLength)
      out.push(`${at}: ${schema.minLength}자 이상이어야 해요`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      out.push(`${at}: ${schema.maxLength}자까지예요`);
    if (schema.format === 'uuid' && !UUID.test(value)) out.push(`${at}: uuid여야 해요`);
  }

  private number(schema: Schema, value: number, at: string, out: string[]): void {
    if (schema.minimum !== undefined && value < schema.minimum)
      out.push(`${at}: ${schema.minimum} 이상이에요`);
    if (schema.maximum !== undefined && value > schema.maximum)
      out.push(`${at}: ${schema.maximum} 이하예요`);
  }

  private list(schema: Schema, value: readonly unknown[], at: string, out: string[]): void {
    if (schema.maxItems !== undefined && value.length > schema.maxItems)
      out.push(`${at}: ${schema.maxItems}개까지예요`);
    const items = schema.items;
    if (!items) return;
    for (const [i, v] of value.entries()) this.walk(items, v, `${at}[${i}]`, out);
  }

  private object(
    schema: Schema,
    value: Readonly<Record<string, unknown>>,
    at: string,
    out: string[],
  ): void {
    for (const key of schema.required ?? [])
      if (value[key] === undefined) out.push(`${at}.${key}: 꼭 있어야 해요`);
    const props = schema.properties ?? {};
    for (const [key, v] of Object.entries(value)) {
      const inner = props[key];
      if (inner) this.walk(inner, v, `${at}.${key}`, out);
      else if (schema.additionalProperties === false) out.push(`${at}.${key}: 모르는 칸이에요`);
    }
  }

  private ref(ref: string): Schema {
    const name = ref.startsWith('#/$defs/') ? ref.slice('#/$defs/'.length) : null;
    const found = name === null ? undefined : this.defs[name];
    if (!found) throw new Error(`스키마의 모르는 참조예요: ${ref}`);
    return found;
  }

  private static is(type: string, value: unknown): boolean {
    if (type === 'null') return value === null;
    if (type === 'array') return Array.isArray(value);
    if (type === 'object')
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    if (type === 'integer') return Number.isInteger(value);
    if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
    if (type === 'string' || type === 'boolean') return typeof value === type;
    throw new Error(`스키마의 모르는 type이에요: ${type}`);
  }
}
