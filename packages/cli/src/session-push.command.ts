import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { DeviceKind, type DeviceLogin } from './device-login';
import { DeviceState } from './device-setup';
import { MoidaHome } from './moida-home';
import { DeviceGone, MoidaMcp } from './moida-mcp';
import { MoidaSite } from './moida-site';
import { PushedFiles } from './pushed-files';
import { type SessionFile, SessionFiles } from './session-files';
import { SessionUploader, UploadFailed } from './session-uploader';
import { CliError, type Terminal } from './terminal';

/** 세션 기기의 상태 (moida status) */
export class SessionDeviceState extends DeviceState {
  get lines(): string[] {
    return [this.deviceLine(DeviceKind.SESSIONS)];
  }
}

// moida session push: 이 컴퓨터의 Claude Code · Codex 세션 파일을 블로그에 원본으로 옮긴다 (S1e, docs/세션.md 5장).
// 세션 기기(세션 올리기만)로 session_push를 부르고, 보낸 자리는 ~/.moida/sessions-pushed.json에 둔다.
// 크기 · 바뀐 때 · 제목이 그대로인 파일은 열지 않는다. 파일 둘을 나란히, 한 파일의 조각은 차례로 보낸다.
// 파일 하나의 실패는 세고 이어 가고, 기기 · 서버 · 망의 실패는 멈춘다 (보낸 데까지는 남아 다시 실행하면 잇는다).
export class SessionPushCommand {
  private static readonly PARALLEL = 2;
  private static readonly PROGRESS_EVERY = 25;
  private readonly home: MoidaHome;

  constructor(
    private readonly terminal: Terminal,
    private readonly login: DeviceLogin,
    private readonly files = new SessionFiles(),
    moidaDir = join(homedir(), '.moida'),
  ) {
    this.home = new MoidaHome(moidaDir);
  }

  state(): SessionDeviceState {
    return new SessionDeviceState(this.saved());
  }

  async run(opts: { tool: string | null; since: string | null }): Promise<void> {
    const t = this.terminal;
    const { tool, since } = SessionFiles.pick(opts.tool, opts.since);
    const titles = this.files.codexTitles();
    const titleOf = (f: SessionFile) => {
      const id = f.tool === 'codex' ? SessionFiles.codexId(f) : null;
      return (id && titles.get(id)?.slice(0, 200)) || null;
    };
    const pushed = new PushedFiles(this.home.dir);
    const found = this.files.find(tool, since);
    const due = found.filter((f) => !pushed.same(f, titleOf(f)));
    const same = found.length - due.length;
    if (due.length === 0) {
      t.say(
        found.length
          ? `보낼 세션이 없어요 (이미 보낸 것 ${same}개)`
          : '세션 파일이 없어요 (~/.claude/projects · ~/.codex/sessions)',
      );
      return;
    }
    const site = this.site();
    t.say(`보낼 세션: ${SessionPushCommand.preview(due)}`);
    const resuming = due.filter((f) => pushed.get(f)).length;
    if (same || resuming) t.say(`  이미 보낸 것 ${same}개 (이어 보낼 것 ${resuming}개)`);
    if (!(await t.confirm(`${site}로 보낼까요?`))) {
      t.say('보내지 않았어요');
      return;
    }
    await this.ensureDevice(site);
    let notified = false;
    const uploader = new SessionUploader(new MoidaMcp(DeviceKind.SESSIONS.scope), pushed, () => {
      if (!notified)
        t.say('블로그가 바깥 제목을 몰라 제목 없이 보내요 (서버를 올리면 다음에 함께)');
      notified = true;
    });
    const tally = { new: 0, resumed: 0, same, failed: 0 };
    let next = 0;
    /** 기기 · 서버 · 망의 실패: 남은 파일을 보내지 않는다 */
    const halt: { error: Error | null } = { error: null };
    const worker = async () => {
      while (halt.error === null && next < due.length) {
        const file = due[next++] as SessionFile;
        try {
          tally[await uploader.push(file, titleOf(file))]++;
        } catch (error) {
          if (!(error instanceof UploadFailed)) {
            halt.error ??= error as Error;
            return;
          }
          tally.failed++;
          t.say(`✗ ${SessionFiles.LABEL[file.tool]} ${file.key}: ${error.message}`);
        }
        const done = tally.new + tally.resumed + tally.same - same + tally.failed;
        if (done % SessionPushCommand.PROGRESS_EVERY === 0) t.say(`  … ${done}/${due.length}`);
      }
    };
    await Promise.all(Array.from({ length: SessionPushCommand.PARALLEL }, worker));
    t.say(
      `새로 ${tally.new} · 이어 ${tally.resumed} · 그대로 ${tally.same} · 실패 ${tally.failed}`,
    );
    const stopped = halt.error;
    if (stopped !== null) {
      const why =
        stopped instanceof DeviceGone
          ? '세션 기기가 끊겼어요. moida session push를 다시 실행하면 새로 만들어요'
          : `멈췄어요: ${stopped.message}. 다시 실행하면 보낸 데부터 이어요`;
      throw new CliError(why);
    }
    if (tally.failed) process.exitCode = 1;
  }

  private saved(): Record<string, unknown> | undefined {
    return this.home.credentials()[DeviceKind.SESSIONS.scope] as
      | Record<string, unknown>
      | undefined;
  }

  /** 보낼 블로그: 세션 기기의 것, 없으면 moida connect가 만든 기기(소식)의 것 */
  private site(): string {
    const all = this.home.credentials();
    for (const key of [DeviceKind.SESSIONS.scope, DeviceKind.NEWS.scope]) {
      const site = (all[key] as Record<string, unknown> | undefined)?.site;
      if (typeof site === 'string' && site) return site;
    }
    throw new CliError('연결한 블로그가 없어요. moida connect <블로그 주소>를 먼저 실행해 주세요');
  }

  /** 세션 기기가 없거나 끊겼으면 브라우저로 새로 만든다 */
  private async ensureDevice(site: string): Promise<void> {
    const saved = this.saved();
    if (saved?.site === site && typeof saved.access_token === 'string' && !saved.dead) return;
    if (!this.terminal.interactive)
      throw new CliError('세션 기기가 없어요. 직접 입력할 수 있는 터미널에서 다시 실행해 주세요');
    const at = await MoidaSite.parse(site).address();
    const name = `${hostname().split('.')[0] || '내 컴퓨터'} · ${DeviceKind.SESSIONS.suffix}`;
    const credential = await this.login.run(at, name, DeviceKind.SESSIONS);
    this.home.saveCredential(DeviceKind.SESSIONS.scope, credential.toJSON());
    this.terminal.done(`${DeviceKind.SESSIONS.label} ${name} (${DeviceKind.SESSIONS.permission})`);
  }

  /** "Claude Code 41개 · 523.0MB, Codex 2개 · 3.1MB" */
  private static preview(files: SessionFile[]): string {
    const by = new Map<string, { count: number; bytes: number }>();
    for (const f of files) {
      const label = SessionFiles.LABEL[f.tool];
      const row = by.get(label) ?? { count: 0, bytes: 0 };
      row.count++;
      row.bytes += f.bytes;
      by.set(label, row);
    }
    return [...by]
      .map(([label, r]) => `${label} ${r.count}개 · ${(r.bytes / 1_048_576).toFixed(1)}MB`)
      .join(', ');
  }
}
