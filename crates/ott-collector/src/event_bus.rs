use axum::extract::ws::{Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use tokio::sync::broadcast::error::RecvError;
use tracing::{error, info, trace, warn};

/// Handles all the raw events being streamed from balancers and fans them out to subscribers.
pub struct EventBus {
    events_rx: tokio::sync::mpsc::Receiver<String>,
    bus_tx: tokio::sync::broadcast::Sender<EventBusEvent>,
}

impl EventBus {
    pub fn new(events_rx: tokio::sync::mpsc::Receiver<String>) -> Self {
        let (bus_tx, _) = tokio::sync::broadcast::channel(100);
        Self { events_rx, bus_tx }
    }

    #[must_use]
    pub fn spawn(mut self) -> tokio::task::JoinHandle<()> {
        tokio::spawn(async move {
            self.run().await;
            warn!("EventBus task ended");
        })
    }

    pub async fn run(&mut self) {
        while let Some(event) = self.events_rx.recv().await {
            self.handle_event(event);
        }
    }

    fn handle_event(&self, event: String) {
        trace!("Received event: {}", event);
        if self.bus_tx.receiver_count() == 0 {
            return;
        }
        match self.bus_tx.send(event) {
            Ok(count) => trace!("Event sent to {count} subscribers"),
            Err(err) => error!("Error sending event to subscribers: {}", err),
        }
    }

    pub fn subscriber(&self) -> EventBusSubscriber {
        EventBusSubscriber::new(self.bus_tx.clone())
    }
}

type EventBusEvent = String;

/// Enables subscriptions to the event bus.
#[derive(Clone)]
pub struct EventBusSubscriber {
    bus_tx: tokio::sync::broadcast::Sender<EventBusEvent>,
}

impl EventBusSubscriber {
    pub fn new(bus_tx: tokio::sync::broadcast::Sender<EventBusEvent>) -> Self {
        Self { bus_tx }
    }

    pub fn subscribe(&self) -> tokio::sync::broadcast::Receiver<EventBusEvent> {
        self.bus_tx.subscribe()
    }
}

pub async fn handle_event_socket(socket: WebSocket, event_bus: EventBusSubscriber) {
    let mut bus_rx = event_bus.subscribe();
    let (mut sink, mut stream) = socket.split();

    loop {
        tokio::select! {
            result = bus_rx.recv() => {
                let event = match result {
                    Ok(event) => event,
                    Err(RecvError::Lagged(_)) => {
                        warn!("Event bus lagging");
                        continue;
                    }
                    Err(RecvError::Closed) => {
                        info!("Event bus closed");
                        break;
                    }
                };
                if let Err(err) = sink.send(Message::Text(event.into())).await {
                    error!("Error sending event to Event bus WebSocket: {}", err);
                    break;
                }
            }
            msg = stream.next() => {
                match msg {
                    None | Some(Ok(Message::Close(_))) => {
                        info!("Event bus WebSocket closed");
                        break;
                    }
                    Some(Ok(Message::Ping(ping))) => {
                        if let Err(err) = sink.send(Message::Pong(ping)).await {
                            error!("Error sending Pong to Event bus WebSocket: {}", err);
                            break;
                        }
                    }
                    Some(Err(err)) => {
                        error!("Error receiving message from Event bus WebSocket: {}", err);
                        break;
                    }
                    Some(Ok(_)) => {}
                }
            }
        }
    }
}
