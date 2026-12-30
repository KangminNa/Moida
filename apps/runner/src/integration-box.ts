/**
 * 사이트 도구 코드가 도는 상자 (2026-12-30). 코드는 AI가 써서 믿지 않는다: 이 러너의 Node가 아니라, 같은 브라우저의
 * 빈 탭(CSP sandbox) 안에서만 돈다. 거기에는 쿠키도 네트워크도 모듈도 없고, 할 수 있는 것은 아래의 page · site로
 * 부탁하는 것뿐이다. 부탁은 글(JSON)로만 오가고, 자식 프로세스가 적어 둔 이름만 골라 그 사이트의 탭에서 대신 한다.
 * node의 vm은 격리가 아니다 (넘겨준 객체로 밖에 닿는다). 새 이름을 더할 때 파일을 쓰거나 다른 탭 · 컨텍스트에 닿는 것은 넣지 않는다
 */

/** 찾는 자리를 만드는 것 (잇달아 부른다) */
const FINDS =
  'locator getByRole getByText getByLabel getByPlaceholder getByAltText getByTitle getByTestId frameLocator contentFrame first last nth filter and or';
/** page에서 하는 일 */
const ON_PAGE =
  'goto reload goBack goForward title content evaluate $eval $$eval waitForTimeout waitForLoadState waitForURL waitForSelector waitForFunction waitForResponse setDefaultTimeout setDefaultNavigationTimeout keyboard.press keyboard.type keyboard.insertText keyboard.down keyboard.up mouse.click mouse.move mouse.wheel mouse.down mouse.up';
/** 찾은 자리에서 하는 일. page.click(찾는 말)처럼 page에서 바로 불러도 된다 */
const ON_SPOT =
  'click dblclick tap hover focus fill type press check uncheck setChecked selectOption dispatchEvent textContent innerText innerHTML getAttribute inputValue isVisible isHidden isEnabled isDisabled isEditable isChecked';
const ONLY_SPOT =
  'count allTextContents allInnerTexts evaluate evaluateAll waitFor scrollIntoViewIfNeeded blur clear pressSequentially selectText boundingBox ariaSnapshot';

/** 자식 프로세스 쪽: 부탁 하나를 한다. page · site는 이 프로세스의 것이고 상자로 넘어가지 않는다 */
export const BOX_HOST = `
const words = (s) => new Set(s.split(' '));
const FINDS = words('${FINDS}');
const ON_PAGE = words('${ON_PAGE} ${ON_SPOT}');
const ON_SPOT = words('${ON_SPOT} ${ONLY_SPOT}');
function boxHost(page, site) {
  // 함수는 글로만 다룬다: 이 프로세스에서 부르지 않고, 사이트의 탭에서 돌게 그대로 건넨다
  const asFunction = (source) => {
    const f = () => { throw new Error('여기서 돌지 않아요'); };
    f.toString = () => String(source);
    return f;
  };
  const read = (v) => {
    if (Array.isArray(v)) return v.map(read);
    if (v === null || typeof v !== 'object') return v;
    if (typeof v.$re === 'string') return new RegExp(v.$re, String(v.flags || ''));
    if (typeof v.$fn === 'string') return asFunction(v.$fn);
    if (Array.isArray(v.$at)) return find(v.$at);
    if (v.$none) return undefined;
    return Object.fromEntries(Object.entries(v.$of || {}).map(([k, x]) => [k, read(x)]));
  };
  const find = (steps) => steps.reduce((at, step) => {
    const [name, args] = step;
    if (!FINDS.has(name) || typeof at[name] !== 'function') throw new Error('쓰지 못하는 이름이에요: ' + name);
    return at[name](...read(args));
  }, page);
  const answer = async (res, whole) => {
    if (!res) return null;
    const got = { status: res.status(), url: res.url(), ok: res.ok() };
    if (!whole) return { $res: got };
    const body = await res.body();
    if (body.length > 2097152) throw new Error('답이 2MB를 넘어요');
    return { $res: { ...got, text: body.toString('utf8') } };
  };
  const NAVIGATES = new Set(['goto', 'reload', 'goBack', 'goForward']);
  const act = async (steps, name, args) => {
    const spot = steps.length > 0;
    if (!(spot ? ON_SPOT : ON_PAGE).has(name)) throw new Error('쓰지 못하는 이름이에요: ' + name);
    const [head, tail] = name.split('.');
    const on = tail ? page[head] : spot ? find(steps) : page;
    const given = read(args);
    if (name === 'waitForResponse' && typeof given[0] === 'function')
      throw new Error('waitForResponse에는 주소나 정규식을 주세요');
    const out = await on[tail || head](...given);
    if (NAVIGATES.has(name)) return answer(out, false);
    if (name === 'waitForResponse') return answer(out, true);
    return name === 'waitForSelector' || name === 'waitForFunction' ? null : out;
  };
  return async (text) => {
    try {
      const ask = JSON.parse(String(text));
      const value =
        ask.do === 'act' ? await act(ask.at, ask.name, ask.args)
        : ask.do === 'api' ? await site.api(ask.path, read(ask.options))
        : ask.do === 'commit' ? await site.commit(find(ask.at))
        : undefined;
      return JSON.stringify({ value: value === undefined ? null : value, url: page.url() });
    } catch (e) {
      const said = String((e && e.message) || e).split('\\n')[0].slice(0, 500);
      return JSON.stringify({ error: said, url: page.url() });
    }
  };
}
`;

/** 상자 안: page · site 모양의 껍데기. 여기에는 부탁하는 함수 하나(moidaAsk)뿐이다 */
export const BOX_INSIDE = `
const FINDS = new Set('${FINDS}'.split(' '));
let url = 'about:blank';
const AT = Symbol('at');
const pack = (v) => {
  if (v === undefined) return { $none: true };
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (v[AT]) return { $at: v[AT] };
  if (v instanceof RegExp) return { $re: v.source, flags: v.flags };
  if (typeof v === 'function') return { $fn: v.toString() };
  if (Array.isArray(v)) return v.map(pack);
  return { $of: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pack(x)])) };
};
const ask = async (m) => {
  const got = JSON.parse(await moidaAsk(JSON.stringify(m)));
  url = got.url;
  if (got.error) throw new Error(got.error);
  const v = got.value;
  if (!v || typeof v !== 'object' || !v.$res) return v;
  const r = v.$res;
  return { status: () => r.status, url: () => r.url, ok: () => r.ok, text: async () => r.text, json: async () => JSON.parse(r.text) };
};
const spot = (steps, prefix = '') => new Proxy({}, {
  get(_, name) {
    if (name === AT) return steps;
    if (typeof name !== 'string' || name === 'then' || name === 'toJSON') return undefined;
    if (steps.length === 0 && !prefix) {
      if (name === 'url') return () => url;
      if (name === 'keyboard' || name === 'mouse') return spot(steps, name + '.');
    }
    if (!prefix && FINDS.has(name)) return (...args) => spot([...steps, [name, args.map(pack)]]);
    if (!prefix && name === 'all')
      return async () => {
        const count = await ask({ do: 'act', at: steps, name: 'count', args: [] });
        return Array.from({ length: count }, (_, i) => spot([...steps, ['nth', [i]]]));
      };
    return (...args) => ask({ do: 'act', at: steps, name: prefix + name, args: args.map(pack) });
  },
});
const site = Object.freeze({
  origin: job.origin,
  start_url: job.startUrl,
  loginNeeded: (why) => {
    throw Object.assign(new Error(String(why || '로그인이 필요해요')), { moidaLogin: true });
  },
  api: (path, options) => ask({ do: 'api', path: String(path), options: pack(options || {}) }),
  commit: (target) => ask({ do: 'commit', at: (target && target[AT]) || [] }),
});
`;
