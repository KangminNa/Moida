// 카드뉴스 템플릿의 슬롯 (작업장 W4b, docs/작업장.md 15.2): html의 data-slot="이름" 칸.
// 그림 슬롯은 같은 태그에 data-slot-type="image". 이름은 영문으로 시작하는 1~40자 (a-z 0-9 _ -).
// HTML 파서 없이 태그 하나씩 본다: 슬롯의 이름 · 종류만 알면 되고, 채우기는 서버 브라우저가 DOM으로 한다
export class TemplateSlots {
  private static readonly TAG =
    /<[a-z][^>]*\sdata-slot\s*=\s*["']([a-z][a-z0-9_-]{0,39})["'][^>]*>/gi;
  private static readonly IMAGE = /\sdata-slot-type\s*=\s*["']image["']/i;

  private constructor(readonly slots: readonly { name: string; type: 'text' | 'image' }[]) {}

  /** html의 슬롯들 (같은 이름은 처음 것의 종류로 하나) */
  static of(html: string | null): TemplateSlots {
    const found = new Map<string, 'text' | 'image'>();
    for (const m of (html ?? '').matchAll(TemplateSlots.TAG)) {
      const name = m[1] ?? '';
      if (!found.has(name)) found.set(name, TemplateSlots.IMAGE.test(m[0]) ? 'image' : 'text');
    }
    return new TemplateSlots([...found].map(([name, type]) => ({ name, type })));
  }

  get empty(): boolean {
    return this.slots.length === 0;
  }

  /** 슬롯 하나의 종류 (없으면 null) */
  typeOf(name: string): 'text' | 'image' | null {
    return this.slots.find((s) => s.name === name)?.type ?? null;
  }

  toJSON() {
    return this.slots;
  }
}
