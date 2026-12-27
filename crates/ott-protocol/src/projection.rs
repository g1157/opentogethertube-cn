//! Compile-time separated projections of room state matching `server/room-projection.ts`.
//!
//! By representing `RoomSyncableDelta`, `RoomStorableSnapshot`, and `RoomPersistableSettings` as
//! distinct Rust structs, secret fields (`password_hash`, `claim_secret_hash`, `user_roles`) can
//! never leak into client broadcasts or Redis snapshots at compile time.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::permissions::{Grants, Role};
use crate::timestamp::calculate_current_position;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Visibility {
    Public,
    Unlisted,
    Private,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueItem {
    pub service: String,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub length: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
}

/// Separate dirty masks eliminate write amplification: e.g., `pause`/`seek` only sets
/// `syncable | storable` and never triggers a Postgres `prev_queue` rewrite!
#[derive(Debug, Clone, Default)]
pub struct DirtyFlags {
    pub syncable_fields: BTreeSet<&'static str>,
    pub storable: bool,
    pub persistent_settings: bool,
    pub persistent_prev_queue: bool,
}

impl DirtyFlags {
    pub fn mark_playback_changed(&mut self, fields: &[&'static str]) {
        for &f in fields {
            self.syncable_fields.insert(f);
        }
        self.storable = true;
    }

    pub fn mark_setting_changed(&mut self, field: &'static str) {
        self.syncable_fields.insert(field);
        self.storable = true;
        self.persistent_settings = true;
    }

    pub fn mark_queue_changed(&mut self, update_prev_queue: bool) {
        self.syncable_fields.insert("queue");
        self.storable = true;
        if update_prev_queue {
            self.syncable_fields.insert("prevQueue");
            self.persistent_prev_queue = true;
        }
    }

    pub fn has_syncable(&self) -> bool {
        !self.syncable_fields.is_empty()
    }
}

/// Authoritative in-memory state owned exclusively by a Room Actor.
#[derive(Debug, Clone)]
pub struct RoomFullState {
    pub name: String,
    pub title: String,
    pub description: String,
    pub is_temporary: bool,
    pub visibility: Visibility,
    pub queue_mode: String,
    pub current_source: Option<QueueItem>,
    pub queue: Vec<QueueItem>,
    pub prev_queue: Vec<QueueItem>,
    pub is_playing: bool,
    pub playback_start_ms: Option<i64>,
    pub playback_position: f64,
    pub seek_id: u64,
    pub playback_speed: f64,
    pub grants: Grants,
    pub owner_id: Option<i64>,
    /// Secret: never projected into `RoomSyncableDelta` or `RoomStorableSnapshot`.
    pub password_hash: Option<String>,
    /// Secret: never projected into `RoomSyncableDelta` or `RoomStorableSnapshot`.
    pub claim_secret_hash: Option<String>,
    pub user_roles: BTreeMap<Role, BTreeSet<i64>>,
    pub buffer_gate_mode: String,
    pub enable_vote_skip: bool,
    pub dirty: DirtyFlags,
}

impl RoomFullState {
    pub fn new(name: impl Into<String>, is_temporary: bool) -> Self {
        Self {
            name: name.into(),
            title: String::new(),
            description: String::new(),
            is_temporary,
            visibility: Visibility::Public,
            queue_mode: "manual".to_owned(),
            current_source: None,
            queue: Vec::new(),
            prev_queue: Vec::new(),
            is_playing: false,
            playback_start_ms: None,
            playback_position: 0.0,
            seek_id: 0,
            playback_speed: 1.0,
            grants: Grants::default(),
            owner_id: None,
            password_hash: None,
            claim_secret_hash: None,
            user_roles: BTreeMap::new(),
            buffer_gate_mode: "off".to_owned(),
            enable_vote_skip: false,
            dirty: DirtyFlags::default(),
        }
    }

    pub fn real_playback_position(&self, now_ms: i64) -> f64 {
        calculate_current_position(
            self.playback_start_ms,
            now_ms,
            self.playback_position,
            self.playback_speed,
            self.is_playing,
        )
    }

    pub fn set_playing(&mut self, playing: bool, now_ms: i64) {
        if self.is_playing == playing {
            return;
        }
        let pos = self.real_playback_position(now_ms);
        self.playback_position = pos;
        self.is_playing = playing;
        self.playback_start_ms = playing.then_some(now_ms);
        self.dirty
            .mark_playback_changed(&["isPlaying", "playbackPosition"]);
    }

    pub fn seek(&mut self, position: f64, now_ms: i64) {
        let clamped = if position.is_finite() && position >= 0.0 {
            position
        } else {
            0.0
        };
        self.playback_position = clamped;
        self.playback_start_ms = self.is_playing.then_some(now_ms);
        self.seek_id = self.seek_id.saturating_add(1);
        self.dirty
            .mark_playback_changed(&["playbackPosition", "seekId"]);
    }

    /// Builds a client-safe incremental sync payload for the current dirty fields.
    pub fn build_sync_delta(&self, now_ms: i64, full: bool) -> RoomSyncableDelta {
        let has = |k: &str| full || self.dirty.syncable_fields.contains(k);
        RoomSyncableDelta {
            action: "sync",
            server_time: now_ms,
            name: has("name").then(|| self.name.clone()),
            title: has("title").then(|| self.title.clone()),
            description: has("description").then(|| self.description.clone()),
            is_temporary: has("isTemporary").then_some(self.is_temporary),
            visibility: has("visibility").then_some(self.visibility),
            queue_mode: has("queueMode").then(|| self.queue_mode.clone()),
            current_source: has("currentSource").then(|| self.current_source.clone()),
            queue: has("queue").then(|| self.queue.clone()),
            is_playing: has("isPlaying").then_some(self.is_playing),
            playback_position: has("playbackPosition").then(|| self.real_playback_position(now_ms)),
            seek_id: has("seekId").then_some(self.seek_id),
            playback_speed: has("playbackSpeed").then_some(self.playback_speed),
            has_owner: has("hasOwner").then_some(self.owner_id.is_some()),
            has_password: has("hasPassword").then_some(self.password_hash.is_some()),
            buffer_gate_mode: has("bufferGateMode").then(|| self.buffer_gate_mode.clone()),
            enable_vote_skip: has("enableVoteSkip").then_some(self.enable_vote_skip),
        }
    }

    /// Builds a Redis-safe snapshot (structurally incapable of containing `password_hash`).
    /// Uses `real_playback_position(now_ms)` so active playback progress is preserved on restore.
    pub fn build_redis_snapshot(&self, now_ms: i64) -> RoomStorableSnapshot {
        RoomStorableSnapshot {
            name: self.name.clone(),
            title: self.title.clone(),
            description: self.description.clone(),
            is_temporary: self.is_temporary,
            visibility: self.visibility,
            queue_mode: self.queue_mode.clone(),
            current_source: self.current_source.clone(),
            queue: self.queue.clone(),
            prev_queue: self.prev_queue.clone(),
            is_playing: false, // Restored rooms always resume paused per architecture §5.5.
            playback_position: self.real_playback_position(now_ms),
            playback_speed: self.playback_speed,
            grants: self.grants.clone(),
            owner_id: self.owner_id,
            has_password: self.password_hash.is_some(),
            buffer_gate_mode: self.buffer_gate_mode.clone(),
            enable_vote_skip: self.enable_vote_skip,
        }
    }

    /// Builds the Postgres settings projection (decoupled from `prev_queue` writes).
    pub fn build_persistent_settings(&self) -> RoomPersistableSettings {
        RoomPersistableSettings {
            title: self.title.clone(),
            description: self.description.clone(),
            visibility: self.visibility,
            queue_mode: self.queue_mode.clone(),
            grants: self.grants.clone(),
            buffer_gate_mode: self.buffer_gate_mode.clone(),
            enable_vote_skip: self.enable_vote_skip,
        }
    }
}

/// Client broadcast delta — structurally excludes all secrets and internal tables.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomSyncableDelta {
    pub action: &'static str,
    pub server_time: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_temporary: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visibility: Option<Visibility>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue_mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_source: Option<Option<QueueItem>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue: Option<Vec<QueueItem>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_playing: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playback_position: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seek_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playback_speed: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub has_owner: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub has_password: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub buffer_gate_mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enable_vote_skip: Option<bool>,
}

/// Redis snapshot projection — structurally excludes `password_hash` and `claim_secret_hash`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomStorableSnapshot {
    pub name: String,
    pub title: String,
    pub description: String,
    pub is_temporary: bool,
    pub visibility: Visibility,
    pub queue_mode: String,
    pub current_source: Option<QueueItem>,
    pub queue: Vec<QueueItem>,
    pub prev_queue: Vec<QueueItem>,
    pub is_playing: bool,
    pub playback_position: f64,
    pub playback_speed: f64,
    pub grants: Grants,
    pub owner_id: Option<i64>,
    pub has_password: bool,
    pub buffer_gate_mode: String,
    pub enable_vote_skip: bool,
}

/// Postgres permanent-room settings projection — decoupled from `prevQueue` to stop write amplification.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomPersistableSettings {
    pub title: String,
    pub description: String,
    pub visibility: Visibility,
    pub queue_mode: String,
    pub grants: Grants,
    pub buffer_gate_mode: String,
    pub enable_vote_skip: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pause_and_seek_do_not_dirty_prev_queue_and_never_leak_secrets() {
        let mut room = RoomFullState::new("cinema", false);
        room.password_hash = Some("$argon2id$secret-hash".to_owned());
        room.claim_secret_hash = Some("claim-secret".to_owned());
        room.set_playing(true, 1_000);
        room.seek(42.5, 2_000);

        assert!(room.dirty.storable);
        assert!(!room.dirty.persistent_settings);
        assert!(!room.dirty.persistent_prev_queue);

        let sync_json = serde_json::to_string(&room.build_sync_delta(2_000, true)).unwrap();
        assert!(!sync_json.contains("secret-hash"));
        assert!(!sync_json.contains("claim-secret"));
        assert!(sync_json.contains("\"hasPassword\":true"));

        let redis_snapshot = room.build_redis_snapshot(12_000);
        assert!((redis_snapshot.playback_position - 52.5).abs() < 1e-6);
        let redis_json = serde_json::to_string(&redis_snapshot).unwrap();
        assert!(!redis_json.contains("secret-hash"));
        assert!(!redis_json.contains("claim-secret"));
        assert!(redis_json.contains("\"isPlaying\":false"));
    }
}
