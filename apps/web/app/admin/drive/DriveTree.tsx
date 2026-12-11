'use client';

import Link from 'next/link';
import type { DriveFolder } from '../../_drive/types';
import { Icon } from '../../_ui/Icon';
import { DRIVE_HREF } from '../menu';

// 폴더 나무 (D1): 서버가 준 보이는 폴더(평평한 목록)를 부모별로 묶어 맨 위부터 그린다. 지금 폴더는 굵게
export function DriveTree({
  folders,
  current,
}: {
  folders: readonly DriveFolder[];
  current: string | null;
}) {
  const children = new Map<string | null, DriveFolder[]>();
  for (const f of folders) children.set(f.parentId, [...(children.get(f.parentId) ?? []), f]);

  function branch(parentId: string | null) {
    const list = children.get(parentId);
    if (!list?.length) return null;
    return (
      <ul>
        {list
          .toSorted((a, b) => a.name.localeCompare(b.name, 'ko'))
          .map((f) => (
            <li key={f.id}>
              <Link
                href={`${DRIVE_HREF}?folder=${f.id}`}
                className={f.id === current ? 'on' : undefined}
                aria-current={f.id === current ? 'page' : undefined}
              >
                <Icon name="folder" />
                {f.name}
              </Link>
              {branch(f.id)}
            </li>
          ))}
      </ul>
    );
  }

  return (
    <nav className="drive-tree" aria-label="폴더">
      <Link
        href={DRIVE_HREF}
        className={current === null ? 'on' : undefined}
        aria-current={current === null ? 'page' : undefined}
      >
        <Icon name="folder" />내 파일
      </Link>
      {branch(null)}
    </nav>
  );
}

/** 폴더 하나와 그 아래 모두의 id (옮기기에서 자기 아래로는 못 가게) */
export function underOf(folders: readonly DriveFolder[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders)
      if (f.parentId && out.has(f.parentId) && !out.has(f.id)) {
        out.add(f.id);
        grew = true;
      }
  }
  return out;
}

/** 옮길 곳 목록: 맨 위 + 폴더마다 경로 이름 (skip의 폴더는 뺀다) */
export function placesOf(folders: readonly DriveFolder[], skip: ReadonlySet<string>) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const pathOf = (f: DriveFolder): string => {
    const parent = f.parentId ? byId.get(f.parentId) : undefined;
    return parent ? `${pathOf(parent)} / ${f.name}` : f.name;
  };
  return [
    { id: null, label: '내 파일 (맨 위)' },
    ...folders
      .filter((f) => !skip.has(f.id))
      .map((f) => ({ id: f.id, label: `내 파일 / ${pathOf(f)}` }))
      .toSorted((a, b) => a.label.localeCompare(b.label, 'ko')),
  ];
}
