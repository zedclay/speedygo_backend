import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { AppError } from '../../../common/errors/app.error';
import { SessionService } from '../../auth/application/session.service';
import type { AuthenticatedPrincipal } from '../../auth/domain/auth.types';
import { TokenService } from '../../auth/infrastructure/token/token.service';
import { RecipientPresenceService } from '../application/recipient-presence.service';
import { TrackingService } from '../application/tracking.service';
import {
  RECIPIENT_PRESENCE_EVENT_LOCATION,
  RECIPIENT_PRESENCE_EVENT_LOCATION_UPDATE,
  RECIPIENT_PRESENCE_EVENT_STATUS,
  RECIPIENT_PRESENCE_EVENT_SUBSCRIBE,
  RECIPIENT_PRESENCE_EVENT_UNSUBSCRIBE,
} from '../domain/recipient-presence.events';
import type { RecipientPresenceSnapshot } from '../domain/recipient-presence.types';
import {
  TRACKING_EVENT_ERROR,
  TRACKING_EVENT_LOCATION,
  TRACKING_EVENT_LOCATION_UPDATE,
  TRACKING_EVENT_STATUS,
  TRACKING_EVENT_SUBSCRIBE,
  TRACKING_EVENT_UNSUBSCRIBE,
  TRACKING_NAMESPACE,
} from '../domain/tracking.events';
import { createSocketIoServerOptions } from '../../../config/cors.policy';
import { TrackingError, trackingUnauthorized } from '../domain/tracking.errors';
import type {
  TrackingActor,
  TrackingSubscribeResult,
} from '../domain/tracking.types';

type SocketAck = {
  ok: boolean;
  error?: { code: string; message: string };
  snapshot?: TrackingSubscribeResult['snapshot'] | RecipientPresenceSnapshot;
  recordedAt?: string;
};

type SocketSubscription = {
  actor: TrackingActor;
  room: string;
  orderId: string;
  merchantId?: string;
  kind?: 'tracking' | 'recipient-presence';
};

type TrackingSocketData = {
  principal?: AuthenticatedPrincipal;
  accessExp?: number;
};

const principals = new WeakMap<Socket, AuthenticatedPrincipal>();
const subscriptions = new WeakMap<Socket, SocketSubscription>();
const expiryTimers = new WeakMap<Socket, ReturnType<typeof setTimeout>>();
const connected = new Set<Socket>();

@Injectable()
@WebSocketGateway({
  ...createSocketIoServerOptions(),
  namespace: TRACKING_NAMESPACE,
})
export class TrackingGateway
  implements
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleInit,
    OnModuleDestroy
{
  @WebSocketServer()
  server!: Server;

  private revalidateTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly tracking: TrackingService,
    private readonly presence: RecipientPresenceService,
    private readonly config: ConfigService,
  ) {}

  afterInit(server: Server): void {
    // Authenticate in middleware so the client `connect` event fires only after
    // the principal is bound. handleConnection alone races early subscribe emits.
    server.use((socket, next) => {
      void this.authenticateHandshake(socket)
        .then(() => next())
        .catch(() => next(new Error('AUTH_INVALID_TOKEN')));
    });
  }

  onModuleInit(): void {
    const every = this.config.get<number>(
      'tracking.authRevalidationIntervalMs',
      15_000,
    );
    this.revalidateTimer = setInterval(() => {
      void this.revalidateSubscriptions();
    }, every);
    this.revalidateTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.revalidateTimer) {
      clearInterval(this.revalidateTimer);
      this.revalidateTimer = null;
    }
    for (const client of [...connected]) {
      client.disconnect(true);
    }
    connected.clear();
  }

  handleConnection(client: Socket): void {
    const data = client.data as TrackingSocketData;
    const principal = data.principal;
    const accessExp = data.accessExp;
    if (!principal || typeof accessExp !== 'number') {
      client.emit(TRACKING_EVENT_ERROR, {
        code: 'AUTH_INVALID_TOKEN',
        message: 'Authentication required',
      });
      client.disconnect(true);
      return;
    }
    principals.set(client, principal);
    connected.add(client);
    this.scheduleAccessExpiry(client, accessExp);
  }

  handleDisconnect(client: Socket): void {
    this.clearExpiry(client);
    principals.delete(client);
    subscriptions.delete(client);
    connected.delete(client);
  }

  /**
   * Immediate realtime cutoff after session revocation (P1-G).
   * Disconnects sockets whose bound sessionId is in the revoked set.
   */
  disconnectSessions(sessionIds: readonly string[]): number {
    if (sessionIds.length === 0) {
      return 0;
    }
    const revoked = new Set(sessionIds);
    let disconnected = 0;
    for (const client of [...connected]) {
      const principal = principals.get(client);
      if (!principal || !revoked.has(principal.sessionId)) {
        continue;
      }
      client.emit(TRACKING_EVENT_ERROR, {
        code: 'AUTH_SESSION_REVOKED',
        message: 'Session is no longer valid',
      });
      client.disconnect(true);
      disconnected += 1;
    }
    return disconnected;
  }

  @SubscribeMessage(TRACKING_EVENT_LOCATION_UPDATE)
  async onLocationUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
    // Ack param must remain so Nest does not bind the Socket.IO ack as @MessageBody.
    ack?: (response: SocketAck) => void,
  ): Promise<SocketAck> {
    const response = await this.safeHandle(client, async (principal) => {
      const payload = asRecord(body);
      const result = await this.tracking.publishDriverLocation(
        principal.accountId,
        {
          latitude: payload.latitude,
          longitude: payload.longitude,
          accuracyMeters: payload.accuracyMeters,
        },
      );
      if (result.broadcast && result.rooms.length > 0) {
        const snapshot = await this.tracking.snapshotForAssignedDriver(
          principal.accountId,
        );
        const location = this.tracking.toBroadcastPayload(snapshot);
        if (location) {
          for (const room of result.rooms) {
            this.server.to(room).emit(TRACKING_EVENT_LOCATION, location);
          }
        }
      }
      return { ok: true, recordedAt: result.recordedAt };
    });
    ack?.(response);
    return response;
  }

  @SubscribeMessage(TRACKING_EVENT_SUBSCRIBE)
  async onSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
    // Ack param must remain so Nest does not bind the Socket.IO ack as @MessageBody.
    ack?: (response: SocketAck) => void,
  ): Promise<SocketAck> {
    const response = await this.safeHandle(client, async (principal) => {
      const payload = asRecord(body);
      const authorized = await this.resolveSubscribe(principal, payload);
      await this.joinAuthorizedRoom(client, authorized);
      client.emit(TRACKING_EVENT_STATUS, {
        deliveryId: authorized.snapshot.deliveryId,
        status: authorized.snapshot.status,
        driverAssigned: authorized.snapshot.driverAssigned,
        assignedDriverId: authorized.snapshot.assignedDriverId,
        isStale: authorized.snapshot.isStale,
      });
      const live = this.tracking.toBroadcastPayload(authorized.snapshot);
      if (live) {
        client.emit(TRACKING_EVENT_LOCATION, live);
      }
      return { ok: true, snapshot: authorized.snapshot };
    });
    ack?.(response);
    return response;
  }

  @SubscribeMessage(TRACKING_EVENT_UNSUBSCRIBE)
  async onUnsubscribe(
    @ConnectedSocket() client: Socket,
    // Ack param must remain so Nest does not bind the Socket.IO ack as @MessageBody.
    ack?: (response: SocketAck) => void,
  ): Promise<SocketAck> {
    await this.leaveCurrentRoom(client);
    const response = { ok: true };
    ack?.(response);
    return response;
  }

  @SubscribeMessage(RECIPIENT_PRESENCE_EVENT_LOCATION_UPDATE)
  async onRecipientLocationUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
    ack?: (response: SocketAck) => void,
  ): Promise<SocketAck> {
    const response = await this.safeHandle(client, async (principal) => {
      const payload = asRecord(body);
      const orderId =
        typeof payload.orderId === 'string' ? payload.orderId : '';
      if (!orderId) {
        throw trackingUnauthorized();
      }
      const result = await this.presence.publishFromCustomer(
        principal.accountId,
        orderId,
        {
          latitude: payload.latitude,
          longitude: payload.longitude,
          accuracyMeters: payload.accuracyMeters,
        },
      );
      if (result.broadcast && result.room) {
        const location = this.presence.toBroadcastPayload(result.snapshot);
        if (location) {
          this.server
            .to(result.room)
            .emit(RECIPIENT_PRESENCE_EVENT_LOCATION, location);
        }
      }
      return { ok: true, recordedAt: result.recordedAt, snapshot: result.snapshot };
    });
    ack?.(response);
    return response;
  }

  @SubscribeMessage(RECIPIENT_PRESENCE_EVENT_SUBSCRIBE)
  async onRecipientPresenceSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
    ack?: (response: SocketAck) => void,
  ): Promise<SocketAck> {
    const response = await this.safeHandle(client, async (principal) => {
      const payload = asRecord(body);
      const orderId =
        typeof payload.orderId === 'string' ? payload.orderId : '';
      if (!orderId) {
        throw trackingUnauthorized();
      }
      const authorized = await this.presence.subscribeDriver(
        principal.accountId,
        orderId,
      );
      await this.leaveCurrentRoom(client);
      await client.join(authorized.room);
      subscriptions.set(client, {
        actor: 'driver',
        room: authorized.room,
        orderId,
        kind: 'recipient-presence',
      });
      client.emit(RECIPIENT_PRESENCE_EVENT_STATUS, {
        orderId: authorized.snapshot.orderId,
        status: authorized.snapshot.status,
        viewerDriverId: authorized.snapshot.viewerDriverId,
        expiresAt: authorized.snapshot.expiresAt,
        remainingMs: authorized.snapshot.remainingMs,
        endReason: authorized.snapshot.endReason,
      });
      const live = this.presence.toBroadcastPayload(authorized.snapshot);
      if (live) {
        client.emit(RECIPIENT_PRESENCE_EVENT_LOCATION, live);
      }
      return { ok: true, snapshot: authorized.snapshot };
    });
    ack?.(response);
    return response;
  }

  @SubscribeMessage(RECIPIENT_PRESENCE_EVENT_UNSUBSCRIBE)
  async onRecipientPresenceUnsubscribe(
    @ConnectedSocket() client: Socket,
    ack?: (response: SocketAck) => void,
  ): Promise<SocketAck> {
    await this.leaveCurrentRoom(client);
    const response = { ok: true };
    ack?.(response);
    return response;
  }

  /** Emit ENDED to a driver presence room after server-side cleanup. */
  emitRecipientPresenceEnded(
    room: string,
    orderId: string,
    endReason: string,
  ): void {
    this.server.to(room).emit(RECIPIENT_PRESENCE_EVENT_STATUS, {
      orderId,
      status: 'ENDED',
      viewerDriverId: null,
      expiresAt: null,
      remainingMs: null,
      endReason,
    });
  }

  private async authenticateHandshake(client: Socket): Promise<void> {
    const token = extractHandshakeToken(client);
    const claims = this.tokens.verifyAccessToken(token);
    const principal = await this.sessions.assertPrincipal(
      claims.sub,
      claims.sid,
    );
    const data = client.data as TrackingSocketData;
    data.principal = principal;
    data.accessExp = claims.exp;
    principals.set(client, principal);
  }

  private async reauthorize(
    principal: AuthenticatedPrincipal,
    sub: SocketSubscription,
  ): Promise<TrackingSubscribeResult | { room: string; snapshot: RecipientPresenceSnapshot }> {
    if (sub.kind === 'recipient-presence') {
      return this.presence.subscribeDriver(principal.accountId, sub.orderId);
    }
    if (sub.actor === 'merchant' && sub.merchantId) {
      return this.tracking.subscribeMerchant(
        principal.accountId,
        sub.merchantId,
        sub.orderId,
      );
    }
    if (sub.actor === 'customer') {
      return this.tracking.subscribeCustomer(principal.accountId, sub.orderId);
    }
    return this.tracking.subscribeAssignedDriver(principal.accountId);
  }

  private async resolveSubscribe(
    principal: AuthenticatedPrincipal,
    payload: Record<string, unknown>,
  ): Promise<TrackingSubscribeResult> {
    const orderId = typeof payload.orderId === 'string' ? payload.orderId : '';
    const merchantId =
      typeof payload.merchantId === 'string' ? payload.merchantId : '';
    if (merchantId && orderId) {
      return this.tracking.subscribeMerchant(
        principal.accountId,
        merchantId,
        orderId,
      );
    }
    if (orderId) {
      return this.tracking.subscribeCustomer(principal.accountId, orderId);
    }
    return this.tracking.subscribeAssignedDriver(principal.accountId);
  }

  private async joinAuthorizedRoom(
    client: Socket,
    authorized: TrackingSubscribeResult,
  ): Promise<void> {
    await this.leaveCurrentRoom(client);
    await client.join(authorized.room);
    subscriptions.set(client, {
      actor: authorized.actor,
      room: authorized.room,
      orderId: authorized.snapshot.orderId,
      merchantId: authorized.merchantId,
      kind: 'tracking',
    });
  }

  private async leaveCurrentRoom(client: Socket): Promise<void> {
    const current = subscriptions.get(client);
    if (current) {
      await client.leave(current.room);
      subscriptions.delete(client);
    }
  }

  private async revalidateSubscriptions(): Promise<void> {
    for (const client of [...connected]) {
      try {
        const principal = await this.requirePrincipal(client);
        principals.set(client, principal);
        const sub = subscriptions.get(client);
        if (!sub) {
          continue;
        }
        const authorized = await this.reauthorize(principal, sub);
        if (sub.kind === 'recipient-presence') {
          if (authorized.room !== sub.room) {
            await this.leaveCurrentRoom(client);
            await client.join(authorized.room);
            subscriptions.set(client, {
              actor: 'driver',
              room: authorized.room,
              orderId: sub.orderId,
              kind: 'recipient-presence',
            });
          }
          continue;
        }
        if (authorized.room !== sub.room) {
          await this.joinAuthorizedRoom(
            client,
            authorized as TrackingSubscribeResult,
          );
        }
      } catch (error) {
        if (isSessionFailure(error)) {
          client.emit(TRACKING_EVENT_ERROR, {
            code: 'AUTH_SESSION_REVOKED',
            message: 'Session is no longer valid',
          });
          client.disconnect(true);
          continue;
        }
        await this.leaveCurrentRoom(client);
        client.emit(TRACKING_EVENT_ERROR, {
          code: 'TRACKING_UNAUTHORIZED',
          message: 'Tracking is not available',
        });
      }
    }
  }

  private scheduleAccessExpiry(client: Socket, expSeconds: number): void {
    this.clearExpiry(client);
    const delayMs = expSeconds * 1000 - Date.now();
    if (delayMs <= 0) {
      client.disconnect(true);
      return;
    }
    const timer = setTimeout(() => {
      client.emit(TRACKING_EVENT_ERROR, {
        code: 'AUTH_INVALID_TOKEN',
        message: 'Access token expired',
      });
      client.disconnect(true);
    }, delayMs);
    timer.unref?.();
    expiryTimers.set(client, timer);
  }

  private clearExpiry(client: Socket): void {
    const timer = expiryTimers.get(client);
    if (timer) {
      clearTimeout(timer);
      expiryTimers.delete(client);
    }
  }

  private async requirePrincipal(
    client: Socket,
  ): Promise<AuthenticatedPrincipal> {
    const existing = principals.get(client);
    if (!existing) {
      throw trackingUnauthorized();
    }
    return this.sessions.assertPrincipal(
      existing.accountId,
      existing.sessionId,
    );
  }

  private async safeHandle(
    client: Socket,
    fn: (principal: AuthenticatedPrincipal) => Promise<SocketAck>,
  ): Promise<SocketAck> {
    try {
      const principal = await this.requirePrincipal(client);
      principals.set(client, principal);
      return await fn(principal);
    } catch (error) {
      const mapped = toAckError(error);
      client.emit(TRACKING_EVENT_ERROR, mapped.error);
      return mapped;
    }
  }
}

function extractHandshakeToken(client: Socket): string {
  const auth = client.handshake.auth as { token?: unknown };
  if (typeof auth.token === 'string' && auth.token.length > 0) {
    return auth.token.startsWith('Bearer ') ? auth.token.slice(7) : auth.token;
  }
  const header = client.handshake.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7);
  }
  throw trackingUnauthorized();
}

function asRecord(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {};
  }
  return body as Record<string, unknown>;
}

function toAckError(error: unknown): SocketAck {
  if (error instanceof TrackingError || error instanceof AppError) {
    return {
      ok: false,
      error: { code: error.code, message: error.message },
    };
  }
  return {
    ok: false,
    error: {
      code: 'TRACKING_UNAUTHORIZED',
      message: 'Tracking is not available',
    },
  };
}

function isSessionFailure(error: unknown): boolean {
  if (!(error instanceof AppError)) {
    return false;
  }
  return (
    error.code === 'AUTH_SESSION_REVOKED' ||
    error.code === 'AUTH_SESSION_EXPIRED' ||
    error.code === 'AUTH_INVALID_TOKEN' ||
    error.code === 'AUTH_ACCOUNT_SUSPENDED' ||
    error.code === 'AUTH_ACCOUNT_DISABLED'
  );
}
