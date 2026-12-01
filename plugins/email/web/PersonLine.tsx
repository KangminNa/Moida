import { type Line, placeOf, waitingText } from './people-labels';
import { type Act, Switch } from './SheetParts';

/** 받는 곳 한 줄: 확인 기다림이면 다시 보내기 · 거두기, 아니면 받는 것 스위치 · 끊기 */
export function PersonLine({ l, act, name }: { l: Line; act: Act; name: string }) {
  const base = `people/rows/${l.id}`;
  const place = placeOf(l);
  const flip = (what: 'posts' | 'news', on: boolean) => {
    const label = what === 'posts' ? '새 글 소식' : '앱 소식';
    if (on)
      return act(
        base,
        { [what]: false },
        `${place} ${label} 끔`,
        `${name}의 ${place} ${label}을 끌까요? 아직 보내지 않은 것도 보내지 않아요`,
      );
    return act(
      base,
      { [what]: true },
      '확인 메일을 보내요. 그 사람이 고르면 켜져요',
      `${name}에게 ${place} ${label} 받기를 묻는 메일을 보낼까요?`,
    );
  };
  const waiting = !l.confirmed || l.asked.length > 0;
  return (
    <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap', paddingTop: 8 }}>
      <b style={{ flex: '1 1 140px' }}>{place}</b>
      {l.type === 'notify' ? (
        <Switch
          on
          label="회원 알림"
          flip={() =>
            act(
              `people/members/${l.memberId}/notify-off`,
              {},
              '회원 알림 끔',
              `${name}의 ${place} 회원 알림을 끌까요? 다시 켜는 것은 회원이 해요`,
            )
          }
        />
      ) : l.confirmed && l.type === 'app' ? (
        <>
          <Switch
            on={l.posts}
            label="새 글"
            disabled={l.member && !l.posts}
            flip={() => flip('posts', l.posts)}
          />
          <Switch
            on={l.news}
            label="앱 소식"
            disabled={l.member && !l.news}
            flip={() => flip('news', l.news)}
          />
          {l.notify && (
            <Switch
              on
              label="회원 알림"
              flip={() => act(base, { notify: false }, '회원 알림 끔')}
            />
          )}
        </>
      ) : null}
      {waiting && <span className="pill">{waitingText(l)}</span>}
      {waiting && l.id && (
        <>
          <button
            type="button"
            className="ghost"
            onClick={() => act(`${base}/resend`, {}, '확인 메일을 다시 보내요')}
          >
            다시 보내기
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => act(`${base}/withdraw`, {}, '요청을 거뒀어요')}
          >
            거두기
          </button>
        </>
      )}
      {l.id && l.confirmed && (
        <button
          type="button"
          className="ghost danger"
          onClick={() =>
            act(
              `${base}/remove`,
              {},
              `${place} 끊음`,
              `${name}을 ${place}에서 뺄까요?${l.member ? ' 회원의 받기 동의도 꺼져요' : ''}`,
            )
          }
        >
          끊기
        </button>
      )}
    </div>
  );
}
