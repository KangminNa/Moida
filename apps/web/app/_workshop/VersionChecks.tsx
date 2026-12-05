import type { ItemVersion } from './types';

// 글 버전 옆의 템플릿 규칙 검사 (작업장 W4a, docs/작업장.md 15.1). AI 없이 서버가 본 것이고 막지 않는다
export function VersionChecks({ checks }: { checks: ItemVersion['checks'] }) {
  if (checks.length === 0) return null;
  return (
    <ul className="list" aria-label="템플릿 검사">
      {checks.map((c) => (
        <li key={`${c.template}-${c.n}`}>
          <small>
            {c.template} v{c.n} ·{' '}
            {c.issues.length === 0 ? '규칙 통과' : c.issues.map((i) => i.message).join(' · ')}
          </small>
        </li>
      ))}
    </ul>
  );
}
