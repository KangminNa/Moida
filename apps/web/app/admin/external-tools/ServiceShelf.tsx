'use client';

import { useState } from 'react';
import type { KnownServices } from '../../_task/types';
import { ServiceRow } from './ServiceRow';

/** 둘러보기 (docs/MCP.md 13.9): 회사가 직접 만든 MCP만 분류 하나씩. 누르면 그 이름으로 찾아 더한다 */
export function ServiceShelf({
  known,
  onPick,
}: {
  known: KnownServices;
  onPick: (title: string) => void;
}) {
  const { kinds, services } = known;
  const [kind, setKind] = useState(kinds[0]?.key);
  return (
    <section className="svc-shelf" aria-label="둘러보기">
      <div className="svc-h">
        <h3>둘러보기</h3>
        <span>회사가 직접 만든 연결만</span>
      </div>
      <fieldset className="chips svc-kinds" aria-label="분류">
        {kinds.map((k) => (
          <button
            key={k.key}
            type="button"
            className="chip"
            aria-pressed={k.key === kind}
            onClick={() => setKind(k.key)}
          >
            {k.title}
          </button>
        ))}
      </fieldset>
      <ul className="list">
        {services
          .filter((s) => s.kind === kind)
          .map((s) => (
            <ServiceRow key={s.key} title={s.title} lines={[s.does]}>
              {s.added ? (
                <span className="svc-on">더해 둠</span>
              ) : (
                <button
                  type="button"
                  className="ghost"
                  aria-label={`${s.title} 더하기`}
                  onClick={() => onPick(s.title)}
                >
                  더하기
                </button>
              )}
            </ServiceRow>
          ))}
      </ul>
    </section>
  );
}
