import { useState } from 'react';
import type { Target } from './people-labels';
import { type Act, Block, Sheet } from './SheetParts';

// 사람 더하기 (2026-12-01, 메일 알림 › 사람 탭): 주소 · 이름(선택) · 앱 · 목록마다 받을 것 → 확인 메일.
// 그 사람이 누르기 전까지는 "확인 기다림". 이미 그 앱 · 목록에 있는 주소면 서버가 막는다 (409)

type Pick = { posts: boolean; news: boolean; on: boolean };

export function AddPersonSheet({
  targets,
  act,
  onClose,
}: {
  targets: readonly Target[];
  act: Act;
  onClose: () => void;
}) {
  const [address, setAddress] = useState('');
  const [name, setName] = useState('');
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const set = (key: string, change: Partial<Pick>) =>
    setPicks((now) => {
      const was = now[key] ?? { posts: true, news: false, on: false };
      return { ...now, [key]: { ...was, ...change } };
    });
  const chosen = targets.flatMap((t) => {
    const p = picks[t.key];
    if (!p?.on) return [];
    return [
      t.kind === 'list'
        ? { kind: 'list', id: t.id }
        : { kind: 'app', id: t.id, posts: p.posts, news: p.news },
    ];
  });
  const send = async () => {
    const body = { address: address.trim(), name: name.trim() || null, targets: chosen };
    // 실패하면(이미 있는 주소 · 모양) 시트를 그대로 두고 고치게 한다
    if (await act('people/add', body, '확인 메일을 보냈어요. 누르면 받기 시작해요')) onClose();
  };
  return (
    <Sheet title="사람 더하기" onClose={onClose}>
      <Block title="주소 · 이름">
        <input
          className="input"
          type="email"
          placeholder="name@example.com"
          value={address}
          aria-label="주소"
          onChange={(e) => setAddress(e.target.value)}
        />
        <input
          className="input"
          placeholder="이름 (선택)"
          value={name}
          aria-label="이름"
          onChange={(e) => setName(e.target.value)}
        />
      </Block>
      <Block title="받을 것">
        {targets.length === 0 && <p className="note">공개한 앱이나 받는 사람 목록이 아직 없어요</p>}
        {targets.map((t) => {
          const p = picks[t.key] ?? { posts: true, news: false, on: false };
          return (
            <div key={t.key} className="row" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <label className="row" style={{ flex: '1 1 160px', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={p.on}
                  onChange={(e) => set(t.key, { on: e.target.checked })}
                />
                <b>{t.kind === 'list' ? `목록 · ${t.name}` : t.name}</b>
              </label>
              {t.kind === 'app' && p.on && (
                <>
                  <label className="row" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={p.posts}
                      onChange={(e) => set(t.key, { posts: e.target.checked })}
                    />
                    <small>새 글 소식</small>
                  </label>
                  <label className="row" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={p.news}
                      onChange={(e) => set(t.key, { news: e.target.checked })}
                    />
                    <small>앱 소식</small>
                  </label>
                </>
              )}
            </div>
          );
        })}
      </Block>
      <div>
        <button
          type="button"
          className="cta"
          disabled={!address.trim() || chosen.length === 0}
          onClick={send}
        >
          확인 메일 보내기
        </button>
      </div>
      <small className="note">
        이미 그 앱 · 목록에 있는 주소면 막아요. 확인 메일은 메일 사용량 한도 안에서 가요
      </small>
    </Sheet>
  );
}
