// 작업 화면에서 눈과 손이 갈 자리로 옮기기

/** 가운데의 입력 칸으로 (칸이 그려진 다음에) */
export const typeHere = () =>
  setTimeout(() => document.querySelector<HTMLTextAreaElement>('.work-main textarea')?.focus(), 0);

/** 대화 안의 물음 카드로, 없으면 입력 칸으로 (오른쪽 칸의 "답하기") */
export const answerHere = () =>
  setTimeout(() => {
    const card = document.querySelector('.work-main :is(.result-card, .offer-card)');
    if (card) card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    else typeHere();
  }, 0);
