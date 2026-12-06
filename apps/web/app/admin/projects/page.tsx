import { redirect } from 'next/navigation';
import { HOME_HREF } from '../menu';

// 프로젝트 목록은 콘솔의 첫 화면(/admin)으로 옮겼다 (콘솔 K1 2026-12-06). 예전 주소는 그리로 넘긴다
export default function ProjectsPage() {
  redirect(HOME_HREF);
}
