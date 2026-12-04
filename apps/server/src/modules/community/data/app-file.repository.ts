import { TableRepository } from '../../platform';
import { appFiles } from '../community.schema';
import type { AppFileRow } from '../community.tables';
import { AppFile } from './app-file';
import { AppFileRefs } from './app-file-ref.policy';
import type { AppTable } from './app-table';

// community.app_files ↔ AppFile (앱 데이터 묶음의 한 표, S5 남은 일). load · lock의 첫 값은 앱 id.
// 앱 표의 file 칸 값을 채우는 일(checked)도 여기서 한다: 회원 쪽 역할(moida_app)은 이 표를 읽지 못하므로 asMember 앞에서 부른다
export class AppFileRepository extends TableRepository<AppFileRow, AppFile> {
  protected readonly table = appFiles;
  protected readonly noun = '파일';

  protected toEntity(row: AppFileRow): AppFile {
    return AppFile.restore(row);
  }

  protected override select(appId: string, id: string, lock: boolean) {
    return this.rows(appFiles, { id, app_id: appId }, { lock });
  }

  /** 그 앱에 같은 내용이 이미 있으면 그 줄 */
  ofHash(appId: string, hash: string): Promise<AppFile | null> {
    return this.findOne({ app_id: appId, blob_hash: hash });
  }

  /** 회원 하나가 그 앱에 올린 수 */
  async countByMember(appId: string, memberId: string): Promise<number> {
    const [row] = await this.sql<{ n: string }[]>`
      SELECT count(*) AS n FROM community.app_files WHERE app_id = ${appId} AND member_id = ${memberId}`;
    return Number(row?.n ?? 0);
  }

  /** 값 검사(AppTable.checked) 뒤 file 칸을 이 앱의 파일 값 { hash, mime, size }로 채운다. 이 앱이 받지 않은 파일이면 RuleViolation */
  async checked(table: AppTable, raw: unknown): Promise<Record<string, unknown>> {
    const values = table.checked(raw);
    const hashes = AppFileRefs.hashesOf(table.columns, values);
    if (hashes.length === 0) return values;
    const known = await this.sql<AppFileRow[]>`
      SELECT * FROM community.app_files
      WHERE app_id = ${table.appId} AND blob_hash = ANY(${hashes}::text[])`;
    return AppFileRefs.filled(
      table.name,
      table.columns,
      values,
      new Map(known.map((f) => [f.blob_hash, f])),
    );
  }

  /** 줄 여럿을 차례로 (관리자 · 설정 제안의 넣기) */
  async checkedAll(table: AppTable, raws: readonly unknown[]): Promise<Record<string, unknown>[]> {
    const out: Record<string, unknown>[] = [];
    for (const raw of raws) out.push(await this.checked(table, raw));
    return out;
  }
}
