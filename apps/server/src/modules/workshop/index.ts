// workshop 모듈의 공개 API. 진입 파일(app.module)과 mcp(도구 모음)는 이 파일로만 workshop을 쓴다.

// 시험 testing/workshop-publish · archive-workshop이 서버 브라우저 없이 카드뉴스를 찍는다
export { CardRenderGateway } from './item/card-render.gateway';
// 시험 testing/workshop-review가 검토 마감을 한 번 돌린다
export { ReviewJob } from './review/review.job';
export { WorkshopModule } from './workshop.module';
export { WorkshopTools } from './workshop-tools';
