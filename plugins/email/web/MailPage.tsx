import { useCallback, useEffect, useState } from 'react';

// email의 콘솔 화면 (일 › 메일, 2026-11-26): 메일 모양(템플릿 미리 보기)과 사용량.
// 앱 소식 구독 · 사람 · 받는 사람 목록 탭은 2026-12-05(S9)에 앱과 함께 없앴다.
// SMTP 설정은 설정 › 플러그인 › email. 화면은 react와 이 폴더만 가져온다 (call · notify는 콘솔이 넘긴다).

type Reply = { ok: true; data: unknown } | { ok: false; message: string };
type Props = {
  call: (method: string, path: string, body?: object) => Promise<Reply>;
  notify: (text: string) => void;
};
/** 메일 사용량 (2026-11-27): 날 · 달은 UTC. 소식 · 구독 메일은 상한의 bulkShare까지만 쓴다 */
type Usage = {
  today: number;
  todayBlocked: number;
  kinds: { kind: string; sent: number; blocked: number }[];
  month: number;
  monthBlocked: number;
  dailyMax: number;
  /** 0이면 한 달 상한 없음 */
  monthlyMax: number;
  bulkShare: number;
};
type Overview = { ready: boolean; usage: Usage };

const KIND: Record<string, string> = {
  code: '인증코드',
  notice: '알림',
  answer: '자동화 결과',
  test: '테스트',
  letter: '검색 구독 소식',
};
/** 탭: 메일 모양 · 사용량 */
type Tab = 'look' | 'usage';
const TABS: readonly [Tab, string][] = [
  ['look', '메일 모양'],
  ['usage', '사용량'],
];

/** 오늘 · 이번 달 사용량 막대와 종류별 수. 상한의 80%를 넘으면 브라우저가 경고 색으로 (meter의 high) */
function UsageBox({ usage }: { usage: Usage }) {
  const rows: [string, number, number][] = [['오늘', usage.today, usage.dailyMax]];
  if (usage.monthlyMax > 0) rows.push(['이번 달', usage.month, usage.monthlyMax]);
  const bulk = Math.round(usage.bulkShare * 100);
  return (
    <section aria-label="메일 사용량" className="panel">
      <b>메일 사용량</b>
      {rows.map(([label, used, max]) => (
        <div key={label}>
          <small className="note">
            {label} {used.toLocaleString()} / {max.toLocaleString()}통
          </small>
          <meter
            value={used}
            min={0}
            max={Math.max(max, 1)}
            high={max * 0.8}
            optimum={0}
            aria-label={label}
            style={{ display: 'block', width: '100%' }}
          />
        </div>
      ))}
      {usage.kinds.length > 0 && (
        <small className="note">
          {usage.kinds
            .filter((k) => k.sent + k.blocked > 0)
            .map(
              (k) =>
                `${KIND[k.kind] ?? k.kind} ${k.sent}${k.blocked > 0 ? ` (막힘 ${k.blocked})` : ''}`,
            )
            .join(' · ')}
        </small>
      )}
      {usage.todayBlocked > 0 && (
        <p className="error">오늘 한도에 닿아 {usage.todayBlocked}통을 보내지 않았어요</p>
      )}
      <small className="note">
        구독 소식 메일은 상한의 {bulk}%까지만 써요. 남은 몫은 인증코드 · 알림용. 상한은 설정 ›
        플러그인 › email (날짜 기준 UTC)
      </small>
    </section>
  );
}

/**
 * 메일 모양 (2026-11-29): 지금 템플릿(설정 › 플러그인 › email의 머리 이름 · 강조색 · 바닥글)에 담은 소식 한 통.
 * 서버가 그린 HTML을 스크립트 없는 틀에 그대로 넣는다 (실제로 나가는 메일과 같은 HTML)
 */
/** 템플릿 미리 보기 (GET template/preview): 링크의 앞부분과 그 주소가 이 Moida의 주소와 다른지도 (2026-11-29) */
type Preview = { html: string; linkBase: string; foreignLink: boolean };

function TemplateBox({ preview }: { preview: Preview | null }) {
  const html = preview?.html ?? null;
  return (
    <section aria-label="메일 모양" className="panel">
      <b>메일 모양</b>
      <small className="note">
        보내는 메일은 모두 이 틀에 담기고, 본문의 굵게 · 목록 · 링크는 서식으로 보여요. 머리 이름 ·
        강조색 · 바닥글은 설정 › 플러그인 › email에서 바꿔요
      </small>
      {preview?.linkBase && <small className="note">메일 속 링크: {preview.linkBase}/…</small>}
      {preview?.foreignLink && (
        <p className="note" role="alert">
          링크 주소가 이 Moida의 주소와 달라요. 설정 › 플러그인 › email의 바깥 주소를 확인해요 (메일
          서버 주소가 아니에요)
        </p>
      )}
      {html === null ? (
        <p className="note">불러오는 중</p>
      ) : (
        <iframe
          title="메일 미리 보기"
          srcDoc={html}
          sandbox=""
          referrerPolicy="no-referrer"
          style={{ width: '100%', height: 460, border: 0, borderRadius: 8 }}
        />
      )}
    </section>
  );
}

export default function MailPage({ call, notify }: Props) {
  const [data, setData] = useState<Overview | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [tab, setTab] = useState<Tab>('look');

  const load = useCallback(async () => {
    const reply = await call('GET', 'overview');
    if (!reply.ok) return notify(reply.message);
    setData(reply.data as Overview);
  }, [call, notify]);

  useEffect(() => {
    call('GET', 'template/preview').then((reply) => {
      if (reply.ok) setPreview(reply.data as Preview);
      else notify(reply.message);
    });
  }, [call, notify]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [load]);

  if (!data) return <p className="note">불러오는 중</p>;
  return (
    <div className="stack">
      {!data.ready && (
        <p className="note">
          설정 › 플러그인 › email에서 보내는 계정 · 앱 비밀번호를 채우고 테스트 메일을 보내 봐요
        </p>
      )}
      <div className="row" role="tablist" aria-label="메일">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            className="chip"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'look' && <TemplateBox preview={preview} />}
      {tab === 'usage' && <UsageBox usage={data.usage} />}
    </div>
  );
}
