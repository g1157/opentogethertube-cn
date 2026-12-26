//! Authoritative playback timestamp extrapolation matching `common/timestamp.ts`.

/// Calculates the current media playback position in seconds from an authoritative anchor.
///
/// Mirrors `common/timestamp.ts:calculateCurrentPosition`:
/// - When paused (`!is_playing`), position stays frozen at `offset_seconds`.
/// - When playing, advances linearly by `(now_ms - start_ms) / 1000.0 * speed` clamped >= 0.
pub fn calculate_current_position(
    start_ms: Option<i64>,
    now_ms: i64,
    offset_seconds: f64,
    speed: f64,
    is_playing: bool,
) -> f64 {
    let base = if offset_seconds.is_finite() && offset_seconds > 0.0 {
        offset_seconds
    } else {
        0.0
    };
    if !is_playing {
        return base;
    }
    let Some(anchor) = start_ms else {
        return base;
    };
    let effective_speed = if speed.is_finite() && speed > 0.0 {
        speed
    } else {
        1.0
    };
    let elapsed_secs = ((now_ms - anchor) as f64 / 1000.0).max(0.0);
    (base + elapsed_secs * effective_speed).max(0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extrapolates_when_playing_and_freezes_when_paused() {
        assert_eq!(
            calculate_current_position(Some(1_000), 6_000, 10.0, 1.5, true),
            17.5
        );
        assert_eq!(
            calculate_current_position(Some(1_000), 6_000, 10.0, 1.5, false),
            10.0
        );
        // Never goes backward on slight clock skew.
        assert_eq!(
            calculate_current_position(Some(10_000), 9_000, 5.0, 1.0, true),
            5.0
        );
    }
}
