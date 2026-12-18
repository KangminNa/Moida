'use client';

import { useState } from 'react';
import { HAND_LABEL, MODE_LABEL, TARGET_HINT } from '../../_hub/labels';
import type { HubGrant } from '../../_hub/types';

/** 브라우저는 화면 손(desktop)의 앱으로 준다 (H4f). 옛 browser 권한은 목록에서 이름만 보인다 */
const HANDS = (Object.keys(HAND_LABEL) as HubGrant['hand'][]).filter((h) => h !== 'browser');
const MODES = Object.keys(MODE_LABEL) as HubGrant['mode'][];

/** 권한 하나 주기: 손 · 대상(빈칸이면 손 전체) · 보기/조작 */
export function GrantForm({
  id,
  busy,
  onSubmit,
}: {
  id: string;
  busy: boolean;
  onSubmit: (body: { hand: HubGrant['hand']; target: string; mode: HubGrant['mode'] }) => void;
}) {
  const [hand, setHand] = useState<HubGrant['hand']>('desktop');
  const [target, setTarget] = useState('');
  const [mode, setMode] = useState<HubGrant['mode']>('read');
  return (
    <form
      className="row"
      aria-label="권한 주기"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ hand, target: target.trim(), mode });
      }}
    >
      <select
        className="input"
        aria-label="손"
        value={hand}
        onChange={(e) => setHand(e.target.value as HubGrant['hand'])}
      >
        {HANDS.map((h) => (
          <option key={h} value={h}>
            {HAND_LABEL[h]}
          </option>
        ))}
      </select>
      <input
        id={`${id}-target`}
        className="input"
        aria-label="대상"
        placeholder={`${TARGET_HINT[hand]} · 비우면 전체`}
        maxLength={500}
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      />
      <select
        className="input"
        aria-label="권한"
        value={mode}
        onChange={(e) => setMode(e.target.value as HubGrant['mode'])}
      >
        {MODES.map((m) => (
          <option key={m} value={m}>
            {MODE_LABEL[m]}
          </option>
        ))}
      </select>
      <button type="submit" disabled={busy}>
        권한 주기
      </button>
    </form>
  );
}
