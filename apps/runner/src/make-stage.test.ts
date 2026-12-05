import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { AgentUser } from './agent-user';
import { ClaudeCli } from './claude-cli';
import { Job } from './job';
import { Json } from './json';
import { MakeMaterials } from './make-materials';
import { MakeStage } from './make-stage';
import type { MoidaServer } from './moida-server';
import { Redactor, RunLog } from './redactor';
import { RunnerConfig } from './runner-config';

// 결과 화면 찍기는 result-shots.test에서 본다. 여기서는 꺼서 이 컴퓨터에 Chromium이 있어도 검사 목록이 같게 한다
process.env.MOIDA_SHOT_CHROMIUM = 'off';

// 만들기 작업의 재료 읽기 (서버가 걸렀어도 지시문 · 도구 입력에 쓰기 전에 다시 본다)와 일의 모양.

const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;

describe('만들기 작업', () => {
  test('재료는 uuid만, 겹치지 않게, 10개까지', () => {
    const m = MakeMaterials.from({
      outputs: [id(1), id(1), '../x', 3, id(2)],
      wikis: Array.from({ length: 12 }, (_, i) => id(i + 10)),
    });
    assert.deepEqual(m.outputs, [id(1), id(2)]);
    assert.equal(m.wikis.length, 10);
    assert.deepEqual(MakeMaterials.from(null).outputs, []);
    assert.deepEqual(MakeMaterials.from({ outputs: 'x' }).outputs, []);
  });

  test('make 일은 칸의 일이고 payload.make를 들고 온다. 다른 일에는 없다', () => {
    const raw = (kind: string, payload: object) =>
      Json.parse(
        JSON.stringify({
          task: { id: id(99), kind, title: '발표', payload },
          agent: { name: '만들기', role: '', tool: 'claude' },
          instruction: '만들어 주세요',
          run_token: 'moida_run_x',
        }),
      ) as Json;
    const make = Job.from(raw('make', { make: { outputs: [id(1)], wikis: [] } }));
    assert.equal(make.isMake && make.sandboxed && !make.isCode, true);
    assert.deepEqual(MakeMaterials.from(make.makePayload).outputs, [id(1)]);
    assert.equal(
      make.withBrief('# 재료').makePayload,
      make.makePayload,
      '단락을 더해도 재료는 그대로',
    );
    const general = Job.from(raw('general', { make: { outputs: [id(1)] } }));
    assert.equal(general.sandboxed, false);
    assert.equal(general.makePayload, null);
  });

  test('웹 검색은 작업 토큰이 있는 모든 일에 연다', async () => {
    const raw = (payload: object) =>
      Json.parse(
        JSON.stringify({
          task: { id: id(98), kind: 'make', title: '데이트 코스', payload },
          agent: { name: '만들기', role: '', tool: 'claude' },
          instruction: '이번 주 서울 데이트 코스 짜 줘',
          run_token: 'moida_run_x',
        }),
      ) as Json;
    const plain = Job.from(raw({ make: { outputs: [], wikis: [] } }));
    const toolsOf = async (job: Job) => {
      const cli = new ClaudeCli(
        'claude',
        'oauth-token',
        'http://moida-server:4000/mcp',
        '/nowhere',
      );
      const workspace = await cli.open(job);
      const args = [...cli.args(workspace)];
      await workspace.remove();
      return [args[args.indexOf('--tools') + 1], args.includes('WebSearch')];
    };
    assert.deepEqual(await toolsOf(plain), ['Read,Write,Edit,WebSearch', true]);
    // 다른 종류의 일도 웹 검색은 열린다
    const general = Job.from(
      Json.parse(
        JSON.stringify({
          task: { id: id(97), kind: 'general', title: '일', payload: { page: {} } },
          agent: { name: '일반', role: '', tool: 'claude' },
          instruction: '해 주세요',
          run_token: 'moida_run_x',
        }),
      ) as Json,
    );
    assert.deepEqual(await toolsOf(general), ['Read,Write,Edit,WebSearch', true]);
    // 작업 토큰이 없는 일(연결 확인)은 도구가 없다
    const probe = Job.from(
      Json.parse(
        JSON.stringify({
          task: { id: id(96), kind: 'general', title: '일', payload: {} },
          agent: { name: '일반', role: '', tool: 'claude' },
          instruction: '해 주세요',
        }),
      ) as Json,
    );
    const cli = new ClaudeCli('claude', 'oauth-token', 'http://moida-server:4000/mcp', '/nowhere');
    const workspace = await cli.open(probe);
    assert.equal(cli.args(workspace).includes('WebSearch'), false);
    await workspace.remove();
  });
});

describe('만들기 작업의 검사 (검증 고리 V)', () => {
  const makeJob = (n: number, payload: object) =>
    Job.from(
      Json.parse(
        JSON.stringify({
          task: { id: id(n), kind: 'make', title: '발표', payload },
          agent: { name: '만들기', role: '', tool: 'claude' },
          instruction: '만들어 주세요',
          run_token: 'moida_run_x',
        }),
      ) as Json,
    );
  /** 자리를 열고(self) 검사를 돌린다. made: AI가 outputs에 둔 것 */
  const checksOf = async (job: Job, made: (outputs: string) => Promise<void>) => {
    const work = await mkdtemp(join(tmpdir(), 'moida-make-check-'));
    const config = new RunnerConfig(
      'http://moida',
      'device',
      {},
      {},
      '/없는',
      null,
      null,
      '1',
      AgentUser.parse('self'),
      work,
    );
    const server = {} as unknown as MoidaServer;
    const redactor = new Redactor([]);
    const stage = new MakeStage(
      job,
      config,
      AgentUser.parse('self') as AgentUser,
      new RunLog(redactor),
      server,
    );
    try {
      assert.equal(await stage.prepare(new AbortController().signal, () => {}, redactor), null);
      await made(stage.workspaceRoom?.outputsDir ?? '');
      return (await stage.check(new AbortController().signal, () => {})).map((c) => ({
        name: c.name,
        ok: c.ok,
        how: c.how,
        tail: c.tail,
      }));
    } finally {
      await stage.close();
      await rm(work, { recursive: true, force: true });
    }
  };

  test('outputs 폴더 바로 아래에 올릴 파일이 있어야 한다 (폴더 · 숨김 파일 · 링크는 세지 않는다)', async () => {
    const plain = makeJob(90, { make: { outputs: [], wikis: [] } });
    const [empty] = await checksOf(plain, async (dir) => {
      await writeFile(join(dir, '.hidden'), 'x');
      await mkdir(join(dir, 'nested'));
      await writeFile(join(dir, 'nested', 'a.txt'), 'x');
      await symlink('/etc/hostname', join(dir, 'link.txt'));
    });
    assert.deepEqual([empty?.name, empty?.ok, empty?.how], ['결과물 파일', false, '없음']);
    assert.match(empty?.tail ?? '', /outputs 바로 아래에 둔 파일이 없어요/);
    const made = await checksOf(plain, async (dir) => {
      await writeFile(join(dir, '발표.pptx'), 'PK');
      await writeFile(join(dir, '메모.md'), '# 메모');
    });
    assert.deepEqual(made, [{ name: '결과물 파일', ok: true, how: '2개', tail: '' }]);
  });

  test('낸 HTML · CSS는 디자인 기준을 본다 (P4)', async () => {
    const plain = makeJob(91, { make: { outputs: [], wikis: [] } });
    const styled = await checksOf(plain, (dir) => writeFile(join(dir, 'style.css'), 'p{}'));
    assert.deepEqual(
      styled.map((c) => [c.name, c.ok, c.how]),
      [
        ['결과물 파일', true, '1개'],
        ['디자인 기준', true, '1개 통과'],
      ],
    );
  });
});
