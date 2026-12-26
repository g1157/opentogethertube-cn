//! Per-Room Actor synchronization engine with zero-copy `Arc<str>` fan-out, GCRA token buckets,
//! and cancellable persistence checkpoints.

pub mod manager;
pub mod rate_limit;
pub mod room_actor;

pub use manager::RoomEngineManager;
pub use rate_limit::TokenBucket;
pub use room_actor::{RoomCommand, RoomHandle, RoomPersistenceSink, SubscriberId};
