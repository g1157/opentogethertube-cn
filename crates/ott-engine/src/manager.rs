//! Canonical lowercase room registry managing independent per-room Tokio Actors.

use std::sync::Arc;

use dashmap::DashMap;
use ott_protocol::RoomFullState;
use tokio_util::sync::CancellationToken;

use crate::room_actor::{RoomHandle, RoomPersistenceSink};

struct ManagedRoom {
    handle: RoomHandle,
    join: tokio::task::JoinHandle<()>,
}

pub struct RoomEngineManager {
    rooms: DashMap<String, ManagedRoom>,
    sink: Arc<dyn RoomPersistenceSink>,
    shutdown_token: CancellationToken,
}

impl RoomEngineManager {
    pub fn new(sink: Arc<dyn RoomPersistenceSink>) -> Self {
        Self {
            rooms: DashMap::new(),
            sink,
            shutdown_token: CancellationToken::new(),
        }
    }

    pub fn load_or_get(&self, name: &str, is_temporary: bool) -> RoomHandle {
        let key = name.to_ascii_lowercase();
        self.rooms
            .entry(key)
            .or_insert_with(|| {
                let (handle, join) = RoomHandle::spawn(
                    RoomFullState::new(name, is_temporary),
                    self.sink.clone(),
                    self.shutdown_token.child_token(),
                );
                ManagedRoom { handle, join }
            })
            .value()
            .handle
            .clone()
    }

    pub fn get(&self, name: &str) -> Option<RoomHandle> {
        self.rooms
            .get(&name.to_ascii_lowercase())
            .map(|e| e.value().handle.clone())
    }

    pub fn active_room_count(&self) -> usize {
        self.rooms.len()
    }

    pub async fn shutdown(&self) {
        self.shutdown_token.cancel();
        let keys: Vec<String> = self.rooms.iter().map(|e| e.key().clone()).collect();
        let mut joins = Vec::with_capacity(keys.len());
        for key in keys {
            if let Some((_, managed)) = self.rooms.remove(&key) {
                managed.handle.shutdown().await;
                joins.push(managed.join);
            }
        }
        for join in joins {
            let _ = join.await;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use ott_protocol::{QueueItem, Role, RoomPersistableSettings, RoomStorableSnapshot};

    use super::*;

    struct CountingSink {
        redis_writes: AtomicUsize,
        settings_writes: AtomicUsize,
        prev_queue_writes: AtomicUsize,
    }

    impl RoomPersistenceSink for CountingSink {
        fn save_redis_snapshot(
            &self,
            _snapshot: RoomStorableSnapshot,
        ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send>>
        {
            self.redis_writes.fetch_add(1, Ordering::Relaxed);
            Box::pin(async { Ok(()) })
        }

        fn save_permanent_settings(
            &self,
            _room_name: String,
            _settings: RoomPersistableSettings,
        ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send>>
        {
            self.settings_writes.fetch_add(1, Ordering::Relaxed);
            Box::pin(async { Ok(()) })
        }

        fn save_permanent_prev_queue(
            &self,
            _room_name: String,
            _prev_queue: Vec<QueueItem>,
        ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send>>
        {
            self.prev_queue_writes.fetch_add(1, Ordering::Relaxed);
            Box::pin(async { Ok(()) })
        }
    }

    #[tokio::test]
    async fn coalesces_burst_updates_and_fans_out_zero_copy_to_100_subscribers() {
        let sink = Arc::new(CountingSink {
            redis_writes: AtomicUsize::new(0),
            settings_writes: AtomicUsize::new(0),
            prev_queue_writes: AtomicUsize::new(0),
        });
        let manager = RoomEngineManager::new(sink.clone());
        let room = manager.load_or_get("Cinema", false);

        let mut receivers = Vec::new();
        for i in 0..100 {
            let mut rx = room.subscribe(i).await.unwrap();
            let initial = rx.recv().await.unwrap();
            assert!(initial.contains("\"action\":\"sync\""));
            receivers.push(rx);
        }

        // Guest cannot change room title, RegisteredUser can.
        assert!(room
            .set_title(Role::UnregisteredUser, "hacked".into())
            .await
            .is_err());
        room.set_title(Role::RegisteredUser, "Friday Night".into())
            .await
            .unwrap();
        room.set_playing(Role::UnregisteredUser, true)
            .await
            .unwrap();
        room.seek(Role::UnregisteredUser, 120.0).await.unwrap();
        room.flush_now().await;

        // Every subscriber receives the exact same Arc<str> pointer (zero-copy fan-out).
        let first_payload = receivers[0].recv().await.unwrap();
        assert!(first_payload.contains("\"title\":\"Friday Night\""));
        assert!(first_payload.contains("\"isPlaying\":true"));
        assert!(first_payload.contains("\"seekId\":1"));

        for rx in receivers.iter_mut().skip(1) {
            let payload = rx.recv().await.unwrap();
            assert!(Arc::ptr_eq(&first_payload, &payload));
        }

        // Pause/seek/title must NOT rewrite prevQueue to Postgres.
        assert_eq!(sink.redis_writes.load(Ordering::Relaxed), 1);
        assert_eq!(sink.settings_writes.load(Ordering::Relaxed), 1);
        assert_eq!(sink.prev_queue_writes.load(Ordering::Relaxed), 0);

        manager.shutdown().await;
    }
}
