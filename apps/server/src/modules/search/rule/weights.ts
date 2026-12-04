import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { WeightNew, WeightRow } from '../search.tables';
import { WeightsView } from './rule.view';

/** 가중치 한 벌: 칸 이름 → 수 */
export type WeightValues = Readonly<Record<(typeof Weights.KEYS)[number], number>>;

// 가중치 판 (search.weights, docs/검색.md 6.1). 한 벌이 한 판이고 추가만 한다 (트리거).
// 쓰는 판은 seq가 가장 큰 것, 없으면 코드의 기본 판(seq 0). 판정 보정 칸은 S4에서 더한다
export class Weights extends TableEntity<WeightRow, WeightNew> {
  /** 제목 · 한 줄 · 사실 · 카테고리 · 지역 · 날짜 맞음, 새로움, 새로움의 반감기(일) */
  static readonly KEYS = [
    'title',
    'line',
    'facts',
    'category',
    'region',
    'date',
    'fresh',
    'half_life_days',
  ] as const;
  static readonly DEFAULTS: WeightValues = {
    title: 3,
    line: 2,
    facts: 1,
    category: 2,
    region: 2,
    date: 2,
    fresh: 1,
    half_life_days: 14,
  };
  static readonly MAX = 100;

  static open(
    fields: {
      spaceId: string;
      seq: number;
      values: Readonly<Record<string, unknown>>;
      createdBy: WeightRow['created_by'];
    },
    now: Date,
  ): Weights {
    return new Weights(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        seq: fields.seq,
        values: Weights.clean(fields.values),
        created_by: fields.createdBy,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: WeightRow): Weights {
    return new Weights(row);
  }

  /** 판의 값 (빠진 칸은 기본 판의 값) */
  static valuesOf(row: Pick<WeightRow, 'values'> | null): WeightValues {
    return { ...Weights.DEFAULTS, ...((row?.values ?? {}) as Partial<WeightValues>) };
  }

  view(): WeightsView {
    return new WeightsView(this.row);
  }

  /** 모르는 칸 · 0~100 밖의 수는 RuleViolation. 반감기는 1일 이상 (견주기의 후보 가중치도 이 검사) */
  static clean(raw: Readonly<Record<string, unknown>>): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!(Weights.KEYS as readonly string[]).includes(key))
        throw new RuleViolation(`모르는 가중치 칸이에요: ${key} (${Weights.KEYS.join(' · ')})`);
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > Weights.MAX)
        throw new RuleViolation(`${key}는 0~${Weights.MAX}의 수예요`);
      out[key] = value;
    }
    if (Object.keys(out).length === 0) throw new RuleViolation('가중치를 하나 이상 넣어 주세요');
    if (out.half_life_days !== undefined && out.half_life_days < 1)
      throw new RuleViolation('half_life_days는 1 이상이에요');
    return out;
  }
}
