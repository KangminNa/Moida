'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { TEMPLATE_KIND_LABELS } from '../../_workshop/labels';
import type { TemplateLine, TemplateVersion } from '../../_workshop/types';

type Kind = TemplateLine['kind'];
const KINDS = Object.keys(TEMPLATE_KIND_LABELS) as Kind[];

/** 칸의 길이 (서버 Template · 입력과 같다) */
const NAME_MAX = 60;
const GUIDE_MAX = 8000;
const NOTE_MAX = 300;

/** 보낼 본문. 만들기는 requestId · kind · name · projectId를, 새 버전은 note를 쓴다 (패널이 고른다) */
export type TemplateBody = {
  requestId: string;
  kind: Kind;
  name: string;
  projectId: string | null;
  guide: string;
  rules: Record<string, unknown>;
  html: string | null;
  css: string | null;
  width: number | null;
  height: number | null;
  note: string;
};

const numberOr = (text: string) => (text.trim() === '' ? null : Number(text));
const text = (v: unknown) => (typeof v === 'number' ? String(v) : '');

// 템플릿 만들기 · 새 버전 (작업장 W4a, docs/작업장.md 15.1). 종류마다 칸이 다르다: 글은 안내 · 규칙, 카드뉴스는 HTML(data-slot) · CSS · 크기,
// 화면은 CSS. 새 버전은 마지막 버전으로 채워 시작한다. 저장은 패널이 한다
export function TemplateForm({
  line,
  latest,
  projects,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  /** 새 버전이면 그 템플릿, 만들기면 null */
  line: TemplateLine | null;
  latest: TemplateVersion | null;
  projects: readonly { id: string; name: string }[];
  busy: boolean;
  problem: string | null;
  onSubmit: (body: TemplateBody) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = useId();
  const rules = (latest?.rules ?? {}) as Record<string, unknown>;
  const [kind, setKind] = useState<Kind>(line?.kind ?? 'post');
  const [name, setName] = useState(line?.name ?? '');
  const [projectId, setProjectId] = useState(line?.projectId ?? '');
  const [guide, setGuide] = useState(latest?.guide ?? '');
  const [banned, setBanned] = useState(
    Array.isArray(rules.banned) ? (rules.banned as string[]).join(', ') : '',
  );
  const [minChars, setMinChars] = useState(text(rules.minChars));
  const [maxChars, setMaxChars] = useState(text(rules.maxChars));
  const [headingMax, setHeadingMax] = useState(text(rules.headingMax));
  const [html, setHtml] = useState(latest?.html ?? '');
  const [css, setCss] = useState(latest?.css ?? '');
  const [width, setWidth] = useState(latest?.width ? String(latest.width) : '1080');
  const [height, setHeight] = useState(latest?.height ? String(latest.height) : '1350');
  const [note, setNote] = useState('');
  const requestId = useRef<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    requestId.current ??= crypto.randomUUID();
    const words = banned
      .split(/[,\n]/)
      .map((w) => w.trim())
      .filter(Boolean);
    const made = await onSubmit({
      requestId: requestId.current,
      kind,
      name: name.trim(),
      projectId: projectId || null,
      guide,
      rules: {
        ...(words.length > 0 ? { banned: words } : {}),
        ...(numberOr(minChars) !== null ? { minChars: numberOr(minChars) } : {}),
        ...(numberOr(maxChars) !== null ? { maxChars: numberOr(maxChars) } : {}),
        ...(numberOr(headingMax) !== null ? { headingMax: numberOr(headingMax) } : {}),
      },
      html: kind === 'card' ? html : null,
      css: kind === 'post' ? null : css || null,
      width: kind === 'card' ? numberOr(width) : null,
      height: kind === 'card' ? numberOr(height) : null,
      note: note.trim(),
    });
    if (made) requestId.current = null;
  }

  const field = (key: string, label: string, input: React.ReactNode, hint?: string) => (
    <div className="field">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      {input}
      {hint && <small>{hint}</small>}
    </div>
  );

  return (
    <form
      className="panel stack"
      onSubmit={submit}
      aria-label={line ? '템플릿 새 버전' : '템플릿 만들기'}
    >
      {!line && (
        <>
          <div className="row" role="radiogroup" aria-label="종류">
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                className={k === kind ? 'cta small' : 'ghost'}
                aria-pressed={k === kind}
                onClick={() => setKind(k)}
              >
                {TEMPLATE_KIND_LABELS[k]}
              </button>
            ))}
          </div>
          {field(
            'name',
            '이름',
            <input
              id={`${id}-name`}
              className="input"
              value={name}
              required
              maxLength={NAME_MAX}
              onChange={(e) => setName(e.target.value)}
            />,
          )}
          {field(
            'project',
            '프로젝트',
            <select
              id={`${id}-project`}
              className="input"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            >
              <option value="">모든 작업</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>,
            '고르면 그 프로젝트의 작업만 써요',
          )}
        </>
      )}
      {field(
        'guide',
        '안내',
        <textarea
          id={`${id}-guide`}
          className="input"
          rows={6}
          value={guide}
          maxLength={GUIDE_MAX}
          onChange={(e) => setGuide(e.target.value)}
        />,
        '에이전트가 일할 때 읽는 글 (문체 · 구성 · 하지 말 것)',
      )}
      {kind === 'post' && (
        <>
          {field(
            'banned',
            '금지 표현',
            <input
              id={`${id}-banned`}
              className="input"
              value={banned}
              placeholder="쉼표로 나눠요"
              onChange={(e) => setBanned(e.target.value)}
            />,
          )}
          <div className="row">
            {field(
              'min',
              '최소 글자',
              <input
                id={`${id}-min`}
                className="input"
                type="number"
                min={0}
                value={minChars}
                onChange={(e) => setMinChars(e.target.value)}
              />,
            )}
            {field(
              'max',
              '최대 글자',
              <input
                id={`${id}-max`}
                className="input"
                type="number"
                min={1}
                value={maxChars}
                onChange={(e) => setMaxChars(e.target.value)}
              />,
            )}
            {field(
              'heading',
              '제목 단계',
              <input
                id={`${id}-heading`}
                className="input"
                type="number"
                min={1}
                max={6}
                value={headingMax}
                onChange={(e) => setHeadingMax(e.target.value)}
              />,
            )}
          </div>
          <small>버전을 저장할 때 서버가 이 규칙으로 검사해 버전 옆에 보여요. 막지는 않아요</small>
        </>
      )}
      {kind === 'card' && (
        <>
          {field(
            'html',
            'HTML',
            <textarea
              id={`${id}-html`}
              className="input mono"
              rows={8}
              value={html}
              required
              onChange={(e) => setHtml(e.target.value)}
            />,
            '채울 자리에 data-slot="이름"을 붙여요',
          )}
          <div className="row">
            {field(
              'width',
              '너비 (px)',
              <input
                id={`${id}-width`}
                className="input"
                type="number"
                min={100}
                max={4000}
                value={width}
                onChange={(e) => setWidth(e.target.value)}
              />,
            )}
            {field(
              'height',
              '높이 (px)',
              <input
                id={`${id}-height`}
                className="input"
                type="number"
                min={100}
                max={4000}
                value={height}
                onChange={(e) => setHeight(e.target.value)}
              />,
            )}
          </div>
        </>
      )}
      {kind !== 'post' &&
        field(
          'css',
          'CSS',
          <textarea
            id={`${id}-css`}
            className="input mono"
            rows={6}
            value={css}
            onChange={(e) => setCss(e.target.value)}
          />,
        )}
      {line &&
        field(
          'note',
          '바꾼 것',
          <input
            id={`${id}-note`}
            className="input"
            value={note}
            maxLength={NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
          />,
        )}
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="submit" className="cta" disabled={busy || (!line && !name.trim())}>
          {busy ? '저장 중' : line ? `v${line.lastN + 1} 저장` : '만들기'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>
          닫기
        </button>
      </div>
    </form>
  );
}
