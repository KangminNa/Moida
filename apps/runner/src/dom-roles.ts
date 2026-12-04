// 접근성 트리 없이 역할 · 이름으로 요소를 찾을 때 (FrameScope.domQuery, 2026-12-04): 역할마다 그 역할을 갖는 요소의
// 선택자와, 화면 읽기 프로그램이 읽을 이름에 가까운 이름 (aria-label → aria-labelledby → 글자 → value → title · alt).
// 접근성 트리의 이름 계산을 다 따르지는 않는다: 트리가 답하지 않을 때만 쓰는 대비다.
// biome-ignore lint/complexity/noStaticOnlyClass: 역할 표와 이름 함수 한 곳
export class DomRoles {
  private static readonly IMPLICIT: Readonly<Record<string, string>> = {
    button:
      'button, input[type=submit], input[type=button], input[type=reset], input[type=image], summary',
    link: 'a[href], area[href]',
    textbox:
      'input:not([type]), input[type=text], input[type=email], input[type=tel], input[type=url], input[type=search], input[type=password], textarea',
    checkbox: 'input[type=checkbox]',
    radio: 'input[type=radio]',
    combobox: 'select:not([multiple])',
    listbox: 'select[multiple]',
    option: 'option',
    menuitem: '[role=menuitem]',
    tab: '[role=tab]',
  };

  /** 그 역할의 요소들: 명시한 role과 그 역할을 기본으로 갖는 요소 (다른 role을 적은 요소는 뺀다) */
  static selector(role: string): string {
    const safe = role.replace(/[^a-z]/g, '');
    const implicit = DomRoles.IMPLICIT[safe];
    const own = `[role=${safe}]`;
    if (!implicit) return own;
    const plain = implicit
      .split(',')
      .map((s) => `${s.trim()}:not([role]), ${s.trim()}[role=${safe}]`)
      .join(', ');
    return `${own}, ${plain}`;
  }

  /** 요소에서 돌리는 이름 계산 (this가 그 요소). 공백은 하나로 */
  static readonly NAME = `function () {
  const clean = (v) => String(v || '').replace(/\\s+/g, ' ').trim();
  const label = clean(this.getAttribute('aria-label'));
  if (label) return label;
  const by = this.getAttribute('aria-labelledby');
  if (by) {
    const text = clean(by.split(/\\s+/).map((id) => { const el = this.ownerDocument.getElementById(id); return el ? el.textContent : ''; }).join(' '));
    if (text) return text;
  }
  const text = clean(this.innerText !== undefined ? this.innerText : this.textContent);
  if (text) return text;
  if (this.labels && this.labels.length) { const l = clean(this.labels[0].textContent); if (l) return l; }
  return clean(this.value) || clean(this.getAttribute('title')) || clean(this.getAttribute('alt'));
}`;
}
