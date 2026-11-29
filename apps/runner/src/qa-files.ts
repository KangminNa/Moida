// 앱 QA의 바뀐 파일 (2026-11-29, 사용자: 탭 아이콘 PNG 두 개가 빠진 채 버전이 됐는데 "확인하지 못했다"로 넘김).
// 받은 앞 버전(app_code_base)과 이번 묶음을 견준다. 바꾼 파일만 낸 일은 앞 버전 위에 얹으니 사라지는 파일이 없다.
// app.zip을 낸 일은 zip 안이 묶음 전체라, 내용을 받은 앞 버전의 파일이 zip에 없으면 새 버전에서 사라진다
// (내용을 받지 못한 그림 · 큰 파일은 서버가 남긴다: 서버의 AppCodeService.keptOf와 같다).
// 일부러 지우는 파일은 qa/features.json의 removed에 적는다. 적지 않고 사라지면 QA가 떨어진다

/** 받은 앞 버전의 파일 하나 (text가 null이면 내용을 받지 못한 파일) */
export interface QaBaseFile {
  readonly name: string;
  readonly text: string | null;
}

export class QaFiles {
  private static readonly SHOWN = 10;

  constructor(
    readonly added: readonly string[],
    readonly changed: readonly string[],
    readonly removed: readonly string[],
    /** removed 가운데 qa/features.json의 removed에 적지 않은 것 */
    readonly unexpected: readonly string[],
  ) {}

  /**
   * base: 받은 앞 버전, files · known: 이번 묶음(내용을 읽은 것 · 이름만 아는 것), packed: app.zip을 냈는가,
   * intended: 일부러 지운다고 적은 이름들
   */
  static of(
    base: readonly QaBaseFile[],
    files: ReadonlyMap<string, Buffer>,
    known: ReadonlySet<string>,
    packed: boolean,
    intended: readonly string[],
  ): QaFiles {
    const before = new Map(base.map((f) => [f.name, f]));
    const now = new Set([...files.keys(), ...known]);
    const added: string[] = [];
    const changed: string[] = [];
    for (const name of now) {
      const old = before.get(name);
      if (old === undefined) added.push(name);
      else if (
        old.text !== null &&
        files.has(name) &&
        files.get(name)?.toString('utf8') !== old.text
      )
        changed.push(name);
    }
    const removed = packed
      ? base.filter((f) => f.text !== null && !now.has(f.name)).map((f) => f.name)
      : [];
    const wanted = new Set(intended);
    const unexpected = removed.filter((name) => !wanted.has(name));
    return new QaFiles(added.sort(), changed.sort(), removed.sort(), unexpected.sort());
  }

  /** "추가 2 · 바뀜 3 · 삭제 1" */
  get summary(): string {
    return `추가 ${this.added.length} · 바뀜 ${this.changed.length} · 삭제 ${this.removed.length}`;
  }

  /** 떨어지는 까닭 (적지 않고 사라지는 파일). 없으면 null */
  get problem(): string | null {
    if (this.unexpected.length === 0) return null;
    const shown = this.unexpected.slice(0, QaFiles.SHOWN).join(', ');
    const more =
      this.unexpected.length > QaFiles.SHOWN
        ? ` 외 ${this.unexpected.length - QaFiles.SHOWN}개`
        : '';
    return `사라지는 파일: ${shown}${more} (app.zip에 넣거나, 일부러 지우면 qa/features.json의 removed에 적어요)`;
  }

  toJSON(): object {
    return {
      added: this.added.slice(0, 100),
      changed: this.changed.slice(0, 100),
      removed: this.removed.slice(0, 100),
      unexpected: this.unexpected.slice(0, 100),
    };
  }
}
