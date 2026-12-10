'use client';

import { useState } from 'react';
import { api } from '../../../_lib/client-api';
import { ago } from '../../../_lib/time-ago';
import { useAction } from '../../../_lib/use-action';
import { useProjectTool, useProjectTools } from '../../../_task/live';
import type { ProjectToolList } from '../../../_task/types';

type Tool = ProjectToolList['tools'][number];

const kb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))}KB`;

/** 도구 하나의 파일 글 (관리자가 무엇이 도는지 본다) */
function ToolFiles({ projectId, tool }: { projectId: string; tool: Tool }) {
  const detail = useProjectTool(projectId, tool.id);
  if (!detail.data)
    return detail.error ? (
      <p className="error">{detail.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  return (
    <div className="stack">
      {detail.data.texts.map((f) => (
        <details key={f.path}>
          <summary>
            <code>{f.path}</code>
          </summary>
          <pre className="raw">{f.text}</pre>
        </details>
      ))}
    </div>
  );
}

// 프로젝트 도구 (2026-12-10 맡기면 끝까지 B): 막힌 일을 풀려고 에이전트가 칸 안에서 만들어 남긴 스크립트.
// 다음 칸 일이 ../tools/<이름>/에서 다시 쓴다. 남기기는 승인 없이 (칸 안에서만 돈다), 지우기는 관리자
export function ProjectToolsPanel({ projectId }: { projectId: string }) {
  const tools = useProjectTools(projectId);
  const remove = useAction();
  const [open, setOpen] = useState<string | null>(null);

  async function drop(tool: Tool) {
    if (!window.confirm(`${tool.name} 도구를 삭제할까요? 다음 일부터 실리지 않아요`)) return;
    await remove.run(
      tool.id,
      () => api('DELETE', `/api/projects/${projectId}/tools/${tool.id}`, { version: tool.version }),
      { done: '도구 삭제', reload: tools.reload, conflict: '이미 바뀐 도구예요. 다시 읽었어요' },
    );
  }

  if (!tools.data)
    return tools.error ? (
      <p className="error">{tools.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  const list = tools.data.tools;
  return (
    <section className="panel stack" aria-label="도구">
      <h2>도구</h2>
      <p className="note">
        에이전트가 막힌 일을 풀려고 만든 스크립트예요. 이 프로젝트의 다음 만들기 · 코드 일이 다시
        써요. 프로젝트마다 30개까지
      </p>
      {remove.problem && <p className="error">{remove.problem}</p>}
      {list.length === 0 ? (
        <p className="rows-empty">없음</p>
      ) : (
        <ul className="list">
          {list.map((tool) => (
            <li key={tool.id} className="stack">
              <div className="row">
                <strong>{tool.name}</strong>
                <span className="label-mono">
                  버전 {tool.revision} · 파일 {tool.files.length}개 ·{' '}
                  {kb(tool.files.reduce((sum, f) => sum + f.size, 0))} · {ago(tool.updatedAt)}
                </span>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => setOpen((now) => (now === tool.id ? null : tool.id))}
                >
                  {open === tool.id ? '닫기' : '파일 보기'}
                </button>
                <button
                  type="button"
                  className="ghost"
                  disabled={remove.busy !== null}
                  onClick={() => void drop(tool)}
                >
                  삭제
                </button>
              </div>
              <span>{tool.description}</span>
              <code>{tool.run}</code>
              {open === tool.id && <ToolFiles projectId={projectId} tool={tool} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
