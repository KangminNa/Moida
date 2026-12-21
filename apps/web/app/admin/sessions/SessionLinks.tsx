import Link from 'next/link';
import { ago } from '../../_lib/time-ago';
import type { SessionOutline } from '../../_session/types';

/**
 * 이어진 세션 (C2): 같은 대화에서 함께 읽혔거나, 드문 대상(파일 · 사이트 · 저장소)을 함께 만진 세션.
 * 서버가 읽을 때 셈한 위 5개와 그 까닭
 */
export function SessionLinks({ related }: { related: SessionOutline['related'] }) {
  if (related.length === 0) return null;
  return (
    <section className="session-links" aria-label="이어진 세션">
      <h2 className="label-mono">이어진 세션 {related.length}</h2>
      <ul className="list">
        {related.map((r) => (
          <li key={r.sessionId}>
            <Link className="item" href={`/admin/sessions/${r.sessionId}`}>
              <span className="item-main">
                <span>{r.title ?? '제목 없음'}</span>
                <small className="chips">
                  {r.reasons.map((why) => (
                    <span key={why} className="chip">
                      {reasonLabel(why)}
                    </span>
                  ))}
                </small>
              </span>
              {r.lastAt && <small className="note">{ago(String(r.lastAt))}</small>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 'read' → 함께 읽음, 'file:a.ts' → a.ts */
function reasonLabel(why: string): string {
  if (why === 'read') return '함께 읽음';
  const at = why.indexOf(':');
  return at < 0 ? why : why.slice(at + 1);
}
