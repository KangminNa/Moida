import type { AppCodeBase } from './app-code-base';
import { AppManifestCheck } from './app-manifest-check';
import { AppRulesCheck } from './app-rules-check';
import { DesignCheck } from './design-check';
import { DesignDocCheck } from './design-doc-check';
import { MapCreditCheck } from './map-credit-check';
import { StageCheck } from './stage-check';

/** 검사할 파일 하나: 앞 코드의 것이거나 AI가 낸 것. text는 읽은 글(HTML · CSS · moida.json)만, 못 읽었으면 null */
export class AppCodeEntry {
  constructor(
    readonly name: string,
    readonly size: number,
    readonly text: string | null,
  ) {}
}

// 앱 코드를 고치는 만들기 일의 검사 (스토어 1-6c, docs/스토어.md 9.6 · 9.13). 앞 코드 위에 AI가 낸 파일을 얹은 모양을 본다.
// 앱은 모두 정적 앱이다 (2026-11-28 템플릿 앱 없앰): 파일이 그대로 나가므로 묶음 규칙(서버의 AppCodeBundle · PageFiles와 같은 한도:
// 500개 · 합 20MB · 경로 여섯 마디 · HTML 하나 1MB · index.html)과 선언서(moida.json, AppManifestCheck)만 본다.
// 폴더가 든 결과는 app.zip 하나로 내고, 그 안이 묶음 전체다 (packed).
// 떨어지면 JobRun이 AI에게 한 번 더 맡긴다 (검증 고리 V). 그래도 묶음이 틀리면 MakeStage가 일을 실패로 끝낸다.
// biome-ignore lint/complexity/noStaticOnlyClass: 앱 코드 묶음 검사 한 곳. MakeStage가 부른다
export class AppCodeCheck {
  static readonly ENTRY = 'index.html';
  /** 폴더가 든 묶음 전체를 내는 zip의 이름 (서버의 AppCodeService.BUILD_ZIP) */
  static readonly PACKED = 'app.zip';
  /** 묶음의 한도 (서버의 PageFiles.NESTED_MAX · DEPTH_MAX · PATH_MAX, AppCodeBundle.BYTES_MAX · HTML_BYTES_MAX) */
  static readonly FILES_MAX = 500;
  static readonly DEPTH_MAX = 6;
  static readonly PATH_MAX = 300;
  static readonly BYTES_MAX = 20 * 1024 * 1024;
  static readonly HTML_BYTES_MAX = 1024 * 1024;
  /** 검사 이름: 일을 실패로 끝낼 것 */
  static readonly BUNDLE = '앱 코드 묶음';
  private static readonly HTML = /\.html$/i;
  /** AI에게 보일 문제 줄 수 */
  private static readonly SHOWN = 20;

  static isHtml(name: string): boolean {
    return AppCodeCheck.HTML.test(name);
  }

  /** 앞 코드 위에 낸 파일을 얹은 모양의 검사. made가 비면 검사하지 않는다 (결과물 파일 검사가 떨어진다) */
  static checks(base: AppCodeBase, made: readonly AppCodeEntry[]): StageCheck[] {
    if (made.length === 0) return [];
    const all = new Map<string, AppCodeEntry>();
    for (const f of base.files) all.set(f.name, new AppCodeEntry(f.name, f.size, f.text));
    for (const f of made) all.set(f.name, f);
    const checks = [
      AppCodeCheck.bundle([...all.values()], made, base.kind),
      // 앱 코드 규칙 (references/app-rules.md): 이번에 낸 파일만 따진다 (앞 버전의 파일을 다시 따지지 않는다)
      AppRulesCheck.check([...all.values()], new Set(made.map((f) => f.name))),
    ];
    // 디자인 기준 (references/design.md): 낸 HTML · CSS가 있을 때만
    const design = DesignCheck.check(made, [...all.values()]);
    if (design) checks.push(design);
    // 디자인 문서 (references/design-research.md): 화면을 냈으면 묶음에 design.md가 있어야 한다
    const doc = DesignDocCheck.check(made, [...all.values()]);
    if (doc) checks.push(doc);
    // 지도 출처 표시 (docs/지도.md MP-3): 낸 CSS가 지도 위의 출처 · 로고를 숨기면
    const credit = MapCreditCheck.check(made);
    if (credit) checks.push(credit);
    return checks;
  }

  /**
   * app.zip을 낸 일: zip 안이 묶음 전체다 (스토어 9.13). 앞 코드에서 내용을 받지 못한 파일(그림 · 큰 파일)은 zip에 없어도
   * 서버가 남긴다. entries: zip 안의 파일 (moida.json · design.md만 글까지). 읽지 못한 zip이면 null
   */
  static packed(base: AppCodeBase, entries: readonly AppCodeEntry[] | null): StageCheck[] {
    const zip = AppCodeCheck.PACKED;
    if (entries === null)
      return [
        AppCodeCheck.seen(
          AppCodeCheck.BUNDLE,
          [`${zip}을 읽지 못했어요 (20MB까지의 보통 zip으로, 암호 없이)`],
          '',
          '',
        ),
      ];
    const inside = new Set(entries.map((f) => f.name));
    const kept = base.files
      .filter((f) => f.text === null && !inside.has(f.name))
      .map((f) => new AppCodeEntry(f.name, f.size, null));
    const checks = [
      AppCodeCheck.bundle([...kept, ...entries], entries, base.kind),
      AppRulesCheck.check([...kept, ...entries], null),
    ];
    const doc = DesignDocCheck.check(entries, [
      ...base.files
        .map((f) => new AppCodeEntry(f.name, f.size, f.text))
        .filter((f) => !inside.has(f.name)),
      ...entries,
    ]);
    if (doc) checks.push(doc);
    return checks;
  }

  /** 일을 실패로 끝낼 검사(묶음 · 앱 코드 규칙)가 떨어졌는가 */
  static fatal(checks: readonly StageCheck[]): StageCheck | null {
    return (
      checks.find(
        (c) => !c.ok && (c.name === AppCodeCheck.BUNDLE || c.name === AppRulesCheck.NAME),
      ) ?? null
    );
  }

  /** kind: 앱의 종류 (커뮤니티 앱은 늘 회원이 있다) */
  private static bundle(
    all: readonly AppCodeEntry[],
    made: readonly AppCodeEntry[],
    kind: string,
  ): StageCheck {
    const problems: string[] = [];
    const bytes = all.reduce((sum, f) => sum + f.size, 0);
    if (all.length > AppCodeCheck.FILES_MAX)
      problems.push(`파일은 ${AppCodeCheck.FILES_MAX}개까지예요 (모두 ${all.length}개)`);
    if (bytes > AppCodeCheck.BYTES_MAX) problems.push('파일은 합쳐 20MB까지예요');
    const big = all.find(
      (f) => AppCodeCheck.isHtml(f.name) && f.size > AppCodeCheck.HTML_BYTES_MAX,
    );
    if (big) problems.push(`HTML 파일 하나는 1MB까지예요: ${big.name}`);
    const bad = all.find((f) => {
      const parts = f.name.split('/');
      return (
        f.name.length > AppCodeCheck.PATH_MAX ||
        parts.length > AppCodeCheck.DEPTH_MAX ||
        parts.some((part) => part === '' || part.startsWith('.') || part.length > 120)
      );
    });
    if (bad)
      problems.push(
        `쓸 수 없는 이름이에요: ${bad.name} (경로는 파일까지 ${AppCodeCheck.DEPTH_MAX}마디, ${AppCodeCheck.PATH_MAX}자까지, 숨김 파일 없이)`,
      );
    if (!all.some((f) => f.name === AppCodeCheck.ENTRY))
      problems.push(`${AppCodeCheck.ENTRY}가 없어요 (앱의 첫 화면)`);
    const manifest = AppManifestCheck.pick(made);
    if (manifest)
      problems.push(
        ...AppManifestCheck.problems(manifest.text, kind, new Set(all.map((f) => f.name))),
      );
    const size = bytes < 1024 ? `${bytes}B` : `${Math.round(bytes / 1024)}KB`;
    return AppCodeCheck.seen(AppCodeCheck.BUNDLE, problems, `${all.length}개 · ${size}`, '');
  }

  private static seen(
    name: string,
    problems: readonly string[],
    ok: string,
    why: string,
  ): StageCheck {
    if (problems.length === 0) return StageCheck.seen(name, true, ok, '');
    const shown = problems.slice(0, AppCodeCheck.SHOWN);
    const more = problems.length - shown.length;
    const lines = [why, ...shown.map((p) => `- ${p}`), more > 0 ? `- 외 ${more}개` : '']
      .filter(Boolean)
      .join('\n');
    return StageCheck.seen(name, false, `문제 ${problems.length}개`, lines);
  }
}
