'use client';

import { useState } from 'react';
import { api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import { NewTabLink } from '../_ui/NewTabLink';
import type { CodePullDiff } from './types';

// PR의 바뀐 코드 (2026-12-07): 대화의 코드 작업 카드와 머지 승인 카드가 GitHub에 가지 않고 코드를 보인다.
// 펼칠 때만 읽는다 (서버가 그때 GitHub에서 읽어 온다). 파일마다 접고, 더한 줄 · 지운 줄을 색으로 나눈다

/** 통째 diff를 파일마다 나눈다: "diff --git a/x b/x" 줄에서 끊고 머리 줄(index · ---/+++)은 뺀다 */
function byFile(diff: string): { path: string; lines: string[] }[] {
  const parts: { path: string; lines: string[] }[] = [];
  for (const line of diff.split('\n')) {
    const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (head) {
      parts.push({ path: head[2] ?? head[1] ?? '', lines: [] });
      continue;
    }
    const last = parts.at(-1);
    if (
      !last ||
      /^(index |--- |\+\+\+ |new file mode|deleted file mode|similarity |rename )/.test(line)
    )
      continue;
    last.lines.push(line);
  }
  return parts;
}

function lineClass(line: string): string | undefined {
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  return undefined;
}

function DiffBody({ url }: { url: string }) {
  const { data, error } = useLiveValue(
    `pull-diff:${url}`,
    () => api<CodePullDiff>('GET', `/api/p/code-github/diff?url=${encodeURIComponent(url)}`),
    [],
  );
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="label-mono loading">불러오는 중…</p>;
  const added = data.files.reduce((n, f) => n + f.additions, 0);
  const removed = data.files.reduce((n, f) => n + f.deletions, 0);
  const counts = new Map(data.files.map((f) => [f.path, f]));
  const files = byFile(data.diff);
  return (
    <div className="code-diff">
      <p className="code-diff-sum">
        파일 {data.files.length}개 <span className="code-diff-add">+{added}</span>{' '}
        <span className="code-diff-del">−{removed}</span> ·{' '}
        <NewTabLink href={data.pull.url}>GitHub #{data.pull.number}</NewTabLink>
      </p>
      {files.map((f) => {
        const n = counts.get(f.path);
        return (
          <details key={f.path} open={files.length <= 3}>
            <summary>
              <span className="code-diff-path">{f.path}</span>
              {n && (
                <span className="label-mono">
                  <span className="code-diff-add">+{n.additions}</span>{' '}
                  <span className="code-diff-del">−{n.deletions}</span>
                </span>
              )}
            </summary>
            <pre>
              {f.lines.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: diff의 줄은 차례가 곧 자리다
                <span key={i} className={lineClass(line)}>
                  {line || ' '}
                  {'\n'}
                </span>
              ))}
            </pre>
          </details>
        );
      })}
      {data.truncated && <p className="note">diff가 길어 앞부분만 보여요. 나머지는 GitHub에서</p>}
    </div>
  );
}

/** "바뀐 코드" 단추: 누르면 그 자리에서 PR의 diff를 펼친다 */
export function PullDiff({ url, open = false }: { url: string; open?: boolean }) {
  const [shown, setShown] = useState(open);
  return (
    <div className="code-diff-box">
      <button
        type="button"
        className="ghost small"
        aria-expanded={shown}
        onClick={() => setShown(!shown)}
      >
        {shown ? '코드 접기' : '바뀐 코드'}
      </button>
      {shown && <DiffBody url={url} />}
    </div>
  );
}
