import { type FormEvent, useCallback, useEffect, useState } from 'react';

/** 이 저장소의 일을 채운 새 대화 (콘솔의 /admin/chat?draft=, 웹 _task/chat-draft.ts와 같은 주소) */
const chatAbout = (repo: { name: string }) =>
  `/admin/chat?${new URLSearchParams({ draft: `${repo.name} 저장소에서 고쳐 주세요: ` }).toString()}`;

// code-github의 콘솔 화면 (운영 › 코드). 코드 작업을 GitHub와 잇는다 (검색 S8 (f), Forgejo는 그만둠).
//   저장소: 등록 · 고치기 · 보관 · 검토를 GitHub에 남기기(K3b-2). 칸이 돌리는 명령(setup · checks)은 여기 적은 것만 쓴다
//   일 맡기기: 대화로 (2026-11-28 정리). 저장소 이름을 채운 새 대화를 열고, 대표가 code_ask_task로 코드 작업을 올린다.
//     코드 러너 칸이 고쳐 PR을 열고 승인을 올린다
//   PR: 러너가 연 PR. 승인하면 서버가 CI 통과를 보고 머지한다 (승인 = 머지)
// 화면은 react와 이 폴더만 가져온다: 서버 호출(call)과 알림(notify)은 콘솔이 넘겨 준다.

type Reply = { ok: true; data: unknown } | { ok: false; message: string };
type Props = {
  call: (method: string, path: string, body?: object) => Promise<Reply>;
  notify: (text: string) => void;
};
type Repo = {
  id: string;
  name: string;
  url: string;
  base: string;
  setup: string;
  checks: string[];
  reviewPost: boolean;
  version: number;
};
type Pull = {
  id: string;
  repoName: string;
  /** 바깥 PR(Moda가 code_pr_take로 들인 것)이면 null */
  taskId: string | null;
  title: string;
  number: number;
  url: string;
  branch: string;
  checks: { command: string; ok: boolean }[];
  status: string;
  version: number;
  updatedAt: string;
};

const STATUS: Record<string, string> = { open: '열림', merged: '머지 승인', closed: '닫힘' };

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

export default function CodePage({ call, notify }: Props) {
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [pulls, setPulls] = useState<Pull[] | null>(null);

  const load = useCallback(async () => {
    const [r, p] = await Promise.all([call('GET', 'repos'), call('GET', 'pulls')]);
    if (r.ok) setRepos((r.data as { repos: Repo[] }).repos);
    else notify(r.message);
    if (p.ok) setPulls((p.data as { pulls: Pull[] }).pulls);
    else notify(p.message);
  }, [call, notify]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="stack">
      <p className="note">
        저장소를 등록하고 일을 맡기면 샌드박스의 AI가 고쳐 PR을 열고 승인을 올려요. 승인하면 CI가
        통과한 뒤 서버가 머지해요. GitHub 토큰은 설정 › 플러그인 › code-github에 넣어요
      </p>
      <AddRepo call={call} notify={notify} onAdded={load} />
      {repos === null ? (
        <p className="note">불러오는 중</p>
      ) : repos.length === 0 ? (
        <p className="note">아직 등록한 저장소 없음</p>
      ) : (
        <ul className="list" aria-label="저장소">
          {repos.map((r) => (
            <RepoItem key={r.id} repo={r} call={call} notify={notify} onChanged={load} />
          ))}
        </ul>
      )}
      <Pulls pulls={pulls} />
    </div>
  );
}

function AddRepo({ call, notify, onAdded }: Props & { onAdded: () => void }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [base, setBase] = useState('main');
  const [setup, setSetup] = useState('');
  const [checks, setChecks] = useState('');
  const [busy, setBusy] = useState(false);

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const reply = await call('POST', 'repos', { name, url, base, setup, checks: lines(checks) });
    setBusy(false);
    if (!reply.ok) return notify(reply.message);
    setName('');
    setUrl('');
    setSetup('');
    setChecks('');
    notify('저장소를 등록했어요');
    onAdded();
  }

  return (
    <form className="panel" onSubmit={add} aria-label="저장소 등록">
      <b>저장소 등록</b>
      <label className="field">
        <span>이름</span>
        <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>주소</span>
        <input
          type="url"
          required
          value={url}
          placeholder="https://git.example.com/me/app"
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <label className="field">
        <span>기준 브랜치</span>
        <input required maxLength={100} value={base} onChange={(e) => setBase(e.target.value)} />
      </label>
      <label className="field">
        <span>준비 명령 (setup, 선택)</span>
        <input
          maxLength={2000}
          value={setup}
          placeholder="pnpm install --frozen-lockfile"
          onChange={(e) => setSetup(e.target.value)}
        />
      </label>
      <label className="field">
        <span>검사 명령 (checks, 한 줄에 하나)</span>
        <textarea
          rows={3}
          value={checks}
          placeholder={'pnpm check\npnpm test'}
          onChange={(e) => setChecks(e.target.value)}
        />
      </label>
      <p className="note">
        명령은 샌드박스 안에서 AI와 같은 사용자로 돌아요. 비밀값이 필요한 검사는 넣지 않아요
      </p>
      <button type="submit" className="cta small fit" disabled={busy}>
        등록
      </button>
    </form>
  );
}

/** 저장소 하나: 대화로 맡기기와 보관 */
function RepoItem({
  repo,
  call,
  notify,
  onChanged,
}: Props & { repo: Repo; onChanged: () => void }) {
  async function archive() {
    if (
      !window.confirm(
        `${repo.name}을(를) 보관할까요? 목록에서 사라지고 새 일을 맡길 수 없어요. 다시 꺼내는 길은 없어요`,
      )
    )
      return;
    const reply = await call('POST', `repos/${repo.id}/archive`, { version: repo.version });
    if (!reply.ok) return notify(reply.message);
    notify(`${repo.name} 보관함`);
    onChanged();
  }

  /** AI PR 검토의 판정을 GitHub PR에 COMMENT로 남길지 (K3b-2) */
  async function togglePost(on: boolean) {
    const reply = await call('PATCH', `repos/${repo.id}`, {
      version: repo.version,
      reviewPost: on,
    });
    if (!reply.ok) return notify(reply.message);
    notify(on ? '검토를 GitHub에 남겨요' : '검토를 GitHub에 남기지 않아요');
    onChanged();
  }

  return (
    <li className="panel">
      <b>{repo.name}</b>
      <span className="label-mono">
        {repo.url} · {repo.base}
        {repo.setup ? ` · setup: ${repo.setup}` : ''}
        {repo.checks.length > 0 ? ` · checks: ${repo.checks.join(' / ')}` : ''}
      </span>
      <div className="stack">
        <label className="row">
          <input
            type="checkbox"
            checked={repo.reviewPost}
            onChange={(e) => togglePost(e.target.checked)}
          />
          <span>
            검토를 GitHub에 남기기 (COMMENT 리뷰와 요약 댓글, 승인 · 변경 요청은 하지 않음)
          </span>
        </label>
        <div className="row">
          <a className="cta small" href={chatAbout(repo)}>
            대화로 맡기기
          </a>
          <button type="button" className="ghost" onClick={archive}>
            보관
          </button>
        </div>
      </div>
    </li>
  );
}

/** 러너가 연 PR과 Moda가 머지 승인을 올린 바깥 PR. 승인은 승인 메뉴 · 대화에서 */
function Pulls({ pulls }: { pulls: Pull[] | null }) {
  return (
    <section className="panel" aria-label="PR">
      <b>PR</b>
      {pulls === null ? (
        <p className="note">불러오는 중</p>
      ) : pulls.length === 0 ? (
        <p className="note">아직 연 PR 없음</p>
      ) : (
        <ul className="list">
          {pulls.map((p) => (
            <li key={p.id} className="list-cell stack">
              <div className="row">
                <a href={p.url} target="_blank" rel="noopener noreferrer">
                  {p.repoName} #{p.number}
                </a>
                {p.title && <span>{p.title}</span>}
                <span className="label-mono">
                  {STATUS[p.status] ?? p.status} · 버전 {p.version}
                </span>
                {p.taskId && (
                  <a className="ghost" href={`/admin/tasks/${p.taskId}`}>
                    작업 열기
                  </a>
                )}
              </div>
              {p.checks.length > 0 && (
                <small>
                  {p.checks.map((c) => `${c.ok ? '통과' : '실패'} ${c.command}`).join(' · ')}
                </small>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
