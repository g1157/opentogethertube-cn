//! Allocation-free per-connection token bucket matching OpenTogetherTube WS limits
//! (40 burst / 10/s general; 5 burst / 0.5/s chat).

use std::time::Instant;

#[derive(Debug, Clone)]
pub struct TokenBucket {
    capacity: f64,
    refill_per_sec: f64,
    tokens: f64,
    last_refill: Instant,
}

impl TokenBucket {
    pub fn new(capacity: f64, refill_per_sec: f64) -> Self {
        Self {
            capacity,
            refill_per_sec,
            tokens: capacity,
            last_refill: Instant::now(),
        }
    }

    pub fn general_ws() -> Self {
        Self::new(40.0, 10.0)
    }

    pub fn chat_ws() -> Self {
        Self::new(5.0, 0.5)
    }

    pub fn try_consume(&mut self, cost: f64) -> bool {
        if !cost.is_finite() || cost < 0.0 {
            return false;
        }
        let now = Instant::now();
        let elapsed = now.duration_since(self.last_refill).as_secs_f64();
        self.tokens = (self.tokens + elapsed * self.refill_per_sec).min(self.capacity);
        self.last_refill = now;
        if self.tokens >= cost {
            self.tokens -= cost;
            true
        } else {
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_negative_and_non_finite_costs() {
        let mut bucket = TokenBucket::chat_ws();
        assert!(!bucket.try_consume(-5.0));
        assert!(!bucket.try_consume(f64::NAN));
        assert!(!bucket.try_consume(f64::INFINITY));
        assert!(bucket.try_consume(5.0));
        assert!(!bucket.try_consume(1.0));
    }
}
