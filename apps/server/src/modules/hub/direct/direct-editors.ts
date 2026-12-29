import type { DirectHubRow, DirectNote, DirectSession, EditMark, Editor } from './hub-direct.view';

/** 앱들이 알린 것을 고친 쪽(직접 연 세션 · Moda의 대화)으로 모은다. 한 대화의 여러 일(나눈 일 · 후보)은 하나다 */
export function directEditors(
  hubs: readonly DirectHubRow[],
  noteOf: (hubId: string) => DirectNote | null,
): Editor[] {
  return hubs.flatMap((row): Editor[] => {
    const at = { hubId: row.id, hub: row.name, ownerId: row.owner_id };
    const note = noteOf(row.id);
    const sessions = (note?.items ?? []).map((s): Editor => {
      const working = isWorking(s);
      const marks = s.edits.map((e) => ({ ...e, working }));
      return { ...at, tool: s.tool, session: s.session, chatId: null, marks };
    });
    const chats = new Map<string, EditMark[]>();
    for (const { chatId, working, edits } of note?.works ?? []) {
      const marks = chats.get(chatId) ?? [];
      chats.set(chatId, marks);
      marks.push(...edits.map((e) => ({ ...e, working })));
    }
    const works = [...chats].map(
      ([chatId, marks]): Editor => ({ ...at, tool: 'moda', session: null, chatId, marks }),
    );
    return [...sessions, ...works];
  });
}

function isWorking({ state }: DirectSession): boolean {
  return state === 'work' || state === 'wait';
}
