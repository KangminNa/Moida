'use client';

import Link from 'next/link';
import { useCallback, useEffect } from 'react';
import { useDevices } from '../../_account/live';
import type { Device } from '../../_account/types';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import { useAiTools } from '../../_task/live';
import type { Runner, RunnerList } from '../../_task/types';

/** 서버 러너의 기기 이름 (서버의 Device.SERVER_RUNNER) */
const SERVER_RUNNER = '서버 러너';
/** 연결 상태는 시간이 지나며 바뀌는데 신호가 없다. 이 간격으로 다시 읽는다 */
const REREAD_MS = 15_000;
/** 동시에 하는 일의 상한 (서버 Runner.SLOTS_MAX · 러너 MOIDA_RUNNER_CONCURRENCY) */
const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/** 묶음: 서버 러너(대화 · 일반 · 서버 브라우저)와 코드 칸(코드 일, 칸마다 하나씩) */
const GROUPS = [
  { label: '서버 러너', code: false, note: '대화 · 일반 일 · 서버 브라우저 일을 해요' },
  {
    label: '코드 칸',
    code: true,
    note: '저장소를 고치는 코드 일을 칸마다 하나씩 해요. 허용 목록의 호스트로만 나가요',
  },
] as const;

/** 러너 하나와 그 기기 (이름·종류는 기기 목록에 있다) */
type Row = { runner: Runner; device: Device };

// 러너: 서버 안에서 Moda(AI CLI)를 돌리는 프로세스 (R7, 2026-12-16). 서버 러너 하나(대화 · 일반 · 서버 브라우저)와
// 코드 칸 여럿(코드 일)이고 서버가 스스로 띄워 연결한다. 사람 컴퓨터에 까는 것은 허브(H1)다.
// 묶음마다 연결 상태, 지금 하는 일, 일 받기 켜기·끄기, 동시에 하는 일의 수.
// 웹은 러너 프로세스를 켜지 않고, 서버가 일을 줄지 말지와 몇 개까지 줄지만 정한다 (러너는 다음 빌리기에서 받는다).
export function RunnerPanel() {
  const runners = useLiveValue('runners', () => api<RunnerList>('GET', '/api/runners'), []);
  const devices = useDevices();
  const ai = useAiTools();
  const action = useAction();
  const error = action.problem ?? runners.error ?? devices.error;
  /** AI 로그인이 하나라도 있는가. 없으면 러너는 연결돼 있어도 웹 로그인 말고는 일을 빌리지 않는다 (서버가 주지 않는다) */
  const hasAiToken = ai.data ? ai.data.tools.some((t) => t.connected) : null;
  // 끊긴 기기의 러너는 보이지 않는다 (서버 러너는 끊기면 새 기기로 다시 연결한다)
  const live = new Map(
    (devices.data?.devices ?? []).filter((d) => d.revokedAt === null).map((d) => [d.id, d]),
  );
  const rows: Row[] | null =
    runners.data && devices.data
      ? runners.data.runners.flatMap((runner) => {
          const device = live.get(runner.deviceId);
          return device ? [{ runner, device }] : [];
        })
      : null;

  const { reload: readRunners } = runners;
  const { reload: readDevices } = devices;
  const { reload: readAi } = ai;
  const reload = useCallback(
    () => Promise.all([readRunners(), readDevices(), readAi()]),
    [readRunners, readDevices, readAi],
  );
  useEffect(() => {
    const timer = setInterval(() => void reload(), REREAD_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const flip = ({ runner, device }: Row) =>
    action.run(
      runner.id,
      () =>
        api('POST', `/api/runners/${runner.id}/accepting`, {
          accepting: !runner.accepting,
          version: runner.version,
        }),
      {
        done: `${device.name} 일 받기 ${runner.accepting ? '꺼짐' : '켜짐'}`,
        reload,
        conflict: '이미 바뀐 러너예요. 최신 내용을 다시 읽었어요',
      },
    );

  /** 동시에 하는 일의 수 (null은 러너가 띄울 때의 값) */
  const setSlots = ({ runner, device }: Row, concurrency: number | null) =>
    action.run(
      runner.id,
      () =>
        api('POST', `/api/runners/${runner.id}/concurrency`, {
          concurrency,
          version: runner.version,
        }),
      {
        done: `${device.name} 동시에 하는 일: ${concurrency ?? '기본값'}`,
        reload,
        conflict: '이미 바뀐 러너예요. 최신 내용을 다시 읽었어요',
      },
    );

  return (
    <>
      {error && <p className="error">{error}</p>}
      {hasAiToken === false && (
        <p className="warn">
          AI 로그인이 없어 러너가 일을 빌리지 않아요 ·{' '}
          <Link href="/admin/ai">AI 메뉴에서 로그인</Link>
        </p>
      )}
      {rows === null ? (
        !error && <p className="label-mono loading">불러오는 중…</p>
      ) : rows.length === 0 ? (
        <div className="panel">
          <b>러너 없음</b>
          <p className="note">
            서버 러너는 서버와 함께 떠서 스스로 연결해요. 잠시 뒤에도 보이지 않으면 서버의 러너
            로그를 확인해 주세요
          </p>
        </div>
      ) : (
        GROUPS.map(({ label, code, note }) => {
          const group = rows.filter((row) => row.runner.sandbox === code);
          return (
            <section key={label} aria-label={label}>
              <h3>{label}</h3>
              <p className="note">{note}</p>
              {group.length === 0 ? (
                <p className="note rows-empty">연결된 {label} 없음</p>
              ) : (
                <ul className="list" aria-label={`${label} 목록`}>
                  {group.map((row) => (
                    <li key={row.runner.id}>
                      <RunnerRow
                        row={row}
                        busy={action.busy === row.runner.id}
                        onFlip={() => flip(row)}
                        onSlots={(n) => setSlots(row, n)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })
      )}
      <p className="note">
        에이전트의 AI 도구에 로그인이 있어야 그 일을 해요 · <Link href="/admin/ai">AI 메뉴</Link>.
        일 받기를 끄면 하던 일은 끝까지 하고 새 일은 받지 않아요
      </p>
      <p className="note">
        동시에 하는 일: 일 하나에 AI 하나가 떠요. 늘리면 Moda · 에이전트가 함께 일하지만 서버
        메모리와 구독 사용량을 더 써요. 기본값은 서버 러너 3이에요. 줄여도 하던 일은 끝까지 해요
      </p>
    </>
  );
}

function RunnerRow({
  row: { runner, device },
  busy,
  onFlip,
  onSlots,
}: {
  row: Row;
  busy: boolean;
  onFlip: () => void;
  /** 동시에 하는 일의 수 (null은 기본값) */
  onSlots: (concurrency: number | null) => void;
}) {
  const server = device.client === SERVER_RUNNER;
  return (
    <article className="panel" style={{ border: 0, borderRadius: 0 }} aria-label={device.name}>
      <div className="agent-top">
        <div className="item-main">
          <b>{device.name}</b>
          <small>
            {runner.sandbox ? '코드 칸' : server ? '서버 러너' : '개발용 러너'} · 마지막 연결{' '}
            {ago(runner.lastSeenAt)}
          </small>
        </div>
        {runner.browser && (
          <span className="pill" title="서버 브라우저에 붙은 러너: 브라우저 일을 받아요">
            브라우저
          </span>
        )}
        <span className={runner.online ? 'pill on' : 'pill off'}>
          {runner.online ? '연결됨' : '연결 안 됨'}
        </span>
        <span className={runner.accepting ? 'pill strong' : 'pill off'}>
          {runner.accepting ? '일 받는 중' : '일 받지 않음'}
        </span>
      </div>
      {runner.task ? (
        <p className="note">
          지금 하는 일: <Link href={`/admin/tasks/${runner.task.id}`}>{runner.task.title}</Link>
        </p>
      ) : (
        <p className="note">지금 하는 일 없음</p>
      )}
      <div className="row">
        <button type="button" className="ghost" disabled={busy} onClick={onFlip}>
          {runner.accepting ? '일 받기 끄기' : '일 받기 켜기'}
        </button>
        {runner.sandbox ? (
          <small className="note">동시에 하는 일 1 (코드 칸은 늘 하나씩)</small>
        ) : (
          <div className="field">
            <label htmlFor={`${runner.id}-slots`}>동시에 하는 일</label>
            <select
              id={`${runner.id}-slots`}
              className="input"
              value={runner.concurrency ?? ''}
              disabled={busy}
              onChange={(e) => onSlots(e.target.value === '' ? null : Number(e.target.value))}
            >
              <option value="">기본값 ({server ? 3 : 1})</option>
              {SLOTS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </article>
  );
}
