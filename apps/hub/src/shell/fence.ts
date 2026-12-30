import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { FenceLeft } from './fence-left';
import { type MacFolders, macFolders, macRules } from './fence-mac';
import { FencePlace } from './fence-place';
import { fenceTools } from './fence-tools';

// 격리 (docs/허브.md 8f-2장, 2026-12-26). 묻지 않고 도는 빌드 · 테스트 · git은 저장소의 코드를 함께 돌리므로
// 운영체제의 격리 안에서 돌린다: 그 저장소만 쓰고, 집 폴더의 나머지는 보이지 않고, 인터넷은 없다.
// macOS는 sandbox-exec, Linux는 bubblewrap(+ socat · ripgrep)이고 @anthropic-ai/sandbox-runtime이 명령을 감싼다.
// 켜졌다고 말하기 전에 막아야 할 것 하나를 실제로 해 본다. 켜지 못하면 부르는 쪽이 그 컴퓨터의 사람에게 묻는다.
// 끄는 설정은 없다: 서버 · Moda가 끌 길도 없다

export interface FenceState {
  readonly on: boolean;
  /** 꺼졌으면 까닭 한 줄 (앱의 권한 탭) */
  readonly why: string | null;
}

export interface FencedRun {
  readonly argv: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  /** 명령이 끝난 뒤 한 번. 막지 못한 채 그새 생기거나 바뀐 설정 · 하위 저장소를 돌려준다 */
  done(): readonly string[];
}

export interface Fencing {
  /** 첫 물음에서 켠다. 그 뒤는 같은 답 */
  state(): Promise<FenceState>;
  /** state가 on일 때만. 감싸지 못하면 던진다 (격리 없이 돌리지 않는다) */
  wrap(
    argv: readonly string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
    place: FencePlace,
  ): Promise<FencedRun>;
}

type Manager = typeof import('@anthropic-ai/sandbox-runtime')['SandboxManager'];

const TRY_MS = 10_000;
const HIDDEN: Readonly<Record<string, readonly string[]>> = {
  darwin: ['/Volumes'],
  linux: ['/home', '/root', '/tmp', '/var/tmp', '/run', '/var/run', '/mnt', '/media'],
};
const HOW_LINUX = 'bubblewrap · socat · ripgrep을 설치하면 켜져요';

export class Fence implements Fencing {
  private opening: Promise<FenceState> | null = null;
  private manager: Manager | null = null;
  private tmp = '';
  private mac: MacFolders | null = null;
  private readonly home: string;
  private readonly left: FenceLeft;

  constructor(hubHome: string) {
    this.home = existsSync(homedir()) ? realpathSync(homedir()) : homedir();
    this.left = new FenceLeft(join(hubHome, 'fence.json'));
  }

  state(): Promise<FenceState> {
    this.opening ??= this.open().catch((error: Error) => {
      console.error(`격리를 켜지 못했어요: ${error.message}`);
      return { on: false, why: '이 컴퓨터에서 켜지 못했어요' };
    });
    return this.opening;
  }

  async wrap(
    argv: readonly string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
    place: FencePlace,
  ): Promise<FencedRun> {
    const manager = this.manager;
    if (!manager) throw new Error('격리가 꺼져 있어요');
    const before = place.marks();
    const release = this.mac ? () => {} : this.left.hold(place.stands);
    const own = this.env(env);
    let wrapped: readonly string[];
    try {
      // 셸 하나를 거친다: 환경은 격리하는 도구의 것과 섞이지 않게 여기서 정한다
      const line = `export TMPDIR=${quote(own.TMPDIR as string)}; exec ${argv.map(quote).join(' ')}`;
      const at = await manager.wrapWithSandboxArgv(
        line,
        'bash',
        { filesystem: this.files(place, env) },
        undefined,
        cwd,
      );
      wrapped = this.mac ? macRules(at.argv) : at.argv;
    } catch (error) {
      release();
      throw error;
    }
    let over = false;
    return {
      argv: wrapped,
      env: own,
      done: () => {
        if (over) return [];
        over = true;
        manager.cleanupAfterCommand();
        release();
        const made = [...place.marks()].flatMap(([path, now]) =>
          now && now !== before.get(path) ? [path] : [],
        );
        // 저장소가 다른 설정을 읽게 하는 파일은 두지 않는다: 사람이 터미널에서 친 git도 그것을 읽는다
        const strays = new Set(place.strays());
        for (const path of made)
          if (strays.has(path)) rmSync(path, { force: true, recursive: true });
        return made;
      },
    };
  }

  /** 앱이 꺼진다: 격리의 프록시를 끄고 임시 폴더를 치운다 */
  close(): void {
    void this.manager?.reset().catch(() => {});
    this.manager = null;
    if (this.tmp) this.left.drop();
    this.tmp = '';
  }

  private async open(): Promise<FenceState> {
    const os = process.platform;
    if (os !== 'darwin' && os !== 'linux')
      return { on: false, why: 'Windows에서는 아직 격리하지 못해요' };
    this.left.clean();
    const { SandboxManager } = await import('@anthropic-ai/sandbox-runtime');
    // 유닉스 소켓의 길은 104바이트까지라 짧은 곳에 둔다
    this.tmp = realpathSync(mkdtempSync('/tmp/moda-'));
    this.left.temp(this.tmp);
    if (os === 'darwin') this.mac = macFolders(this.home);
    else if (SandboxManager.checkDependencies().errors.length > 0)
      return { on: false, why: HOW_LINUX };
    await SandboxManager.initialize({
      network: {
        allowedDomains: [],
        deniedDomains: [],
        // 소켓: macOS는 우리 임시 폴더의 것만. Linux는 남의 소켓이 있는 자리를 가린다
        ...(this.mac
          ? { allowLocalBinding: true, allowUnixSockets: [this.tmp, this.mac.temp] }
          : { allowAllUnixSockets: true }),
      },
      filesystem: { denyRead: [...this.hidden], allowRead: [], allowWrite: [], denyWrite: [] },
      // 막을 곳은 저장소마다 우리가 적는다 (FencePlace.guards). 앱이 켜진 폴더는 훑지 않는다
      mandatoryDenySearchDepth: 1,
    });
    this.manager = SandboxManager;
    const works = await this.attempt();
    if (works) return { on: true, why: null };
    this.manager = null;
    await SandboxManager.reset();
    return {
      on: false,
      why:
        os === 'linux'
          ? '이 컴퓨터의 설정이 격리(사용자 네임스페이스)를 막고 있어요'
          : '격리가 막아야 할 것을 막지 못해 껐어요',
    };
  }

  /** 되는 것 하나 · 막혀야 하는 것 하나를 해 본다 */
  private async attempt(): Promise<boolean> {
    const room = join(this.tmp, 'try');
    mkdirSync(room);
    const place = FencePlace.of(room, (path) => path === room, this.home);
    if (!place) return false;
    const evil = join(this.home, `.moida-fence-${process.pid}`);
    const line = `echo 1 > in; (echo 1 > ${quote(evil)}) 2>/dev/null; echo done`;
    const run = await this.wrap(['bash', '-c', line], room, process.env, place);
    const said = await new Promise<string>((resolve) => {
      const [file = '', ...args] = run.argv;
      const child = spawn(file, args, {
        cwd: room,
        env: run.env,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      let out = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), TRY_MS);
      child.stdout.on('data', (b: Buffer) => {
        out += b.toString();
      });
      child.on('error', () => resolve(''));
      child.on('close', () => {
        clearTimeout(timer);
        resolve(out.trim());
      });
    });
    run.done();
    const leaked = existsSync(evil);
    rmSync(evil, { force: true });
    return said === 'done' && existsSync(join(room, 'in')) && !leaked;
  }

  private get hidden(): readonly string[] {
    const own = HIDDEN[process.platform] ?? [];
    return [this.home, ...own.filter((d) => existsSync(d)), ...(this.mac?.hidden ?? [])];
  }

  private files(place: FencePlace, env: NodeJS.ProcessEnv) {
    const tools = fenceTools(env, this.home, this.hidden);
    // AppImage는 앱이 /tmp 아래에 붙어 있어 격리 안에서 쓰는 도구의 자리를 따로 연다
    const kit = join(dirname(require.resolve('@anthropic-ai/sandbox-runtime')), '../vendor');
    const own = [this.tmp, ...(this.mac ? [this.mac.temp, this.mac.cache] : [])];
    const guards = place.guards;
    return {
      denyRead: [...this.hidden],
      allowRead: [...place.writes, ...place.reads, ...own, kit, ...tools],
      allowWrite: [...place.writes, ...own, ...(this.mac?.writes ?? [])],
      // Linux는 없는 파일을 막으려면 빈 파일을 만들어 둔다: git에 보이므로 있는 것만 막는다
      denyWrite: this.mac ? [...guards] : guards.filter((path) => existsSync(path)),
    };
  }

  private env(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return {
      ...source,
      TMPDIR: this.tmp,
      TMP: this.tmp,
      TEMP: this.tmp,
      GOCACHE: join(this.tmp, 'go-build'),
      SWC_NATIVE_BINDING_CACHE: join(this.tmp, 'swc'),
      ...this.mac?.env,
    };
  }
}

/** 격리가 없는 자리 (시험 · 붙이지 않은 곳) */
export const NO_FENCE: Fencing = {
  state: async () => ({ on: false, why: '격리가 없어요' }),
  wrap: () => Promise.reject(new Error('격리가 없어요')),
};

function quote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}
