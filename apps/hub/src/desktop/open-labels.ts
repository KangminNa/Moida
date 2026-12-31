import { LabelBook } from '../label-book';

/** 앱 화면의 "아이콘 이름"과 대화의 카드 (docs/허브.md 8n-2장) */
export interface LabelsView {
  readonly items: readonly {
    readonly id: string;
    readonly site: string;
    readonly name: string;
    /** 아이콘만 찍은 작은 JPEG (base64). 없으면 '' */
    readonly photo: string;
    readonly at: string;
    readonly chatId: string | null;
    /** 사람이 알려 준 것이 아니라 Moda가 그림을 보고 알아냈다 */
    readonly found: boolean;
  }[];
}

const SHOWN_MAX = 60;

export function labelsView(book: LabelBook): LabelsView {
  return {
    items: book.list.slice(0, SHOWN_MAX).map((l) => ({
      ...{ id: LabelBook.id(l), site: l.site, name: l.name },
      ...{ photo: l.photo, at: l.at, chatId: l.chatId, found: !!l.guess },
    })),
  };
}
