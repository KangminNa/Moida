'use client';

import { type ChangeEvent, useState } from 'react';
import { useTeam } from '../../_account/team';
import { REF_KINDS } from '../../_task/labels';
import type { ChatRef } from '../../_task/types';
import { isTextName, type TextCard } from './chat-paste';
import { PhotoThumbs } from './PhotoThumbs';
import { RefSearchPanel } from './RefSearchPanel';
import { SessionRefPanel } from './SessionRefPanel';
import { TextCards } from './TextCards';

/** 보낼 참조 하나 (서버가 비공개 여부를 정한다) */
export type RefChoice = Omit<ChatRef, 'private'>;

/**
 * 고른 참조의 칩들. onRemove가 있으면 빼기 단추 (보낸 메시지 아래에서는 없음).
 * 사진(image)은 칩 대신 미리보기로, 글 파일은 카드로 그린다 (대화에 사진 넣기 ②-c). waiting: 올리는 중인 사진 장수
 */
export function RefChips({
  refs,
  waiting = 0,
  reading = [],
  cards,
  onRemove,
  onUnfold,
}: {
  refs: readonly (RefChoice & { private?: boolean })[];
  waiting?: number;
  /** 올리는 중인 글 */
  reading?: readonly TextCard[];
  /** 이 칸에서 붙인 글의 카드 (결과물 id로). 없으면 이름만 */
  cards?: ReadonlyMap<string, TextCard>;
  onRemove?: (index: number) => void;
  onUnfold?: (index: number) => void;
}) {
  const photos = refs.flatMap((r, at) =>
    r.image && r.id ? [{ id: r.id, title: r.title, at }] : [],
  );
  const isText = (r: RefChoice) => r.kind === 'output' && !r.image && isTextName(r.title);
  const texts = refs.flatMap((r, at) =>
    isText(r)
      ? [
          {
            ...(cards?.get(r.id ?? '') ?? {
              title: r.title,
              lines: null,
              pasted: false,
              text: null,
            }),
            key: r.id ?? r.title,
            at,
          },
        ]
      : [],
  );
  const chips = refs.flatMap((r, at) => ((r.image && r.id) || isText(r) ? [] : [{ r, at }]));
  return (
    <>
      <TextCards
        items={[...texts, ...reading.map((c, i) => ({ ...c, key: `reading-${i}`, at: null }))]}
        onRemove={onRemove}
        onUnfold={onUnfold}
      />
      <PhotoThumbs photos={photos} waiting={waiting} onRemove={onRemove} />
      {chips.length > 0 && <Chips chips={chips} onRemove={onRemove} />}
    </>
  );
}

/** 사진이 아닌 참조의 칩 (at: 참조 목록 안의 자리) */
function Chips({
  chips,
  onRemove,
}: {
  chips: readonly { r: RefChoice & { private?: boolean }; at: number }[];
  onRemove?: (index: number) => void;
}) {
  return (
    <ul className="picked" aria-label="참조">
      {chips.map(({ r, at }) => (
        <li key={`${r.kind}:${r.id ?? r.url}`} className="pill chip">
          <span>{REF_KINDS[r.kind] ?? r.kind}</span>
          <span className="clamp-1">
            {r.title || r.url || '제목 없음'}
            {r.n ? ` · ${r.n}회차` : ''}
          </span>
          {r.private && <span>· 비공개</span>}
          {r.browser && <span>· 서버 브라우저</span>}
          {onRemove && (
            <button
              type="button"
              className="unpick"
              aria-label={`${r.title || r.url} 빼기`}
              onClick={() => onRemove(at)}
            >
              ×
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

// 참조 넣기 칸 (2026-11-15 B, + · @): 보관함에서 찾기, 지난 세션 고르기(C4a), 주소 넣기, 파일 올리기 (올린 파일은 결과물이 된다).
// 파일을 올리는 동작은 패널이 돌린다 (onUpload): 폼과 이 칸은 API를 부르지 않는다
export function RefPicker({
  onPick,
  onUpload,
  onClose,
}: {
  onPick: (ref: RefChoice) => void;
  /** 파일을 올려 결과물로 만든다. 실패하면 null (오류는 패널이 보인다) */
  onUpload: ((file: File) => Promise<RefChoice | null>) | null;
  onClose: () => void;
}) {
  // 보관함 · 주소 읽기 · 올리기는 관리자만 (O5a): 팀원은 지난 세션만 넣는다
  const { admin } = useTeam();
  const [tab, setTab] = useState<'library' | 'session' | 'url'>(admin ? 'library' : 'session');
  const [url, setUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const goodUrl = /^https?:\/\/\S+$/i.test(url.trim());

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUpload) return;
    setUploading(true);
    const ref = await onUpload(file);
    setUploading(false);
    if (ref) onPick(ref);
  }

  return (
    <div className="ref-picker" role="dialog" aria-label="참조 넣기">
      <div className="row">
        {admin && (
          <button
            type="button"
            className={tab === 'library' ? 'ghost small on' : 'ghost small'}
            onClick={() => setTab('library')}
          >
            보관함
          </button>
        )}
        <button
          type="button"
          className={tab === 'session' ? 'ghost small on' : 'ghost small'}
          onClick={() => setTab('session')}
        >
          세션
        </button>
        {admin && (
          <button
            type="button"
            className={tab === 'url' ? 'ghost small on' : 'ghost small'}
            onClick={() => setTab('url')}
          >
            주소
          </button>
        )}
        {onUpload && (
          <label className="ghost small file-pick">
            {uploading ? '올리는 중' : '파일 올리기'}
            <input type="file" hidden disabled={uploading} onChange={upload} />
          </label>
        )}
        <span className="grow" />
        <button type="button" className="text-button" onClick={onClose}>
          닫기
        </button>
      </div>
      {tab === 'library' ? (
        <RefSearchPanel onPick={onPick} />
      ) : tab === 'session' ? (
        <SessionRefPanel onPick={onPick} />
      ) : (
        <div className="stack">
          <input
            className="input small"
            aria-label="주소"
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button
            type="button"
            className="cta small fit"
            disabled={!goodUrl}
            onClick={() => {
              onPick({
                kind: 'url',
                id: null,
                title: url.trim(),
                url: url.trim(),
                // 주소는 read_url로만 읽는다 (서버 브라우저로 열기는 2026-12-06 B4에 둘러보기와 함께 없앴다)
                browser: false,
                image: false,
              });
              setUrl('');
            }}
          >
            넣기
          </button>
        </div>
      )}
    </div>
  );
}
