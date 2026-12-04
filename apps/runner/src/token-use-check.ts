import type { AppCodeEntry } from './app-code-check';

/** CSS 선언 하나 */
class TokenDecl {
  constructor(
    readonly prop: string,
    readonly value: string,
    readonly custom: boolean,
  ) {}
}

// 토큰 밖 색 · 크기 (P4, docs/운영.md 13.4의 기계 검사 첫째). 디자인 기준 검사(DesignCheck)의 한 갈래다.
// 묶음이 색 토큰(값이 색인 --이름)을 두었으면 이번에 낸 HTML · CSS의 보통 속성에 바로 쓴 색(#hex · rgb() · hsl())을 짚는다:
// 화면의 색은 var(--…)로 토큰을 쓴다. 그림자 · 테두리 없는 꾸밈(box-shadow · text-shadow · filter)과 투명 · currentColor는 넘어간다.
// 글자 크기 토큰(이름에 size · font · text · fs가 든 --이름)을 두었으면 font-size의 px · rem 값도 짚는다.
// 토큰이 없는 묶음(한 장짜리 슬라이드 등)은 묻지 않는다: 쓸 토큰이 없다
// biome-ignore lint/complexity/noStaticOnlyClass: 토큰 쓰기 검사 한 곳. DesignCheck가 부른다
export class TokenUse {
  private static readonly COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i;
  private static readonly LENGTH = /^-?\d*\.?\d+(px|rem|em)$/i;
  private static readonly SKIP = new Set([
    'box-shadow',
    'text-shadow',
    'filter',
    'mask',
    'content',
  ]);
  private static readonly PER_FILE = 3;

  /** made: 이번에 낸 파일, all: 묶음 전체 (토큰은 앞 코드의 tokens.css에 있을 수 있다) */
  static problems(made: readonly AppCodeEntry[], all: readonly AppCodeEntry[]): string[] {
    const defs = all
      .flatMap((f) => TokenUse.declarations(f.name, f.text ?? ''))
      .filter((d) => d.custom);
    const colors = defs.some((d) => TokenUse.COLOR.test(d.value));
    const sizes = defs.some(
      (d) => /size|font|text|fs/i.test(d.prop) && TokenUse.LENGTH.test(d.value.trim()),
    );
    if (!colors && !sizes) return [];
    const problems: string[] = [];
    for (const f of made) {
      const found: string[] = [];
      for (const d of TokenUse.declarations(f.name, f.text ?? '')) {
        if (d.custom || TokenUse.SKIP.has(d.prop) || /\b(var|url)\(/i.test(d.value)) continue;
        const color = colors ? TokenUse.COLOR.exec(d.value) : null;
        if (color) found.push(`${d.prop}: ${d.value.trim()}`);
        else if (sizes && d.prop === 'font-size' && TokenUse.LENGTH.test(d.value.trim()))
          found.push(`font-size: ${d.value.trim()}`);
      }
      const unique = [...new Set(found)];
      if (unique.length === 0) continue;
      const shown = unique.slice(0, TokenUse.PER_FILE).join(' · ');
      const more =
        unique.length > TokenUse.PER_FILE ? ` 외 ${unique.length - TokenUse.PER_FILE}곳` : '';
      problems.push(`${f.name}: 토큰 밖 값 ${shown}${more} (var(--토큰)으로)`);
    }
    return problems;
  }

  /** CSS 선언들: CSS 파일은 통째로, HTML은 <style> 안과 style="" 속성 */
  private static declarations(name: string, text: string): TokenDecl[] {
    const css = /\.css$/i.test(name)
      ? [text]
      : /\.html?$/i.test(name)
        ? [
            ...[...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1] ?? ''),
            ...[...text.matchAll(/\sstyle\s*=\s*"([^"]*)"/gi)].map((m) => m[1] ?? ''),
          ]
        : [];
    const found: TokenDecl[] = [];
    for (const chunk of css) {
      const plain = chunk.replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of plain.matchAll(/(?:^|[;{\s])(--[\w-]+|[a-z-]+)\s*:\s*([^;{}]+)/gi)) {
        const prop = (m[1] ?? '').toLowerCase();
        const value = m[2] ?? '';
        // 고르개의 가상 클래스(a:hover {)는 값이 {에서 끊겨 이름만 남는다: 값에 색이 없으니 짚지 않는다
        found.push(new TokenDecl(prop, value, prop.startsWith('--')));
      }
    }
    return found;
  }
}
