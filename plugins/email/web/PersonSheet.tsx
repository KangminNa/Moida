import { useState } from 'react';
import { PersonLine } from './PersonLine';
import { addable, type Line, type Person, type Target, waitingText } from './people-labels';
import { type Act, Block, Sheet } from './SheetParts';

// 메일 알림 › 사람 탭의 옆 시트 (2026-12-01): 구독자는 주소 바꾸기 · 받는 것 · 구독 더하기 · 지우기, 회원은 끄기만.
// 끄기 · 끊기는 바로, 켜기 · 더하기 · 새 주소는 그 사람에게 확인 메일이 가고 눌러야 받는다 (원칙 7 · 8)

/** 다른 앱 · 목록 하나를 골라 확인 메일 보내기 */
function AddPlace({
  person,
  targets,
  act,
}: {
  person: Person;
  targets: readonly Target[];
  act: Act;
}) {
  const left = addable(person, targets);
  const [pick, setPick] = useState('');
  if (!person.address) return null;
  const target = left.find((t) => t.key === pick);
  return (
    <div className="row">
      <select
        className="input"
        value={pick}
        aria-label="앱 · 목록"
        onChange={(e) => setPick(e.target.value)}
      >
        <option value="">앱 · 목록 고르기</option>
        {left.map((t) => (
          <option key={t.key} value={t.key}>
            {t.kind === 'list' ? `목록 · ${t.name}` : t.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="ghost"
        disabled={!target}
        onClick={() =>
          target &&
          act(
            'people/add',
            {
              address: person.address,
              name: person.name,
              targets: [{ kind: target.kind, id: target.id }],
            },
            '확인 메일을 보냈어요. 누르면 받기 시작해요',
          )
        }
      >
        확인 메일 보내기
      </button>
    </div>
  );
}

export function PersonSheet({
  person,
  targets,
  act,
  onClose,
}: {
  person: Person;
  targets: readonly Target[];
  act: Act;
  onClose: () => void;
}) {
  const member = person.kind === 'member';
  const name = person.name ?? person.address ?? '이 사람';
  const [to, setTo] = useState(person.address ?? '');
  const own = person.lines.filter((l) => !l.member);
  return (
    <Sheet title={name} kind={member ? '회원' : '구독자'} onClose={onClose}>
      <Block title="주소">
        {member && own.length === 0 ? (
          <>
            <input
              className="input"
              value={person.address ?? '회원 계정에 있어요'}
              disabled
              aria-label="주소"
            />
            <small className="note">
              회원 계정의 주소라 여기서 바꾸지 않아요. 회원이 내 정보에서 바꿔요
            </small>
          </>
        ) : (
          <>
            <div className="row">
              <input
                className="input"
                value={to}
                aria-label="새 주소"
                onChange={(e) => setTo(e.target.value)}
              />
              <button
                type="button"
                className="ghost"
                disabled={!to.trim() || to.trim().toLowerCase() === person.address}
                onClick={() =>
                  act(
                    'people/move',
                    { address: person.address, to: to.trim() },
                    '새 주소로 확인 메일을 보냈어요',
                  )
                }
              >
                주소 바꾸기
              </button>
            </div>
            <small className="note">
              새 주소로 확인 메일을 보내요. 새 주소에서 누르기 전까지는 지금 주소로 계속 받아요
            </small>
            {person.moving && (
              <div className="row" style={{ alignItems: 'center' }}>
                <span className="pill">
                  {person.moving.to} · {waitingText({ sentAt: person.moving.sentAt } as Line)}
                </span>
                <button
                  type="button"
                  className="ghost"
                  onClick={() =>
                    act('people/move/cancel', { address: person.address }, '주소 바꾸기를 거뒀어요')
                  }
                >
                  거두기
                </button>
              </div>
            )}
          </>
        )}
      </Block>
      <Block title={member ? '받는 것 (회원의 동의는 회원이 켜요, 여기서는 끄기만)' : '받는 것'}>
        {person.lines.map((l) => (
          <PersonLine key={`${l.target}:${l.id ?? l.memberId}`} l={l} act={act} name={name} />
        ))}
        <small className="note">
          끄기 · 끊기는 바로 돼요. 켜기는 그 사람에게 확인 메일이 가고, 눌러야 켜져요
        </small>
      </Block>
      <Block title={member ? '구독자로도 받기' : '구독 더하기'}>
        <AddPlace person={person} targets={targets} act={act} />
      </Block>
      <div>
        <button
          type="button"
          className="ghost danger"
          onClick={() =>
            act(
              'people/remove',
              person.address ? { address: person.address } : { member: person.lines[0]?.memberId },
              '지웠어요',
              `${name}을 모든 앱 · 목록에서 뺄까요? 구독자의 주소는 지우고, 회원 · 가입자는 받기 동의만 꺼요`,
            )
          }
        >
          이 사람 지우기
        </button>
      </div>
    </Sheet>
  );
}
