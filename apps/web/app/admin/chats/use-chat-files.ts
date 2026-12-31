'use client';

import { type ClipboardEvent, type RefObject, useRef, useState } from 'react';
import type { RefChoice } from './ChatRefs';
import {
  cardOf,
  insertAt,
  isLong,
  MESSAGE_MAX,
  pasteName,
  readText,
  sortFiles,
  type TextCard,
  tooLong,
} from './chat-paste';
import { pickPhotos } from './chat-photos';
import { SESSION_REFS_MAX } from './SessionRefPanel';

/** 참조는 회차마다 이만큼 (서버 TaskRefs.MAX) */
const REFS_MAX = 10;

// 입력 칸에 넣은 참조 · 사진 · 글 파일 (2026-12-28에 ChatForm에서 나눴다). 붙여 넣기 · 끌어다 놓기 · 고르기가 같은 길을 쓴다.
// 글 파일과 긴 글은 파일로 올려 카드로 보이고, 올리지 못할 때(일하는 중 · 팀원, photoOnly)는 칸에 글로 넣는다. 다 들어가지 않으면 자르지 않고 까닭을 보인다
export function useChatFiles({
  initial,
  onUpload,
  attach,
  photoOnly,
  input,
  message,
  write,
}: {
  initial: readonly RefChoice[];
  onUpload: ((file: File) => Promise<RefChoice | null>) | null;
  /** 지금 파일을 붙일 수 있는가 */
  attach: boolean;
  /** 사진만 붙인다 */
  photoOnly: boolean;
  input: RefObject<HTMLTextAreaElement | null>;
  message: string;
  write: (message: string) => void;
}) {
  const asFile = attach && !photoOnly;
  const [refs, setRefs] = useState<RefChoice[]>([...initial]);
  /** 올린 글의 카드 (결과물 id → 첫 줄 · 줄 수) */
  const [cards, setCards] = useState<ReadonlyMap<string, TextCard>>(new Map());
  /** 올리는 중인 사진 장수 · 글의 카드 (그동안 보내지 않는다: 보내면 빠진다) */
  const [photos, setPhotos] = useState(0);
  const [texts, setTexts] = useState<readonly TextCard[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  /** 연달아 넣은 파일도 하나씩 (패널의 올리기는 한 번에 하나라 겹치면 빠진다) */
  const line = useRef<Promise<void>>(Promise.resolve());

  function pick(ref: RefChoice) {
    setRefs((before) =>
      before.length >= REFS_MAX ||
      (ref.kind === 'session' &&
        before.filter((r) => r.kind === 'session').length >= SESSION_REFS_MAX) ||
      before.some(
        (r) => r.kind === ref.kind && (r.id ?? r.url) === (ref.id ?? ref.url) && r.n === ref.n,
      )
        ? before
        : [...before, ref],
    );
  }

  /** 커서 자리에 글로 넣는다. 다 들어가지 않으면 까닭 */
  function insert(text: string): string | null {
    const at = input.current;
    // 앞 파일을 넣은 뒤일 수 있어 칸의 지금 글을 본다
    const now = at?.value ?? message;
    const next = insertAt(
      now,
      at?.selectionStart ?? now.length,
      at?.selectionEnd ?? now.length,
      text,
    );
    if (next.length > MESSAGE_MAX) return tooLong(next.length);
    write(next);
    return null;
  }

  async function attachText(name: string, card: TextCard) {
    setTexts((t) => [...t, card]);
    // 어떤 글자표로 왔든 UTF-8로 올린다 (AI가 읽을 때 깨지지 않게)
    const ref = await onUpload?.(new File([card.text ?? ''], name, { type: 'text/plain' }));
    setTexts((t) => t.filter((c) => c !== card));
    if (!ref) return;
    const { id } = ref;
    if (id) setCards((c) => new Map(c).set(id, card));
    pick(ref);
  }

  async function addTexts(files: readonly File[]): Promise<string | null> {
    let why: string | null = null;
    for (const file of files) {
      const got = await readText(file);
      if ('problem' in got) why ??= got.problem;
      else if (asFile) await attachText(file.name, cardOf(got.text, file.name));
      else why ??= insert(got.text);
    }
    return why;
  }

  /** 사진을 하나씩 올려 참조로 붙인다 (패널의 useAction은 한 번에 하나) */
  async function addPhotos(files: readonly File[]): Promise<string | null> {
    if (files.length === 0) return null;
    if (!attach || !onUpload) return '지금은 사진을 넣지 못해요';
    const picked = pickPhotos(files, refs.filter((r) => r.image).length + photos);
    setPhotos((n) => n + picked.photos.length);
    for (const file of picked.photos) {
      const ref = await onUpload(file);
      setPhotos((n) => n - 1);
      if (ref) pick(ref);
    }
    return picked.problem;
  }

  async function add(files: readonly File[]) {
    if (files.length > 0) await queue(files.length, () => addAll(files));
  }

  async function queue(count: number, run: () => Promise<void>) {
    setProblem(null);
    const full = attach && refs.length + photos + texts.length + count > REFS_MAX;
    if (full) return setProblem(`파일 · 참조는 한 메시지에 ${REFS_MAX}개까지예요`);
    line.current = line.current.then(run);
    await line.current;
  }

  const remove = (at: number) => setRefs((r) => r.filter((_, i) => i !== at));

  /** 카드를 누르면 글로 풀어 칸에 넣는다. 다 들어가지 않으면 카드로 둔다 */
  function unfold(at: number) {
    const text = cards.get(refs[at]?.id ?? '')?.text;
    if (!text) return;
    const why = insert(text);
    setProblem(why);
    if (why) return;
    remove(at);
    input.current?.focus();
  }

  async function addAll(files: readonly File[]) {
    const sorted = sortFiles(files);
    const why = [
      sorted.others.length > 0 ? '사진과 글 파일(md · txt · csv · json 등)만 넣어요' : null,
      await addTexts(sorted.texts),
      await addPhotos(sorted.photos),
    ];
    setProblem(why.find((w) => w !== null) ?? null);
  }

  /** 붙여 넣기: 파일이면 붙이고, 긴 글은 파일로 만들어 카드로 붙인다 */
  function paste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...e.clipboardData.files];
    const text = e.clipboardData.getData('text/plain');
    const { texts: docs, photos: images } = sortFiles(files);
    if (files.length > 0) {
      // 탐색기에서 복사한 파일은 이름이 글로 함께 온다. 사진과 함께 온 글(문서에서 복사)은 글도 붙인다
      if (docs.length > 0 || images.length === 0 || !text) e.preventDefault();
      void add(files);
      return;
    }
    const { value, selectionStart, selectionEnd } = e.currentTarget;
    const length = value.length - (selectionEnd - selectionStart) + text.length;
    setProblem(null);
    if (length <= MESSAGE_MAX && !(asFile && isLong(text))) return;
    e.preventDefault();
    if (asFile) void queue(1, () => attachText(pasteName(text), cardOf(text, null)));
    else setProblem(tooLong(length));
  }

  return {
    refs,
    pick,
    remove,
    cards,
    unfold,
    photos,
    texts,
    waiting: photos + texts.length > 0,
    problem,
    add,
    paste,
  };
}
