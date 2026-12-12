import { createHash } from 'node:crypto';
import { Actor } from '../base/actor';
import { DomainError } from '../base/errors';
import { SensitivePolicy } from '../base/sensitive-policy';
import type { HttpRequest } from '../http/http-types';
import type { ErrorMarkNew, ErrorMarkSource } from '../platform.tables';

/** 오류 하나를 본 것: 남길 줄의 칸 (id · 횟수 · 상태는 ErrorMarkLog와 DB가 정한다) */
export type ErrorSightingRow = Pick<
  ErrorMarkNew,
  'space_id' | 'fingerprint' | 'source' | 'place' | 'code' | 'message' | 'stack'
>;

// 오류를 남길 모양으로 (스스로 고치기 1단계, 2026-12-12). AI 없이 모양만 본다.
//   지우기   비밀값 · 개인정보(SensitivePolicy) → id · 긴 16진수 · 주소의 경로와 쿼리 · 24자 넘는 따옴표 글 · 네 자리 넘는 숫자
//            사람이 쓴 글(물음 · 지시)이 오류 문구에 섞여 와도 그대로 남지 않게 한다
//   스택     우리 코드(apps/ · plugins/ · src/)의 줄만, 8줄까지. node_modules · node: 줄은 뺀다
//   지문     곳 · 자리 · 코드 · (스택이 있으면 맨 위 우리 줄의 파일 · 함수, 없으면 지운 문구 앞부분)의 sha256.
//            줄 번호는 넣지 않는다: 고치다 줄이 밀려도 같은 오류는 같은 줄이 된다
// biome-ignore lint/complexity/noStaticOnlyClass: 오류의 모양만 보는 판단 한 곳
export class ErrorSighting {
  static readonly MESSAGE_MAX = 500;
  static readonly PLACE_MAX = 200;
  private static readonly CODE_MAX = 80;
  private static readonly FRAMES = 8;
  private static readonly KEY_MESSAGE = 160;
  private static readonly sensitive = new SensitivePolicy();
  private static readonly ID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
  private static readonly HEX = /\b[0-9a-f]{16,}\b/gi;
  private static readonly URL = /\b(https?):\/\/([^\s/"'`?#<>]+)[^\s"'`<>]*/gi;
  private static readonly QUOTED = /(["'`“‘])[^"'`”’\n]{24,}?(["'`”’])/g;
  private static readonly NUMBER = /\d{5,}/g;
  private static readonly FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):\d+\)?\s*$/;
  private static readonly OURS = /(?:^|\/)((?:apps|plugins)\/.+|src\/.+)$/;

  /** 던져진 오류 (알 수 없는 오류 · 5xx DomainError). 알려진 오류는 자리 · 코드로만 묶는다 (같은 까닭을 일부러 던진 곳) */
  static fromError(
    source: ErrorMarkSource,
    place: string,
    error: unknown,
    spaceId: string | null,
  ): ErrorSightingRow {
    const known = error instanceof DomainError;
    const code = known ? error.code : error instanceof Error ? error.name || 'Error' : typeof error;
    const raw = error instanceof Error ? error.message : String(error);
    const frames = error instanceof Error ? ErrorSighting.frames(error.stack ?? '') : [];
    const message = ErrorSighting.clean(raw.split('\n')[0] ?? '');
    const top = known ? '' : (frames[0]?.key ?? message.slice(0, ErrorSighting.KEY_MESSAGE));
    return ErrorSighting.row(
      source,
      place,
      code,
      message,
      frames.map((f) => f.line).join('\n'),
      top,
      spaceId,
    );
  }

  /** 요청에서 난 오류: /mcp면 부른 도구, 아니면 "방법 경로" 자리 */
  static fromRequest(req: HttpRequest, error: unknown): ErrorSightingRow {
    const url = String(req.originalUrl ?? '');
    const mcp = /^\/mcp(\/|$|\?)/.test(url);
    const place = mcp ? (req.traced ?? 'mcp') : ErrorSighting.pathPlace(req.method, url);
    const spaceId = req.actor instanceof Actor ? req.actor.spaceId : null;
    return ErrorSighting.fromError(mcp ? 'mcp' : 'http', place, error, spaceId);
  }

  /** 글로만 받은 실패 (멈춘 이벤트의 마지막 오류 · 실패한 일의 까닭). 지문은 지운 문구 앞부분으로 */
  static fromText(
    source: ErrorMarkSource,
    place: string,
    code: string,
    text: string,
    spaceId: string | null,
  ): ErrorSightingRow {
    const message = ErrorSighting.clean(text);
    return ErrorSighting.row(
      source,
      place,
      code,
      message,
      '',
      message.slice(0, ErrorSighting.KEY_MESSAGE),
      spaceId,
    );
  }

  /** 요청 경로의 자리: 쿼리를 빼고 id · 숫자 조각을 :id · :n으로 (GET /api/rooms/:id) */
  static pathPlace(method: string, url: string): string {
    const path = (url.split('?')[0] ?? '')
      .split('/')
      .map((part) => (/^[0-9a-f-]{32,36}$/i.test(part) ? ':id' : /^\d+$/.test(part) ? ':n' : part))
      .join('/');
    return `${method.toUpperCase()} ${path}`.slice(0, ErrorSighting.PLACE_MAX);
  }

  private static row(
    source: ErrorMarkSource,
    place: string,
    code: string,
    message: string,
    stack: string,
    key: string,
    spaceId: string | null,
  ): ErrorSightingRow {
    const cleanPlace = ErrorSighting.clean(place).slice(0, ErrorSighting.PLACE_MAX) || '-';
    const cleanCode = code.replace(/[^\w.:-]/g, '_').slice(0, ErrorSighting.CODE_MAX) || 'error';
    const fingerprint = createHash('sha256')
      .update([source, cleanPlace, cleanCode, key].join('\n'))
      .digest('hex');
    return {
      space_id: spaceId,
      fingerprint,
      source,
      place: cleanPlace,
      code: cleanCode,
      message: message || '(문구 없음)',
      stack,
    };
  }

  /** 남겨도 되는 글로: 비밀값 · 개인정보 · id · 주소 · 긴 따옴표 글 · 긴 숫자를 지운다 */
  private static clean(text: string): string {
    const [scrubbed] = ErrorSighting.sensitive.scrub('오류', text, true);
    return scrubbed
      .replace(ErrorSighting.ID, '<id>')
      .replace(ErrorSighting.URL, '$1://$2/…')
      .replace(ErrorSighting.HEX, '<hex>')
      .replace(ErrorSighting.QUOTED, '$1…$2')
      .replace(ErrorSighting.NUMBER, '<n>')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, ErrorSighting.MESSAGE_MAX);
  }

  /** 스택에서 우리 코드의 줄만: 보일 줄(`함수 @ 경로:줄`)과 지문 열쇠(`경로#함수`) */
  private static frames(stack: string): { line: string; key: string }[] {
    const out: { line: string; key: string }[] = [];
    for (const text of stack.split('\n').slice(1)) {
      const found = ErrorSighting.FRAME.exec(text);
      if (!found) continue;
      const path = found[2] ?? '';
      if (path.includes('node_modules') || path.startsWith('node:')) continue;
      const ours = ErrorSighting.OURS.exec(path.replace(/\\/g, '/'))?.[1];
      if (!ours) continue;
      const fn = (found[1] ?? '(이름 없음)').replace(/^async /, '').slice(0, 80);
      out.push({ line: `${fn} @ ${ours}:${found[3]}`, key: `${ours}#${fn}` });
      if (out.length >= ErrorSighting.FRAMES) break;
    }
    return out;
  }
}
