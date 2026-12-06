import { useCallback, useEffect, useRef, useState } from 'react';
import { type Field, MailSection, type Settings } from './MailSection';

// email의 콘솔 화면 (설정 › 기능 › 메일, 2026-11-26). 콘솔 U3(2026-12-06)부터 설정도 이 화면에서 한다:
//   사용량 · 연결(SMTP, 시험 메일) · 모양(머리 이름 · 강조색 · 바닥글, 고치는 대로 미리 보기) · 받는 것(알림 본문 · 상한)
// 설정은 콘솔이 넘긴 props.settings로 읽고 저장한다 (설정 › 시스템 › 플러그인의 email과 같은 값).
// 화면은 react와 이 폴더만 가져온다 (call · notify · settings는 콘솔이 넘긴다).

type Reply = { ok: true; data: unknown } | { ok: false; message: string };
type Props = {
  call: (method: string, path: string, body?: object) => Promise<Reply>;
  notify: (text: string) => void;
  settings: Settings | null;
};

/** 고치는 대로 미리 보기를 다시 그리기까지 기다리는 시간 */
const PREVIEW_MS = 400;

const CONNECT: readonly Field[] = [
  { key: 'host', label: 'SMTP 서버', type: 'text', placeholder: 'smtp.gmail.com' },
  {
    key: 'port',
    label: 'SMTP 포트',
    type: 'number',
    placeholder: '465',
    help: 'TLS로 바로 붙는 포트(465)만',
  },
  { key: 'user', label: '보내는 계정', type: 'text', placeholder: 'me@gmail.com' },
  {
    key: 'password',
    label: '앱 비밀번호',
    type: 'secret',
    help: '계정 비밀번호가 아니라 앱 비밀번호. Gmail은 2단계 인증을 켠 뒤 만드는 16자리',
  },
  {
    key: 'to',
    label: '받을 주소',
    type: 'text',
    help: '관리자 알림을 받는 곳. 비우면 보내는 계정',
  },
  {
    key: 'siteUrl',
    label: '이 Moida의 바깥 주소',
    type: 'text',
    placeholder: 'https://moida.example.com',
    help: '메일 속 링크의 앞부분. 비우면 이 Moida의 주소',
  },
];
const LOOK: readonly Field[] = [
  { key: 'templateName', label: '머리 이름', type: 'text', placeholder: 'Moida' },
  { key: 'templateColor', label: '강조색', type: 'color', placeholder: '#4f5bd5' },
  {
    key: 'templateFooter',
    label: '바닥글',
    type: 'textarea',
    help: '5줄 · 300자까지. 보낸 곳 · 수신 거부 줄은 따로 늘 붙어요',
  },
];
const RECEIVE: readonly Field[] = [
  {
    key: 'detail',
    label: '알림 본문도 싣기',
    type: 'boolean',
    help: '끄면 제목과 링크만. 대화의 답 같은 내용은 메일 회사를 거쳐요',
  },
  { key: 'dailyMax', label: '하루 상한', type: 'number', help: '모든 메일을 합친 수 (UTC 날짜)' },
  {
    key: 'monthlyMax',
    label: '한 달 상한',
    type: 'number',
    help: '0이면 하루 상한만 (UTC 달)',
  },
];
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
        구독 소식 메일은 상한의 {bulk}%까지만 써요. 남은 몫은 인증코드 · 알림용. 상한은 아래 받는 것
        (날짜 기준 UTC)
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
    <section aria-label="미리 보기" className="stack">
      <small className="note">
        보내는 메일은 모두 이 틀에 담기고, 본문의 굵게 · 목록 · 링크는 서식으로 보여요
      </small>
      {preview?.linkBase && <small className="note">메일 속 링크: {preview.linkBase}/…</small>}
      {preview?.foreignLink && (
        <p className="note" role="alert">
          링크 주소가 이 Moida의 주소와 달라요. 연결의 바깥 주소를 확인해요 (메일 서버 주소가
          아니에요)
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

export default function MailPage({ call, notify, settings }: Props) {
  const [data, setData] = useState<Overview | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [tested, setTested] = useState<string | null>(null);
  const asked = useRef(0);

  const load = useCallback(async () => {
    const reply = await call('GET', 'overview');
    if (!reply.ok) return notify(reply.message);
    setData(reply.data as Overview);
  }, [call, notify]);

  // 미리 보기: 저장한 값 위에 고치는 중인 칸을 얹어 그린다. 늦게 온 앞 답은 버린다
  const version = settings?.version ?? 0;
  useEffect(() => {
    const ask = ++asked.current;
    const query = new URLSearchParams(draft).toString();
    const timer = setTimeout(
      () => {
        call('GET', `template/preview${query ? `?${query}` : ''}`).then((reply) => {
          if (ask !== asked.current) return;
          if (reply.ok) setPreview(reply.data as Preview);
          else notify(reply.message);
        });
      },
      query ? PREVIEW_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [call, notify, draft, version]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [load]);

  async function test() {
    if (!settings) return;
    setTested(null);
    const reply = await settings.action('test');
    setTested(reply.ok ? '시험 메일을 보냈어요. 받은 편지함을 확인해요' : reply.message);
    load();
  }

  if (!data || !settings) return <p className="label-mono loading">불러오는 중…</p>;
  return (
    <div className="stack">
      {!data.ready && (
        <p className="note">보내는 계정 · 앱 비밀번호를 채우고 시험 메일을 보내 봐요</p>
      )}
      {settings.problem && <p className="error">{settings.problem}</p>}
      <UsageBox usage={data.usage} />
      <MailSection
        title="연결"
        fields={CONNECT}
        settings={settings}
        extra={
          <div className="stack">
            <button type="button" className="ghost small" disabled={settings.busy} onClick={test}>
              시험 메일 보내기
            </button>
            {tested && (
              <small className="note" role="status">
                {tested}
              </small>
            )}
          </div>
        }
      />
      <MailSection
        title="모양"
        fields={LOOK}
        settings={settings}
        onDraft={setDraft}
        extra={<TemplateBox preview={preview} />}
      />
      <MailSection title="받는 것" fields={RECEIVE} settings={settings} />
    </div>
  );
}
