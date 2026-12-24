// JSON에서 읽은 값의 모양 보기

export type Rec = Record<string, unknown>;

export const rec = (value: unknown): Rec | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : null;

export const str = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;
