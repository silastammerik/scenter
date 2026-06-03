import { EventEmitter } from 'node:events';

/**
 * In-process event bus for dashboard live updates. When a snapshot is written
 * (either WHM collector or agent heartbeat), the route fires `snapshot:created`
 * and the SSE endpoint relays to every connected client.
 *
 * One process only — when we scale to multiple backends, swap for a Redis
 * pub/sub backed bus (the API surface here would stay the same).
 */
export interface SnapshotCreatedEvent {
  type: 'snapshot:created';
  serverId: number;
  source: 'whm' | 'agent';
  at: string; // ISO timestamp
}

export interface ServerCreatedEvent {
  type: 'server:created' | 'server:updated' | 'server:deleted';
  serverId: number;
  at: string;
}

export interface AlertsChangedEvent {
  type: 'alerts:changed';
  serverId: number;
  at: string;
}

export interface ActivityCreatedEvent {
  type: 'activity:created';
  serverId: number;
  at: string;
}

export type SCenterEvent =
  | SnapshotCreatedEvent
  | ServerCreatedEvent
  | AlertsChangedEvent
  | ActivityCreatedEvent;

class EventBus extends EventEmitter {
  emitEvent(ev: SCenterEvent): void {
    this.emit('event', ev);
  }
  onEvent(listener: (ev: SCenterEvent) => void): () => void {
    this.on('event', listener);
    return () => this.off('event', listener);
  }
}

export const eventBus = new EventBus();
// SSE wires up many concurrent listeners; bump default cap.
eventBus.setMaxListeners(500);
