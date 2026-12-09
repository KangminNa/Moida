// 모듈 경계 검사 (docs/객체설계.md 모듈 규칙). 모듈 지도는 apps/server/modules.json.
//
//   node scripts/check-boundaries.mjs        코드 검사
//   node scripts/check-boundaries.mjs --db   DB 검사 (모듈 사이 외래키, 주인 없는 스키마). Docker의 db가 떠 있어야 함
//                                            코드를 지운 스키마(modules.json의 retiredSchemas: app · community · search, 2026-12-05 ~ 06)와
//                                            앱마다 생겼던 스키마(app_<앱 id>)는 표와 기록만 남아 주인을 묻지 않는다
//
// 코드 검사 항목
//   1. 다른 모듈은 index.ts로만 가져온다
//   2. modules.json의 dependsOn에 있는 모듈만 가져온다
//   3. 외부 라이브러리는 platform/base 안에서만 가져온다 (프레임워크 제외, 생성된 <모듈>.schema.ts의 drizzle-orm 제외)
//   4. SQL(sql`…`, tx`…`)은 자기 모듈이 소유한 스키마만 쓴다
//   5. 플러그인(plugins/<이름>/)은 자기 폴더 안의 파일, react(화면), node:*·apps/server/src/plugin-api(서버)만 가져온다
//   6. 모듈의 <이름>.view.ts는 표 인터페이스(<모듈>.tables.ts)의 타입만 가져온다 (웹이 import type으로 가져오는 파일)
//   7. 모듈 사이 읽기(platform Lookups, 리팩토링 R3b): 코드의 lookups.provide('종류') · lookups.visible|assertVisible('종류')가
//      modules.json의 lookups.provides · asks와 같고, 묻는 종류는 어느 모듈이든 준다 (한 종류는 한 모듈만 준다)
//   8. 이벤트 목록(리팩토링 R3c): <모듈>.events.json의 주제는 그 모듈 이름으로 시작하고, from은 모듈 이름이나 plugin이다.
//      플러그인 목록 파일의 event:<무늬>는 어느 모듈의 주제나 플러그인 주제(plugin.*)에 맞아야 한다
//   9. 등록부로 잇는 모듈 사이 의존 (2026-11-19): platform의 등록부(module-links.mjs의 REGISTRIES)를 받은 모듈이 부르는 메서드로 찾은
//      주는 것(provides) · 묻는 것(asks)이 modules.json의 registries와 같고, 묻는 것은 어느 모듈이든 준다.
//      import로는 보이지 않는 실행할 때의 의존이라 지도에 적어 둔다 (--graph로 모듈 사이 의존 전부를 본다)
//  10. platform Database.MODULE_SCHEMAS(서버 이미지에는 modules.json이 없다)가 modules.json의 schemas와 같다
//
//   node scripts/check-boundaries.mjs --graph   모듈 사이 의존 (import · lookups · 등록부)을 적고 끝낸다
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { ModuleLinks } from './module-links.mjs';

const root = resolve(dirname(new URL(import.meta.url).pathname), '..');
const serverSrc = join(root, 'apps/server/src');
const modulesDir = join(serverSrc, 'modules');
const map = JSON.parse(readFileSync(join(root, 'apps/server/modules.json'), 'utf8'));
const moduleNames = Object.keys(map.modules);
/** 기능 패키지(plugins/<이름>/, 목록 파일 schema)의 자기 스키마. 패키지 이름 → 스키마 */
const packageSchemas = new Map(
  existsSync(join(root, 'plugins'))
    ? readdirSync(join(root, 'plugins')).flatMap((name) => {
        const file = join(root, 'plugins', name, 'moida-plugin.json');
        if (!existsSync(file)) return [];
        const schema = JSON.parse(readFileSync(file, 'utf8')).schema;
        return typeof schema === 'string' ? [[name, schema]] : [];
      })
    : [],
);
/** 코드를 지운 스키마 (modules.json retiredSchemas): 표와 기록만 남고, 그 파일을 지키는 읽기(keeper 모듈)만 SQL로 닿는다 */
const retired = map.retiredSchemas?.schemas ?? [];
const allSchemas = [
  ...moduleNames.flatMap((m) => map.modules[m].schemas),
  ...packageSchemas.values(),
  ...retired,
];
const problems = [];
/** 모듈 사이 이음 (lookups · 등록부 · 스키마 목록, module-links.mjs) */
const links = new ModuleLinks(root, map, problems);

if (process.argv.includes('--db')) checkDatabase();
else checkCode();

if (problems.length > 0) {
  console.error(`모듈 경계 위반 ${problems.length}건\n`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log('모듈 경계 검사 통과');
if (process.argv.includes('--graph')) links.printGraph();

function checkCode() {
  for (const file of walk(serverSrc)) {
    const text = readFileSync(file, 'utf8');
    const owner = moduleOf(file);
    for (const { spec, line } of imports(text)) checkImport(file, owner, spec, line);
    if (owner) checkSql(file, owner, text);
    if (owner && file.endsWith('.view.ts')) checkView(file, text);
    if (owner) links.note(file, owner, text);
  }
  checkPlugins();
  links.check(modulesDir);
  checkEvents();
}

function checkEvents() {
  const topics = [];
  for (const m of moduleNames) {
    const file = join(modulesDir, m, `${m}.events.json`);
    if (!existsSync(file)) continue;
    for (const [topic, spec] of Object.entries(JSON.parse(readFileSync(file, 'utf8')).topics)) {
      if (!topic.startsWith(`${m}.`)) problems.push(`${m}.events.json: 다른 모듈의 주제 ${topic}`);
      for (const from of spec.from ?? [])
        if (from !== 'plugin' && !moduleNames.includes(from))
          problems.push(`${m}.events.json: ${topic}의 from에 없는 모듈 ${from}`);
      topics.push(topic);
    }
  }
  const pluginsDir = join(root, 'plugins');
  if (!existsSync(pluginsDir)) return;
  for (const name of readdirSync(pluginsDir)) {
    const file = join(pluginsDir, name, 'moida-plugin.json');
    if (!existsSync(file)) continue;
    for (const use of JSON.parse(readFileSync(file, 'utf8')).uses ?? []) {
      if (!use.startsWith('event:')) continue;
      const pattern = use.slice('event:'.length);
      const known =
        pattern === '*' ||
        pattern.startsWith('plugin.') ||
        (pattern.endsWith('.*')
          ? topics.some((t) => t.startsWith(pattern.slice(0, -1)))
          : topics.includes(pattern));
      if (!known)
        problems.push(`plugins/${name}: ${use}에 맞는 이벤트 주제가 없음 (<모듈>.events.json)`);
    }
  }
}

function checkView(file, text) {
  // import … · export … from · import('…') · require('…'). 표 인터페이스의 타입은 실행할 때 없어져서 된다
  const rows = text.replace(/import type \{[^}]*\} from '[./]+[a-z-]+\.tables';/g, '');
  const found = /(?:^|\n)\s*(?:import\b|export\s[^;'"]*?\bfrom\s*['"])|\b(?:import|require)\s*\(/;
  const match = found.exec(rows);
  if (!match) return;
  const line = rows.slice(0, match.index + match[0].length).split('\n').length;
  problems.push(
    `${relative(root, file)}:${line} view 파일은 표 인터페이스만 가져올 수 있음 (웹이 import type으로 가져온다)`,
  );
}

function checkPlugins() {
  const pluginsDir = join(root, 'plugins');
  const pluginApi = join(serverSrc, 'plugin-api');
  for (const name of readdirSync(pluginsDir)) {
    const dir = join(pluginsDir, name);
    if (!statSync(dir).isDirectory()) continue;
    for (const file of walk(dir)) {
      const text = readFileSync(file, 'utf8');
      const isServer = relative(dir, file).startsWith(`server${sep}`);
      // 기능 패키지의 SQL은 자기 스키마만 (work.sql`…`)
      if (isServer) checkSql(file, `plugin:${name}`, text);
      for (const { spec, line } of imports(text)) {
        const where = `${relative(root, file)}:${line}`;
        if (!isServer && (spec === 'react' || spec.startsWith('react/'))) continue;
        if (isServer && spec.startsWith('node:')) continue;
        // 웹 화면의 테스트(*.test.ts)는 브라우저 묶음에 들어가지 않고 node로 돈다 (웹 테스트가 _plugins/installed에서 돌린다)
        if (!isServer && file.endsWith('.test.ts') && spec.startsWith('node:')) continue;
        if (spec.startsWith('.')) {
          const target = resolve(dirname(file), spec);
          if (!relative(dir, target).startsWith('..')) continue;
          if (isServer && target === pluginApi) continue;
        }
        problems.push(
          `${where} 플러그인은 react와 자기 폴더 안의 파일만 가져올 수 있음: '${spec}'`,
        );
      }
    }
  }
}

function checkImport(file, owner, spec, line) {
  const where = `${relative(root, file)}:${line}`;
  if (spec.startsWith('.')) {
    const target = resolve(dirname(file), spec);
    const targetModule = moduleOf(target);
    if (!targetModule || targetModule === owner) return;
    const entry = join(modulesDir, targetModule);
    if (target !== entry && target !== join(entry, 'index')) {
      problems.push(
        `${where} ${targetModule} 모듈 내부를 직접 가져옴 → '${targetModule}' 모듈의 index.ts를 쓰세요`,
      );
    }
    if (owner && !map.modules[owner].dependsOn.includes(targetModule)) {
      problems.push(`${where} ${owner} → ${targetModule} 의존은 허용되지 않음 (modules.json)`);
    }
    return;
  }
  if (
    map.frameworkPackages.some((p) => spec === p || spec.startsWith(p.endsWith(':') ? p : `${p}/`))
  )
    return;
  if (owner && file.startsWith(join(modulesDir, map.libraryHome) + sep)) return;
  // pnpm db:rows가 만든 Drizzle 표 (쿼리 템플릿이 모양을 만들 때 쓴다)
  if (file.endsWith('.schema.ts') && spec.startsWith('drizzle-orm')) return;
  if (!owner) return; // main.api.ts 등 진입 파일
  problems.push(`${where} 외부 라이브러리 '${spec}'는 ${map.libraryHome} 안에서만 가져올 수 있음`);
}

/** owner: 모듈 이름, 또는 기능 패키지면 'plugin:<이름>' */
function checkSql(file, owner, text) {
  const owned = owner.startsWith('plugin:')
    ? [packageSchemas.get(owner.slice('plugin:'.length))].filter(Boolean)
    : [...map.modules[owner].schemas, ...(owner === map.retiredSchemas?.keeper ? retired : [])];
  for (const block of text.matchAll(/\b(?:sql|tx)`([\s\S]*?)`/g)) {
    // 따옴표 안의 글자(이벤트 이름 등)는 테이블이 아니므로 같은 길이의 빈칸으로 지운다
    const sqlText = block[1].replace(/'[^']*'/g, (q) => ' '.repeat(q.length));
    for (const ref of sqlText.matchAll(/\b([a-z_]+)\.([a-z_]+)\b/g)) {
      const schema = ref[1];
      if (!allSchemas.includes(schema)) continue;
      if (owned.includes(schema)) continue;
      const line = text.slice(0, block.index + ref.index).split('\n').length;
      problems.push(
        `${relative(root, file)}:${line} ${owner}이(가) 자기 스키마 밖의 테이블 ${ref[0]}에 SQL로 접근함`,
      );
    }
  }
}

function checkDatabase() {
  const mapping = [
    ...Object.entries(map.modules).flatMap(([m, def]) => def.schemas.map((s) => `('${s}','${m}')`)),
    ...[...packageSchemas].map(([name, s]) => `('${s}','plugin:${name}')`),
    ...(map.retiredSchemas?.schemas ?? []).map((s) => `('${s}','retired')`),
  ].join(',');
  const sql = `
    WITH m(schema, module) AS (VALUES ${mapping})
    SELECT 'fk|' || na.nspname || '.' || a.relname || '|' || c.conname || '|' || nb.nspname || '.' || b.relname
    FROM pg_constraint c
    JOIN pg_class a ON a.oid = c.conrelid JOIN pg_namespace na ON na.oid = a.relnamespace
    JOIN pg_class b ON b.oid = c.confrelid JOIN pg_namespace nb ON nb.oid = b.relnamespace
    LEFT JOIN m ma ON ma.schema = na.nspname LEFT JOIN m mb ON mb.schema = nb.nspname
    WHERE c.contype = 'f' AND ma.module IS DISTINCT FROM mb.module
    UNION ALL
    SELECT 'schema|' || nspname FROM pg_namespace
    WHERE nspname NOT LIKE 'pg\\_%' AND nspname NOT IN ('information_schema', 'public')
      AND nspname !~ '^app_[0-9a-f]{32}$'
      AND nspname NOT IN (SELECT schema FROM m);`;
  const out = execFileSync(
    'docker',
    [
      'compose',
      'exec',
      '-T',
      'db',
      'sh',
      '-c',
      'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -c "$1"',
      'sh',
      sql,
    ],
    { cwd: root, encoding: 'utf8' },
  );
  for (const line of out.trim().split('\n').filter(Boolean)) {
    const [kind, a, b, c] = line.split('|');
    if (kind === 'fk') problems.push(`외래키 ${a}.${b} → ${c}: 모듈 사이 외래키는 두지 않음`);
    else problems.push(`스키마 ${a}: modules.json에 주인 모듈이 없음`);
  }
}

function moduleOf(path) {
  const rel = relative(modulesDir, path);
  if (rel.startsWith('..')) return null;
  const name = rel.split(sep)[0];
  return moduleNames.includes(name) ? name : null;
}

function* imports(text) {
  // import … from '…' · export … from '…' · import '…'
  const pattern = /(?:^|\n)\s*(?:(?:import|export)\s[^;'"]*?\bfrom\s*|import\s*)['"]([^'"]+)['"]/g;
  for (const m of text.matchAll(pattern)) {
    yield { spec: m[1], line: text.slice(0, m.index + m[0].length).split('\n').length };
  }
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.tsx?$/.test(name)) yield path;
  }
}
