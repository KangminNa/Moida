import { redirect } from 'next/navigation';
import { STORE_HREF } from '../menu';

// 프로젝트 목록은 독의 프로젝트 화면(/admin/store)이다. 이 주소는 저장소 프로젝트 하나(/admin/projects/<id>)의 위 주소일 뿐이다
export default function ProjectsPage() {
  redirect(STORE_HREF);
}
