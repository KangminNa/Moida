'use client';

import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { when } from '../_task/labels';
import { usePenpotFiles } from './live';
import type { Item } from './types';

// Penpot에서 가져오기 (작업장 W2d, docs/작업장.md 13.8): 디자인 작업의 Penpot 프로젝트 파일마다
// 지금 revn과 가져온 마지막 revn을 보이고, 누르면 그 파일 전체(.penpot 묶음 + 썸네일)를 새 버전으로 쌓는다.
// 같은 revn은 서버가 409로 막는다. 묶음 하나는 200MB까지, 작업 2GB · 회원 1GB 한도에 함께 센다
export function PenpotImport({
  roomId,
  onDone,
}: {
  roomId: string;
  /** 가져온 뒤 (판 다시 읽기 · 결과물 열기) */
  onDone: (item: Item) => void;
}) {
  const files = usePenpotFiles(roomId);
  const save = useAction();
  const list = files.data?.files ?? [];

  async function take(fileId: string) {
    const reply = await save.run(
      `penpot:${fileId}`,
      () =>
        api<Item>('POST', `/api/rooms/${roomId}/penpot/import`, {
          requestId: crypto.randomUUID(),
          fileId,
        }),
      { done: 'Penpot 버전 가져옴', reload: files.reload },
    );
    if (reply?.ok) onDone(reply.data);
  }

  return (
    <section className="panel stack" aria-label="Penpot에서 가져오기">
      <small className="label-mono">파일 전체를 버전으로 · 하나 200MB까지</small>
      {files.error && <p className="error">{files.error}</p>}
      {!files.data && !files.error && <p className="label-mono loading">불러오는 중…</p>}
      {files.data && list.length === 0 && <p className="rows-empty">Penpot 파일 없음</p>}
      {list.length > 0 && (
        <ul className="list" aria-label="Penpot 파일">
          {list.map((f) => (
            <li key={f.fileId} className="list-cell app-row">
              <div className="item-main">
                <b>
                  {f.name} {f.aiFor && <span className="pill">AI 제안</span>}{' '}
                  {f.newer && f.itemId && <span className="pill">새 버전 있음</span>}
                </b>
                <small>
                  revn {f.revn}
                  {f.lastRevn !== null ? ` · 가져온 것 revn ${f.lastRevn}` : ' · 아직 안 가져옴'}
                  {f.modifiedAt ? ` · ${when(f.modifiedAt)}` : ''}
                </small>
              </div>
              <button
                type="button"
                className="ghost"
                disabled={!f.newer || save.busy !== null}
                onClick={() => void take(f.fileId)}
              >
                {save.busy === `penpot:${f.fileId}` ? '가져오는 중' : '가져오기'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {save.problem && <p className="error">{save.problem}</p>}
    </section>
  );
}
