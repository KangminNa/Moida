/** 파일 하나의 바뀐 줄 (diff의 머리 줄은 뺀다) */
export type DiffFile = { readonly path: string; readonly lines: string[] };

/** 첫 덩어리(@@) 앞에서 빼는 머리 줄 (권한 바뀜 · 이진 파일 줄은 남긴다) */
const HEAD =
  /^(index |--- |\+\+\+ |new file mode|deleted file mode|(dis)?similarity |rename |copy )/;
const ESCAPES: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
};

/**
 * 통째 diff를 파일마다 나눈다: "diff --git" 줄에서 끊고, 첫 덩어리(@@) 앞의 머리 줄만 뺀다.
 * 덩어리 안에도 머리 줄처럼 생긴 줄이 있다: 지운 SQL 주석 "-- 글"은 "--- 글", 더한 "++ 글"은 "+++ 글"
 */
export function diffFiles(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  let inHead = true;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      files.push({ path: pathOf(line.slice('diff --git '.length)), lines: [] });
      inHead = true;
      continue;
    }
    if (line.startsWith('@@')) inHead = false;
    if (inHead && HEAD.test(line)) continue;
    files.at(-1)?.lines.push(line);
  }
  return files;
}

/** "a/앞 이름 b/뒤 이름"에서 뒤 이름. git은 한글 이름을 따옴표와 8진수로 적는다 ("b/\355\225\234.md") */
function pathOf(names: string): string {
  const quoted = /"b\/((?:[^"\\]|\\.)*)"$/.exec(names);
  if (quoted) return unquote(quoted[1] ?? '');
  // 이름이 그대로면 앞뒤가 같다: 이름에 " b/"가 들어 있어도 가운데를 안다
  const same = names.slice(2, 2 + (names.length - 5) / 2);
  if (names === `a/${same} b/${same}`) return same;
  return / b\/(.+)$/.exec(names)?.[1] ?? names;
}

/** git이 따옴표 안에 적은 이름을 되돌린다 (\355 같은 8진수는 UTF-8 한 바이트) */
function unquote(name: string): string {
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (const [part, octal, letter] of name.matchAll(/\\([0-7]{3})|\\(.)|[^\\]+/g)) {
    if (octal) bytes.push(Number.parseInt(octal, 8));
    else if (letter) bytes.push(ESCAPES[letter] ?? letter.charCodeAt(0));
    else bytes.push(...encoder.encode(part));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
