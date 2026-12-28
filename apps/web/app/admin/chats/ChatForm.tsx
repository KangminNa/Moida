'use client';

import {
  type ChangeEvent,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useRef,
  useState,
} from 'react';
import { Icon } from '../../_ui/Icon';
import { RefChips, type RefChoice, RefPicker } from './ChatRefs';
import { isTextName, MESSAGE_MAX } from './chat-paste';
import { PHOTO_TYPES } from './chat-photos';
import { useChatFiles } from './use-chat-files';

/** 고르기 창에서 보일 파일 (사진 · 글) */
const FILE_TYPES = [
  ...PHOTO_TYPES,
  '.md,.markdown,.txt,.csv,.tsv,.json,.yaml,.yml,.log,.html,.xml,.srt',
].join(',');
/** 남은 글자를 보이기 시작하는 길이 */
const COUNT_FROM = MESSAGE_MAX * 0.8;

/** 입력 칸에 / 를 치면 뜨는 명령 하나 (작업 화면의 빗금 명령) */
export type SlashItem = { cmd: string; label: string };

/** 보낼 본문: 메시지와 참조 (보관함은 종류 · id, 주소는 url · 서버 브라우저로) */
export type ChatMessageBody = {
  message: string;
  refs?: (
    | { kind: string; id: string | null }
    | { kind: 'url'; url: string; browser: boolean }
    // 지난 세션 (C4a): 회차(n)가 없으면 세션 전체. title은 칩에 보인 제목
    | { kind: 'session'; id: string; n?: number; title: string }
    // 이 화면 (B3, 2026-12-05): 브라우저 창이 보낼 때 붙인다. area는 가리킨 영역 (0~1 비율, U4b)
    | {
        kind: 'screen';
        siteId: string;
        tab: string;
        url: string;
        area?: { x: number; y: number; w: number; h: number };
      }
  )[];
};

// 대화 안의 메시지 입력 칸. Enter로 보내고 Shift+Enter로 줄을 바꾼다 (한글 조합 중의 Enter는 보내지 않는다).
// 일하는 중에도 보낸다: 그 회차에 덧붙인 말이 된다 (2차 1-1). 보낸 뒤 칸을 비우는 것은 패널이 key로 폼을 새로 만들어서.
// 새 대화(ChatNewPanel)와 대화 하나(ChatThreadPanel)가 함께 쓴다 (2차 1-5: 입력은 하나).
// 참조 넣기 (2026-11-15 B): + 단추나 @를 치면 고르기 칸이 열린다. 새 회차에만 (일하는 중 · 맡기 전에는 refs가 꺼진다)
// 사진 (대화에 사진 넣기 ②-c): 사진 단추 · 붙여 넣기 · 끌어다 놓기. 패널이 결과물로 올려(onUpload) 참조로 붙고
// 미리보기로 보인다. 글 파일(md 등)과 긴 글도 같은 길로 붙어 상자 안의 카드가 된다 (use-chat-files.ts, 2026-12-28).
// 사진은 한 메시지에 4장 · 장당 10MB · PNG · JPEG · WebP · GIF (chat-photos.ts의 pickPhotos)
export function ChatForm({
  busy,
  problem,
  blocked,
  hint,
  rows = 2,
  refsEnabled = false,
  onUpload = null,
  onSubmit,
  onRedirect = null,
  initialMessage = '',
  initialRefs = [],
  placeholder,
  onTyped,
  lead,
  above,
  tools,
  slash = [],
}: {
  busy: boolean;
  problem: string | null;
  /** 보낼 수 없는 까닭 (상대가 바뀜 등). 있으면 칸을 잠근다 */
  blocked: string | null;
  /** 보내면 어떻게 되는지 (일하는 중이면 덧붙인 말) */
  hint: string | null;
  /** 입력 칸의 처음 줄 수 (새 대화는 크게) */
  rows?: number;
  /** 참조를 넣을 수 있는가 (새 회차가 될 때) */
  refsEnabled?: boolean;
  /** 파일을 올려 결과물 참조로 (패널이 올린다) */
  onUpload?: ((file: File) => Promise<RefChoice | null>) | null;
  onSubmit: (body: ChatMessageBody) => void;
  /** ⌥Enter (H4h): 일하는 중이면 하던 일을 멈추고 이 말로 바꾼다. null이면 ⌥Enter도 보통 보내기 */
  onRedirect?: ((body: ChatMessageBody) => void) | null;
  /** 처음 채워 둘 글 · 참조 (새 대화의 "대화로 맡기기", 2026-11-28) */
  initialMessage?: string;
  initialRefs?: readonly RefChoice[];
  /** 글이 바뀔 때마다 (첫 화면의 찾기 칸이 같은 글로 찾는다) */
  onTyped?: (text: string) => void;
  /** 입력 상자 맨 앞에 두는 것 (첫 화면 검색창의 돋보기) */
  lead?: ReactNode;
  /** 입력 칸의 안내 글 (없으면 참조를 넣을 수 있는지에 따라) */
  placeholder?: string;
  /** 입력 상자 위에 붙는 칸 (맡길 후보, O4b) */
  above?: ReactNode;
  /** 도구 줄의 보내기 앞에 두는 고르기 (컴퓨터 · 모델 · 생각, 2026-12-18) */
  tools?: ReactNode;
  /** / 를 치면 뜨는 명령 목록. 비면 뜨지 않는다 */
  slash?: readonly SlashItem[];
}) {
  const [message, setMessage] = useState(initialMessage);
  const [picking, setPicking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const locked = busy || blocked !== null;
  const attach = refsEnabled && onUpload !== null && !locked;
  const attached = useChatFiles({
    initial: initialRefs,
    onUpload,
    attach,
    input,
    message,
    write,
  });
  const { refs } = attached;
  const over = message.length > MESSAGE_MAX;
  const typing = /^\/(\S*)$/.exec(message)?.[1];
  const slashes = typing === undefined ? [] : slash.filter((c) => c.cmd.startsWith(typing));

  function write(text: string) {
    setMessage(text);
    onTyped?.(text);
  }

  /** fresh: 작업 화면([data-slash] 안)의 ⌘Enter는 새 세션으로 보낸다 (C2, 빗금 명령 /new로 바꿔 보낸다) */
  function send(e?: FormEvent, fresh = false, redirect = false) {
    e?.preventDefault();
    const typed = message.trim();
    const text = fresh && typed ? `/new ${typed}` : typed;
    if (!text || locked || attached.waiting || over) return;
    const body: ChatMessageBody['refs'] = refs.map((r) =>
      r.kind === 'url'
        ? { kind: 'url', url: r.url ?? '', browser: r.browser }
        : r.kind === 'session'
          ? { kind: 'session', id: r.id ?? '', ...(r.n ? { n: r.n } : {}), title: r.title }
          : { kind: r.kind, id: r.id },
    );
    if (redirect && onRedirect) return onRedirect({ message: text });
    onSubmit(refsEnabled && body.length > 0 ? { message: text, refs: body } : { message: text });
  }

  function keys(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Tab' && slashes[0]) {
      e.preventDefault();
      setMessage(`/${slashes[0].cmd} `);
      return;
    }
    if (e.key === '@' && refsEnabled && /(^|\s)$/.test(message)) setPicking(true);
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send(
      undefined,
      (e.metaKey || e.ctrlKey) && e.currentTarget.closest('[data-slash]') !== null,
      e.altKey,
    );
  }

  function chooseFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    void attached.add(files);
  }

  function dragOver(e: DragEvent<HTMLFieldSetElement>) {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    setDragging(true);
  }

  function drop(e: DragEvent<HTMLFieldSetElement>) {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    setDragging(false);
    void attached.add([...e.dataTransfer.files]);
  }

  return (
    <form className="chat-compose" onSubmit={send}>
      {above}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {attached.problem && (
        <p className="error" role="alert">
          {attached.problem}
        </p>
      )}
      {refsEnabled && picking && (
        <RefPicker onPick={attached.pick} onUpload={onUpload} onClose={() => setPicking(false)} />
      )}
      {slashes.length > 0 && (
        <ul className="chat-slash" aria-label="명령">
          {slashes.map((c) => (
            <li key={c.cmd}>
              <button type="button" onClick={() => setMessage(`/${c.cmd} `)}>
                <b>/{c.cmd}</b> <span>{c.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* 입력 상자: 위는 글, 아래는 도구 줄 (참조 넣기 · 사진 · 보내기). 사진을 끌어다 놓을 수 있다 */}
      <fieldset
        aria-label="메시지 입력"
        className={dragging ? 'chat-box dropping' : 'chat-box'}
        onDragOver={dragOver}
        onDragLeave={(e) => {
          // 칸 안의 글 · 단추 위로 옮겨 간 것은 나간 것이 아니다
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={drop}
      >
        {dragging && (
          <p className="chat-box-drop">여기에 놓으면 붙어요 · 사진, md · txt · csv 글 파일</p>
        )}
        {refsEnabled && (
          <RefChips
            refs={refs}
            waiting={attached.photos}
            reading={attached.texts}
            cards={attached.cards}
            onRemove={attached.remove}
            onUnfold={attached.unfold}
          />
        )}
        {lead}
        <textarea
          ref={input}
          className="chat-box-input"
          aria-label="메시지"
          placeholder={
            refs.some((r) => r.kind === 'output' && isTextName(r.title))
              ? '이 글로 무엇을 할까요?'
              : (placeholder ??
                (refsEnabled
                  ? onUpload
                    ? '맡길 일을 적어요 (+ 단추나 @로 파일 · 주소 넣기)'
                    : '맡길 일을 적어요 (+ 단추나 @로 지난 세션 넣기)'
                  : '메시지 (Enter로 보내기, Shift+Enter로 줄 바꿈)'))
          }
          rows={rows}
          style={{ '--rows': rows } as CSSProperties}
          aria-invalid={over || undefined}
          value={message}
          disabled={blocked !== null}
          onChange={(e) => write(e.target.value)}
          onKeyDown={keys}
          onPaste={attached.paste}
        />
        <div className="chat-box-tools">
          {refsEnabled && (
            <button
              type="button"
              className="round-button"
              aria-label="참조 넣기"
              title="파일 · 스크랩 · 세션 넣기"
              aria-expanded={picking}
              disabled={locked}
              onClick={() => setPicking(!picking)}
            >
              <Icon name="plus" />
            </button>
          )}
          {refsEnabled && onUpload && (
            <button
              type="button"
              className="round-button"
              aria-label="사진 · 글 파일 넣기"
              title="사진 · 글 파일 넣기 (끌어다 놓거나 붙여 넣어도 돼요)"
              disabled={!attach}
              onClick={() => fileInput.current?.click()}
            >
              <Icon name="photo" />
            </button>
          )}
          {tools && <span className="chat-box-picks">{tools}</span>}
          <input
            ref={fileInput}
            type="file"
            accept={FILE_TYPES}
            multiple
            hidden
            onChange={chooseFiles}
          />
          {message.length > COUNT_FROM && (
            <span className={over ? 'chat-box-count over' : 'chat-box-count'} aria-live="polite">
              {message.length.toLocaleString('ko-KR')} / {MESSAGE_MAX.toLocaleString('ko-KR')}자
            </span>
          )}
          <button
            type="submit"
            className="round-button send"
            aria-label={busy ? '보내는 중' : attached.waiting ? '파일 올리는 중' : '보내기'}
            disabled={locked || attached.waiting || over || !message.trim()}
          >
            <Icon name="up" />
          </button>
        </div>
      </fieldset>
      {/* 안내는 입력 상자 아래에: 위쪽은 투명하게 비쳐 지나가는 말풍선 · 진행 줄과 겹친다 (2026-12-07) */}
      {blocked ? (
        <p className="note chat-compose-hint">{blocked}</p>
      ) : (
        hint && <p className="note chat-compose-hint">{hint}</p>
      )}
    </form>
  );
}
