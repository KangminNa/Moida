'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { toolName } from './direct-rail';
import './direct.css';

/** 앱은 세션을 5분마다 모은다. 그사이 모이면 바로 열리게 다시 본다 */
const LOOK_MS = 10_000;

// 휴대폰 알림을 눌렀는데 그 세션이 아직 서버에 모이지 않았다 (docs/허브.md 5p-8). 모이면 이 화면이 그 세션으로 바뀐다
export function DirectWaiting({ tool }: { tool: string }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), LOOK_MS);
    return () => clearInterval(timer);
  }, [router]);
  return (
    <div className="console-inner narrow">
      <section className="direct-waiting" role="status">
        <h1>아직 모이지 않은 세션이에요</h1>
        <p>{toolName(tool)} 세션은 5분마다 모아요. 모이면 여기서 바로 열려요.</p>
        <Link className="ghost" href="/admin">
          작업 화면으로
        </Link>
      </section>
    </div>
  );
}
