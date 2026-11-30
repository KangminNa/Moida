import type { ButtonRef } from './browser-page';
import type { FrameScope, FrameScopes } from './frame-scopes';

/** 버튼 요소에서 돌리는 확인: 보이는 자리로 옮기고, 자리 · 가장 위의 요소인지 · 켜져 있는지 · 지문의 재료 */
const INSPECT = `function () {
  this.scrollIntoView({ block: 'center', inline: 'center' });
  const r = this.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const top = document.elementFromPoint(x, y);
  const form = this.form || this.closest('form');
  const style = getComputedStyle(this);
  return {
    box: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
    center: { x, y },
    onTop: top === this || this.contains(top),
    visible: r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none',
    enabled: !this.disabled && this.getAttribute('aria-disabled') !== 'true',
    tag: this.tagName.toLowerCase(),
    type: (this.getAttribute('type') || '').toLowerCase(),
    action: String((this.hasAttribute('formaction') && this.formAction) || this.href || (form && form.action) || ''),
    method: String((form && form.method) || '').toLowerCase(),
    text: String(this.innerText || this.value || '').trim().slice(0, 200),
  };
}`;

export type Inspected = {
  /** 찾은 요소의 DOM 노드 (그 프레임 연결의 backendNodeId. 파일 칸에 파일을 넣을 때, 2026-11-30) */
  node?: number;
  /** 탭 화면 기준 자리 (iframe 안이면 iframe의 자리를 더했다) */
  box: { x: number; y: number; width: number; height: number };
  center: { x: number; y: number };
  onTop: boolean;
  visible: boolean;
  enabled: boolean;
  tag: string;
  type: string;
  action: string;
  method: string;
  text: string;
};

/** 프레임 하나에서 찾은 버튼 */
export type FrameHit = { scope: FrameScope; found: Inspected };

/** 버튼을 찾지 못하거나 누를 수 없는 상태 (페이지의 문제). 이유는 관리자에게 그대로 보인다 */
export class ButtonProblem extends Error {}

// 버튼 찾기 (2026-11-30부터 모든 프레임에서): 접근성 트리에서 역할 + 이름이 같은 nth번째 노드를 프레임마다 찾는다.
// AI가 frame(iframe의 name · id 또는 주소의 경로)을 적었으면 그 프레임에서만. 찾은 요소는 화면 가운데로 옮겨
// 자리 · 가장 위인지 · 지문의 재료를 읽고, 자리는 탭 화면 기준으로 바꾼다 (누를 때 메인 연결로 마우스를 보낸다).
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 찾기 한 곳. BrowserPages · BrowserUploads가 쓴다
export class ButtonFinder {
  /** 프레임마다 찾은 버튼 (프레임 하나에 하나: 그 프레임의 nth번째) */
  static async candidates(scopes: FrameScopes, button: ButtonRef): Promise<FrameHit[]> {
    const hits: FrameHit[] = [];
    for (const scope of scopes.list) {
      if (button.frame !== null && !scope.matches(button.frame)) continue;
      const node = (await scope.query(button.role, button.name))[button.nth];
      if (node === undefined) continue;
      const found = await ButtonFinder.inspect(scope, node);
      if (found) hits.push({ scope, found });
    }
    return hits;
  }

  /** 붙잡을 버튼 하나. 여러 프레임에 있으면 어느 것인지 몰라 붙잡지 않는다 (frame을 적게 한다). 없으면 null */
  static async locate(scopes: FrameScopes, button: ButtonRef): Promise<FrameHit | null> {
    const hits = await ButtonFinder.candidates(scopes, button);
    if (hits.length > 1)
      throw new ButtonProblem(
        `여러 프레임에 같은 버튼이 있어요: ${hits.map((h) => h.scope.name || h.scope.url || '메인').join(', ')}. frame에 프레임 이름을 적어 주세요`,
      );
    return hits[0] ?? null;
  }

  /** 노드 하나를 확인하고 자리를 탭 화면 기준으로. 풀지 못하면 null */
  static async inspect(scope: FrameScope, node: number): Promise<Inspected | null> {
    const value = await scope.callOn<Inspected>(node, INSPECT);
    if (!value) return null;
    // 자리는 확인(가운데로 옮기기) 뒤에 잰다: 옮기면서 위 프레임도 함께 내려간다
    const at = await scope.offset();
    return {
      ...value,
      node,
      box: { ...value.box, x: value.box.x + at.x, y: value.box.y + at.y },
      center: { x: value.center.x + at.x, y: value.center.y + at.y },
    };
  }

  /** 누를 수 없는 까닭. 누를 수 있으면 null. 파일 칸(field)의 <input type=file>은 숨겨져 있어도 된다 */
  static unusable(found: Inspected, field = false): string | null {
    if (field && ButtonFinder.fileInput(found)) return null;
    if (!found.visible) return '버튼이 보이지 않아요';
    if (!found.enabled) return '버튼이 꺼져 있어요';
    if (!found.onTop) return '버튼이 다른 것에 가려져 있어요';
    return null;
  }

  static fileInput(found: Pick<Inspected, 'tag' | 'type'>): boolean {
    return found.tag === 'input' && found.type === 'file';
  }
}
