'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useRef } from 'react';
import { useMe } from '../../_account/live';
import { useTeam } from '../../_account/team';
import { api, uploadFile } from '../../_lib/client-api';
import { SHRINK, shrinkImage } from '../../_lib/image-shrink';
import { useAction } from '../../_lib/use-action';
import type { DraftRef } from '../../_task/chat-draft';
import { useProjects } from '../../_task/live';
import type { Chat, OutputSaved } from '../../_task/types';
import { ModaFace } from '../../_ui/ModaFace';
import { CHAT_HREF } from '../menu';
import { ChatForm, type ChatMessageBody, type SlashItem } from './ChatForm';
import type { RefChoice } from './ChatRefs';
import { PHOTO_TYPES } from './chat-photos';
import type { RivalWish } from './rival-wish';
import type { TakeFrom } from './take-place';

// 새 대화 (2차 1-5, 2026-12-07부터 콘솔의 첫 화면): Moda 얼굴(O.D) · 인사와 입력 하나. 상대 · 프로젝트 · 받을 것은 고르지 않는다:
// Moda 에이전트가 받아 에이전트들에게 나눠 맡긴다 (O-2). 보내면 그 대화로 간다. 대화는 프로젝트 없이 시작하고, 고른 프로젝트가 있으면 그 프로젝트의 대화다 (2026-12-09).
// draft: 콘솔의 "대화로 맡기기"가 채워 온 글 · 참조 (2026-11-28, 주소 ?draft= · ?refs=)
export function ChatNewPanel({
  draft = { text: '', refs: [] },
  projectId = null,
  onStarted,
  prepare,
  chips,
  above,
  bare = false,
  placeholder,
  onTyped,
  lead,
  target,
  place,
  waiting = false,
  problem = null,
  tools,
  slash,
}: {
  /** 입력 칸에 / 를 치면 뜨는 명령 목록 (작업 화면) */
  slash?: readonly SlashItem[];
  /** 일할 컴퓨터 (작업 화면 C2): "server"나 허브 id. 없으면 서버가 정한 기본 */
  target?: string;
  /** 그 컴퓨터의 작업 폴더와 사본 (작업 화면 O2) */
  place?: {
    workDir?: string;
    copy?: { from?: string; fetch?: boolean; repo?: string };
    rivals?: readonly RivalWish[];
    /** 남의 세션을 정한 회차까지 이어받는다 (O5c) */
    takeover?: TakeFrom & { turn: number };
  };
  /** 보내지 못하는 까닭 (같은 후보 둘, O4b) */
  problem?: string | null;
  /** 고른 것을 보는 중이라 아직 보내지 않는다 */
  waiting?: boolean;
  /** 입력 상자 도구 줄의 고르기 (컴퓨터 · 폴더) */
  tools?: ReactNode;
  /** 첫 화면처럼 얼굴 · 인사를 바깥이 그리면 입력만 (2026-12-09 첫 화면) */
  bare?: boolean;
  placeholder?: string;
  /** 글이 바뀔 때마다 (첫 화면의 찾기 칸) */
  onTyped?: (text: string) => void;
  /** 입력 상자 맨 앞 (첫 화면 검색창의 돋보기) */
  lead?: ReactNode;
  draft?: { text: string; refs: readonly DraftRef[] };
  /** 이 대화의 프로젝트 (프로젝트 판의 Moda 칸 "새 대화", 주소 ?project=, 콘솔 K1). 없으면 null */
  projectId?: string | null;
  /** 만든 뒤: 브라우저 창의 대화 칸은 그 자리에서 연다 (B2-2). 없으면 그 대화 화면으로 */
  onStarted?: (id: string) => void;
  /** 보내기 직전에 메시지를 고친다 (브라우저 창의 이 화면 참조, B3). null이면 보내지 않는다 */
  prepare?: (body: ChatMessageBody) => Promise<ChatMessageBody | null>;
  /** 입력 칸 위의 칩 줄 (Moda 화면의 "이어 말하기", U4a) */
  chips?: ReactNode;
  /** 입력 상자 위에 붙는 칸 (맡길 후보, O4b) */
  above?: ReactNode;
}) {
  const me = useMe();
  const { admin } = useTeam();
  const action = useAction();
  const uploading = useAction();
  const router = useRouter();
  /** 응답을 못 받아 다시 보내도 대화가 하나만 생기게 */
  const requestId = useRef('');
  if (!requestId.current) requestId.current = crypto.randomUUID();
  // 프로젝트를 바꾸면 쓰던 말은 그대로 두고 요청 id만 새로 (앞 프로젝트에서 실패한 요청과 합쳐지지 않게, 2026-12-11)
  const requestFor = useRef(projectId);
  if (requestFor.current !== projectId) {
    requestFor.current = projectId;
    requestId.current = crypto.randomUUID();
  }
  const name = me.data?.name;
  const projects = useProjects();
  const project = projectId
    ? (projects.data?.items.find((p) => p.id === projectId)?.name ?? null)
    : null;

  /** 파일을 올려 결과물로 만들고 참조로 넣는다 (올린 파일은 보관함의 결과물이 된다) */
  async function upload(picked: File): Promise<RefChoice | null> {
    // 사진이면 줄여서 올린다 (긴 변 2048px · WebP, 위치 정보 빠짐). 사진이 아닌 파일은 그대로
    const file = await shrinkImage(picked, SHRINK.photo);
    const reply = await uploading.run('upload', () =>
      uploadFile<OutputSaved>(
        `/api/outputs/files?name=${encodeURIComponent(file.name)}`,
        file,
        'application/octet-stream',
      ),
    );
    if (!reply?.ok) return null;
    return {
      kind: 'output',
      id: reply.data.id,
      title: file.name,
      url: null,
      browser: false,
      // 사진은 서버가 앞부분으로 알아본 그림만 (이름으로 정한 SVG는 아니다)
      image: PHOTO_TYPES.includes(reply.data.mime),
    };
  }

  async function start(typed: ChatMessageBody) {
    const body = prepare ? await prepare(typed) : typed;
    if (!body) return;
    const reply = await action.run('start', () =>
      api<Chat>('POST', '/api/chats', {
        requestId: requestId.current,
        ...body,
        projectId,
        ...(target ? { target } : {}),
        ...place,
      }),
    );
    if (!reply?.ok) return;
    requestId.current = crypto.randomUUID();
    if (onStarted) onStarted(reply.data.id);
    else router.push(`/admin/chats/${reply.data.id}`);
  }

  const form = (
    <ChatForm
      above={above}
      busy={action.busy !== null || waiting || problem !== null}
      problem={action.problem ?? uploading.problem ?? problem}
      blocked={null}
      hint={null}
      rows={bare ? 1 : 3}
      refsEnabled
      onUpload={admin ? upload : null}
      onSubmit={start}
      placeholder={placeholder}
      onTyped={onTyped}
      lead={lead}
      slash={slash}
      tools={tools}
      initialMessage={draft.text}
      initialRefs={draft.refs.map((r) => ({
        kind: r.kind,
        id: r.id,
        title: r.title,
        url: null,
        browser: false,
        image: r.image === true,
      }))}
    />
  );
  if (bare)
    return (
      <div className="home-composer">
        {form}
        {chips}
      </div>
    );

  return (
    <section className="chat-home" aria-labelledby="chat-home-title">
      <ModaFace size={100} />
      <h1 id="chat-home-title">{name ? `${name}, 무엇을 만들까요?` : '무엇을 만들까요?'}</h1>
      {projectId && (
        <p className="note">
          프로젝트 <b>{project ?? '…'}</b>의 대화 · <a href={CHAT_HREF}>프로젝트 없이</a>
        </p>
      )}
      {chips}
      {form}
      <p className="note">
        Moda가 받아 에이전트에게 나눠 맡기고 결과를 모아 답해요. + 단추나 @로 파일 · 주소를 함께
        넣어요
      </p>
    </section>
  );
}
