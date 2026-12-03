-- migrate:up
-- 모듈 이름 blog → app (Moida 2 S6d, docs/운영.md 10장 "블로그 → 앱"): 글 · 메뉴 · 호를 없앤 뒤 이 모듈에는 앱 · 앱 코드 · 페이지만 남았다.
-- 스키마 이름만 바꾼다. 표 · 색인 · 제약 · 트리거 · 권한은 그대로 따라가고, 함수 본문에 blog.을 적은 곳은 없다
ALTER SCHEMA blog RENAME TO app;

-- migrate:down
ALTER SCHEMA app RENAME TO blog;
