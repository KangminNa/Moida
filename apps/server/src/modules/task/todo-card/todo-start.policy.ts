import type { PromptTemplates } from '../skill/prompt-templates';
import type { TodoCard } from './todo-card';

// 카드로 시작하는 새 대화의 첫 말과, 새것을 읽는 회차에 싣는 "이미 있는 카드" (docs/허브.md 8q장).
// 화면의 카드에 보이는 것만 싣는다: 사람이 보고 누른 것과 Moda가 받는 것이 같아야 숨은 지시가 끼지 않는다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 글 만들기 한 곳. TodoCardService · ChatPullFix가 함께 쓴다
export class TodoStart {
  static message(prompts: PromptTemplates, content: TodoCard['content']): string {
    const { title, detail, sources, places, notes } = content;
    return prompts.fill('todo-start', {
      title,
      detail,
      notes: notes.map((n) => `- ${oneLine(n.text)}`).join('\n'),
      places: places.map((p) => `- ${oneLine(p.path)}${p.line ? `:${p.line}` : ''}`).join('\n'),
      sources: sources.map((s) => `- ${oneLine(s.who)} · ${oneLine(s.title)}`).join('\n'),
    });
  }

  static known(cards: readonly TodoCard[]): string {
    return cards.map((c) => `- ${c.id}: ${c.title} · ${oneLine(c.content.detail)}`).join('\n');
  }
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
