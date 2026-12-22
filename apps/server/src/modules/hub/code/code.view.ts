// 코드 화면의 읽기 모양 (O3 2026-12-22, docs/허브.md 5o). 앱이 그때 읽어 준 값이고 서버에는 남기지 않는다. 관리자만 본다

/** 파일 한쪽의 내용. text가 null이면 why가 까닭 (missing이면 그쪽에 없는 파일) */
export type CodeSide = {
  readonly text: string | null;
  readonly sha: string | null;
  readonly why: string | null;
};

export type CodeChange = {
  readonly path: string;
  readonly kind: 'added' | 'modified' | 'deleted';
  /** 더하고 뺀 줄. 글이 아니거나 아직 git에 없는 파일이면 null */
  readonly plus: number | null;
  readonly minus: number | null;
  /** 이름만 보이는 비밀 파일 */
  readonly secret: boolean;
};

export type CodeEntry = {
  readonly path: string;
  readonly type: 'file' | 'dir' | 'link' | 'other';
  readonly secret: boolean;
};

export type CodeChanges = {
  readonly branch: string | null;
  readonly files: readonly CodeChange[];
  readonly more: boolean;
};
export type CodePair = { readonly before: CodeSide; readonly after: CodeSide };
export type CodeTree = { readonly entries: readonly CodeEntry[]; readonly more: boolean };

/** 브랜치를 어디까지 올렸는가 (O3b) */
export type CodeShip = {
  readonly branch: string | null;
  readonly head: string | null;
  /** 마지막 커밋의 제목 */
  readonly subject: string | null;
  /** 원격에 없는 커밋 수 */
  readonly ahead: number;
  /** 원격에 같은 이름의 브랜치가 있는가 */
  readonly pushed: boolean;
  readonly repo: { readonly host: string; readonly name: string } | null;
  /** 원격의 기본 브랜치. 모르면 null */
  readonly base: string | null;
};

/** 바뀐 파일들. working이면 Moda가 그 폴더에서 일하는 중이라 되돌리지 못한다 */
export class CodeChangesView {
  constructor(
    private readonly found: CodeChanges,
    private readonly working: boolean,
  ) {}

  toJSON() {
    const { branch, files, more } = this.found;
    return { branch, files: [...files], more, working: this.working };
  }
}

/** 파일 하나의 앞뒤 */
export class CodePairView {
  constructor(
    private readonly path: string,
    private readonly pair: CodePair,
  ) {}

  toJSON() {
    return { path: this.path, before: this.pair.before, after: this.pair.after };
  }
}

/** 폴더 한 층이나 이름으로 찾은 파일들 */
export class CodeTreeView {
  constructor(private readonly tree: CodeTree) {}

  toJSON() {
    return { entries: [...this.tree.entries], more: this.tree.more };
  }
}

/** 파일 하나의 지금 내용 */
export class CodeFileView {
  constructor(
    private readonly path: string,
    private readonly side: CodeSide,
  ) {}

  toJSON() {
    return { path: this.path, ...this.side };
  }
}

/** 커밋 · 올리기 칸의 지금 (O3b) */
export class CodeShipView {
  constructor(private readonly ship: CodeShip) {}

  toJSON() {
    return { ...this.ship };
  }
}
