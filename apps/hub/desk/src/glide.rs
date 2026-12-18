// 보이는 손 (H4e, docs/허브.md 8k장): 커서를 한 번에 옮기지 않고 사람 손처럼 미끄러뜨린다.
// 길은 여기서 셈하고(OS와 상관없어 Linux에서도 시험), 점 하나씩 옮기는 것은 OS마다 (win/input.rs · mac/input.rs)

/** 점 하나를 옮기는 사이 (ms) */
pub const TICK_MS: u64 = 12;
/** 미끄러지는 시간의 한도 (ms). core가 보낸 값을 이 안으로 */
pub const MS_MAX: i64 = 1500;

/** from에서 to까지 ms 동안 지나는 점들 (처음과 끝은 천천히, 끝점은 늘 to) */
pub fn path(from: (f64, f64), to: (f64, f64), ms: i64) -> Vec<(f64, f64)> {
    let steps = (ms.clamp(0, MS_MAX) as u64 / TICK_MS).max(1) as usize;
    (1..=steps)
        .map(|i| {
            let t = i as f64 / steps as f64;
            // 부드럽게 출발하고 멈추기 (ease-in-out cubic)
            let e = if t < 0.5 {
                4.0 * t * t * t
            } else {
                1.0 - (-2.0 * t + 2.0).powi(3) / 2.0
            };
            (from.0 + (to.0 - from.0) * e, from.1 + (to.1 - from.1) * e)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_ends_at_target_and_moves_slowly_at_edges() {
        let p = path((0.0, 0.0), (100.0, 50.0), 480);
        assert_eq!(p.len(), 40);
        assert_eq!(*p.last().unwrap(), (100.0, 50.0));
        let first = p[0].0;
        let middle = p[20].0 - p[19].0;
        assert!(first < middle, "처음은 천천히");
        assert_eq!(path((5.0, 5.0), (9.0, 9.0), 0), vec![(9.0, 9.0)]);
        assert_eq!(
            path((0.0, 0.0), (1.0, 1.0), 99_999).len(),
            (MS_MAX as u64 / TICK_MS) as usize
        );
    }
}
