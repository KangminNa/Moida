import type { Locator, Page } from 'playwright-core';
import { HandError } from '../hands';

// 접근성 표 (H2): Playwright의 AI용 aria 표(`[ref=e12]`)를 읽고 비밀 칸을 걸러 낸다 (원칙 8).
// 표에는 입력 칸의 값이 실리므로 비밀번호 · 카드 · 인증 번호 칸은 값을 지우고 [secure]만 남긴다.
// 대상 찾기: ref(표에서 본 것) · role+name(Moda가 미리 쓴 것) · text(보이는 글). ref는 누르기 직전에
// 표를 다시 읽어 역할 · 이름이 그대로인지 본다 (아니면 stale_target, Freefall)

/** 값을 가질 수 있는 역할 (표에서 `: 값`이 붙는다) */
const VALUE_ROLES = /^(\s*- )(textbox|searchbox|combobox|spinbutton)\b/;
const REF = /\[ref=([a-z0-9]+)\]/;

/** 비밀 칸인가 (브라우저 안에서 돈다) */
function secretField(el: Element): boolean {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  const type = el instanceof HTMLInputElement ? el.type.toLowerCase() : '';
  const auto = (el.getAttribute('autocomplete') ?? '').toLowerCase();
  return (
    type === 'password' || /\b(cc-[a-z-]+|one-time-code|current-password|new-password)\b/.test(auto)
  );
}

export class BrowserTree {
  /** 마지막 표에서 본 ref → "역할 \"이름\"" */
  private seen = new Map<string, string>();

  /** 걸러 낸 표. max를 넘으면 자르고 그렇다고 적는다 */
  async read(page: Page, max: number): Promise<string> {
    const raw = await page.ariaSnapshot({ mode: 'ai', timeout: 5000 });
    const lines: string[] = [];
    const seen = new Map<string, string>();
    for (const line of raw.split('\n')) {
      const ref = REF.exec(line)?.[1];
      let out = line;
      if (ref && VALUE_ROLES.test(line) && (await BrowserTree.secret(page, ref)))
        out = `${line.replace(/: .*$/, '').replace(/:$/, '')} [secure]`;
      if (ref) seen.set(ref, BrowserTree.identity(out));
      lines.push(out);
    }
    this.seen = seen;
    const text = lines.join('\n');
    return text.length > max
      ? `${text.slice(0, max)}\n… (표가 길어 잘랐어요. tree { within }으로 좁혀 보세요)`
      : text;
  }

  /** args의 대상 → 하나의 Locator. 없으면 not_found, 여럿이면 ambiguous, ref가 바뀌었으면 stale_target */
  async target(page: Page, args: Readonly<Record<string, unknown>>): Promise<Locator> {
    const ref = typeof args.ref === 'string' ? args.ref : null;
    if (ref) {
      const was = this.seen.get(ref);
      if (!was)
        throw new HandError('stale_target', `${ref}는 지난 표에 없어요. tree로 다시 보세요`);
      await this.read(page, Number.MAX_SAFE_INTEGER);
      if (this.seen.get(ref) !== was)
        throw new HandError('stale_target', `${ref}가 바뀌었어요 (전: ${was}). tree로 다시 보세요`);
      return page.locator(`aria-ref=${ref}`);
    }
    const nth = typeof args.nth === 'number' ? args.nth : null;
    let found: Locator;
    if (typeof args.role === 'string') {
      const name = typeof args.name === 'string' ? args.name : undefined;
      found = page.getByRole(args.role as Parameters<Page['getByRole']>[0], { name, exact: true });
      if (name && (await BrowserTree.count(found)) === 0)
        found = page.getByRole(args.role as Parameters<Page['getByRole']>[0], { name });
    } else if (typeof args.text === 'string') {
      found = page.getByText(args.text);
    } else {
      throw new HandError(
        'not_found',
        '대상이 없어요: ref · role+name · text 가운데 하나를 주세요',
      );
    }
    const count = await BrowserTree.count(found);
    const what = JSON.stringify({ role: args.role, name: args.name, text: args.text });
    if (count === 0) throw new HandError('not_found', `찾지 못했어요: ${what}`);
    if (nth !== null) {
      if (nth < 0 || nth >= count)
        throw new HandError('not_found', `${what}는 ${count}개예요 (nth ${nth})`);
      return found.nth(nth);
    }
    if (count > 1) {
      const visible = found.locator('visible=true');
      if ((await visible.count()) === 1) return visible;
      throw new HandError('ambiguous', `${what}가 ${count}개예요. nth나 ref로 골라 주세요`);
    }
    return found;
  }

  /** 대상이 비밀 칸인가 */
  static async isSecret(target: Locator): Promise<boolean> {
    return target.evaluate(secretField).catch(() => false);
  }

  /** 대상의 이름 (단추 · 링크 글 · aria-label · 값) */
  static async nameOf(target: Locator): Promise<string> {
    return target
      .evaluate((el) => {
        const e = el as HTMLElement;
        const label = e.getAttribute('aria-label') ?? e.getAttribute('title') ?? '';
        const value = e instanceof HTMLInputElement && /submit|button/.test(e.type) ? e.value : '';
        return `${label} ${e.innerText ?? ''} ${value}`.trim().slice(0, 200);
      })
      .catch(() => '');
  }

  /** 대상이 속한 폼의 제출 단추 이름들 (Enter · 제출 단추가 무엇을 하는지) */
  static async formSubmits(target: Locator): Promise<string[]> {
    return target
      .evaluate((el) => {
        const form = (el as HTMLElement).closest('form');
        if (!form) return [];
        return Array.from(form.querySelectorAll('button, input[type=submit]'))
          .filter((b) => (b as HTMLButtonElement).type === 'submit')
          .map((b) =>
            `${(b as HTMLElement).innerText ?? ''} ${(b as HTMLInputElement).value ?? ''} ${b.getAttribute('aria-label') ?? ''}`.trim(),
          );
      })
      .catch(() => []);
  }

  /** 잠깐(1.5초) 나타나기를 기다리며 센다 */
  private static async count(found: Locator): Promise<number> {
    const until = Date.now() + 1500;
    for (;;) {
      const n = await found.count();
      if (n > 0 || Date.now() > until) return n;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  private static secret(page: Page, ref: string): Promise<boolean> {
    return BrowserTree.isSecret(page.locator(`aria-ref=${ref}`));
  }

  /** 줄의 역할과 이름 ("button \"보내기\"") */
  private static identity(line: string): string {
    const m = /^\s*- ([a-z]+)(?: "((?:[^"\\]|\\.)*)")?/.exec(line);
    return m ? `${m[1]} "${m[2] ?? ''}"` : line.trim();
  }
}
