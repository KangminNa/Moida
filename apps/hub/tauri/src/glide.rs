// 따라다니는 O.D의 자리 셈 (V2, docs/허브.md 5p장). 창 · OS를 모르는 셈만 둔다 (시험은 아래).
// 자리는 모두 O.D의 가운데이고, 단위는 화면의 것 그대로다: Windows · Linux는 물리 px, macOS는 포인트.
// u는 논리 1이 그 단위로 얼마인가 (Windows 150%면 1.5, macOS는 늘 1)

/** O.D의 반지름 (논리) */
pub const HALF: f64 = 34.0;
/** 화면 가장자리에서 띄우는 만큼 (논리). 떠 있는 움직임(6)과 그림자가 잘리지 않게 */
const EDGE: f64 = 18.0;
/** 누를 곳에서 떨어지는 만큼 (논리) */
const GAP: f64 = 30.0;
/** 말풍선이 차지하는 높이 (논리): 위에 이만큼 없으면 아래로 연다 */
const SAY_H: f64 = 150.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    pub fn has(&self, (x, y): (f64, f64)) -> bool {
        x >= self.x && x < self.x + self.w && y >= self.y && y < self.y + self.h
    }

    /** 겹치는 넓이 */
    fn shared(&self, o: &Rect) -> f64 {
        let w = (self.x + self.w).min(o.x + o.w) - self.x.max(o.x);
        let h = (self.y + self.h).min(o.y + o.h) - self.y.max(o.y);
        w.max(0.0) * h.max(0.0)
    }

    fn center(&self) -> (f64, f64) {
        (self.x + self.w / 2.0, self.y + self.h / 2.0)
    }
}

/** 모니터 하나 */
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    /** 화면 전체 */
    pub full: Rect,
    /** 작업 표시줄 · 독 · 메뉴 막대를 뺀 자리 */
    pub work: Rect,
    pub u: f64,
}

impl Area {
    /** O.D의 가운데가 있을 수 있는 자리 */
    fn room(&self) -> Rect {
        let pad = (HALF + EDGE) * self.u;
        Rect {
            x: self.work.x + pad,
            y: self.work.y + pad,
            w: (self.work.w - pad * 2.0).max(1.0),
            h: (self.work.h - pad * 2.0).max(1.0),
        }
    }

    pub fn keep(&self, (x, y): (f64, f64)) -> (f64, f64) {
        let r = self.room();
        (x.clamp(r.x, r.x + r.w), y.clamp(r.y, r.y + r.h))
    }

    /** 기억한 자리(0~1)를 이 모니터의 자리로. 모니터마다 크기가 달라 비율로 둔다 */
    pub fn rest(&self, home: (f64, f64)) -> (f64, f64) {
        let r = self.room();
        (r.x + r.w * home.0, r.y + r.h * home.1)
    }

    /** 빠른 입력이 뜰 때 O.D 창의 가운데: 화면 가운데의 위쪽 (아래로 최근 목록이 열린다) */
    pub fn front(&self) -> (f64, f64) {
        let w = self.work;
        (w.x + w.w / 2.0, w.y + w.h * 0.28)
    }

    /** 놓은 자리를 비율로 */
    pub fn home(&self, at: (f64, f64)) -> (f64, f64) {
        let (x, y) = self.keep(at);
        let r = self.room();
        ((x - r.x) / r.w, (y - r.y) / r.h)
    }

    /** 일하는 창(Moda 자리)의 오른쪽 아래 안쪽: 사람이 쓰는 화면을 가리지 않는다 */
    pub fn inside(&self, b: Rect) -> (f64, f64) {
        let pad = (HALF + EDGE) * self.u;
        self.keep((b.x + b.w - pad, b.y + b.h - pad))
    }

    /** 누를 곳의 옆. 겹치지 않는 자리를 오른쪽 · 왼쪽 · 아래 · 위 차례로 고르고, 없으면(화면만 한 요소) 쉬는 자리 */
    pub fn beside(&self, b: Rect, home: (f64, f64)) -> (f64, f64) {
        let off = (HALF + GAP) * self.u;
        let (cx, cy) = b.center();
        let spots = [
            (b.x + b.w + off, cy),
            (b.x - off, cy),
            (cx, b.y + b.h + off),
            (cx, b.y - off),
        ];
        let near = HALF * self.u;
        let grown = Rect {
            x: b.x - near,
            y: b.y - near,
            w: b.w + near * 2.0,
            h: b.h + near * 2.0,
        };
        spots
            .into_iter()
            .map(|p| self.keep(p))
            .find(|p| !grown.has(*p))
            .unwrap_or_else(|| self.rest(home))
    }
}

/** 점이 있는 모니터 (전체 화면으로 본다) */
pub fn area_of(areas: &[Area], at: (f64, f64)) -> Option<usize> {
    areas.iter().position(|a| a.full.has(at))
}

/** 창이 가장 많이 걸친 모니터. 어느 모니터에도 없으면(최소화 등) None */
pub fn area_under(areas: &[Area], win: Rect) -> Option<usize> {
    (0..areas.len())
        .map(|i| (i, areas[i].full.shared(&win)))
        .filter(|(_, n)| *n > 0.0)
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(i, _)| i)
}

/** 말풍선을 여는 쪽: (왼쪽으로, 위로). 누르는 중이면 누를 곳의 반대쪽으로 연다 */
pub fn open_side(at: (f64, f64), area: &Area, target: Option<Rect>) -> (bool, bool) {
    let left = match target {
        Some(b) if at.0 >= b.x + b.w => false,
        Some(b) if at.0 <= b.x => true,
        _ => at.0 > area.work.x + area.work.w / 2.0,
    };
    // 말풍선이 화면 밖으로 나가면 안쪽으로
    let wide = 260.0 * area.u;
    let left = if left {
        at.0 - wide >= area.work.x
    } else {
        at.0 + wide > area.work.x + area.work.w
    };
    let up = at.1 - (HALF + SAY_H) * area.u >= area.work.y;
    let up = match target {
        Some(b) if at.1 < b.y => up,
        Some(_) => up && at.1 + (HALF + SAY_H) * area.u > area.work.y + area.work.h,
        None => up,
    };
    (left, up)
}

/** 대화창의 높이 (논리): 넓은 쪽에 이 사이로 */
const CHAT_H: (f64, f64) = (180.0, 420.0);
/** O.D와 대화창 사이 + 화면 가장자리 (논리) */
const CHAT_GAP: f64 = 24.0;

/** 대화창(5p-2)을 여는 쪽과 높이: (왼쪽으로, 위로, 논리 높이). 위아래 가운데 넓은 쪽으로 연다 */
pub fn chat_side(at: (f64, f64), area: &Area) -> (bool, bool, i32) {
    let w = area.work;
    let half = HALF * area.u;
    let above = at.1 - half - w.y;
    let below = w.y + w.h - at.1 - half;
    let tall = (above.max(below) / area.u - CHAT_GAP).clamp(CHAT_H.0, CHAT_H.1);
    (at.0 > w.x + w.w / 2.0, above >= below, tall as i32)
}

/** 용수철로 따라가는 자리. 셈은 사용자가 고른 "둥실둥실"의 값이다 (위아래로 떠 있는 움직임은 화면이 그린다) */
#[derive(Clone, Copy, Debug, Default)]
pub struct Glide {
    pub x: f64,
    pub y: f64,
    vx: f64,
    vy: f64,
}

const PULL: f64 = 0.028;
const DAMP: f64 = 0.86;
/** 사람이 끌 때는 손에 붙어 온다 */
const HELD_PULL: f64 = 0.16;
const HELD_DAMP: f64 = 0.68;

impl Glide {
    pub fn at(&self) -> (f64, f64) {
        (self.x, self.y)
    }

    pub fn jump(&mut self, (x, y): (f64, f64)) {
        *self = Self {
            x,
            y,
            vx: 0.0,
            vy: 0.0,
        };
    }

    /** 16ms 한 걸음 */
    pub fn step(&mut self, goal: (f64, f64), held: bool) {
        let (pull, damp) = if held {
            (HELD_PULL, HELD_DAMP)
        } else {
            (PULL, DAMP)
        };
        self.vx = (self.vx + (goal.0 - self.x) * pull) * damp;
        self.vy = (self.vy + (goal.1 - self.y) * pull) * damp;
        self.x += self.vx;
        self.y += self.vy;
    }

    /** 다 왔나 (1px 안이고 멈췄다) */
    pub fn settled(&self, goal: (f64, f64)) -> bool {
        (goal.0 - self.x).abs() < 1.0
            && (goal.1 - self.y).abs() < 1.0
            && self.vx.abs() < 0.2
            && self.vy.abs() < 0.2
    }

    /** 날아가는 쪽으로 기우는 각도 */
    pub fn lean(&self, u: f64) -> i32 {
        (self.vx / u * 1.6).clamp(-22.0, 22.0).round() as i32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area(x: f64, u: f64) -> Area {
        let full = Rect {
            x,
            y: 0.0,
            w: 1920.0,
            h: 1080.0,
        };
        Area {
            full,
            work: Rect { h: 1040.0, ..full },
            u,
        }
    }
    const HOME: (f64, f64) = (1.0, 1.0);

    #[test]
    fn rests_at_the_corner_and_remembers_the_drop() {
        let a = area(0.0, 1.0);
        assert_eq!(a.rest(HOME), (1868.0, 988.0));
        let home = a.home((500.0, 400.0));
        let back = a.rest(home);
        assert!((back.0 - 500.0).abs() < 0.01 && (back.1 - 400.0).abs() < 0.01);
        // 화면 밖에 놓아도 안으로
        assert_eq!(a.home((9999.0, -50.0)), (1.0, 0.0));
        // 배율이 다른 옆 모니터에서도 안에 든다
        let b = area(1920.0, 2.0);
        assert!(b.work.has(b.rest(HOME)) && b.rest(HOME).0 > 1920.0);
    }

    #[test]
    fn puts_the_quick_bar_in_the_upper_middle() {
        assert_eq!(area(0.0, 1.0).front(), (960.0, 1040.0 * 0.28));
        assert_eq!(area(1920.0, 2.0).front(), (2880.0, 1040.0 * 0.28));
    }

    #[test]
    fn stands_beside_the_target_without_covering_it() {
        let a = area(0.0, 1.0);
        for (x, y) in [
            (100.0, 100.0),
            (1800.0, 500.0),
            (1850.0, 1000.0),
            (0.0, 0.0),
        ] {
            let b = Rect {
                x,
                y,
                w: 60.0,
                h: 30.0,
            };
            let p = a.beside(b, HOME);
            assert!(a.work.has(p));
            let apart = (p.0 - b.x - b.w).max(b.x - p.0) >= HALF
                || (p.1 - b.y - b.h).max(b.y - p.1) >= HALF;
            assert!(apart, "{p:?} {b:?}");
        }
        // 화면만 한 요소면 쉬는 자리에
        assert_eq!(a.beside(a.full, HOME), a.rest(HOME));
    }

    #[test]
    fn waits_inside_the_seat() {
        let a = area(0.0, 1.0);
        let seat = Rect {
            x: 1280.0,
            y: 0.0,
            w: 640.0,
            h: 900.0,
        };
        let p = a.inside(seat);
        assert_eq!(p, (1868.0, 848.0));
        assert!(seat.has(p));
        // 화면 밖으로 걸친 창이어도 화면 안에
        assert!(a.work.has(a.inside(Rect { x: 1700.0, ..seat })));
    }

    #[test]
    fn opens_the_bubble_into_the_screen() {
        let a = area(0.0, 1.0);
        assert_eq!(open_side(a.rest(HOME), &a, None), (true, true));
        assert_eq!(open_side(a.rest((0.0, 0.0)), &a, None), (false, false));
        // 누를 곳의 오른쪽에 섰으면 오른쪽으로 연다
        let b = Rect {
            x: 300.0,
            y: 500.0,
            w: 80.0,
            h: 30.0,
        };
        assert!(!open_side(a.beside(b, HOME), &a, Some(b)).0);
    }

    #[test]
    fn opens_the_chat_where_it_fits() {
        let a = area(0.0, 1.0);
        assert_eq!(chat_side(a.rest(HOME), &a), (true, true, 420));
        assert_eq!(chat_side(a.rest((0.0, 0.0)), &a), (false, false, 420));
        // 낮은 화면(200%, 논리 520)의 가운데에서는 줄인다
        let (_, _, tall) = chat_side((960.0, 520.0), &area(0.0, 2.0));
        assert_eq!(tall, 202);
    }

    #[test]
    fn flies_and_settles() {
        let mut g = Glide::default();
        let goal = (900.0, 500.0);
        let mut steps = 0;
        while !g.settled(goal) && steps < 1000 {
            g.step(goal, false);
            steps += 1;
        }
        // 2.5초 안에 도착한다 (16ms 걸음)
        assert!(steps < 156, "{steps}");
        assert_eq!(g.lean(1.0), 0);
        g.step((5000.0, 500.0), false);
        g.step((5000.0, 500.0), false);
        assert_eq!(g.lean(1.0), 22);
    }

    #[test]
    fn finds_the_monitor() {
        let all = [area(0.0, 1.0), area(1920.0, 2.0)];
        assert_eq!(area_of(&all, (10.0, 10.0)), Some(0));
        assert_eq!(area_of(&all, (2000.0, 10.0)), Some(1));
        assert_eq!(area_of(&all, (-5.0, 10.0)), None);
    }

    #[test]
    fn finds_the_monitor_of_a_window() {
        // 주 모니터가 가운데, 하나는 왼쪽(음수 자리)
        let all = [area(0.0, 1.0), area(1920.0, 2.0), area(-1920.0, 1.0)];
        let win = |x: f64| Rect {
            x,
            y: 100.0,
            w: 800.0,
            h: 600.0,
        };
        assert_eq!(area_under(&all, win(100.0)), Some(0));
        assert_eq!(area_under(&all, win(2000.0)), Some(1));
        assert_eq!(area_under(&all, win(-1000.0)), Some(2));
        // 두 모니터에 걸치면 더 많이 걸친 쪽
        assert_eq!(area_under(&all, win(1300.0)), Some(0));
        assert_eq!(area_under(&all, win(1700.0)), Some(1));
        // Windows의 최소화한 창
        assert_eq!(area_under(&all, win(-32000.0)), None);
    }
}
