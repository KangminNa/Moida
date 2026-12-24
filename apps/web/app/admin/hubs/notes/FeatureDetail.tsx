'use client';

import { useState } from 'react';
import { useAppFeatureRevisions } from '../../../_hub/live';
import type { AppFeature } from '../../../_hub/types';
import { api } from '../../../_lib/client-api';
import type { Action } from '../../../_lib/use-action';
import { FeatureForm } from './FeatureForm';
import { NoteHead, noteTurns } from './NoteHead';
import { NoteRevisions } from './NoteRevisions';
import { type FeatureText, noteName, notePlace } from './note-words';

/** 기능 하나 (V5c): 언제 쓰나 · 하는 법 · 끝난 모습 · 고치기 · 끄기 · 버전과 배운 일 */
export function FeatureDetail({
  feature,
  action,
  reload,
}: {
  feature: AppFeature;
  action: Action;
  reload: () => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const revisions = useAppFeatureRevisions(feature.id);
  const busy = action.busy !== null;
  const path = `/api/app-features/${feature.id}`;
  const again = () => Promise.all([reload(), revisions.reload()]);
  const turns = noteTurns({ path, name: `"${feature.name}" 기능을`, one: feature }, action, again);

  const save = async (text: FeatureText, revision: number) => {
    const reply = await action.run(
      `save:${feature.id}`,
      () => api('PUT', path, { ...text, revision }),
      { done: '저장하고 고정했어요', reload: again },
    );
    return reply?.ok === true;
  };

  return (
    <div className="panel">
      <NoteHead
        title={feature.name}
        place={`${noteName(feature)} · ${notePlace(feature)}`}
        one={feature}
        busy={busy}
        editing={editing}
        turns={turns}
        onEdit={() => setEditing(true)}
      />
      {editing ? (
        <FeatureForm
          feature={feature}
          busy={busy}
          onSave={save}
          onClose={() => setEditing(false)}
        />
      ) : (
        <FeatureBody text={feature} />
      )}
      <NoteRevisions
        rows={
          revisions.data?.revisions.map((r) => ({
            ...r,
            label: `하는 법 ${r.steps.length}단계`,
            body: <FeatureBody text={r} />,
          })) ?? null
        }
        error={revisions.error}
        now={feature.revision}
        busy={busy}
        onPick={turns.pick}
      />
    </div>
  );
}

function FeatureBody({ text }: { text: FeatureText }) {
  return (
    <dl className="feature-body">
      <dt>언제 쓰나</dt>
      <dd>{text.when}</dd>
      <dt>하는 법</dt>
      <dd>
        <ol>
          {text.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </dd>
      <dt>끝난 모습</dt>
      <dd>{text.done}</dd>
    </dl>
  );
}
