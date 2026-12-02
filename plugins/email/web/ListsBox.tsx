import { useCallback, useEffect, useState } from 'react';

// 받는 사람 목록 (2026-12-01, 일 › 메일 구독): 관리자가 목록(예: 운영팀)을 만들고 사람마다 이름 · 주소를 넣는다.
// 넣으면 확인 메일이 가고, 확인한 사람만 받는다. 메일마다 그만 받기 링크가 있다.
// 에이전트는 목록 이름과 확인한 사람 수만 보고 초안을 쓰며, 대화의 결과 카드에서 승인해야 나간다 (주소는 에이전트에게 가지 않는다)

type Reply = { ok: true; data: unknown } | { ok: false; message: string };
type Call = (method: string, path: string, body?: object) => Promise<Reply>;
type ListPerson = {
  id: string;
  name: string;
  address: string;
  status: 'pending' | 'active';
  confirmedAt: string | null;
  createdAt: string;
};
type ListSend = {
  id: string;
  subject: string;
  status: 'draft' | 'ready' | 'waiting' | 'sending' | 'done' | 'cancelled';
  total: number;
  sent: number;
  failed: number;
  createdAt: string;
};
type MailList = {
  id: string;
  name: string;
  dailyMax: number;
  confirmed: number;
  pending: number;
  today: number;
  people: ListPerson[];
  recent: ListSend[];
};

const SEND_STATUS: Record<ListSend['status'], string> = {
  draft: '승인 기다림',
  ready: '보낼 준비',
  waiting: '글 공개 기다림',
  sending: '보내는 중',
  done: '보냄',
  cancelled: '취소',
};
const day = (iso: string) => new Date(iso).toLocaleDateString('ko-KR');

function ListCard({
  list,
  busy,
  act,
}: {
  list: MailList;
  busy: boolean;
  act: (path: string, body: object | undefined, done: string, ask?: string) => Promise<boolean>;
}) {
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');

  async function add() {
    const added = await act(
      `lists/${list.id}/people`,
      { name, address },
      '넣었어요. 확인 메일이 가요',
    );
    if (added) {
      setName('');
      setAddress('');
    }
  }

  return (
    <li className="panel">
      <b>{list.name}</b>
      <small className="note">
        받기 확인 {list.confirmed}명 · 확인 기다림 {list.pending}명 · 오늘 {list.today}/
        {list.dailyMax}통
      </small>
      <label className="field">
        <span>하루 한도</span>
        <select
          className="input"
          value={list.dailyMax}
          disabled={busy}
          onChange={(e) =>
            act(
              `lists/${list.id}`,
              { name: list.name, daily_max: Number(e.target.value) },
              '저장했어요',
            )
          }
        >
          {[1, 2, 3].map((n) => (
            <option key={n} value={n}>
              {n}통
            </option>
          ))}
        </select>
      </label>
      {list.people.length === 0 ? (
        <p className="note">아직 사람 없음</p>
      ) : (
        <ul className="list">
          {list.people.map((p) => (
            <li key={p.id}>
              <b>{p.name}</b> {p.address}
              <small className="note">
                {' '}
                · {p.status === 'active' ? '받기 확인' : '확인 메일 기다림'} · {day(p.createdAt)}
              </small>{' '}
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() =>
                  act(
                    `lists/${list.id}/people/${p.id}/remove`,
                    undefined,
                    '삭제했어요',
                    `${p.name}(${p.address})을 ${list.name}에서 삭제할까요? 주소도 바로 지워요`,
                  )
                }
              >
                삭제
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        <input
          className="input"
          placeholder="이름"
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="input"
          type="email"
          placeholder="메일 주소"
          maxLength={254}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <button
          type="button"
          className="button"
          disabled={busy || !name.trim() || !address.trim()}
          onClick={add}
        >
          추가
        </button>
      </div>
      {list.recent.length > 0 && (
        <ul className="list">
          {list.recent.map((s) => (
            <li key={s.id}>
              <small className="note">
                {s.subject} · {SEND_STATUS[s.status]} · {day(s.createdAt)}
                {s.status === 'sending' || s.status === 'done' ? ` · ${s.sent}/${s.total}통` : ''}
                {s.failed > 0 ? ` · 실패 ${s.failed}` : ''}
              </small>
            </li>
          ))}
        </ul>
      )}
      <div>
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() =>
            act(
              `lists/${list.id}/remove`,
              undefined,
              '삭제했어요',
              `${list.name} 목록을 삭제할까요? 넣은 사람의 주소도 지우고, 아직 보내지 않은 메일은 취소해요`,
            )
          }
        >
          목록 삭제
        </button>
      </div>
    </li>
  );
}

export function ListsBox({ call, notify }: { call: Call; notify: (text: string) => void }) {
  const [lists, setLists] = useState<MailList[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const reply = await call('GET', 'lists');
    if (!reply.ok) return notify(reply.message);
    setLists((reply.data as { lists: MailList[] }).lists);
  }, [call, notify]);

  useEffect(() => {
    load();
  }, [load]);

  async function act(
    path: string,
    body: object | undefined,
    done: string,
    ask?: string,
  ): Promise<boolean> {
    if (ask && !window.confirm(ask)) return false;
    setBusy(true);
    const reply = await call('POST', path, body);
    setBusy(false);
    if (!reply.ok) {
      notify(reply.message);
      return false;
    }
    notify(done);
    load();
    return true;
  }

  async function create() {
    if (await act('lists', { name }, '목록을 만들었어요')) setName('');
  }

  return (
    <section aria-label="받는 사람 목록">
      <b>받는 사람 목록</b>
      <p className="note">
        사람을 넣으면 확인 메일이 가고, 확인한 사람만 받아요. 에이전트는 목록 이름과 사람 수만 보고
        초안을 쓰며, 대화의 결과 카드에서 승인해야 나가요. 대화에 적은 주소로는 보내지 않아요
      </p>
      {lists === null ? (
        <p className="label-mono loading">불러오는 중…</p>
      ) : lists.length === 0 ? (
        <p className="note rows-empty">아직 목록 없음</p>
      ) : (
        <ul className="list">
          {lists.map((l) => (
            <ListCard key={l.id} list={l} busy={busy} act={act} />
          ))}
        </ul>
      )}
      <div className="row">
        <input
          className="input"
          placeholder="새 목록 이름 (예: 운영팀)"
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="button" className="button" disabled={busy || !name.trim()} onClick={create}>
          만들기
        </button>
      </div>
    </section>
  );
}
