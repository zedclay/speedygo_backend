import { Injectable } from '@nestjs/common';
import { customerProfileNotFound } from '../../customers/domain/customer.errors';
import {
  promotionConfigurationInvalid,
  promotionNotFound,
  promotionStackingUnsupported,
} from '../domain/promotion.errors';
import {
  buildPromotionDecision,
  compareDiscoverablePromotions,
  isPromotionDiscoverable,
  isPromotionWindowEffective,
  normalizeCustomerLabel,
  normalizePromotionCode,
  parsePromotionType,
  requireCreatePromotionWindow,
  requirePromotionValue,
  toCustomerDiscoverablePromotion,
} from '../domain/promotion.policy';
import {
  CUSTOMER_PROMOTION_DISCOVERY_DEFAULT_LIMIT,
  CUSTOMER_PROMOTION_DISCOVERY_MAX_LIMIT,
  type CreatePromotionInput,
  type CustomerDiscoverablePromotion,
  type EvaluatePromotionInput,
  type PromotionDecision,
  type PromotionRecord,
  type PromotionRedemptionRecord,
} from '../domain/promotion.types';
import {
  PromotionRepository,
  type OrmClient,
} from '../infrastructure/promotion.repository';

@Injectable()
export class PromotionService {
  constructor(private readonly promotions: PromotionRepository) {}

  /**
   * Internal trusted configuration for tests / Admin.
   * No public HTTP mutation outside Admin orchestration.
   */
  async createPromotion(input: CreatePromotionInput): Promise<PromotionRecord> {
    return this.promotions.runInTransaction((tx) =>
      this.createPromotionInTx(tx, input),
    );
  }

  async createPromotionInTx(
    tx: OrmClient,
    input: CreatePromotionInput,
  ): Promise<PromotionRecord> {
    const code = normalizePromotionCode(input.code);
    const parsed = parsePromotionType(input.type);
    requirePromotionValue(parsed.kind, input.value);
    requireCreatePromotionWindow(input.startsAt, input.endsAt);
    const existing = await this.promotions.findByNormalizedCode(code, tx);
    if (existing) {
      throw promotionConfigurationInvalid('Promotion code already exists');
    }
    return this.promotions.createPromotion(
      {
        code,
        type: parsed.type,
        value: input.value,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        active: input.active ?? true,
        customerDiscoverable: input.customerDiscoverable ?? false,
        customerLabel: normalizeCustomerLabel(input.customerLabel),
      },
      tx,
    );
  }

  async setPromotionActive(
    promotionId: string,
    active: boolean,
  ): Promise<PromotionRecord> {
    return this.promotions.runInTransaction((tx) =>
      this.setPromotionActiveInTx(tx, promotionId, active),
    );
  }

  async setPromotionActiveInTx(
    tx: OrmClient,
    promotionId: string,
    active: boolean,
  ): Promise<PromotionRecord> {
    const existing = await this.promotions.findById(promotionId, tx);
    if (!existing) {
      throw promotionNotFound();
    }
    return this.promotions.setActive(promotionId, active, tx);
  }

  async setPromotionDiscoverableInTx(
    tx: OrmClient,
    promotionId: string,
    customerDiscoverable: boolean,
    customerLabel?: string | null,
  ): Promise<PromotionRecord> {
    const existing = await this.promotions.findById(promotionId, tx);
    if (!existing) {
      throw promotionNotFound();
    }
    return this.promotions.setCustomerDiscovery(
      promotionId,
      {
        customerDiscoverable,
        ...(customerLabel !== undefined
          ? { customerLabel: normalizeCustomerLabel(customerLabel) }
          : {}),
      },
      tx,
    );
  }

  async setPromotionPresentationInTx(
    tx: OrmClient,
    promotionId: string,
    customerLabel?: string | null,
  ): Promise<PromotionRecord> {
    const existing = await this.promotions.findById(promotionId, tx);
    if (!existing) {
      throw promotionNotFound();
    }
    return this.promotions.setCustomerDiscovery(
      promotionId,
      {
        customerDiscoverable: existing.customerDiscoverable,
        customerLabel: normalizeCustomerLabel(customerLabel),
      },
      tx,
    );
  }

  /**
   * Authenticated Customer discovery. Does not lock, redeem, or reserve usage.
   * Returns all customer-discoverable active promotions — including those with
   * upcoming (window not yet started) or expired (window closed) windows —
   * with a truthful `eligible` boolean on each item. Ordering:
   *   1. eligible promos (window open) — by endsAt ASC so soonest-to-expire first
   *   2. upcoming promos (window not yet open) — by startsAt ASC
   *   3. expired promos — by endsAt DESC (most recently expired first)
   * Discoverable ≠ cart-eligible; Checkout preview remains authority.
   */
  async listDiscoverableForCustomer(
    accountId: string,
    now: Date = new Date(),
    limit = CUSTOMER_PROMOTION_DISCOVERY_DEFAULT_LIMIT,
  ): Promise<{ items: CustomerDiscoverablePromotion[] }> {
    const profileId =
      await this.promotions.findCustomerProfileIdByAccountId(accountId);
    if (!profileId) {
      throw customerProfileNotFound();
    }
    const bounded =
      !Number.isInteger(limit) || limit < 1
        ? CUSTOMER_PROMOTION_DISCOVERY_DEFAULT_LIMIT
        : Math.min(limit, CUSTOMER_PROMOTION_DISCOVERY_MAX_LIMIT);

    // Fetch all active+discoverable candidates regardless of window position.
    const candidates = await this.promotions.listDiscoverableCandidates();

    // Partition by window state.
    const eligible: typeof candidates = [];
    const upcoming: typeof candidates = [];
    const expired: typeof candidates = [];
    for (const p of candidates) {
      try {
        const parsed = parsePromotionType(p.type);
        requirePromotionValue(parsed.kind, p.value);
      } catch {
        continue;
      }
      const start = new Date(p.startsAt).getTime();
      const end = new Date(p.endsAt).getTime();
      const at = now.getTime();
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      if (at < start) {
        upcoming.push(p);
      } else if (at >= end) {
        expired.push(p);
      } else {
        eligible.push(p);
      }
    }

    // Sort each bucket.
    eligible.sort(compareDiscoverablePromotions); // endsAt ASC
    upcoming.sort((a, b) => {
      const diff = new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime();
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });
    expired.sort((a, b) => {
      const diff = new Date(b.endsAt).getTime() - new Date(a.endsAt).getTime();
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });

    const ordered = [...eligible, ...upcoming, ...expired];
    const items = ordered
      .slice(0, bounded)
      .map((p) => toCustomerDiscoverablePromotion(p, isPromotionWindowEffective(p, now)));
    return { items };
  }

  /**
   * Stateless evaluation for Checkout preview. Does NOT create a redemption.
   */
  async evaluateForPreview(
    input: EvaluatePromotionInput,
  ): Promise<PromotionDecision> {
    const code = normalizePromotionCode(input.code);
    const promotion = await this.promotions.findByNormalizedCode(code);
    if (!promotion) {
      throw promotionNotFound();
    }
    return buildPromotionDecision({
      promotion,
      eligibleBaseMinor: input.eligibleBaseMinor,
      decisionAt: input.decisionAt,
    });
  }

  /**
   * Lock + revalidate Promotion for Order create. Does not insert redemption yet
   * (Order row must exist first for FK).
   */
  async prepareOrderRedemption(
    input: {
      code: string;
      eligibleBaseMinor: number;
      decisionAt: Date;
      orderId: string;
    },
    client: OrmClient,
  ): Promise<PromotionDecision> {
    const code = normalizePromotionCode(input.code);
    const existingForOrder = await this.promotions.countRedemptionsForOrder(
      input.orderId,
      client,
    );
    if (existingForOrder > 0) {
      throw promotionStackingUnsupported();
    }

    const found = await this.promotions.findByNormalizedCode(code, client);
    if (!found) {
      throw promotionNotFound();
    }

    await this.promotions.lockPromotion(found.id, client);
    const locked = await this.promotions.findById(found.id, client);
    if (!locked) {
      throw promotionNotFound();
    }

    return buildPromotionDecision({
      promotion: locked,
      eligibleBaseMinor: input.eligibleBaseMinor,
      decisionAt: input.decisionAt,
    });
  }

  /**
   * Insert redemption after Order row exists (same TX as Order create).
   */
  async commitOrderRedemption(
    input: {
      decision: PromotionDecision;
      customerId: string;
      orderId: string;
      decisionAt: Date;
    },
    client: OrmClient,
  ): Promise<PromotionRedemptionRecord> {
    const existingForOrder = await this.promotions.countRedemptionsForOrder(
      input.orderId,
      client,
    );
    if (existingForOrder > 0) {
      throw promotionStackingUnsupported();
    }
    return this.promotions.createRedemption(
      {
        promotionId: input.decision.promotionId,
        customerId: input.customerId,
        orderId: input.orderId,
        discountAmountMinor: input.decision.discountAmountMinor,
        fundedBy: input.decision.funding,
        redeemedAt: input.decisionAt,
      },
      client,
    );
  }

  /**
   * Authoritative Order-path evaluation + redemption inside an existing TX.
   * Prefer prepareOrderRedemption + commitOrderRedemption around Order insert
   * when Order FK must exist first.
   */
  async redeemForOrder(
    input: {
      code: string;
      eligibleBaseMinor: number;
      decisionAt: Date;
      customerId: string;
      orderId: string;
    },
    client: OrmClient,
  ): Promise<{
    decision: PromotionDecision;
    redemption: PromotionRedemptionRecord;
  }> {
    const decision = await this.prepareOrderRedemption(input, client);
    const redemption = await this.commitOrderRedemption(
      {
        decision,
        customerId: input.customerId,
        orderId: input.orderId,
        decisionAt: input.decisionAt,
      },
      client,
    );
    return { decision, redemption };
  }

  async listOrderRedemptions(
    orderId: string,
    client?: OrmClient,
  ): Promise<PromotionRedemptionRecord[]> {
    return this.promotions.listRedemptionsForOrder(orderId, client);
  }
}
