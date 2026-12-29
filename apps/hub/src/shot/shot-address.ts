import { HandError } from '../hands';

// 작업이 켠 개발 서버의 주소 (docs/허브.md 5d-3장). 그 서버가 스스로 출력한 이 컴퓨터의 주소만 쓴다:
// 포트를 Moda에게 받으면 다른 사본의 서버를 찍고 고쳤다고 말할 수 있다

// biome-ignore lint/suspicious/noControlCharactersInRegex: 터미널의 색 표시를 지운다
const COLOR = /\x1b\[[\d;]*[A-Za-z]/g;
const URL_IN =
  /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{2,5})?(?!:?\d|[.-]?\w)/gi;
const PORT_IN = /\bport\b[^\d\n]{0,12}(\d{4,5})\b/i;
/** 다른 프로그램이 쓰고 있다는 줄에 적힌 포트는 이 서버의 것이 아니다 */
const TAKEN = /in use|already|EADDRINUSE|occupied/i;

/** 출력에 적힌 주소들 (나온 차례). 주소가 없으면 적힌 포트로 */
export function servedAt(output: string): string[] {
  const lines = output
    .replace(COLOR, '')
    .split(/\r?\n/)
    .filter((line) => !TAKEN.test(line));
  const said = lines.flatMap((line) => line.match(URL_IN) ?? []);
  const found = said.length
    ? said.map((u) => u.replace(/0\.0\.0\.0|\[::\]/, 'localhost'))
    : lines.flatMap((line) => {
        const port = PORT_IN.exec(line)?.[1];
        return port ? [`http://localhost:${port}`] : [];
      });
  return [...new Set(found.map(originOf).filter((o): o is string => o !== null))];
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** 그 서버 안의 주소. path가 다른 곳을 가리키면 하지 않는다 */
export function pageUrl(origin: string, path: string): URL {
  const url = path.startsWith('/') ? URL.parse(path, origin) : null;
  if (!url || url.origin !== origin)
    throw new HandError('out_of_scope', '경로는 /로 시작하는 그 서버의 것만 돼요 (/login)');
  return url;
}
