// 대화에 넣는 글의 규칙 (2026-12-28): 글 파일인가, 붙여 넣은 글을 칸에 둘까 파일로 붙일까. 말없이 자르지 않는다

/** 메시지 한 개의 길이 (서버 Chat.MESSAGE_MAX) */
export const MESSAGE_MAX = 8000;
/** 글 파일 하나의 한도 (러너 JobTexts.MAX_BYTES와 같다: 넘으면 AI가 받지 못한다) */
const TEXT_MAX_BYTES = 2 * 1024 * 1024;
/** 글로 읽는 파일 (러너 JobRef.TEXT와 같다) */
const TEXT_NAME = /\.(md|markdown|txt|csv|tsv|json|ya?ml|log|html?|xml|srt)$/i;

export const isTextName = (name: string): boolean => TEXT_NAME.test(name);

/** 넣은 파일을 글 · 사진 · 넣지 못하는 것으로 나눈다 */
export function sortFiles(files: readonly File[]): {
  texts: File[];
  photos: File[];
  others: File[];
} {
  const texts = files.filter((f) => isTextName(f.name));
  const photos = files.filter((f) => !texts.includes(f) && f.type.startsWith('image/'));
  return { texts, photos, others: files.filter((f) => !texts.includes(f) && !photos.includes(f)) };
}

/** 글 파일의 글. UTF-8이 아니면 UTF-16(표시가 있을 때) · EUC-KR로 읽는다. 글이 아니거나 너무 크면 까닭 */
export async function readText(file: File): Promise<{ text: string } | { problem: string }> {
  if (file.size > TEXT_MAX_BYTES) return { problem: `2MB가 넘는 글 파일이에요 (${file.name})` };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = decode(bytes);
  if (text === null || text.includes('\0'))
    return { problem: `글로 읽을 수 없는 파일이에요 (${file.name})` };
  return text.trim() ? { text } : { problem: `빈 파일이에요 (${file.name})` };
}

function decode(bytes: Uint8Array): string | null {
  const wide =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : null;
  for (const name of wide ? [wide] : ['utf-8', 'euc-kr'])
    try {
      return new TextDecoder(name, { fatal: true }).decode(bytes);
    } catch {
      // 다음 글자표로
    }
  return null;
}

/** 칸에 다 들어가지 않는 글의 파일 이름: 첫 줄의 제목으로 */
export function pasteName(text: string): string {
  const line = text.split('\n').find((l) => l.trim()) ?? '';
  const title = line
    .replace(/^[#>\-*\s]+/, '')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: 파일 이름에 넣지 못하는 글자를 뺀다
    .replace(/[/\\:*?"<>|`\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .slice(0, 40)
    .trim();
  return `${title || '붙여 넣은 글'}.md`;
}

/** 고른 자리(from~to)에 글을 넣은 결과 */
export function insertAt(message: string, from: number, to: number, text: string): string {
  return message.slice(0, from) + text + message.slice(to);
}

export const tooLong = (length: number): string =>
  `한 메시지는 ${MESSAGE_MAX.toLocaleString('ko-KR')}자까지예요 (넣으려는 글까지 ${length.toLocaleString('ko-KR')}자)`;
