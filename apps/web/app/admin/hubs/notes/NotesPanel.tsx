'use client';

import Link from 'next/link';
import { useAppFeatures, useAppNotes, useAppOutcomes } from '../../../_hub/live';
import { useAction } from '../../../_lib/use-action';
import { HUB_NOTES_HREF } from '../../menu';
import '../hubs.css';
import { FeatureDetail } from './FeatureDetail';
import { NoteDetail } from './NoteDetail';
import { type NoteState, noteMarks, notePlaces } from './note-words';
import { OutcomeLine } from './OutcomeLine';

// 사용법 (V3b 2026-12-22 · 기능 카드 V5c 2026-12-24): 앱마다, 브라우저 안은 사이트마다 전체의 글 하나와 기능 카드 여럿.
// 일이 끝나면 서버 러너가 새로 안 것만 정리한다. 사람은 고치기 · 끄기 · 버전 고르기를 한다 (지우기 없음)
export function NotesPanel({ picked }: { picked: string | null }) {
  const notes = useAppNotes();
  const features = useAppFeatures();
  const outcomes = useAppOutcomes();
  const action = useAction();
  const places = notePlaces(
    notes.data?.notes ?? [],
    features.data?.features ?? [],
    outcomes.data?.outcomes ?? [],
  );
  const note = notes.data?.notes.find((n) => n.id === picked) ?? null;
  const feature = features.data?.features.find((f) => f.id === picked) ?? null;
  const error = action.problem ?? notes.error ?? features.error ?? outcomes.error;

  if (notes.data === null || features.data === null)
    return error ? (
      <p className="error">{error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  return (
    <div className={picked ? 'split hubs picked' : 'split hubs'}>
      <div className="split-list">
        <header className="page-head">
          <h1>사용법</h1>
          <span className="note">기능 {features.data.features.length}개</span>
        </header>
        <p className="note">
          Moda가 화면을 보며 일할 때 참고해요. 일이 끝나면 어떤 기능을 어떻게 썼는지 정리해 다음에
          써요. 성공한 횟수는 최근 {outcomes.data?.days ?? 30}일이에요
        </p>
        {outcomes.data && outcomes.data.outdated.length > 0 && (
          <p className="note">
            {outcomes.data.outdated.join(' · ')}: Moida 앱을 업데이트하면 성공한 횟수와 못 끝낸
            까닭이 보여요
          </p>
        )}
        {places.length === 0 && (
          <p className="note rows-empty">아직 없음. 컴퓨터에 일을 맡기면 하나씩 생겨요</p>
        )}
        {places.map((p) => (
          <section key={p.key} className="note-place" aria-label={p.name}>
            <h2>
              {p.name} <span className="note">{p.where}</span>
            </h2>
            {p.outcome && <OutcomeLine outcome={p.outcome} />}
            {(p.note || p.features.length > 0) && (
              <ul className="list book-list">
                {p.note && (
                  <Row
                    id={p.note.id}
                    on={p.note.id === picked}
                    title="앱 전체"
                    one={p.note}
                    text={`${p.note.lines.length}줄 · ${p.note.uses}번 참고 · 실패 ${p.note.fails}`}
                  />
                )}
                {p.features.map((f) => (
                  <Row
                    key={f.id}
                    id={f.id}
                    on={f.id === picked}
                    title={f.name}
                    one={f}
                    text={`${f.steps.length}단계 · ${f.uses}번 씀 · 실패 ${f.fails}`}
                  />
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
      <div className="split-detail">
        <Link className="ghost split-back" href={HUB_NOTES_HREF}>
          ← 사용법
        </Link>
        {error && <p className="error">{error}</p>}
        {note && <NoteDetail key={note.id} note={note} action={action} reload={notes.reload} />}
        {feature && (
          <FeatureDetail
            key={feature.id}
            feature={feature}
            action={action}
            reload={features.reload}
          />
        )}
        {!note && !feature && (
          <p className="note rows-empty">
            {picked && places.length > 0
              ? '찾을 수 없는 사용법이에요'
              : '고르면 글과 버전이 보여요'}
          </p>
        )}
      </div>
    </div>
  );
}

function Row({
  id,
  on,
  title,
  one,
  text,
}: {
  id: string;
  on: boolean;
  title: string;
  one: NoteState;
  text: string;
}) {
  return (
    <li>
      <Link className={on ? 'row on' : 'row'} href={`${HUB_NOTES_HREF}?note=${id}`}>
        <b>{title}</b>
        {noteMarks(one).map((m) => (
          <span key={m.text} className={m.strong ? 'pill strong' : 'pill'}>
            {m.text}
          </span>
        ))}
      </Link>
      <p className="note">{text}</p>
    </li>
  );
}
