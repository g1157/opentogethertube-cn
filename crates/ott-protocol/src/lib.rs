//! Single-source-of-truth domain protocol, 30-bit permission model, authoritative playback clock,
//! and compile-time separated room state projections for OpenTogetherTube.

pub mod permissions;
pub mod projection;
pub mod timestamp;

pub use permissions::{Grants, Permission, Role};
pub use projection::{
    DirtyFlags, QueueItem, RoomFullState, RoomPersistableSettings, RoomStorableSnapshot,
    RoomSyncableDelta, Visibility,
};
pub use timestamp::calculate_current_position;
