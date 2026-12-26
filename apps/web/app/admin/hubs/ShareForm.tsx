'use client';

import { useState } from 'react';
import type { Person } from '../../_account/team';
import { HAND_LABEL, MODE_LABEL, TARGET_HINT } from '../../_hub/labels';
import { type ShareTerm, TERM_LABEL } from '../../_hub/share';
import type { Hub, HubAsk } from '../../_hub/types';

export type ShareHand = HubAsk['hand'];
export type ShareWish = {
  person: Person | null;
  hand: ShareHand;
  target: string;
  mode: HubAsk['mode'];
  term: ShareTerm;
  reason: string;
};

const HANDS: readonly ShareHand[] = ['desktop', 'files', 'shell'];
const MODES: readonly HubAsk['mode'][] = ['read', 'write'];
const TERMS: readonly ShareTerm[] = ['hour', 'today', 'open'];

// 허락하기 · 줄여서 허락 · 요청하기가 함께 쓰는 칸 (O5b): 누구에게 · 손 · 대상 · 권한 · 얼마나 · 까닭
export function ShareForm({
  hub,
  label,
  people = null,
  ask = null,
  withReason = false,
  busy,
  onSubmit,
}: {
  hub: Pick<Hub, 'id' | 'grants'>;
  /** 단추의 말 */
  label: string;
  /** 허락할 사람을 고른다 (주인이 먼저 허락할 때) */
  people?: readonly Person[] | null;
  /** 이 요청에 답한다: 손은 그대로 두고 나머지를 줄인다 */
  ask?: HubAsk | null;
  withReason?: boolean;
  busy: boolean;
  onSubmit: (wish: ShareWish) => void;
}) {
  /** 주인의 화면에서는 Moda에게 준 권한이 있는 손만 */
  const hands = people ? HANDS.filter((h) => hub.grants.some((g) => g.hand === h)) : HANDS;
  const [person, setPerson] = useState(0);
  const [hand, setHand] = useState<ShareHand>(ask?.hand ?? hands[0] ?? 'desktop');
  const [target, setTarget] = useState(ask?.target ?? '');
  const [mode, setMode] = useState<HubAsk['mode']>(ask?.mode ?? 'read');
  const [term, setTerm] = useState<ShareTerm>(ask?.term ?? 'today');
  const [reason, setReason] = useState('');
  const shell = hand === 'shell';
  const given = hub.grants.filter((g) => g.hand === hand && g.target);
  const list = `${hub.id}-${ask?.id ?? label}-targets`;
  return (
    <form
      className="share-form"
      aria-label={label}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          person: people?.[person] ?? null,
          hand,
          target: target.trim(),
          mode,
          term: shell && term === 'open' ? 'today' : term,
          reason: reason.trim(),
        });
      }}
    >
      <div className="row">
        {people && (
          <select
            className="input"
            aria-label="누구에게"
            value={person}
            onChange={(e) => setPerson(Number(e.target.value))}
          >
            {people.map((p, i) => (
              <option key={p.ownerId ?? 'admin'} value={i}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        {!ask && (
          <select
            className="input"
            aria-label="손"
            value={hand}
            onChange={(e) => {
              setHand(e.target.value as ShareHand);
              setTarget('');
            }}
          >
            {hands.map((h) => (
              <option key={h} value={h}>
                {HAND_LABEL[h]}
              </option>
            ))}
          </select>
        )}
        <input
          className="input share-target"
          aria-label="대상"
          placeholder={`${TARGET_HINT[hand]} · 비우면 전체`}
          maxLength={500}
          list={given.length > 0 ? list : undefined}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        />
        {given.length > 0 && (
          <datalist id={list}>
            {given.map((g) => (
              <option key={g.id} value={g.target} />
            ))}
          </datalist>
        )}
        <select
          className="input"
          aria-label="권한"
          value={mode}
          onChange={(e) => setMode(e.target.value as HubAsk['mode'])}
        >
          {MODES.map((m) => (
            <option key={m} value={m}>
              {MODE_LABEL[m]}
            </option>
          ))}
        </select>
        <select
          className="input"
          aria-label="얼마나"
          value={shell && term === 'open' ? 'today' : term}
          onChange={(e) => setTerm(e.target.value as ShareTerm)}
        >
          {TERMS.filter((t) => !shell || t !== 'open').map((t) => (
            <option key={t} value={t}>
              {TERM_LABEL[t]}
            </option>
          ))}
        </select>
      </div>
      {withReason && (
        <input
          className="input"
          aria-label="까닭"
          placeholder="왜 필요한지 한 줄"
          required
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      )}
      {shell && (
        <p className="note">
          셸 명령은 이 컴퓨터의 계정으로 돌아요. 폴더 밖의 파일과 저장된 로그인 정보도 읽을 수
          있어서 하루까지만 허락해요
        </p>
      )}
      <div className="row">
        <button type="submit" className="cta small" disabled={busy}>
          {label}
        </button>
      </div>
    </form>
  );
}
