import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import { SessionFiles } from './session-files';
import { SessionSurveyCommand } from './session-survey.command';
import { CliError, Terminal } from './terminal';

// moida session survey: 가짜 홈에 세션 파일을 두고 찾기 · 세기를 돌린다

class FakeTerminal extends Terminal {
  readonly out: string[] = [];
  override say(line = ''): void {
    this.out.push(line);
  }
}

let home: string;
const put = (path: string, lines: object[], zst = false) => {
  const full = join(home, path);
  mkdirSync(dirname(full), { recursive: true });
  const text = `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`;
  writeFileSync(full, zst ? zstdCompressSync(Buffer.from(text)) : text);
  return full;
};

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'moida-sessions-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const claudeLine = (uuid: string, text: string, extra: object = {}) => ({
  type: 'user',
  uuid,
  sessionId: 's1',
  version: '2.1.300',
  message: { role: 'user', content: text },
  ...extra,
});
const codexLines = (text: string) => [
  { type: 'session_meta', payload: { id: 't1', cli_version: '0.150.0' } },
  { type: 'event_msg', payload: { type: 'user_message', message: text } },
];

test('Claude Code의 본 파일 · 하위 에이전트 파일, Codex의 sessions · archived · zst를 찾는다', () => {
  put('.claude/projects/-w-app/s1.jsonl', [claudeLine('1', '말')]);
  put('.claude/projects/-w-app/s1/subagents/agent-a.jsonl', [claudeLine('2', '말')]);
  put('.claude/projects/-w-app/notes.txt', []);
  put('.codex/sessions/2026/12/16/rollout-a.jsonl', codexLines('말'));
  put('.codex/archived_sessions/2026/12/16/rollout-a.jsonl', codexLines('옛 사본'));
  put('.codex/archived_sessions/2026/12/15/rollout-b.jsonl.zst', codexLines('압축'), true);
  const found = new SessionFiles({}, home).find();
  assert.deepEqual(found.map((f) => [f.tool, f.path.slice(home.length + 1)]).sort(), [
    ['claude_code', '.claude/projects/-w-app/s1.jsonl'],
    ['claude_code', '.claude/projects/-w-app/s1/subagents/agent-a.jsonl'],
    ['codex', '.codex/archived_sessions/2026/12/15/rollout-b.jsonl.zst'],
    ['codex', '.codex/sessions/2026/12/16/rollout-a.jsonl'],
  ]);
});

test('CLAUDE_CONFIG_DIR · CODEX_HOME가 있으면 그곳만, --since는 하루 여유를 두고 mtime으로 거른다', () => {
  const old = put('elsewhere/projects/-w/old.jsonl', [claudeLine('1', '옛 말')]);
  put('elsewhere/projects/-w/new.jsonl', [claudeLine('2', '새 말')]);
  put('.claude/projects/-w/ignored.jsonl', [claudeLine('3', '안 봄')]);
  utimesSync(old, new Date('2026-01-01'), new Date('2026-01-01'));
  const files = new SessionFiles(
    { CLAUDE_CONFIG_DIR: `${join(home, 'elsewhere')},~/missing`, CODEX_HOME: join(home, 'none') },
    home,
  );
  assert.deepEqual(
    files.find(undefined, new Date('2026-06-01')).map((f) => f.key),
    ['projects/-w/new.jsonl'],
  );
});

test('종류 · 정리본 줄을 세고, 글 내용은 화면에 내지 않는다', async () => {
  put('.claude/projects/-w/s1.jsonl', [
    claudeLine('1', '비밀스러운 첫 말'),
    claudeLine('1', '비밀스러운 첫 말'),
    { type: 'brand-new' },
  ]);
  writeFileSync(join(home, '.claude/projects/-w/s1.jsonl'), '{broken\n', { flag: 'a' });
  put('.codex/sessions/2026/12/16/rollout-a.jsonl', codexLines('코덱스 말'));
  const terminal = new FakeTerminal();
  await new SessionSurveyCommand(terminal, new SessionFiles({}, home)).run({
    tool: null,
    since: null,
    json: false,
  });
  const text = terminal.out.join('\n');
  assert.match(text, /Claude Code: 파일 1개/);
  assert.match(text, /깨진 줄 1 · 겹친 줄 1/);
  assert.match(text, /모르는 종류: brand-new 1/);
  assert.match(text, /Codex: 파일 1개/);
  assert.match(text, /정리본: user 1/);
  assert.doesNotMatch(text, /비밀스러운|코덱스 말/);
});

test('--json은 셈을 JSON으로, 잘못된 --tool · --since는 알려 준다', async () => {
  put('.codex/sessions/2026/12/16/rollout-a.jsonl', codexLines('말'));
  const terminal = new FakeTerminal();
  const command = new SessionSurveyCommand(terminal, new SessionFiles({}, home));
  await command.run({ tool: 'codex', since: null, json: true });
  const report = JSON.parse(terminal.out.join('\n'));
  assert.deepEqual(report.codex.types, { session_meta: 1, 'event_msg.user_message': 1 });
  assert.equal(report.claude_code, undefined);
  await assert.rejects(command.run({ tool: 'gemini', since: null, json: false }), CliError);
  await assert.rejects(command.run({ tool: null, since: '어제', json: false }), CliError);
});
