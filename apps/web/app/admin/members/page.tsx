import { MembersPanel } from './MembersPanel';

// 팀원 (O5a, docs/팀.md): 서버 하나가 팀 하나. 모두 누가 있는지 보고, 초대와 내보내기는 관리자만
export default function MembersPage() {
  return (
    <section className="console-inner narrow" aria-label="팀원">
      <MembersPanel />
    </section>
  );
}
