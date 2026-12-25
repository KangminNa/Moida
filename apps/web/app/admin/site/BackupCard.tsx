import type { BackupLast } from '../../_platform/types';
import { bytes, when } from '../../_task/labels';

// 전체 백업은 서버에서 scripts/backup.sh로 한다 (docs/설치.md 7장). 여기서는 마지막 백업이 오래됐는지만 보인다.
// zip은 옮기기용 사본이라 파일 · 세션만 있고 대화 · 작업 · 설정이 없다: 백업과 이름을 나눈다
export function BackupCard({ backup }: { backup: BackupLast | null }) {
  const last = backup?.last;
  return (
    <>
      <section className="plugin" aria-label="백업">
        <div className="plugin-head">
          <div>
            <b>백업</b>
            {last && (
              <p>
                마지막 백업 {when(last.finishedAt)} · {bytes(last.bytes)}
              </p>
            )}
            {backup && !last && <p>아직 백업이 없어요</p>}
            {!backup && <p className="error">백업 기록을 불러오지 못했어요</p>}
            <p>
              DB와 파일 전부를 서버에서 백업해요: <code>sh scripts/backup.sh 폴더</code>
            </p>
          </div>
        </div>
        {last && backup.stale && <p className="warn">백업한 지 7일이 넘었어요</p>}
      </section>
      <section className="plugin" aria-label="내보내기">
        <div className="plugin-head">
          <div>
            <b>내보내기</b>
            <p>파일과 모은 세션을 zip으로 받기. 대화 · 작업 · 설정은 들어 있지 않아요</p>
          </div>
        </div>
        <a className="ghost" href="/api/archive.zip" download>
          zip 받기
        </a>
      </section>
    </>
  );
}
