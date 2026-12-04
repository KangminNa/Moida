import type { Golden, GoldenList as GoldenListData } from '../../../_search/types';
import { when } from '../../../_task/labels';

const STATUS: Record<Golden['status'], string> = {
  candidate: '후보',
  active: '고름',
  retired: '내림',
};

// 골든 질문 목록: AI 후보는 고르고, 고른 것은 내린다. 카드가 만료되면 쉰다(견주기에서 빠짐)
export function GoldenList({
  goldens,
  busy,
  onStatus,
}: {
  goldens: GoldenListData;
  busy: boolean;
  onStatus: (golden: Golden, status: 'active' | 'retired') => void;
}) {
  const active = goldens.items.filter((g) => g.status === 'active').length;
  return (
    <>
      <p className="note">
        고른 골든 질문 {active} / {goldens.activeMax}
      </p>
      {goldens.items.length === 0 ? (
        <p className="rows-empty">아직 골든 질문 없음</p>
      ) : (
        <ul className="list" aria-label="골든 질문 목록">
          {goldens.items.map((g) => (
            <li key={g.id} className="item">
              <div className="item-main">
                <b>
                  {g.q}{' '}
                  <small>
                    · {STATUS[g.status]}
                    {g.resting && ' · 쉼'} · {g.createdBy === 'owner' ? '직접 씀' : 'AI 제안'}
                  </small>
                </b>
                <small>
                  꼭 나올 카드 {g.must.length}장 · 나오면 안 될 카드 {g.mustNot.length}장 ·{' '}
                  {when(g.createdAt)}
                </small>
              </div>
              {g.status === 'active' ? (
                <button
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() => onStatus(g, 'retired')}
                >
                  내리기
                </button>
              ) : (
                <button
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() => onStatus(g, 'active')}
                >
                  고르기
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
