import type { Heard, Problem } from './problem';
import type { Step, StepTape } from './step-tape';

const MAX = 20;
/** 문제가 난 뒤 화면이 바뀔 시간 */
const SHOW_MS = 350;

const same = (a: readonly Step[], b: readonly Step[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

// 찾은 문제들 (docs/허브.md 5d-10장). 같은 것은 하나로 세고, 다시 눌러 본 결과로 고쳤는지 정한다
export class ProblemList {
  private list: Problem[] = [];
  private next = 1;
  /** 차례대로 들은 이름들. 어느 때부터 났는지 볼 때 */
  private heard: string[] = [];
  private finding = new Set<Promise<void>>();

  constructor(
    private readonly photo: () => Promise<string | null>,
    private readonly changed: () => void,
  ) {}

  get all(): readonly Problem[] {
    return this.list;
  }

  get(id: number): Problem | null {
    return this.list.find((p) => p.id === id) ?? null;
  }

  take(one: Heard, tape: StepTape): void {
    this.heard.push(one.key);
    const known = this.list.find((p) => p.key === one.key);
    if (known) {
      known.count += 1;
      if (known.state === 'fixed') {
        known.state = 'again';
        known.told = false;
      }
      this.look(known, one);
      this.changed();
      return;
    }
    const problem: Problem = {
      id: this.next++,
      kind: one.kind,
      text: one.text,
      key: one.key,
      path: tape.path,
      steps: one.build ? [] : [...tape.list],
      long: !one.build && tape.long,
      at: new Date().toISOString(),
      places: [],
      count: 1,
      state: 'found',
      why: null,
      before: null,
      after: null,
      stuck: null,
      told: false,
    };
    this.list.push(problem);
    if (this.list.length > MAX)
      this.list.splice(
        Math.max(
          0,
          this.list.findIndex((p) => p.state === 'fixed'),
        ),
        1,
      );
    this.look(problem, one);
    this.shoot(problem);
    this.changed();
  }

  /** 여기부터 난 것 */
  mark(): number {
    return this.heard.length;
  }

  /** 그 페이지를 다시 열었다: 열기만 해도 나던 것이 나지 않으면 고친 것이다 */
  async opened(path: string, from: number): Promise<void> {
    const open = this.list.filter(
      (p) => p.path === path && p.steps.length === 0 && !p.long && p.state !== 'fixed',
    );
    for (const p of open) if (!this.since(p, from)) await this.fix(p);
  }

  /** 같은 순서로 다시 눌러 봤다 */
  async settle(problem: Problem, from: number): Promise<void> {
    problem.stuck = null;
    const done = this.list.filter(
      (p) => p === problem || (p.path === problem.path && same(p.steps, problem.steps)),
    );
    for (const p of done)
      if (this.since(p, from)) p.state = 'again';
      else if (p.state !== 'fixed') await this.fix(p);
    this.changed();
  }

  unsure(problem: Problem, why: string): void {
    problem.state = 'unsure';
    problem.stuck = why;
    this.changed();
  }

  drop(id: number): void {
    this.list = this.list.filter((p) => p.id !== id);
    this.changed();
  }

  /** 아직 알리지 않은 것. 자리를 다 찾은 뒤에 준다 */
  async fresh(): Promise<readonly Problem[]> {
    await Promise.all(this.finding);
    const out = this.list.filter((p) => !p.told && p.state !== 'fixed');
    for (const p of out) p.told = true;
    return out;
  }

  async settled(): Promise<void> {
    await Promise.all(this.finding);
  }

  private since(p: Problem, from: number): boolean {
    return this.heard.slice(from).includes(p.key);
  }

  private async fix(p: Problem): Promise<void> {
    p.state = 'fixed';
    p.stuck = null;
    p.after = await this.photo();
    this.changed();
  }

  /** 어느 줄인지 찾는다. 코드가 바뀌면 줄도 달라져 날 때마다 다시 */
  private look(problem: Problem, one: Heard): void {
    const job = one.places().then(
      (places) => {
        if (places.length > 0) problem.places = places;
        this.changed();
      },
      () => {},
    );
    this.finding.add(job);
    void job.finally(() => this.finding.delete(job));
  }

  private shoot(problem: Problem): void {
    setTimeout(() => {
      if (problem.state === 'found' && !problem.before)
        void this.photo().then((photo) => {
          problem.before = photo;
          this.changed();
        });
    }, SHOW_MS).unref?.();
  }
}
