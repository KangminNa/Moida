'use client';

import { useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { AiTool } from '../../_task/types';

// API 키로 쓰기 (2026-12-01): 구독 로그인 대신 회사의 API 키로 CLI를 돌린다. 넣으면 그 엔진의 로그인이 키로 바뀌고,
// 다시 웹 로그인 · 토큰을 넣으면 구독으로 돌아간다. 키는 서버가 잠가 두고 화면에 다시 보이지 않는다
export function ApiKeyForm({
  tool,
  label,
  prefix,
  reload,
}: {
  tool: AiTool;
  /** 엔진 목록의 키 이름 (예: Anthropic API 키) */
  label: string;
  /** 키의 앞부분 (예: sk-ant-api) */
  prefix: string;
  reload: () => Promise<void>;
}) {
  const action = useAction();
  const [key, setKey] = useState('');
  const using = tool.method === 'api_key';

  function save(event: React.FormEvent) {
    event.preventDefault();
    void action.run(
      'key',
      async () => {
        const reply = await api('PUT', `/api/ai/${tool.tool}/key`, { token: key.trim() });
        // 틀린 값도 칸에 남기지 않는다 (가려져 있어 고칠 수 없다)
        setKey('');
        return reply;
      },
      { done: 'API 키 저장됨', reload },
    );
  }

  return (
    <details className="more" open={using}>
      <summary>{using ? 'API 키 바꾸기' : 'API 키로 쓰기'}</summary>
      <form className="stack" onSubmit={save}>
        {action.problem && <p className="error">{action.problem}</p>}
        <p className="note">
          구독 대신 API 키로 일해요. 쓴 만큼 회사에 비용이 나가고, 구독 사용률로 쉬지 않아요
        </p>
        <label className="field">
          <span>{label}</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            placeholder={`${prefix}…`}
            onChange={(e) => setKey(e.target.value)}
            required
          />
          <small>끊긴 곳 없이 한 줄로. 저장하면 다시 보이지 않아요</small>
        </label>
        <button
          className="cta small fit"
          type="submit"
          disabled={action.busy !== null || !key.trim()}
        >
          저장
        </button>
      </form>
    </details>
  );
}
