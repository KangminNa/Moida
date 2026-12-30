import type { ReactNode } from 'react';
import type { HubGithubState } from '../../_hub/types';
import { Icon } from '../../_ui/Icon';
import { NewTabLink } from '../../_ui/NewTabLink';
import { addSteps } from './work-add';

/** GitHub가 로그인 코드를 받는 고정 주소 */
const LOGIN_PAGE = 'https://github.com/login/device';

/** 창 가운데의 한마디 */
export function WorkAddSay({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="work-add-say" role="status">
      <b>{title}</b>
      {children}
    </div>
  );
}

const Problem = ({ text }: { text: string | null }) =>
  text && (
    <p className="error" role="alert">
      {text}
    </p>
  );

/** 고른 컴퓨터의 GitHub 로그인. 토큰은 그 컴퓨터에만 있고 여기로 오는 것은 한 번짜리 코드뿐이다 */
export function WorkAddLogin({
  account,
  computer,
  busy,
  problem,
  onLogin,
  onCancel,
}: {
  account: HubGithubState['account'];
  computer: string;
  busy: boolean;
  problem: string | null;
  onLogin: () => void;
  onCancel: () => void;
}) {
  const { state, code } = account;
  if (state === 'checking')
    return (
      <>
        <WorkAddSay title="GitHub 로그인을 확인하는 중…" />
        <footer className="work-add-foot" />
      </>
    );
  const kept = `로그인 정보는 ${computer}에만 저장돼요`;
  if (state === 'out')
    return (
      <>
        <WorkAddSay title="GitHub에 로그인해 주세요">
          <p>로그인하면 내 저장소를 골라 {computer}로 받을 수 있어요</p>
          <Problem text={problem ?? account.error} />
        </WorkAddSay>
        <footer className="work-add-foot">
          <span>{kept}</span>
          <button type="button" className="cta small" disabled={busy} onClick={onLogin}>
            GitHub 로그인
          </button>
        </footer>
      </>
    );
  const waiting = state === 'waiting' && code !== null;
  return (
    <>
      <WorkAddSay
        title={waiting ? `${computer}에서 쓸 GitHub 로그인` : 'GitHub 로그인을 준비하는 중…'}
      >
        {waiting && (
          <>
            <p>GitHub 페이지를 열고 아래 코드를 넣어 주세요</p>
            <code className="work-add-code">{code}</code>
          </>
        )}
        <p>{kept}</p>
        <Problem text={problem} />
      </WorkAddSay>
      <footer className="work-add-foot">
        <span>{waiting ? '로그인을 기다리는 중' : '처음 한 번은 조금 걸려요'}</span>
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>
          취소
        </button>
        {waiting && (
          <NewTabLink href={LOGIN_PAGE} className="cta small">
            GitHub 열기
          </NewTabLink>
        )}
      </footer>
    </>
  );
}

/** 받는 동안과 그 끝 */
export function WorkAddGetting({
  get,
  computer,
  busy,
  problem,
  onCancel,
  onBack,
  onAgain,
  onStart,
}: {
  get: NonNullable<HubGithubState['get']>;
  computer: string;
  busy: boolean;
  problem: string | null;
  onCancel: () => void;
  onBack: () => void;
  /** 다른 이름으로 다시. 이 창에서 받으라고 한 것이 아니면 null */
  onAgain: ((name: string) => void) | null;
  onStart: (folder: string) => void;
}) {
  const { step, folder, free } = get;
  const where = (
    <span title={get.to}>
      {computer}의 <code>{get.to}</code>
    </span>
  );
  if (step === 'ask')
    return (
      <>
        <WorkAddSay title={`${computer}에서 허용을 눌러 주세요`}>
          <p>
            {get.own
              ? '이 폴더의 파일과 명령을 Moda가 쓰게 돼요'
              : '웹에서 저장소를 받는 건 처음 한 번만 물어봐요'}
          </p>
          <Problem text={problem} />
        </WorkAddSay>
        <footer className="work-add-foot">
          <span>{computer}의 답을 기다리는 중</span>
          <button type="button" className="ghost" disabled={busy} onClick={onCancel}>
            취소
          </button>
        </footer>
      </>
    );
  if (step === 'failed')
    return (
      <>
        <WorkAddSay title={get.name ? `${get.name} 가져오지 못했어요` : '가져오지 못했어요'}>
          <Problem text={problem ?? get.error} />
        </WorkAddSay>
        <footer className="work-add-foot">
          {get.to ? where : <span />}
          <button type="button" className="ghost" disabled={busy} onClick={onBack}>
            돌아가기
          </button>
          {free && onAgain && (
            <button
              type="button"
              className="cta small"
              disabled={busy}
              onClick={() => onAgain(free)}
            >
              {free}로 받기
            </button>
          )}
        </footer>
      </>
    );
  if (step === 'done')
    return (
      <>
        <WorkAddSay title={`${get.name} 준비됐어요`}>{get.note && <p>{get.note}</p>}</WorkAddSay>
        <footer className="work-add-foot">
          {where}
          <button
            type="button"
            className="cta small"
            disabled={!folder}
            onClick={() => folder && onStart(folder)}
          >
            작업 시작
          </button>
        </footer>
      </>
    );
  return (
    <>
      <div className="work-add-say">
        <b>{get.name}</b>
        {!get.own && <progress max={100} value={get.percent} aria-label="받은 만큼" />}
        <ol>
          {addSteps(get, computer).map((s) => (
            <li
              key={s.key}
              data-state={s.state}
              aria-current={s.state === 'now' ? 'step' : undefined}
            >
              <span>
                {s.state === 'past' && <Icon name="check" />}
                {s.state === 'now' && <i className="work-dot" data-state="run" />}
              </span>
              {s.label}
            </li>
          ))}
        </ol>
        <p>창을 닫아도 {computer}가 계속 받아요</p>
        <Problem text={problem} />
      </div>
      <footer className="work-add-foot">
        {where}
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>
          받기 멈추기
        </button>
      </footer>
    </>
  );
}
