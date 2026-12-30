import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DomainError } from '../../platform';
import { CheckStateInput } from '../check/check.input';
import { CodeStateInput } from '../code/code.input';
import { HelloInput, HubHaltInput, HubPauseInput, HubStateInput } from '../computer/hub.input';
import { HubDirectInput } from '../direct/hub-direct.input';
import { FlowNewInput, FlowStateInput } from '../flow/site-flow.input';
import { HubGithubStateInput } from '../github/hub-github.input';
import { GrantAnswerInput, GrantIdInput, GrantInput } from '../grant/hub-grant.input';
import { HubL2AskInput } from '../l2/hub-l2.input';
import { AppTrailInput } from '../note/app-note.input';
import { ScriptEventInput, ScriptLocalInput } from '../script/script.input';
import { HubSessionsStateInput } from '../sessions/hub-sessions.input';
import { ShareIdInput } from '../share/hub-share.input';
import { SiteApiInput, SiteApiOffInput } from '../site/site-api.input';
import { WatchStateInput } from '../watch/reply-watch.input';
import { RepoStateInput, WorkspaceStateInput } from '../workspace/workspace.input';
import { HubMessageInput } from './hub-message.input';

// 허브 core와 같은 예시(apps/hub/protocol.v1.json)로 서버의 입력을 시험한다: 허브가 보내는 것(up)은 받고, 틀린 것은 거절한다

interface Example {
  readonly dir: 'up' | 'down';
  readonly why?: string;
  readonly message: Record<string, unknown>;
}

const file = JSON.parse(
  readFileSync(join(__dirname, '../../../../../hub/protocol.v1.json'), 'utf8'),
) as { examples: Example[]; invalid: Example[] };

const HUB = '0193e000-0000-7000-8000-0000000000cc';

/** 허브 연결(HubSocket)이 메시지 하나를 읽는 것과 같은 차례 */
function read(raw: Record<string, unknown>): void {
  const msg = HubMessageInput.from(raw);
  if (msg.type === 'hello') HelloInput.from(msg.data);
  if (msg.type === 'event') ScriptEventInput.from(msg.data);
  if (msg.type === 'pause') HubPauseInput.from(HUB, msg.data);
  if (msg.type === 'halt') HubHaltInput.from(HUB, msg.data);
  if (msg.type === 'grant.off') GrantIdInput.fromHub(msg.data);
  if (msg.type === 'grant.answer') GrantAnswerInput.fromHub(msg.data);
  if (msg.type === 'grant.give') GrantInput.fromHub(HUB, msg.data);
  if (msg.type === 'share.off') ShareIdInput.fromHub(msg.data);
  if (msg.type === 'state') HubStateInput.from(msg.data);
  if (msg.type === 'l2.ask') HubL2AskInput.from(msg.data);
  if (msg.type === 'script.local') ScriptLocalInput.from(msg.data);
  if (msg.type === 'sessions.state') HubSessionsStateInput.from(msg.data);
  if (msg.type === 'direct.state') HubDirectInput.from(msg.data);
  if (msg.type === 'github.state') HubGithubStateInput.from(msg.data);
  if (msg.type === 'repo.state') RepoStateInput.from(msg.data);
  if (msg.type === 'app.trail') AppTrailInput.from(msg.data);
  if (msg.type === 'code.state') CodeStateInput.from(msg.data);
  if (msg.type === 'watch.state') WatchStateInput.from(msg.data);
  if (msg.type === 'site.api') SiteApiInput.from(msg.data);
  if (msg.type === 'site.api.off') SiteApiOffInput.from(msg.data);
  if (msg.type === 'flow.state') FlowStateInput.from(msg.data);
  if (msg.type === 'flow.new') FlowNewInput.from(msg.data);
  if (msg.type === 'check.state') CheckStateInput.from(msg.data);
  if (msg.type === 'workspace.state') WorkspaceStateInput.from(msg.data);
}

test('허브가 보내는 예시는 서버가 받는다', () => {
  const up = file.examples.filter((e) => e.dir === 'up');
  assert.ok(up.length >= 5);
  for (const e of up) assert.doesNotThrow(() => read(e.message), String(e.message.type));
});

test('틀린 예시는 서버도 거절한다', () => {
  for (const e of file.invalid.filter((x) => x.dir === 'up'))
    assert.throws(() => read(e.message), DomainError, e.why);
});
