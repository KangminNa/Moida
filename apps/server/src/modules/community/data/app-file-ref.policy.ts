import { RuleViolation } from '../../platform';
import type { AppFileRow } from '../community.tables';

// 앱 표의 file 칸 (S5 남은 일, 글 사진): 값은 { hash, mime, size }이고 hash는 이 앱이 받은 파일(app_files)이어야 한다.
// 보내는 쪽은 hash만 믿는다: mime · size는 app_files의 값으로 채운다 (다른 앱 · 결과물의 파일을 가리켜 공개 주소로 내보내지 못하게).
// 상태 없음. AppTable.checked가 모양을 보고, AppTableRepository.checked가 app_files로 채운다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳 (값 검사와 채우기가 함께 쓴다)
export class AppFileRefs {
  static readonly TYPE = 'file';
  private static readonly HASH = /^[0-9a-f]{64}$/;

  /** 보낸 값의 모양: { hash } (mime · size가 함께 와도 hash만 남긴다) */
  static shapeOf(where: string, value: unknown): { hash: string } {
    const hash = (value as { hash?: unknown } | null)?.hash;
    if (typeof value !== 'object' || typeof hash !== 'string' || !AppFileRefs.HASH.test(hash))
      throw new RuleViolation(`${where}: 파일은 올린 뒤 받은 { hash }로 보내요`);
    return { hash };
  }

  /** 값들의 file 칸이 가리키는 해시 (겹치지 않게) */
  static hashesOf(
    columns: Readonly<Record<string, string>>,
    values: Readonly<Record<string, unknown>>,
  ): string[] {
    const hashes = new Set<string>();
    for (const [column, value] of Object.entries(values))
      if (columns[column] === AppFileRefs.TYPE && value !== null)
        hashes.add((value as { hash: string }).hash);
    return [...hashes];
  }

  /** file 칸을 이 앱의 파일 값으로 채운다. 이 앱이 받지 않은 파일이면 RuleViolation */
  static filled(
    table: string,
    columns: Readonly<Record<string, string>>,
    values: Readonly<Record<string, unknown>>,
    known: ReadonlyMap<string, Pick<AppFileRow, 'mime' | 'size'>>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...values };
    for (const [column, value] of Object.entries(values)) {
      if (columns[column] !== AppFileRefs.TYPE || value === null) continue;
      const hash = (value as { hash: string }).hash;
      const file = known.get(hash);
      if (!file) throw new RuleViolation(`${table}.${column}: 이 앱에 올리지 않은 파일이에요`);
      out[column] = { hash, mime: file.mime, size: file.size };
    }
    return out;
  }

  /** 줄의 file 칸 값에서 해시 (없거나 모양이 틀리면 null) */
  static hashOf(value: unknown): string | null {
    const hash = (value as { hash?: unknown } | null)?.hash;
    return typeof hash === 'string' && AppFileRefs.HASH.test(hash) ? hash : null;
  }
}
