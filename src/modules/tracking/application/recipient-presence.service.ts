import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeliveryService } from '../../delivery/application/delivery.service';
import { DeliveryRepository } from '../../delivery/infrastructure/delivery.repository';
import { DriverRepository } from '../../drivers/infrastructure/driver.repository';
import { isAcceptedAssignment } from '../../matching/domain/matching.policy';
import { recipientPresenceDriverRoom } from '../domain/recipient-presence.events';
import {
  recipientPresenceNotActive,
  recipientPresenceNotAllowed,
  recipientPresenceNotFound,
  recipientPresenceRateLimited,
} from '../domain/recipient-presence.errors';
import {
  isRecipientPresenceEligibleStatus,
  parseRecipientLocationUpdate,
  recipientPresenceStatusFor,
} from '../domain/recipient-presence.policy';
import {
  RECIPIENT_PRESENCE_STATUS_ENDED,
  RECIPIENT_PRESENCE_STATUS_IDLE,
  RECIPIENT_PRESENCE_STATUS_LIVE,
  type LocationUpdateInput,
  type RecipientPresenceEndReason,
  type RecipientPresenceLocationView,
  type RecipientPresencePublishResult,
  type RecipientPresenceSession,
  type RecipientPresenceSnapshot,
} from '../domain/recipient-presence.types';
import { RedisRecipientPresenceStore } from '../infrastructure/redis-recipient-presence.store';

@Injectable()
export class RecipientPresenceService {
  constructor(
    private readonly store: RedisRecipientPresenceStore,
    private readonly deliveries: DeliveryService,
    private readonly deliveryRows: DeliveryRepository,
    private readonly drivers: DriverRepository,
    private readonly config: ConfigService,
  ) {}

  async startForCustomer(
    accountId: string,
    orderId: string,
  ): Promise<RecipientPresenceSnapshot> {
    const ctx = await this.resolvePublisherContext(accountId, orderId);
    const existing = await this.store.getSession(orderId);
    if (
      existing &&
      existing.assignmentId === ctx.assignmentId &&
      Date.parse(existing.expiresAt) > Date.now()
    ) {
      return this.snapshotFromSession(existing);
    }
    if (existing) {
      await this.endSession(existing, 'REASSIGNED');
    }
    const now = Date.now();
    const ttl = this.store.defaultSessionTtlMs();
    const session: RecipientPresenceSession = {
      orderId,
      deliveryId: ctx.deliveryId,
      assignmentId: ctx.assignmentId,
      customerProfileId: ctx.customerProfileId,
      viewerDriverId: ctx.driverId,
      startedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttl).toISOString(),
    };
    await this.store.saveSession(session);
    return this.snapshotFromSession(session);
  }

  async stopForCustomer(
    accountId: string,
    orderId: string,
  ): Promise<RecipientPresenceSnapshot> {
    await this.assertOrderOwner(accountId, orderId);
    const session = await this.store.getSession(orderId);
    if (!session) {
      return this.idleSnapshot(orderId, 'STOPPED');
    }
    await this.assertOrderOwnerMatches(accountId, session.customerProfileId);
    await this.endSession(session, 'STOPPED');
    return this.idleSnapshot(orderId, 'STOPPED');
  }

  async snapshotForCustomer(
    accountId: string,
    orderId: string,
  ): Promise<RecipientPresenceSnapshot> {
    await this.assertOrderOwner(accountId, orderId);
    return this.buildSnapshot(orderId);
  }

  async snapshotForAssignedDriver(
    accountId: string,
  ): Promise<RecipientPresenceSnapshot> {
    const profile = await this.drivers.findProfileByAccountId(accountId);
    if (!profile) {
      throw recipientPresenceNotFound();
    }
    const accepted = await this.drivers.findOpenAcceptedAssignment(profile.id);
    if (!accepted || !isAcceptedAssignment(accepted.status, null)) {
      throw recipientPresenceNotFound();
    }
    const delivery = await this.deliveryRows.findDeliveryById(
      accepted.deliveryId,
    );
    if (!delivery) {
      throw recipientPresenceNotFound();
    }
    const snapshot = await this.buildSnapshot(delivery.orderId);
    if (
      snapshot.viewerDriverId &&
      snapshot.viewerDriverId !== profile.id
    ) {
      throw recipientPresenceNotFound();
    }
    if (
      snapshot.assignmentId &&
      snapshot.assignmentId !== accepted.id
    ) {
      throw recipientPresenceNotFound();
    }
    return snapshot;
  }

  async publishFromCustomer(
    accountId: string,
    orderId: string,
    input: LocationUpdateInput,
  ): Promise<RecipientPresencePublishResult> {
    const session = await this.requireActivePublisherSession(accountId, orderId);
    const maxAccuracy = this.config.get<number>(
      'recipientPresence.maxAccuracyMeters',
      100,
    );
    const parsed = parseRecipientLocationUpdate(input, maxAccuracy);
    if (!(await this.store.consumeRateLimit(orderId, session.assignmentId))) {
      throw recipientPresenceRateLimited();
    }
    const recordedAt = new Date().toISOString();
    const written = await this.store.upsertSampleIfNewer(
      orderId,
      session.assignmentId,
      {
        latitude: parsed.latitude,
        longitude: parsed.longitude,
        recordedAt,
        accuracyMeters: parsed.accuracyMeters,
      },
    );
    const snapshot = await this.snapshotFromSession(session);
    const room = recipientPresenceDriverRoom(orderId, session.viewerDriverId);
    return {
      recordedAt: written.sample.recordedAt,
      applied: written.applied,
      broadcast: written.applied && snapshot.status === RECIPIENT_PRESENCE_STATUS_LIVE,
      room: written.applied ? room : null,
      snapshot,
    };
  }

  async subscribeDriver(
    accountId: string,
    orderId: string,
  ): Promise<{
    snapshot: RecipientPresenceSnapshot;
    room: string;
  }> {
    const profile = await this.drivers.findProfileByAccountId(accountId);
    if (!profile) {
      throw recipientPresenceNotFound();
    }
    const accepted = await this.drivers.findOpenAcceptedAssignment(profile.id);
    if (!accepted || !isAcceptedAssignment(accepted.status, null)) {
      throw recipientPresenceNotFound();
    }
    const delivery = await this.deliveryRows.findDeliveryById(
      accepted.deliveryId,
    );
    if (!delivery || delivery.orderId !== orderId) {
      throw recipientPresenceNotFound();
    }
    const snapshot = await this.buildSnapshot(orderId);
    if (
      snapshot.viewerDriverId &&
      snapshot.viewerDriverId !== profile.id
    ) {
      throw recipientPresenceNotFound();
    }
    return {
      snapshot,
      room: recipientPresenceDriverRoom(orderId, profile.id),
    };
  }

  toBroadcastPayload(
    snapshot: RecipientPresenceSnapshot,
  ): RecipientPresenceLocationView | null {
    if (snapshot.status !== RECIPIENT_PRESENCE_STATUS_LIVE || !snapshot.location) {
      return null;
    }
    return snapshot.location;
  }

  /** End any active session for an order (completion, cancel, reassignment). */
  async endForOrder(
    orderId: string,
    reason: RecipientPresenceEndReason,
  ): Promise<string | null> {
    const session = await this.store.getSession(orderId);
    if (!session) {
      return null;
    }
    const room = recipientPresenceDriverRoom(orderId, session.viewerDriverId);
    await this.endSession(session, reason);
    return room;
  }

  private async requireActivePublisherSession(
    accountId: string,
    orderId: string,
  ): Promise<RecipientPresenceSession> {
    const ctx = await this.resolvePublisherContext(accountId, orderId);
    const session = await this.store.getSession(orderId);
    if (!session) {
      throw recipientPresenceNotActive();
    }
    if (session.customerProfileId !== ctx.customerProfileId) {
      throw recipientPresenceNotFound();
    }
    if (session.assignmentId !== ctx.assignmentId) {
      await this.endSession(session, 'REASSIGNED');
      throw recipientPresenceNotActive();
    }
    if (Date.parse(session.expiresAt) <= Date.now()) {
      await this.endSession(session, 'EXPIRED');
      throw recipientPresenceNotActive();
    }
    return session;
  }

  private async resolvePublisherContext(
    accountId: string,
    orderId: string,
  ): Promise<{
    customerProfileId: string;
    deliveryId: string;
    assignmentId: string;
    driverId: string;
  }> {
    const profileId =
      await this.deliveryRows.findProfileIdByAccountId(accountId);
    if (!profileId) {
      throw recipientPresenceNotFound();
    }
    let delivery;
    try {
      delivery = await this.deliveries.getCustomerDelivery(accountId, orderId);
    } catch {
      throw recipientPresenceNotFound();
    }
    if (!isRecipientPresenceEligibleStatus(delivery.status)) {
      throw recipientPresenceNotAllowed();
    }
    const assignment =
      await this.deliveryRows.findOpenAcceptedAssignmentForDelivery(
        delivery.id,
      );
    if (
      !assignment ||
      !isAcceptedAssignment(assignment.status, assignment.releasedAt)
    ) {
      throw recipientPresenceNotAllowed();
    }
    return {
      customerProfileId: profileId,
      deliveryId: delivery.id,
      assignmentId: assignment.id,
      driverId: assignment.driverId,
    };
  }

  private async assertOrderOwner(
    accountId: string,
    orderId: string,
  ): Promise<string> {
    const profileId =
      await this.deliveryRows.findProfileIdByAccountId(accountId);
    if (!profileId) {
      throw recipientPresenceNotFound();
    }
    const order = await this.deliveryRows.findOrderRecord(orderId);
    if (!order || order.customerId !== profileId) {
      throw recipientPresenceNotFound();
    }
    return profileId;
  }

  private async assertOrderOwnerMatches(
    accountId: string,
    customerProfileId: string,
  ): Promise<void> {
    const profileId =
      await this.deliveryRows.findProfileIdByAccountId(accountId);
    if (!profileId || profileId !== customerProfileId) {
      throw recipientPresenceNotFound();
    }
  }

  private async buildSnapshot(
    orderId: string,
  ): Promise<RecipientPresenceSnapshot> {
    const session = await this.store.getSession(orderId);
    if (!session) {
      const endReason = await this.store.getEndedReason(orderId);
      return this.idleSnapshot(orderId, endReason);
    }
    if (Date.parse(session.expiresAt) <= Date.now()) {
      await this.endSession(session, 'EXPIRED');
      return this.idleSnapshot(orderId, 'EXPIRED');
    }
    // Drop session if delivery no longer eligible or assignment changed.
    const delivery = await this.deliveryRows.findDeliveryById(
      session.deliveryId,
    );
    if (!delivery || !isRecipientPresenceEligibleStatus(delivery.status)) {
      const reason: RecipientPresenceEndReason =
        delivery?.status === 'CANCELLED' ? 'CANCELLED' : 'COMPLETED';
      await this.endSession(session, reason);
      return this.idleSnapshot(orderId, reason);
    }
    const assignment =
      await this.deliveryRows.findOpenAcceptedAssignmentForDelivery(
        session.deliveryId,
      );
    if (!assignment || assignment.id !== session.assignmentId) {
      await this.endSession(session, 'REASSIGNED');
      return this.idleSnapshot(orderId, 'REASSIGNED');
    }
    return this.snapshotFromSession(session);
  }

  private async snapshotFromSession(
    session: RecipientPresenceSession,
  ): Promise<RecipientPresenceSnapshot> {
    const sample = await this.store.getSample(
      session.orderId,
      session.assignmentId,
    );
    const maxAgeMs = this.config.get<number>(
      'recipientPresence.locationMaxAgeMs',
      45_000,
    );
    const status = recipientPresenceStatusFor({
      hasSession: true,
      expiresAt: session.expiresAt,
      recordedAt: sample?.recordedAt ?? null,
      maxAgeMs,
    });
    if (status === RECIPIENT_PRESENCE_STATUS_ENDED) {
      await this.endSession(session, 'EXPIRED');
      return this.idleSnapshot(session.orderId, 'EXPIRED');
    }
    const remainingMs = Math.max(0, Date.parse(session.expiresAt) - Date.now());
    const location: RecipientPresenceLocationView | null =
      status === RECIPIENT_PRESENCE_STATUS_LIVE && sample
        ? {
            orderId: session.orderId,
            deliveryId: session.deliveryId,
            assignmentId: session.assignmentId,
            latitude: sample.latitude,
            longitude: sample.longitude,
            recordedAt: sample.recordedAt,
            accuracyMeters: sample.accuracyMeters,
          }
        : null;
    return {
      orderId: session.orderId,
      deliveryId: session.deliveryId,
      assignmentId: session.assignmentId,
      viewerDriverId: session.viewerDriverId,
      status,
      startedAt: session.startedAt,
      expiresAt: session.expiresAt,
      remainingMs,
      endReason: null,
      location,
    };
  }

  private idleSnapshot(
    orderId: string,
    endReason: RecipientPresenceEndReason | null,
  ): RecipientPresenceSnapshot {
    return {
      orderId,
      deliveryId: null,
      assignmentId: null,
      viewerDriverId: null,
      status: endReason
        ? RECIPIENT_PRESENCE_STATUS_ENDED
        : RECIPIENT_PRESENCE_STATUS_IDLE,
      startedAt: null,
      expiresAt: null,
      remainingMs: null,
      endReason,
      location: null,
    };
  }

  private async endSession(
    session: RecipientPresenceSession,
    reason: RecipientPresenceEndReason,
  ): Promise<void> {
    await this.store.deleteSession(session.orderId, session.assignmentId);
    await this.store.markEnded(session.orderId, reason);
  }
}
