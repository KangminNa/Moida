'use client';

import type { ExternalTool } from '../../_task/types';
import { checkable } from './ConnectorHealth';

// 커넥터 한 줄의 단추들 (2026-11-29, 패널이 300줄을 넘지 않게 나눈 그리는 조각). 동작은 패널이 돌린다
export function ExternalToolActions({
  tool,
  busy,
  onApproveCatalog,
  onCheck,
  onLogin,
  onClient,
  onSecret,
  onEnv,
  onToggle,
  onEdit,
  onRemove,
}: {
  tool: ExternalTool;
  /** 이 줄의 동작이 도는 중 */
  busy: boolean;
  onApproveCatalog: () => void;
  onCheck: () => void;
  onLogin: () => void;
  onClient: () => void;
  onSecret: () => void;
  /** 로컬(npm) 커넥터의 환경 변수 넣기 */
  onEnv: () => void;
  onToggle: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = tool;
  const decided = t.status !== 'proposed';
  return (
    <div className="row">
      {t.catalogPending && (
        <button type="button" className="cta small" disabled={busy} onClick={onApproveCatalog}>
          바뀐 도구 승인
        </button>
      )}
      {checkable(t) && (
        <button type="button" className="ghost" disabled={busy} onClick={onCheck}>
          연결 확인
        </button>
      )}
      {t.oauth && decided && (
        <button
          type="button"
          className={t.oauth.needsLogin ? 'cta small' : 'ghost'}
          disabled={busy}
          onClick={onLogin}
        >
          {t.oauth.needsLogin ? '로그인' : '다시 로그인'}
        </button>
      )}
      {t.oauth && decided && (
        <button type="button" className="ghost" onClick={onClient}>
          클라이언트
        </button>
      )}
      {t.headerName && decided && (
        <button type="button" className="ghost" onClick={onSecret}>
          토큰 넣기
        </button>
      )}
      {t.local && t.local.envNames.length > 0 && (
        <button type="button" className="ghost" onClick={onEnv}>
          환경 변수 넣기
        </button>
      )}
      {decided && (
        <button type="button" className="ghost" disabled={busy} onClick={onToggle}>
          {t.status === 'active' ? '끄기' : '켜기'}
        </button>
      )}
      <button type="button" className="ghost" onClick={onEdit}>
        편집
      </button>
      <button type="button" className="ghost" disabled={busy} onClick={onRemove}>
        삭제
      </button>
    </div>
  );
}
