'use client';

import { type FormEvent, useState } from 'react';
import { useTeam } from '../../_account/team';
import { useHubs } from '../../_hub/live';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import { useAction } from '../../_lib/use-action';
import { useConnectorPresets, useServiceFind } from '../../_task/live';
import type { ConnectWay, ExternalTool, ExternalToolOAuthStart } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { ServiceFound } from './ServiceFound';
import { SiteAddRow, type SiteBody } from './SiteAddRow';
import './services.css';

// 연결 찾기 (docs/MCP.md 13장): 서비스 이름이나 주소 하나로 공식 MCP → API → 사이트 차례의 방법을 보인다.
// 찾기는 바깥에 물을 수 있어 글자마다 하지 않고 누를 때만 한다. 앱의 "웹에서 더하기"는 ?q=로 온다.
// 로그인이 필요한 서비스는 더하자마자 로그인으로 간다 (돌아오는 곳은 이 화면, ExternalToolPanel이 결과를 보인다)
export function ServiceFinder({ initial }: { initial: string }) {
  const team = useTeam();
  const hubs = useHubs();
  const presets = useConnectorPresets();
  const [text, setText] = useState(initial);
  const [asked, setAsked] = useState(initial.trim());
  const found = useServiceFind(asked);
  const action = useAction();
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const mine = (hubs.data?.hubs ?? []).filter((h) => team.mine(h.ownerId));
  const tries = (presets.data?.presets ?? []).filter((p) => !p.added);
  const at = found.data?.syncedAt;

  function find(q: string) {
    action.clear();
    setText(q);
    setAsked(q.trim());
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    find(text);
  }

  async function add(way: ConnectWay) {
    if (
      !way.official &&
      !window.confirm(
        `찾던 회사가 만든 MCP인지 확인하지 못했어요 (게시자 ${way.publisher}). 일할 때 쓴 내용이 ${way.host}로 가요. ${way.title} 더할까요?`,
      )
    )
      return;
    const reply = await action.run(
      'add',
      () => api<ExternalTool>('POST', '/api/services', { requestId, from: way.from, id: way.id }),
      {
        done: (tool) =>
          tool.headerName
            ? `${tool.title} 더함. 아래 목록에서 "토큰 넣기"를 눌러 마쳐 주세요`
            : `${tool.title} 더함`,
        reload: found.reload,
      },
    );
    if (!reply?.ok) return;
    setRequestId(crypto.randomUUID());
    const tool = reply.data;
    if (!tool.oauth) return;
    const start = await action.run('login', () =>
      api<ExternalToolOAuthStart>('POST', `/api/external-tools/${tool.id}/oauth/start`, {
        version: tool.version,
      }),
    );
    if (start?.ok) window.location.assign(start.data.url);
  }

  async function addSite({ hubId, name, url }: SiteBody) {
    const reply = await action.run(
      'site',
      () => api('POST', `/api/hubs/${hubId}/sites`, { ...(name ? { name } : {}), url }),
      { done: '사이트를 더했어요', reload: hubs.reload },
    );
    if (reply?.ok) find('');
  }

  return (
    <section className="svc" aria-label="연결 찾기">
      <form className="svc-in" onSubmit={submit}>
        <Icon name="search" />
        <input
          aria-label="연결 찾기"
          placeholder="서비스 이름이나 주소를 넣으세요"
          value={text}
          maxLength={300}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) find('');
          }}
        />
        {asked && text === asked ? (
          <button type="button" className="ghost" onClick={() => find('')}>
            닫기
          </button>
        ) : (
          <button type="submit" className="ghost">
            찾기
          </button>
        )}
      </form>
      {(action.problem ?? found.error) && (
        <p className="error" role="alert">
          {action.problem ?? found.error}
        </p>
      )}
      {!asked && tries.length > 0 && (
        <div className="svc-tries">
          <span>자주 쓰는 서비스</span>
          {tries.map((p) => (
            <button key={p.key} type="button" className="ghost" onClick={() => find(p.title)}>
              {p.title}
            </button>
          ))}
        </div>
      )}
      {asked && !found.data && !found.error && <p className="label-mono loading">찾는 중…</p>}
      {asked && found.data && (
        <>
          <ServiceFound
            key={asked}
            asked={asked}
            found={found.data}
            busy={action.busy !== null}
            onAdd={(way) => void add(way)}
            site={
              <SiteAddRow
                hubs={mine}
                name={found.data.title ?? ''}
                url={found.data.site ?? ''}
                main={found.data.official === null}
                busy={action.busy !== null}
                onSubmit={(body) => void addSite(body)}
              />
            }
          />
          <p className="svc-note">
            보내기 · 지우기 · 결제 도구는 꺼진 채로 더해져요 · 공개된 MCP 목록은 매일 새로 받아요
            {at ? ` (${ago(at)})` : ' (아직 받지 못했어요)'}
          </p>
        </>
      )}
    </section>
  );
}
