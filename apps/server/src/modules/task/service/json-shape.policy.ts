import { RuleViolation } from '../../platform';

/** 모양 하나 (JSON Schema의 작은 부분) */
type Shape = Record<string, unknown>;

// 바깥 요청의 답 모양 (docs/바깥연결.md 3장, 2026-12-07): JSON Schema 가운데 자주 쓰는 작은 부분만 라이브러리 없이 본다.
// 받는 열쇠: type · properties · required · additionalProperties(false만) · items · enum · const ·
// minLength · maxLength · minimum · maximum · minItems · maxItems, 설명용 title · description.
// 모르는 열쇠는 요청 때 거절한다 (보낸 쪽이 검사되는 줄 알고 넘어가지 않게). pattern은 받지 않는다 (정규식이 서버를 붙잡을 수 있다)
export class JsonShape {
  static readonly SIZE_MAX = 16 * 1024;
  static readonly DEPTH_MAX = 10;
  /** 한 번에 알리는 문제 수 */
  static readonly PROBLEMS_MAX = 20;
  private static readonly TYPES = [
    'object',
    'array',
    'string',
    'number',
    'integer',
    'boolean',
    'null',
  ];
  private static readonly KEYS = new Set([
    'type',
    'properties',
    'required',
    'additionalProperties',
    'items',
    'enum',
    'const',
    'minLength',
    'maxLength',
    'minimum',
    'maximum',
    'minItems',
    'maxItems',
    'title',
    'description',
  ]);

  /** 요청의 모양이 이 검사기로 볼 수 있는 것인가. 아니면 RuleViolation (까닭 output_schema) */
  static assertSchema(schema: unknown): void {
    if (Buffer.byteLength(JSON.stringify(schema)) > JsonShape.SIZE_MAX)
      throw JsonShape.bad(`${JsonShape.SIZE_MAX / 1024}KB 이하여야 해요`);
    JsonShape.walk(schema, '$', 0);
  }

  /** 값이 모양에 맞지 않는 곳 ("$.title: 글이어야 해요"). 맞으면 빈 목록 */
  static problems(value: unknown, schema: unknown): string[] {
    const out: string[] = [];
    JsonShape.check(value, schema as Shape, '$', out);
    return out.slice(0, JsonShape.PROBLEMS_MAX);
  }

  /** 답 글에서 JSON 하나: 그대로, 아니면 ``` 울타리 안. 아니면 undefined */
  static parse(text: string): unknown {
    const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(text)?.[1];
    for (const candidate of [text.trim(), fenced?.trim()]) {
      if (!candidate) continue;
      try {
        return JSON.parse(candidate) as unknown;
      } catch {
        // 다음 후보
      }
    }
    return undefined;
  }

  private static walk(schema: unknown, path: string, depth: number): void {
    if (depth > JsonShape.DEPTH_MAX)
      throw JsonShape.bad(`${path}: ${JsonShape.DEPTH_MAX}겹까지예요`);
    if (typeof schema !== 'object' || schema === null || Array.isArray(schema))
      throw JsonShape.bad(`${path}: 객체여야 해요`);
    const s = schema as Shape;
    for (const key of Object.keys(s))
      if (!JsonShape.KEYS.has(key)) throw JsonShape.bad(`${path}: ${key}는 검사하지 않는 열쇠예요`);
    const types = s.type === undefined ? [] : Array.isArray(s.type) ? s.type : [s.type];
    for (const t of types)
      if (!JsonShape.TYPES.includes(String(t)))
        throw JsonShape.bad(`${path}: 모르는 type ${String(t)}`);
    if (
      s.required !== undefined &&
      !(Array.isArray(s.required) && s.required.every((r) => typeof r === 'string'))
    )
      throw JsonShape.bad(`${path}: required는 글 목록이에요`);
    if (s.additionalProperties !== undefined && s.additionalProperties !== false)
      throw JsonShape.bad(`${path}: additionalProperties는 false만 받아요`);
    if (s.enum !== undefined && !Array.isArray(s.enum))
      throw JsonShape.bad(`${path}: enum은 목록이에요`);
    for (const key of ['minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum'])
      if (s[key] !== undefined && typeof s[key] !== 'number')
        throw JsonShape.bad(`${path}: ${key}는 수예요`);
    if (s.properties !== undefined) {
      if (typeof s.properties !== 'object' || s.properties === null || Array.isArray(s.properties))
        throw JsonShape.bad(`${path}: properties는 객체예요`);
      for (const [name, sub] of Object.entries(s.properties))
        JsonShape.walk(sub, `${path}.${name}`, depth + 1);
    }
    if (s.items !== undefined) JsonShape.walk(s.items, `${path}[]`, depth + 1);
  }

  private static check(value: unknown, s: Shape, path: string, out: string[]): void {
    if (out.length >= JsonShape.PROBLEMS_MAX) return;
    const types = s.type === undefined ? null : Array.isArray(s.type) ? s.type : [s.type];
    if (types && !types.some((t) => JsonShape.isType(value, String(t)))) {
      out.push(`${path}: ${types.join(' · ')}이어야 해요`);
      return;
    }
    if (s.const !== undefined && JSON.stringify(value) !== JSON.stringify(s.const))
      out.push(`${path}: ${JSON.stringify(s.const)}이어야 해요`);
    if (Array.isArray(s.enum) && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(value)))
      out.push(`${path}: ${s.enum.map((e) => JSON.stringify(e)).join(' · ')} 중 하나여야 해요`);
    if (typeof value === 'string') {
      if (typeof s.minLength === 'number' && value.length < s.minLength)
        out.push(`${path}: ${s.minLength}자 이상이어야 해요`);
      if (typeof s.maxLength === 'number' && value.length > s.maxLength)
        out.push(`${path}: ${s.maxLength}자 이하여야 해요 (${value.length}자)`);
    }
    if (typeof value === 'number') {
      if (typeof s.minimum === 'number' && value < s.minimum)
        out.push(`${path}: ${s.minimum} 이상이어야 해요`);
      if (typeof s.maximum === 'number' && value > s.maximum)
        out.push(`${path}: ${s.maximum} 이하여야 해요`);
    }
    if (Array.isArray(value)) {
      if (typeof s.minItems === 'number' && value.length < s.minItems)
        out.push(`${path}: ${s.minItems}개 이상이어야 해요`);
      if (typeof s.maxItems === 'number' && value.length > s.maxItems)
        out.push(`${path}: ${s.maxItems}개 이하여야 해요`);
      if (s.items)
        for (const [i, item] of value.entries())
          JsonShape.check(item, s.items as Shape, `${path}[${i}]`, out);
    }
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      const obj = value as Record<string, unknown>;
      for (const name of (s.required as string[] | undefined) ?? [])
        if (!(name in obj)) out.push(`${path}.${name}: 빠졌어요`);
      const props = (s.properties ?? {}) as Record<string, Shape>;
      for (const [name, sub] of Object.entries(props))
        if (name in obj) JsonShape.check(obj[name], sub, `${path}.${name}`, out);
      if (s.additionalProperties === false)
        for (const name of Object.keys(obj))
          if (!(name in props)) out.push(`${path}.${name}: 모양에 없는 칸이에요`);
    }
  }

  private static isType(value: unknown, type: string): boolean {
    if (type === 'null') return value === null;
    if (type === 'array') return Array.isArray(value);
    if (type === 'object')
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    if (type === 'integer') return Number.isInteger(value);
    return typeof value === type;
  }

  private static bad(message: string): RuleViolation {
    return new RuleViolation(`output.schema ${message}`).because('output_schema');
  }
}
