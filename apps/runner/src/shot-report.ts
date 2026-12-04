import type { ShotDiff, ShotTake, ShotView } from './shot-browser';
import { StageCheck } from './stage-check';

// 찍은 것으로 내는 디자인 검사 셋 (P4, docs/운영.md 13.4). ResultShots가 부른다.
// - 시안 화면: 시안(draft-N.html)마다 결과 화면과 같은 기계 검사. 떨어지면 AI에게 한 번 더 맡긴다
// - 접근성(axe): 이번 화면 · 시안의 axe-core 위반 중 serious · critical. 떨어지면 한 번 더 맡긴다
// - 바뀐 화면: 앞 버전과 크기마다 견준 바뀐 몫과 바뀐 곳 그림. 늘 통과 (보이기만 한다: 일부러 바꾼 화면이라서)
// biome-ignore lint/complexity/noStaticOnlyClass: 찍은 것의 검사 글을 만드는 한 곳
export class ShotReport {
  static readonly DRAFTS = '시안 화면';
  static readonly A11Y = '접근성(axe)';
  static readonly DIFF = '바뀐 화면';
  private static readonly SHOWN = 10;
  private static readonly SIZE: Readonly<Record<string, string>> = {
    desktop: '데스크톱',
    phone: '폰',
  };

  /** problems: 한 화면의 크기들에서 기계로 본 문제 (ResultShots.problems) */
  static drafts(
    taken: ShotTake,
    drafts: readonly string[],
    problems: (views: readonly ShotView[]) => string[],
  ): StageCheck {
    const found: string[] = [];
    const paths: string[] = [];
    for (const name of drafts) {
      const views = taken.views.filter((v) => v.page === `${name.replace(/\.html?$/i, '')}-`);
      paths.push(...views.map((v) => v.path));
      if (views.length === 0) found.push(`${name}: 찍지 못했어요`);
      for (const p of problems(views)) found.push(`${name}: ${p}`);
    }
    const ok = found.length === 0;
    return StageCheck.advice(
      ShotReport.DRAFTS,
      ok,
      ok ? `${drafts.length}벌` : `문제 ${found.length}개`,
      [
        `러너가 시안을 데스크톱 · 폰으로 찍어 봤어요: ${paths.join(' · ')}.`,
        '시안은 관리자가 그림으로 고르니 둘 다 제대로 보여야 해요. 아래를 고쳐요',
        ...ShotReport.lines(found),
      ].join('\n'),
    );
  }

  /** axe를 돌리지 않았으면(러너에 axe-core가 없음) null */
  static a11y(taken: ShotTake, ran: boolean): StageCheck | null {
    if (!ran) return null;
    const views = taken.views.filter((v) => v.page !== 'before-');
    if (views.length === 0) return null;
    const found = new Set<string>();
    for (const v of views) {
      const at = v.page === '' ? '' : `${v.page.slice(0, -1)}.html: `;
      for (const line of v.a11y) found.add(`${at}${line}`);
    }
    const ok = found.size === 0;
    return StageCheck.advice(
      ShotReport.A11Y,
      ok,
      ok ? '위반 없음' : `위반 ${found.size}개`,
      [
        'axe-core(WCAG 2.1 A · AA)로 찍은 화면을 검사했어요. serious · critical 위반을 고쳐요 (대비 · 이름 없는 단추 · 링크 · 입력 칸의 이름표 · lang)',
        ...ShotReport.lines([...found]),
      ].join('\n'),
    );
  }

  static diff(diffs: readonly ShotDiff[]): StageCheck {
    const parts = diffs.map(
      (d) => `${ShotReport.SIZE[d.name] ?? d.name} ${(d.ratio * 100).toFixed(1)}%`,
    );
    return StageCheck.advice(
      ShotReport.DIFF,
      true,
      parts.join(' · '),
      [
        '앞 버전과 이번 화면을 크기마다 견줬어요 (빨강이 바뀐 곳).',
        '바꾸려던 곳만 바뀌었는지 그림을 열어 봐요. 뜻하지 않게 바뀐 곳이 있으면 고쳐요',
        ...diffs.map((d) => `- ${d.path}`),
      ].join('\n'),
    );
  }

  private static lines(found: readonly string[]): string[] {
    const shown = found.slice(0, ShotReport.SHOWN).map((p) => `- ${p}`);
    if (found.length > shown.length) shown.push(`- 그 밖에 ${found.length - shown.length}개`);
    return shown;
  }
}
