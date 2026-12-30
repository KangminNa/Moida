'use client';

import { useEffect, useState } from 'react';
import { useCodeTree } from '../_hub/live';
import type { CodeTree } from '../_hub/types';
import { Icon } from '../_ui/Icon';
import { Unsaved } from './CodeChanges';
import { CodeFile } from './CodeFile';
import type { CodePlace } from './CodePanel';
import { CodeSide } from './CodeSide';
import { useCodeDesk } from './use-desk';
import { useFresh } from './use-fresh';

type Entry = CodeTree['entries'][number];
const FIND_MS = 250;

/** 나무의 줄들이 함께 받는 것 */
type Tree = Pick<CodePlace, 'hubId' | 'dir' | 'file' | 'working' | 'listOnly'> & {
  dirty: ReadonlySet<string>;
  onPick: (path: string) => void;
};

// 파일 화면 (O3): 왼쪽 폴더 나무(연 폴더만 그때 읽는다)와 이름으로 찾기, 오른쪽 파일
export function CodeFiles(place: CodePlace) {
  const { hubId, dir, file, onFile, working, slot, listOnly = false } = place;
  const { desk } = useCodeDesk(hubId, dir);
  const [typed, setTyped] = useState('');
  const [find, setFind] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setFind(typed.trim()), FIND_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const tree: Tree = {
    hubId,
    dir,
    file,
    working,
    listOnly,
    dirty: new Set(Object.keys(desk.drafts)),
    onPick: onFile,
  };

  const list = (
    <CodeSide slot={slot}>
      <nav className="code-side" aria-label="폴더">
        <label className="code-find">
          <Icon name="search" />
          <input
            type="search"
            value={typed}
            placeholder="파일 이름으로 찾기"
            aria-label="파일 이름으로 찾기"
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
        {find ? <Found {...tree} find={find} /> : <Level {...tree} path="" depth={0} />}
      </nav>
    </CodeSide>
  );

  return (
    <div
      className="code-split"
      data-open={file !== null || undefined}
      data-apart={slot !== undefined || undefined}
    >
      {list}
      {listOnly ? null : file ? (
        <CodeFile key={file} {...place} path={file} />
      ) : (
        <div className="code-main">
          <p className="rows-empty">파일을 고르면 여기에 보여요</p>
        </div>
      )}
    </div>
  );
}

function Found({ find, ...tree }: Tree & { find: string }) {
  const found = useCodeTree(tree.hubId, tree.dir, '', find);
  if (found.error) return <p className="error">{found.error}</p>;
  if (!found.data) return <p className="label-mono loading">찾는 중…</p>;
  if (found.data.entries.length === 0) return <p className="rows-empty">찾은 파일이 없어요</p>;
  return (
    <>
      <ul className="code-list">
        {found.data.entries.map((e) => (
          <li key={e.path}>
            <FileRow {...tree} entry={e} depth={0} full />
          </li>
        ))}
      </ul>
      {found.data.more && <p className="note">더 있어요. 이름을 더 적어 주세요</p>}
    </>
  );
}

/** 폴더 한 층 */
function Level({ path, depth, ...tree }: Tree & { path: string; depth: number }) {
  const level = useCodeTree(tree.hubId, tree.dir, path);
  useFresh(level.reload, tree.working, tree.listOnly);
  if (!level.data)
    return level.error ? (
      <p className="error">{level.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  return (
    <>
      <ul className="code-list">
        {level.data.entries.map((e) => (
          <li key={e.path}>
            {e.type === 'dir' ? (
              <Folder {...tree} path={e.path} depth={depth} />
            ) : (
              <FileRow {...tree} entry={e} depth={depth} />
            )}
          </li>
        ))}
      </ul>
      {level.data.more && <p className="note">많아서 앞의 것만 보여요. 이름으로 찾아 주세요</p>}
    </>
  );
}

function Folder({ path, depth, ...tree }: Tree & { path: string; depth: number }) {
  // 고른 파일이 이 안이면 처음부터 펼친다
  const [open, setOpen] = useState(tree.file?.startsWith(`${path}/`) ?? false);
  return (
    <>
      <button
        type="button"
        className="code-row"
        data-depth={Math.min(depth, 8)}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="right" />
        <span className="code-row-name">{path.split('/').at(-1)}</span>
      </button>
      {open && <Level {...tree} path={path} depth={depth + 1} />}
    </>
  );
}

function FileRow({
  entry,
  depth,
  file,
  dirty,
  onPick,
  full = false,
}: Tree & {
  entry: Entry;
  depth: number;
  /** 폴더까지 적는다 (찾은 결과) */
  full?: boolean;
}) {
  const cut = entry.path.lastIndexOf('/') + 1;
  const locked = entry.secret || entry.type === 'other';
  return (
    <button
      type="button"
      className="code-row"
      data-depth={Math.min(depth, 8)}
      aria-current={entry.path === file || undefined}
      disabled={locked}
      title={entry.secret ? '키 · 인증 정보 파일은 열지 않아요' : entry.path}
      onClick={() => onPick(entry.path)}
    >
      <Icon name={entry.secret ? 'lock' : 'post'} />
      <span className="code-row-name">
        {entry.path.slice(cut)}
        {dirty.has(entry.path) && <Unsaved />}
        {full && <small>{entry.path.slice(0, cut)}</small>}
      </span>
    </button>
  );
}
