'use client';

import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { type CardDraft, CardForm, type CardImage } from './CardForm';
import { useCardTemplates } from './live';
import type { Item, ItemBoard } from './types';

/** 그림 슬롯에 고를 수 있는 것: 작업의 파일 결과물 가운데 마지막 버전이 그림인 것 */
export function cardImages(items: ItemBoard['items']): CardImage[] {
  return items.flatMap((it) => {
    const v = it.versions[0];
    return it.kind === 'file' && v?.mime?.startsWith('image/')
      ? [{ id: v.id, label: `${it.title} v${v.n}` }]
      : [];
  });
}

// 카드뉴스 찍기 (작업장 W4b, docs/작업장.md 15.2): 고를 템플릿을 읽고 CardForm의 본문을 보낸다.
// 새 결과물(POST api/rooms/:id/cards)과 새 버전(POST api/room-items/:id/cards)이 같은 화면.
// 서버 브라우저가 꺼져 있으면 서버의 문구(502 browser_off)가 그대로 보인다
export function CardMaker({
  roomId,
  itemId,
  start,
  images,
  onDone,
  onClose,
}: {
  roomId: string;
  /** 새 버전을 쌓을 카드뉴스 결과물 (없으면 새 결과물) */
  itemId: string | null;
  start: { templateId: string; cards: readonly { slots: Record<string, string> }[] };
  images: readonly CardImage[];
  onDone: (item: Item) => void;
  onClose: () => void;
}) {
  const templates = useCardTemplates(roomId);
  const save = useAction();

  async function submit(draft: CardDraft) {
    const requestId = crypto.randomUUID();
    const reply = await save.run(
      'card',
      () =>
        itemId === null
          ? api<Item>('POST', `/api/rooms/${roomId}/cards`, {
              requestId,
              title: draft.title,
              templateId: draft.templateId,
              cards: draft.cards,
            })
          : api<Item>('POST', `/api/room-items/${itemId}/cards`, {
              requestId,
              templateId: draft.templateId,
              cards: draft.cards,
              note: draft.note,
            }),
      { done: itemId === null ? '카드뉴스 찍음' : '새 버전 찍음' },
    );
    if (reply?.ok) onDone(reply.data);
  }

  if (!templates.data)
    return templates.error ? (
      <p className="error">{templates.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  if (templates.data.templates.length === 0)
    return <p className="rows-empty">쓸 수 있는 카드뉴스 템플릿 없음</p>;
  return (
    <CardForm
      templates={templates.data.templates}
      images={images}
      start={start}
      withTitle={itemId === null}
      busy={save.busy !== null}
      problem={save.problem}
      onSubmit={(draft) => void submit(draft)}
      onClose={() => {
        save.clear();
        onClose();
      }}
    />
  );
}
