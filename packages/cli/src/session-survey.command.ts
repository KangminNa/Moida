import { readerFor, Survey, type Tool } from '@moida/transcript';
import { SessionFiles } from './session-files';
import { CliError, type Terminal } from './terminal';

const TOOLS: Record<string, Tool> = { claude: 'claude_code', codex: 'codex' };
const LABEL: Record<Tool, string> = { claude_code: 'Claude Code', codex: 'Codex' };

// moida session survey: 이 컴퓨터의 세션 파일에 어떤 줄 종류 · 칸이 얼마나 있는지 센다 (docs/세션.md 3장).
// 글 내용은 화면에도 결과에도 담지 않고, 어디로도 보내지 않는다. 파서가 모르는 종류와 정리본 줄 수도 함께 보여 준다.
export class SessionSurveyCommand {
  constructor(
    private readonly terminal: Terminal,
    private readonly files = new SessionFiles(),
  ) {}

  async run(opts: { tool: string | null; since: string | null; json: boolean }): Promise<void> {
    const tool = opts.tool === null ? undefined : TOOLS[opts.tool];
    if (opts.tool !== null && !tool) throw new CliError('--tool은 claude · codex 중 하나예요');
    const since = opts.since === null ? undefined : new Date(opts.since);
    if (since && Number.isNaN(since.getTime()))
      throw new CliError('--since는 날짜로 (예: 2026-11-01)');
    const found = this.files.find(tool, since);
    if (found.length === 0) {
      this.terminal.say('세션 파일이 없어요 (~/.claude/projects · ~/.codex/sessions)');
      return;
    }
    const survey = new Survey();
    for (const file of found) {
      survey.file(file.tool, file.bytes);
      const reader = readerFor(file.tool);
      for await (const text of SessionFiles.lines(file)) {
        let value: unknown;
        try {
          value = JSON.parse(text);
        } catch {
          reader.feedText(text); // 깨진 줄로 센다
          continue;
        }
        survey.record(file.tool, value);
        reader.feed(value);
        survey.lines(file.tool, reader.take());
      }
      survey.lines(file.tool, reader.finish());
      survey.reads(file.tool, reader.counts);
    }
    const report = survey.report();
    if (opts.json) {
      this.terminal.say(JSON.stringify(report, null, 2));
      return;
    }
    for (const [name, t] of Object.entries(report)) {
      if (!t) continue;
      const say = (line: string) => this.terminal.say(line);
      say(`${LABEL[name as Tool]}: 파일 ${n(t.files)}개 · ${mb(t.bytes)} · 줄 ${n(t.records)}`);
      say(`  깨진 줄 ${n(t.broken)} · 겹친 줄 ${n(t.duplicates)} · 알고 버린 줄 ${n(t.skipped)}`);
      say(`  판: ${top(t.versions, 8)}`);
      say(`  줄 종류: ${top(t.types, 30)}`);
      if (Object.keys(t.blocks).length) say(`  메시지 블록: ${top(t.blocks, 20)}`);
      say(`  칸: ${top(t.keys, 40)}`);
      say(`  정리본: ${top(t.lines, 20)}`);
      say(`  모르는 종류: ${Object.keys(t.unknown).length ? top(t.unknown, 30) : '없음'}`);
      say('');
    }
    this.terminal.say(
      '글 내용은 세지 않았어요. 이 결과는 어디로도 보내지 않았어요 (--json으로 저장)',
    );
  }
}

const n = (value: number) => value.toLocaleString('en-US');
const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)}MB`;
const top = (tally: Record<string, number>, limit: number) => {
  const sorted = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  const shown = sorted.slice(0, limit).map(([k, v]) => `${k} ${n(v)}`);
  const more = sorted.length - limit;
  return shown.join(' · ') + (more > 0 ? ` · 그 밖에 ${more}개` : '');
};
