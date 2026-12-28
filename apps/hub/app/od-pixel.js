// O.D의 그림 (2026-12-28, 1안 "한 몸"): 둥근 몸 하나에 O와 D 모양의 눈, 가운데 점은 입. 테두리는 없다.
// 한 칸을 정수 화면점으로 그려 번지지 않게 한다 (따라다니는 O.D 3px, 쉴 때 2px). 웹의 얼굴은 _ui/ModaFace.tsx.
// 글을 넣지 않는 고정 그림이라 문자열로 만든다. buddy.js · app.js보다 먼저 읽힌다
// biome-ignore lint/correctness/noUnusedVariables: buddy.js와 app.js가 부른다
const OdPixel = (() => {
  const BODY = '#5c68e6';
  const SHADE = '#4a56d6';
  const WHITE = '#ffffff';
  const KEYS = '#2a2f5e';
  const KEY = '#aab2ff';
  const ASK = '#e06a1b';
  const OK = '#1f9d4d';
  const BAD = '#e5484d';
  const SWEAT = '#8fc7ff';
  const SLEEP = '#7f8af0';

  const box = (x, y, w, h, fill) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
  const group = (name, inner) => `<g class="${name}">${inner}</g>`;
  /** 글자 그림을 칸으로: 이어진 '#'은 네모 하나로 */
  const art = (x, y, rows, fill) =>
    rows
      .flatMap((row, j) =>
        [...row.matchAll(/#+/g)].map((m) => box(x + m.index, y + j, m[0].length, 1, fill)),
      )
      .join('');

  const O = ['.##.', '####', '####', '####', '.##.'];
  const D = ['###.', '####', '####', '####', '###.'];
  const SMILE = ['.##.', '#..#'];
  const DOWN = [0, 1];
  const UP = [0, -1];

  /** 모서리를 둥글린 덩어리. 아래 두 줄만 그늘 */
  const lump = (x, y, w, h) =>
    box(x + 3, y, w - 6, h, BODY) +
    box(x + 1, y + 1, w - 2, h - 2, BODY) +
    box(x, y + 3, w, h - 5, BODY) +
    box(x + 1, y + h - 2, w - 2, 1, SHADE) +
    box(x + 3, y + h - 1, w - 6, 1, SHADE);

  /** 뜬 눈과 점 입. x · y는 왼쪽 눈의 왼쪽 위, dx · dy는 보는 쪽 */
  const open = (x, y, [dx, dy] = [0, 0]) =>
    group('eyes', art(x + dx, y + dy, O, WHITE) + art(x + 10 + dx, y + dy, D, WHITE)) +
    group('dot', box(x + 6 + dx, y + 4 + dy, 2, 2, WHITE));
  const shut = (x, y) => box(x, y + 2, 4, 1, WHITE) + box(x + 10, y + 2, 4, 1, WHITE);
  const mouth = (x, y) => box(x + 6, y + 4, 2, 2, WHITE);

  const feet = box(9, 22, 4, 2, SHADE) + box(19, 22, 4, 2, SHADE);
  const raised = {
    left: box(4, 12, 2, 2, BODY) + box(3, 8, 2, 5, BODY),
    right: box(26, 12, 2, 2, BODY) + box(27, 8, 2, 5, BODY),
  };

  // 표시는 말풍선이 닿지 않게 머리 위 다섯 줄 안에 둔다
  const sign = {
    wait: group('sign', art(14, 2, ['###.', '..##', '.##.', '....', '.##.'], ASK)),
    done: group('sign', art(14, 2, ['....#', '#..##', '##.#.', '.##..'], OK)),
    fail: group(
      'sign',
      art(15, 5, ['##', '##', '##', '..', '##'], BAD) + art(24, 7, ['.#.', '###', '###'], SWEAT),
    ),
  };

  const keyboard = () => {
    let keys = '';
    for (let x = 7; x < 25; x += 2) keys += box(x, 21, 1, 1, KEY);
    return (
      box(6, 20, 20, 3, KEYS) +
      keys +
      group('tap', box(9, 19, 2, 2, SHADE)) +
      group('tap late', box(21, 19, 2, 2, SHADE))
    );
  };

  /** 상태마다의 온몸 (32×32칸). toRight = 손을 뻗을 곳이 오른쪽에 있는지 */
  function stand(mood, toRight) {
    const plain = lump(6, 8, 20, 14) + feet;
    switch (mood) {
      case 'idle':
        return (
          lump(5, 12, 22, 12) +
          shut(9, 14) +
          mouth(9, 14) +
          art(26, 6, ['####', '..#.', '.#..', '####'], SLEEP) +
          art(31, 3, ['###', '.#.', '###'], SLEEP)
        );
      // 빠른 입력의 입력 칸을 본다
      case 'bar':
        return plain + open(9, 11, [1, 0]);
      case 'work':
        return lump(6, 6, 20, 14) + open(9, 9, DOWN) + keyboard();
      case 'hand':
        return box(toRight ? 26 : 2, 15, 4, 2, BODY) + plain + open(9, 11, [toRight ? 1 : -1, 0]);
      case 'wait':
        return raised.left + plain + open(9, 11, UP) + sign.wait;
      case 'done':
        return (
          group(
            'jump',
            raised.left +
              raised.right +
              plain +
              art(9, 12, SMILE, WHITE) +
              art(19, 12, SMILE, WHITE) +
              box(14, 15, 4, 1, WHITE) +
              box(15, 16, 2, 1, WHITE),
          ) + sign.done
        );
      case 'fail':
        return (
          lump(5, 11, 22, 12) +
          box(8, 23, 4, 1, SHADE) +
          box(20, 23, 4, 1, SHADE) +
          open(9, 13, DOWN) +
          sign.fail
        );
      default:
        return plain + shut(9, 11) + box(14, 15, 4, 1, WHITE);
    }
  }

  /** 앱 창의 작은 얼굴: 발 없이 몸만. scale = 한 칸의 화면점 */
  function face(scale) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(20 * scale));
    svg.setAttribute('height', String(14 * scale));
    svg.setAttribute('viewBox', '0 0 20 14');
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = lump(0, 0, 20, 14) + open(3, 4);
    return svg;
  }

  return { stand, face };
})();
