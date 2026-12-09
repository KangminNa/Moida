import type {
  BasketItemView,
  BasketView,
} from '../../../server/src/modules/vault/basket/basket.view';

// 서버가 돌려주는 모양. import 없는 view 파일의 toJSON()이 원본이다 (API설계 2장).
// 서버 코드가 웹 번들에 들어가지 않게 반드시 import type으로만 가져온다.

/** 스크랩 (vault/basket, 2026-12-05 S9에 app 모듈에서 옮겼다) */
export type BasketItem = ReturnType<BasketItemView['toJSON']>;
export type Basket = ReturnType<BasketView['toJSON']>;
