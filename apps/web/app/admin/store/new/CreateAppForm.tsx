'use client';

import { type FormEvent, useId, useRef, useState } from 'react';

/** 칸의 길이 (서버 App의 값과 같다) */
const NAME_MAX = 40;
const SLUG_MAX = 30;
const DESCRIPTION_MAX = 200;
/** 서버가 받는 아이콘 형식 (UploadIconInput). SVG는 받지 않는다 */
const ICON_TYPES = 'image/png,image/jpeg,image/webp,image/gif';

/** 만들 때 보내는 본문 (POST /api/apps). requestId는 패널이 붙인다 */
export type CreateAppBody = {
  name: string;
  slug: string;
  description: string;
};

/** 첫 코드로 둘 시작 화면 (서버 AppStarterGateway.NAMED). 빈 값이면 시작 코드 */
const STARTS: readonly [string, string][] = [
  ['', '빈 앱 (화면은 대화에서 맡김)'],
  ['blog', '블로그: 글 표 posts (공개 승인 · 기록 · RSS)'],
  ['community', '회원 글 · 댓글 (가입 · 글 · 댓글 · 신고)'],
];

// 앱 만들기 시트 (스토어 1-5 → 2026-11-28 템플릿 앱 없앰): 이름 · 주소 · 무엇을 하는 앱인지 · 시작 모양 · 아이콘.
// 앱 종류는 고르지 않는다: 앱은 모두 정적 앱이고 공통인 것은 데이터(회원 · 앱 데이터)뿐이다. 새 앱은 시작 코드에서
// 시작해 대화에서 맡기면 에이전트가 참고할 화면을 찾아 디자인 문서를 쓰고 만든다 (스킬 moida-make). 시작 모양을 고르면
// 패널이 그 시작 화면을 첫 코드로 둔다: 블로그(글 표, 2026-12-02 Moida 2 S5c) · 회원 글(선언서의 community, 2026-11-28).
// 비공개로 만들어진다. 저장(만들기 → 아이콘 올리기)은 패널이 한다.
export function CreateAppForm({
  origin,
  busy,
  problem,
  onSubmit,
  onEdit,
  onClose,
}: {
  /** 공개 주소 앞부분 (사이트 주소) */
  origin: string;
  busy: boolean;
  problem: string | null;
  /** 만들기. 됐으면 true */
  onSubmit: (
    body: CreateAppBody,
    starter: string | null,
    icon: File | null,
    requestId: string,
  ) => Promise<boolean>;
  onEdit: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const [starter, setStarter] = useState('');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState<File | null>(null);
  const requestId = useRef<string | null>(null);

  function edit(apply: () => void) {
    requestId.current = null;
    onEdit();
    apply();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body: CreateAppBody = {
      name: name.trim(),
      slug: slug.trim(),
      description: description.trim(),
    };
    requestId.current ??= crypto.randomUUID();
    if (await onSubmit(body, starter || null, icon, requestId.current)) requestId.current = null;
  }

  return (
    <form className="panel stack" onSubmit={submit} aria-label="새 앱 만들기">
      <b>새 앱</b>
      <div className="field">
        <label htmlFor={`${id}-name`}>이름</label>
        <input
          id={`${id}-name`}
          className="input"
          value={name}
          required
          maxLength={NAME_MAX}
          placeholder="예: 동네 빵집"
          onChange={(e) => edit(() => setName(e.target.value))}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-slug`}>주소</label>
        <div className="row slug-row">
          <span className="label-mono">{origin}/</span>
          <input
            id={`${id}-slug`}
            className="input"
            value={slug}
            required
            minLength={2}
            maxLength={SLUG_MAX}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            placeholder="cooking"
            onChange={(e) => edit(() => setSlug(e.target.value.toLowerCase()))}
          />
        </div>
        <small>영어 소문자 · 숫자 · 하이픈. admin · api · login 같은 이름은 못 씀</small>
      </div>
      <div className="field">
        <label htmlFor={`${id}-description`}>무엇을 하는 앱인지 (공개 첫 화면에 보임)</label>
        <input
          id={`${id}-description`}
          className="input"
          value={description}
          maxLength={DESCRIPTION_MAX}
          placeholder="예: 오늘 나온 빵과 여는 시간을 보고 예약"
          onChange={(e) => edit(() => setDescription(e.target.value))}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-starter`}>시작 모양</label>
        <select
          id={`${id}-starter`}
          className="input"
          value={starter}
          onChange={(e) => edit(() => setStarter(e.target.value))}
        >
          {STARTS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <span>아이콘 (공개 첫 화면의 앱 목록에 보임)</span>
        <label className="ghost file-pick">
          {icon ? icon.name : '그림 올리기'}
          <input
            type="file"
            accept={ICON_TYPES}
            hidden
            onChange={(e) => edit(() => setIcon(e.target.files?.[0] ?? null))}
          />
        </label>
      </div>
      <p className="note">
        비공개로 만들어짐 · 화면은 대화에서 "이 앱 화면 만들어 줘"로 맡김 (참고할 화면을 찾아
        디자인부터)
      </p>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="button" className="ghost" onClick={onClose}>
          취소
        </button>
        <button type="submit" className="cta" disabled={busy}>
          {busy ? '만드는 중' : '만들기'}
        </button>
      </div>
    </form>
  );
}
