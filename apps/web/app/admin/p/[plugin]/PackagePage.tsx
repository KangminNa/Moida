'use client';

import Link from 'next/link';
import { usePlugins } from '../../../_platform/live';
import { callFor, packageOf } from '../../../_plugins/packages';
import { useNotify } from '../../../_ui/notify';
import { usePackageSettings } from './package-settings';

/** 패키지 화면을 콘솔 틀 안에 그린다. 없거나 꺼진 패키지면 안내 */
export function PackagePage({ plugin }: { plugin: string }) {
  const notify = useNotify();
  const settings = usePackageSettings(plugin);
  const plugins = usePlugins().data?.plugins;
  const entry = packageOf(plugin);
  if (!entry)
    return (
      <section className="console-inner" aria-label="기능 패키지">
        <div className="panel">
          <b>없는 메뉴</b>
          <p className="note">들어 있지 않은 패키지: {plugin}</p>
        </div>
      </section>
    );
  const { Page } = entry;
  const off = plugins !== undefined && !plugins.some((p) => p.name === plugin && p.active);
  return (
    <section className="console-inner wide" aria-label={entry.name}>
      <header className="page-head">
        <h1>{entry.name}</h1>
      </header>
      {off ? (
        <div className="panel">
          <b>꺼진 플러그인</b>
          <p className="note">켜면 여기에서 쓸 수 있어요</p>
          <Link className="cta small fit" href="/admin/plugins">
            플러그인 설정
          </Link>
        </div>
      ) : (
        <Page call={callFor(plugin)} notify={notify} settings={settings} />
      )}
    </section>
  );
}
