import type { AgentUser } from './agent-user';
import { Json } from './json';
import type { SandboxRoom } from './sandbox-room';
import { StageCheck } from './stage-check';

// 만든 영상의 검사 (영상 작업, 2026-12-09, docs/작업장.md 21장): outputs 바로 아래의 mp4 · webm을 ffprobe로 agent 권한으로 읽는다.
// 열리지 않거나 화면 줄이 없거나 길이가 없으면 떨어짐(AI에게 되돌린다).
// 브라우저가 바로 틀지 못하는 모양(코덱 · 화소 형식 · 홀수 크기)은 보기 검사로: 일을 실패로 끝내지 않고 한 번만 되돌린다.
// AI 없이 러너가 본다. 소리가 없는 것은 막지 않는다 (말 없는 영상도 있다)
export class VideoCheck {
  private static readonly EXTENSIONS = /\.(mp4|webm)$/i;
  private static readonly TIMEOUT_MS = 30_000;
  private static readonly REPORT_MAX = 64 * 1024;
  /** 브라우저의 <video>가 바로 트는 코덱 */
  private static readonly PLAYABLE = new Set(['h264', 'vp8', 'vp9', 'av1']);
  /** 브라우저가 고르게 그리는 화소 형식 */
  private static readonly PIXELS = new Set(['yuv420p', 'yuvj420p']);

  constructor(
    private readonly agent: AgentUser,
    private readonly room: SandboxRoom,
  ) {}

  /** 영상 파일 이름만 */
  static videos(names: readonly string[]): string[] {
    return names.filter((n) => VideoCheck.EXTENSIONS.test(n));
  }

  async checks(names: readonly string[], signal: AbortSignal): Promise<StageCheck[]> {
    const out: StageCheck[] = [];
    for (const name of VideoCheck.videos(names)) {
      const probe = await this.agent.exec(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration:stream=codec_type,codec_name,pix_fmt,width,height',
          '-of',
          'json',
          '--',
          `${this.room.outputsDir}/${name}`,
        ],
        {
          cwd: this.room.workDir,
          env: this.room.env(),
          timeoutMs: VideoCheck.TIMEOUT_MS,
          signal,
          stdoutMax: VideoCheck.REPORT_MAX,
        },
      );
      const body = probe.ok && probe.stdout !== null ? probe.stdout.toString('utf8') : null;
      out.push(...VideoCheck.judge(name, body));
    }
    return out;
  }

  /** ffprobe의 JSON 답 하나 → 검사. 답이 없으면(열지 못함) 떨어짐 */
  static judge(name: string, report: string | null): StageCheck[] {
    const title = `영상 ${name}`;
    const parsed = report === null ? null : Json.parse(report);
    if (parsed === null)
      return [
        StageCheck.seen(
          title,
          false,
          '열지 못함',
          `${name}을 ffprobe가 열지 못했어요. ffmpeg로 다시 만들어 주세요`,
        ),
      ];
    const video = parsed.list('streams').find((s) => s.optionalText('codec_type') === 'video');
    const seconds = Number(parsed.child('format').optionalText('duration') ?? 0);
    if (!video || !(seconds > 0))
      return [
        StageCheck.seen(
          title,
          false,
          video ? '길이 없음' : '화면 없음',
          `${name}에 ${video ? '길이가' : '화면 줄(video stream)이'} 없어요. 장면을 넣어 다시 만들어 주세요`,
        ),
      ];
    const width = video.optionalNumber('width') ?? 0;
    const height = video.optionalNumber('height') ?? 0;
    const codec = video.optionalText('codec_name') ?? '';
    const pixels = video.optionalText('pix_fmt') ?? '';
    const shape = `${width}x${height} · ${codec} · ${Math.round(seconds * 10) / 10}초`;
    const problems = [
      VideoCheck.PLAYABLE.has(codec)
        ? null
        : `코덱 ${codec}은 브라우저가 바로 틀지 못해요 (-c:v libx264)`,
      VideoCheck.PIXELS.has(pixels)
        ? null
        : `화소 형식 ${pixels}은 브라우저마다 다르게 보여요 (-pix_fmt yuv420p)`,
      width % 2 === 0 && height % 2 === 0
        ? null
        : '가로 · 세로는 짝수여야 해요 (scale=trunc(iw/2)*2:trunc(ih/2)*2)',
    ].filter((p): p is string => p !== null);
    return [
      StageCheck.seen(title, true, shape, ''),
      ...(problems.length === 0
        ? []
        : [StageCheck.advice(`영상 재생 ${name}`, false, '고칠 것', problems.join('\n'))]),
    ];
  }
}
