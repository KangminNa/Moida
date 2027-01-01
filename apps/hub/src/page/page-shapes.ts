import type { IconLabel } from '../label-book';

// Chrome이 준 페이지의 모양 (docs/허브.md 8n장). DOMSnapshot.captureSnapshot · Accessibility.getFullAXTree에서 쓰는 칸만

interface Rare<T> {
  readonly index: readonly number[];
  readonly value: readonly T[];
}

export interface SnapDocument {
  readonly documentURL: number;
  readonly frameId: number;
  readonly nodes: {
    readonly parentIndex: readonly number[];
    readonly nodeType: readonly number[];
    readonly nodeName: readonly number[];
    readonly nodeValue: readonly number[];
    readonly backendNodeId: readonly number[];
    readonly attributes: readonly (readonly number[])[];
    readonly isClickable?: { readonly index: readonly number[] };
    readonly inputChecked?: { readonly index: readonly number[] };
    readonly optionSelected?: { readonly index: readonly number[] };
    readonly inputValue?: Rare<number>;
    readonly textValue?: Rare<number>;
    readonly contentDocumentIndex?: Rare<number>;
  };
  readonly layout: {
    readonly nodeIndex: readonly number[];
    readonly styles: readonly (readonly number[])[];
    readonly bounds: readonly (readonly [number, number, number, number])[];
  };
}

export interface Snapshot {
  readonly strings: readonly string[];
  readonly documents: readonly SnapDocument[];
}

/** 읽은 것 한 덩이: 맨 위 페이지, 또는 따로 붙어 읽은 다른 사이트의 틀 (page-frames.ts) */
export interface PagePart {
  readonly snap: Snapshot;
  readonly ax: ReadonlyMap<number, AxNode>;
  /** 이 틀을 품은 요소. 맨 위 페이지면 null */
  readonly owner: number | null;
}

export interface AxNode {
  readonly ignored?: boolean;
  readonly backendDOMNodeId?: number;
  readonly role?: { readonly value?: unknown };
  readonly name?: { readonly value?: unknown };
  readonly properties?: readonly { readonly name: string; readonly value?: { value?: unknown } }[];
}

/** press(누르기) · text(글 칸) · rich(편집기) · set(날짜 · 시간 · 색처럼 값을 넣는 칸) · select(고르는 목록) · file(파일 고르기) */
export type ItemKind = 'press' | 'text' | 'rich' | 'set' | 'select' | 'file';

/** 번호가 붙은 것 하나 */
export interface PageItem {
  readonly n: number;
  /** Chrome이 요소에 붙인 번호 */
  readonly id: number;
  readonly kind: ItemKind;
  readonly name: string;
  /** 화면에 보이는 글. 이름(aria-label)과 다를 수 있어 위험한 이름은 둘 다 본다 */
  readonly text: string;
  /** 비밀번호 · 카드 · 인증 번호 칸: 값을 보이지도 쓰지도 않는다 */
  readonly secret: boolean;
  /** 찾는 칸. 여기서만 Enter를 묻지 않는다 */
  readonly search: boolean;
  /** 단추 (링크 · 목록의 줄이 아니다) */
  readonly button: boolean;
  readonly filled: boolean;
  /** 누르면 고르는 창이 열리는 칸이나 그림 화면: 이름이 없어도 단추가 아니다 */
  readonly plain: boolean;
  readonly options: readonly string[];
  readonly frame: string;
  /** 이 요소가 든 문서의 주소 (페이지 안의 틀이면 그 틀의 것) */
  readonly url: string;
  /** 사람이 알려 준 이름 (label-book.ts) */
  readonly taught?: string;
  /** 목록에 적은 종류 (단추 · 링크 · 메뉴) */
  readonly word?: string;
  /** taught가 짐작한 것이면 그것 */
  readonly guess?: IconLabel;
}
