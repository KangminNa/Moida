import { PickedDesign } from './handoff-inputs';
import type { Job } from './job';
import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/** 일감의 단계 이름 (서버의 work_items.stage 값 목록과 같은 차례) */
const STAGE_NAMES: Readonly<Record<string, string>> = {
  plan: '기획',
  design: '디자인',
  architect: '설계',
  build: '구현',
  test: '테스트',
  review: '검토',
  ship: '배포',
};

/**
 * 일감 (next_jobs의 work_item, docs/운영.md 13.3 P3): 이 일이 속한 열린 일감의 단계 · 완료 조건.
 * 프로젝트 지도 다음, 할 일보다 앞에 그린다 (틀 work-item). 없으면 단락이 없다
 */
export class JobWorkItem {
  private constructor(
    readonly id: string,
    readonly title: string,
    readonly kind: string,
    readonly stage: string | null,
    readonly stages: readonly string[],
    readonly description: string,
    readonly doneWhen: readonly string[],
    /** 관리자가 시안 고르기 카드에서 고른 시안 결과물 (P4). 없으면 null */
    readonly design: string | null,
    /** 고른 시안의 찍은 그림 (K3b-1: 코드 칸이 inputs/handoff/시안/에 받는다) */
    private readonly shots: readonly [string | null, string | null] = [null, null],
    /** 마지막 설계서 판 (P8, docs/운영.md D29: Moda가 직접 쓴 핵심 설계). 없으면 null */
    private readonly spec: { revision: number; body: string; by: string } | null = null,
  ) {}

  static of(job: Job): JobWorkItem | null {
    return job.notes.find((n): n is JobWorkItem => n instanceof JobWorkItem) ?? null;
  }

  /** 코드 칸에 받을 시안 (고른 것이 없으면 null) */
  get picked(): PickedDesign | null {
    return this.design === null ? null : new PickedDesign(this.design, ...this.shots);
  }

  static from(raw: Json): JobWorkItem | null {
    const value = raw.field('work_item');
    if (typeof value !== 'object' || value === null) return null;
    const item = raw.child('work_item');
    const id = item.optionalText('id') ?? '';
    if (id === '') return null;
    const list = (key: string) => (Array.isArray(item.field(key)) ? item.texts(key) : []);
    return new JobWorkItem(
      id,
      item.optionalText('title')?.trim() ?? '',
      item.optionalText('kind') ?? '',
      item.optionalText('stage') ?? null,
      list('stages'),
      item.optionalText('description')?.trim() ?? '',
      list('done_when'),
      item.optionalText('design_output_id') ?? null,
      [
        item.optionalText('design_desktop_id') ?? null,
        item.optionalText('design_phone_id') ?? null,
      ],
      JobWorkItem.specOf(item),
    );
  }

  /** 설계서 판: 글이 있을 때만 */
  private static specOf(item: Json): { revision: number; body: string; by: string } | null {
    const value = item.field('spec');
    if (typeof value !== 'object' || value === null) return null;
    const spec = item.child('spec');
    const body = spec.optionalText('body')?.trim() ?? '';
    if (body === '') return null;
    return {
      revision: spec.optionalNumber('revision') ?? 0,
      body,
      by: spec.optionalText('by') === 'owner' ? '관리자' : 'Moda 에이전트',
    };
  }

  /** 지시문 단락 (틀 work-item): 단계 흐름은 한 줄, 지금 단계는 [ ]로 */
  part(prompts: PromptPack): string {
    const plan = this.stages.length === 0 ? Object.keys(STAGE_NAMES) : this.stages;
    return prompts.fill('work-item', {
      id: this.id,
      title: this.title,
      kind: this.kind,
      stage: this.stage === null ? null : (STAGE_NAMES[this.stage] ?? this.stage),
      flow: plan
        .map((s) => (s === this.stage ? `[${STAGE_NAMES[s] ?? s}]` : (STAGE_NAMES[s] ?? s)))
        .join(' → '),
      description: this.description === '' ? null : this.description,
      doneWhen: this.doneWhen.length === 0 ? null : this.doneWhen.map((d) => `- ${d}`).join('\n'),
      design: this.design,
      spec: this.spec?.body ?? null,
      specRevision: this.spec?.revision ?? null,
      specBy: this.spec?.by ?? null,
    });
  }
}
