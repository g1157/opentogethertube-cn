//! Lock-free per-room Tokio Actor with 50ms dirty-delta coalescing, zero-copy `Arc<str>` fan-out,
//! bounded slow-consumer backpressure, and cancellable Redis/Postgres checkpoints.

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use ott_protocol::{
    Permission, QueueItem, Role, RoomFullState, RoomPersistableSettings, RoomStorableSnapshot,
};
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;
use tracing::{debug, warn};

pub type SubscriberId = u64;

const SYNC_DEBOUNCE: Duration = Duration::from_millis(50);
const REDIS_SNAPSHOT_DEBOUNCE: Duration = Duration::from_secs(5);
const PERSIST_RETRY_MAX_BACKOFF: Duration = Duration::from_secs(30);
const PERSIST_IO_TIMEOUT: Duration = Duration::from_secs(3);
const SUBSCRIBER_QUEUE_CAP: usize = 64;

/// Pluggable persistence backend (Redis + Postgres) with cancellation-safe async methods.
pub trait RoomPersistenceSink: Send + Sync + 'static {
    fn save_redis_snapshot(
        &self,
        snapshot: RoomStorableSnapshot,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send>>;

    fn save_permanent_settings(
        &self,
        room_name: String,
        settings: RoomPersistableSettings,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send>>;

    fn save_permanent_prev_queue(
        &self,
        room_name: String,
        prev_queue: Vec<QueueItem>,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send>>;
}

/// No-op persistence sink for temporary rooms and unit tests.
pub struct NoopPersistenceSink;

impl RoomPersistenceSink for NoopPersistenceSink {
    fn save_redis_snapshot(
        &self,
        _snapshot: RoomStorableSnapshot,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send>> {
        Box::pin(async { Ok(()) })
    }

    fn save_permanent_settings(
        &self,
        _room_name: String,
        _settings: RoomPersistableSettings,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send>> {
        Box::pin(async { Ok(()) })
    }

    fn save_permanent_prev_queue(
        &self,
        _room_name: String,
        _prev_queue: Vec<QueueItem>,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send>> {
        Box::pin(async { Ok(()) })
    }
}

pub enum RoomCommand {
    Subscribe {
        id: SubscriberId,
        reply: oneshot::Sender<mpsc::Receiver<Arc<str>>>,
    },
    Unsubscribe {
        id: SubscriberId,
    },
    SetPlaying {
        role: Role,
        playing: bool,
        reply: oneshot::Sender<Result<(), &'static str>>,
    },
    Seek {
        role: Role,
        position: f64,
        reply: oneshot::Sender<Result<(), &'static str>>,
    },
    SetTitle {
        role: Role,
        title: String,
        reply: oneshot::Sender<Result<(), &'static str>>,
    },
    FlushNow {
        reply: oneshot::Sender<()>,
    },
    Shutdown,
}

#[derive(Clone)]
pub struct RoomHandle {
    tx: mpsc::Sender<RoomCommand>,
}

impl RoomHandle {
    pub fn spawn(
        initial_state: RoomFullState,
        sink: Arc<dyn RoomPersistenceSink>,
        shutdown_token: CancellationToken,
    ) -> (Self, tokio::task::JoinHandle<()>) {
        let (tx, rx) = mpsc::channel(256);
        let actor = RoomActor {
            state: initial_state,
            rx,
            sink,
            subscribers: HashMap::new(),
            sync_deadline: None,
            redis_deadline: None,
            persist_failures: 0,
            shutdown_token,
        };
        let join = tokio::spawn(actor.run());
        (Self { tx }, join)
    }

    pub async fn subscribe(&self, id: SubscriberId) -> Option<mpsc::Receiver<Arc<str>>> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.tx
            .send(RoomCommand::Subscribe {
                id,
                reply: reply_tx,
            })
            .await
            .ok()?;
        reply_rx.await.ok()
    }

    pub async fn unsubscribe(&self, id: SubscriberId) {
        let _ = self.tx.send(RoomCommand::Unsubscribe { id }).await;
    }

    pub async fn set_playing(&self, role: Role, playing: bool) -> Result<(), &'static str> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.tx
            .send(RoomCommand::SetPlaying {
                role,
                playing,
                reply: reply_tx,
            })
            .await
            .map_err(|_| "room actor unavailable")?;
        reply_rx.await.map_err(|_| "room actor dropped")?
    }

    pub async fn seek(&self, role: Role, position: f64) -> Result<(), &'static str> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.tx
            .send(RoomCommand::Seek {
                role,
                position,
                reply: reply_tx,
            })
            .await
            .map_err(|_| "room actor unavailable")?;
        reply_rx.await.map_err(|_| "room actor dropped")?
    }

    pub async fn set_title(&self, role: Role, title: String) -> Result<(), &'static str> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.tx
            .send(RoomCommand::SetTitle {
                role,
                title,
                reply: reply_tx,
            })
            .await
            .map_err(|_| "room actor unavailable")?;
        reply_rx.await.map_err(|_| "room actor dropped")?
    }

    pub async fn flush_now(&self) {
        let (reply_tx, reply_rx) = oneshot::channel();
        if self
            .tx
            .send(RoomCommand::FlushNow { reply: reply_tx })
            .await
            .is_ok()
        {
            let _ = reply_rx.await;
        }
    }

    pub async fn shutdown(&self) {
        let _ = self.tx.send(RoomCommand::Shutdown).await;
    }
}

struct RoomActor {
    state: RoomFullState,
    rx: mpsc::Receiver<RoomCommand>,
    sink: Arc<dyn RoomPersistenceSink>,
    subscribers: HashMap<SubscriberId, mpsc::Sender<Arc<str>>>,
    sync_deadline: Option<tokio::time::Instant>,
    redis_deadline: Option<tokio::time::Instant>,
    persist_failures: u32,
    shutdown_token: CancellationToken,
}

impl RoomActor {
    async fn run(mut self) {
        loop {
            let sync_sleep = async {
                match self.sync_deadline {
                    Some(deadline) => tokio::time::sleep_until(deadline).await,
                    None => std::future::pending::<()>().await,
                }
            };
            let redis_sleep = async {
                match self.redis_deadline {
                    Some(deadline) => tokio::time::sleep_until(deadline).await,
                    None => std::future::pending::<()>().await,
                }
            };

            tokio::select! {
                _ = self.shutdown_token.cancelled() => {
                    self.flush_all().await;
                    break;
                }
                cmd = self.rx.recv() => {
                    match cmd {
                        Some(RoomCommand::Shutdown) | None => {
                            self.flush_all().await;
                            break;
                        }
                        Some(other) => self.handle_command(other).await,
                    }
                }
                _ = sync_sleep => {
                    self.sync_deadline = None;
                    self.broadcast_dirty();
                }
                _ = redis_sleep => {
                    self.redis_deadline = None;
                    self.flush_persistence().await;
                }
            }
        }
        debug!(room = %self.state.name, "room actor exited cleanly");
    }

    async fn handle_command(&mut self, cmd: RoomCommand) {
        let now = now_ms();
        match cmd {
            RoomCommand::Subscribe { id, reply } => {
                let (tx, rx) = mpsc::channel(SUBSCRIBER_QUEUE_CAP);
                // Immediately send full initial sync to the newly joined subscriber.
                let full_delta = self.state.build_sync_delta(now, true);
                if let Ok(json) = serde_json::to_string(&full_delta) {
                    let _ = tx.try_send(Arc::from(json));
                }
                self.subscribers.insert(id, tx);
                let _ = reply.send(rx);
            }
            RoomCommand::Unsubscribe { id } => {
                self.subscribers.remove(&id);
            }
            RoomCommand::SetPlaying {
                role,
                playing,
                reply,
            } => {
                if !self
                    .state
                    .grants
                    .role_has(role, Permission::PLAYBACK_PLAY_PAUSE)
                {
                    let _ = reply.send(Err("missing permission: playback.play-pause"));
                    return;
                }
                self.state.set_playing(playing, now);
                self.schedule_flushes();
                let _ = reply.send(Ok(()));
            }
            RoomCommand::Seek {
                role,
                position,
                reply,
            } => {
                if !self.state.grants.role_has(role, Permission::PLAYBACK_SEEK) {
                    let _ = reply.send(Err("missing permission: playback.seek"));
                    return;
                }
                self.state.seek(position, now);
                self.schedule_flushes();
                let _ = reply.send(Ok(()));
            }
            RoomCommand::SetTitle { role, title, reply } => {
                if !self
                    .state
                    .grants
                    .role_has(role, Permission::CONFIGURE_ROOM_TITLE)
                {
                    let _ = reply.send(Err("missing permission: configure-room.title"));
                    return;
                }
                self.state.title = title;
                self.state.dirty.mark_setting_changed("title");
                self.schedule_flushes();
                let _ = reply.send(Ok(()));
            }
            RoomCommand::FlushNow { reply } => {
                self.sync_deadline = None;
                self.redis_deadline = None;
                self.broadcast_dirty();
                self.flush_persistence().await;
                let _ = reply.send(());
            }
            RoomCommand::Shutdown => {}
        }
    }

    fn schedule_flushes(&mut self) {
        let now = tokio::time::Instant::now();
        if self.state.dirty.has_syncable() && self.sync_deadline.is_none() {
            self.sync_deadline = Some(now + SYNC_DEBOUNCE);
        }
        if (self.state.dirty.storable
            || self.state.dirty.persistent_settings
            || self.state.dirty.persistent_prev_queue)
            && self.redis_deadline.is_none()
        {
            self.redis_deadline = Some(now + REDIS_SNAPSHOT_DEBOUNCE);
        }
    }

    /// Serializes dirty delta ONCE and fans out an immutable `Arc<str>` to all room subscribers.
    fn broadcast_dirty(&mut self) {
        if !self.state.dirty.has_syncable() {
            return;
        }
        let delta = self.state.build_sync_delta(now_ms(), false);
        self.state.dirty.syncable_fields.clear();
        if self.subscribers.is_empty() {
            return;
        }
        let Ok(json) = serde_json::to_string(&delta) else {
            return;
        };
        let shared_payload: Arc<str> = Arc::from(json);
        let mut stale = Vec::new();
        for (&id, tx) in &self.subscribers {
            match tx.try_send(shared_payload.clone()) {
                Ok(()) => {}
                Err(mpsc::error::TrySendError::Closed(_)) => stale.push(id),
                Err(mpsc::error::TrySendError::Full(_)) => {
                    warn!(room = %self.state.name, subscriber_id = id, "evicting slow WS consumer");
                    stale.push(id);
                }
            }
        }
        for id in stale {
            self.subscribers.remove(&id);
        }
    }

    /// Runs cancellable, timeout-bounded persistence checkpoints without blocking other rooms.
    async fn flush_persistence(&mut self) {
        let mut any_failed = false;

        if self.state.dirty.storable {
            let snapshot = self.state.build_redis_snapshot(now_ms());
            self.state.dirty.storable = false;
            match tokio::time::timeout(PERSIST_IO_TIMEOUT, self.sink.save_redis_snapshot(snapshot))
                .await
            {
                Ok(Ok(())) => {}
                Ok(Err(err)) => {
                    warn!(room = %self.state.name, error = %err, "Redis snapshot failed; retaining dirty flag");
                    self.state.dirty.storable = true;
                    any_failed = true;
                }
                Err(_) => {
                    warn!(room = %self.state.name, "Redis snapshot timed out and was cancelled");
                    self.state.dirty.storable = true;
                    any_failed = true;
                }
            }
        }

        if !self.state.is_temporary && self.state.dirty.persistent_settings {
            let settings = self.state.build_persistent_settings();
            self.state.dirty.persistent_settings = false;
            match tokio::time::timeout(
                PERSIST_IO_TIMEOUT,
                self.sink
                    .save_permanent_settings(self.state.name.clone(), settings),
            )
            .await
            {
                Ok(Ok(())) => {}
                _ => {
                    self.state.dirty.persistent_settings = true;
                    any_failed = true;
                }
            }
        }

        if !self.state.is_temporary && self.state.dirty.persistent_prev_queue {
            let prev = self.state.prev_queue.clone();
            self.state.dirty.persistent_prev_queue = false;
            match tokio::time::timeout(
                PERSIST_IO_TIMEOUT,
                self.sink
                    .save_permanent_prev_queue(self.state.name.clone(), prev),
            )
            .await
            {
                Ok(Ok(())) => {}
                _ => {
                    self.state.dirty.persistent_prev_queue = true;
                    any_failed = true;
                }
            }
        }

        if any_failed {
            let shift = self.persist_failures.min(4);
            self.persist_failures = self.persist_failures.saturating_add(1);
            let backoff =
                (REDIS_SNAPSHOT_DEBOUNCE * (1u32 << shift)).min(PERSIST_RETRY_MAX_BACKOFF);
            self.redis_deadline = Some(tokio::time::Instant::now() + backoff);
        } else {
            self.persist_failures = 0;
        }
    }

    async fn flush_all(&mut self) {
        self.broadcast_dirty();
        self.flush_persistence().await;
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
