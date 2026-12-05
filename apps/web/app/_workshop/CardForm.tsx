'use client';

import { type FormEvent, useId, useState } from 'react';
import type { CardTemplate } from './types';

/** 서버 CardDeck · CardInput과 같은 한도 */
const PAGES_MAX = 20;
const TEXT_MAX = 2000;
const TITLE_MAX = 120;
const NOTE_MAX = 300;

/** 장 하나의 슬롯 값 (글자, 그림은 그림 파일 버전 id) */
type Slots = Record<string, string>;

/** 보내는 카드뉴스: 템플릿 · 장들 (새 결과물이면 제목, 새 버전이면 메모) */
export type CardDraft = {
  templateId: string;
  title: string;
  cards: { slots: Slots }[];
  note: string;
};

/** 그림 슬롯에 고를 수 있는 것: 이 작업의 그림 파일 버전 */
export type CardImage = { id: string; label: string };

// 카드뉴스 만들기 (작업장 W4b, docs/작업장.md 15.2): 템플릿을 고르고 장마다 슬롯을 채운다.
// 비운 슬롯은 템플릿의 처음 내용 그대로 찍힌다. 보낼 본문만 만들고 찍기는 CardMaker가 한다
export function CardForm({
  templates,
  images,
  start,
  withTitle,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  templates: readonly CardTemplate[];
  images: readonly CardImage[];
  /** 처음 값 (새 버전이면 그 결과물의 템플릿 · 마지막 장들) */
  start: { templateId: string; cards: readonly { slots: Slots }[] };
  /** 새 결과물이면 제목 칸, 아니면 메모 칸 */
  withTitle: boolean;
  busy: boolean;
  problem: string | null;
  onSubmit: (draft: CardDraft) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [templateId, setTemplateId] = useState(start.templateId);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [cards, setCards] = useState<Slots[]>(
    start.cards.length > 0 ? start.cards.map((c) => ({ ...c.slots })) : [{}],
  );
  const template = templates.find((t) => t.id === templateId) ?? null;

  function put(page: number, name: string, value: string) {
    setCards((all) => all.map((c, i) => (i === page ? { ...c, [name]: value } : c)));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!template) return;
    const names = new Set(template.slots.map((s) => s.name));
    // 템플릿에 없는 슬롯 · 빈 값은 보내지 않는다 (템플릿을 바꿨을 때 남은 값)
    const filled = cards.map((c) => ({
      slots: Object.fromEntries(Object.entries(c).filter(([k, v]) => names.has(k) && v !== '')),
    }));
    onSubmit({ templateId, title: title.trim(), cards: filled, note: note.trim() });
  }

  return (
    <form className="panel stack" onSubmit={submit} aria-label="카드뉴스 만들기">
      <div className="field">
        <label htmlFor={`${id}-template`}>템플릿</label>
        <select
          id={`${id}-template`}
          className="input"
          value={templateId}
          required
          onChange={(e) => setTemplateId(e.target.value)}
        >
          <option value="">고르기</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} v{t.n} · {t.width}×{t.height}
              {t.picked ? ' · 이 작업이 고른 것' : ''}
            </option>
          ))}
        </select>
        {template?.guide && <small className="note">{template.guide}</small>}
      </div>
      {withTitle && (
        <div className="field">
          <label htmlFor={`${id}-title`}>제목</label>
          <input
            id={`${id}-title`}
            className="input"
            value={title}
            required
            maxLength={TITLE_MAX}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
      )}
      {template &&
        cards.map((card, page) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 장은 차례가 곧 이름이다 (1장, 2장 …)
          <fieldset key={page} className="stack">
            <legend className="label-mono">{page + 1}장</legend>
            {template.slots.map((slot) => (
              <div key={slot.name} className="field">
                <label htmlFor={`${id}-${page}-${slot.name}`}>{slot.name}</label>
                {slot.type === 'image' ? (
                  <select
                    id={`${id}-${page}-${slot.name}`}
                    className="input"
                    value={card[slot.name] ?? ''}
                    onChange={(e) => put(page, slot.name, e.target.value)}
                  >
                    <option value="">템플릿 그대로</option>
                    {images.map((img) => (
                      <option key={img.id} value={img.id}>
                        {img.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <textarea
                    id={`${id}-${page}-${slot.name}`}
                    className="input"
                    rows={2}
                    maxLength={TEXT_MAX}
                    placeholder="비우면 템플릿 그대로"
                    value={card[slot.name] ?? ''}
                    onChange={(e) => put(page, slot.name, e.target.value)}
                  />
                )}
              </div>
            ))}
            {cards.length > 1 && (
              <div className="row">
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => setCards((all) => all.filter((_, i) => i !== page))}
                >
                  {page + 1}장 빼기
                </button>
              </div>
            )}
          </fieldset>
        ))}
      {template && (
        <div className="row">
          <button
            type="button"
            className="ghost"
            disabled={cards.length >= PAGES_MAX}
            onClick={() => setCards((all) => [...all, {}])}
          >
            장 더하기 ({cards.length}/{PAGES_MAX})
          </button>
        </div>
      )}
      {!withTitle && (
        <div className="field">
          <label htmlFor={`${id}-note`}>바꾼 것</label>
          <input
            id={`${id}-note`}
            className="input"
            value={note}
            maxLength={NOTE_MAX}
            placeholder="예: 둘째 장 사진을 바꿈"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      )}
      <small className="note">
        서버 브라우저가 장마다 PNG로 찍어요 · 그림은 이 작업의 그림 파일
      </small>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button
          type="submit"
          className="cta"
          disabled={busy || !template || (withTitle && !title.trim())}
        >
          {busy ? '찍는 중' : withTitle ? '카드뉴스 찍기' : '새 버전 찍기'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>
          닫기
        </button>
      </div>
    </form>
  );
}
