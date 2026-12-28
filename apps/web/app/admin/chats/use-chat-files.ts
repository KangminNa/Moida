'use client';

import { type ClipboardEvent, type RefObject, useRef, useState } from 'react';
import type { RefChoice } from './ChatRefs';
import { insertAt, MESSAGE_MAX, pasteName, readText, sortFiles, tooLong } from './chat-paste';
import { pickPhotos } from './chat-photos';
import { SESSION_REFS_MAX } from './SessionRefPanel';

/** 참조는 회차마다 이만큼 (서버 TaskRefs.MAX) */
const REFS_MAX = 10;

// 입력 칸에 넣은 참조 · 사진 · 글 파일 (2026-12-28에 ChatForm에서 나눴다). 붙여 넣기 · 끌어다 놓기 · 고르기가 같은 길을 쓴다.
// 글 파일은 파일로 붙이고, 올리지 못할 때(일하는 중 · 팀원)는 칸에 글로 넣는다. 다 들어가지 않으면 자르지 않고 까닭을 보인다
export function useChatFiles({
  initial,
  onUpload,
  attach,
  input,
  message,
  write,
}: {
  initial: readonly RefChoice[];
  onUpload: ((file: File) => Promise<RefChoice | null>) | null;
  /** 지금 파일을 붙일 수 있는가 */
  attach: boolean;
  input: RefObject<HTMLTextAreaElement | null>;
  message: string;
  write: (message: string) => void;
}) {
  const [refs, setRefs] = useState<RefChoice[]>([...initial]);
  /** 올리는 중인 사진 장수 · 글 파일의 이름 (그동안 보내지 않는다: 보내면 빠진다) */
  const [photos, setPhotos] = useState(0);
  const [texts, setTexts] = useState<readonly string[]>([]);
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

  async function attachText(name: string, text: string) {
    setTexts((t) => [...t, name]);
    // 어떤 글자표로 왔든 UTF-8로 올린다 (AI가 읽을 때 깨지지 않게)
    const ref = await onUpload?.(new File([text], name, { type: 'text/plain' }));
    setTexts((t) => t.filter((_, i) => i !== t.indexOf(name)));
    if (ref) pick(ref);
  }

  async function addTexts(files: readonly File[]): Promise<string | null> {
    let why: string | null = null;
    for (const file of files) {
      const got = await readText(file);
      if ('problem' in got) why ??= got.problem;
      else if (attach) await attachText(file.name, got.text);
      else why ??= insert(got.text);
    }
    return why;
  }

  /** 사진을 하나씩 올려 참조로 붙인다 (패널의 useAction은 한 번에 하나) */
  async function addPhotos(files: readonly File[]): Promise<string | null> {
    if (files.length === 0 || !onUpload)
      return files.length === 0 ? null : '사진은 관리자만 넣어요';
    if (!attach) return '지금은 사진을 넣지 못해요 (일하는 중이면 다음 메시지에)';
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
    if (files.length === 0) return;
    setProblem(null);
    const full = attach && refs.length + photos + texts.length + files.length > REFS_MAX;
    if (full) return setProblem(`파일 · 참조는 한 메시지에 ${REFS_MAX}개까지예요`);
    line.current = line.current.then(() => addAll(files));
    await line.current;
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

  /** 붙여 넣기: 파일이면 붙이고, 칸에 다 들어가지 않는 글은 파일로 만들어 붙인다 */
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
    if (length <= MESSAGE_MAX) return;
    e.preventDefault();
    if (attach) void add([new File([text], pasteName(text), { type: 'text/plain' })]);
    else setProblem(tooLong(length));
  }

  return {
    refs,
    pick,
    remove: (at: number) => setRefs((r) => r.filter((_, i) => i !== at)),
    photos,
    texts,
    waiting: photos + texts.length > 0,
    problem,
    add,
    paste,
  };
}
