import { Injectable } from '@nestjs/common';
import { moneyMinorToDecimalString } from '../../../common/money/money-minor';
import {
  PrismaService,
  type SpeedyGoDb,
} from '../../../infrastructure/database/database.module';
import { pgVarchar } from '../../../infrastructure/database/pg-values';
import { OpeningHoursService } from '../../merchants/application/opening-hours.service';
import type {
  AvailabilityMode,
  AvailabilityReasonCode,
} from '../../merchants/domain/branch-availability.constants';
import { resolveEffectiveMode } from '../../merchants/domain/branch-availability.evaluator';
import { DRIVER_VEHICLE_STATUS_ACTIVE } from '../../drivers/domain/driver.policy';
import { isVerificationReady } from '../../merchants/domain/merchant.policy';
import { parsePromotionType } from '../../promotions/domain/promotion.policy';
import { PROMOTION_KIND_FIXED_MINOR } from '../../promotions/domain/promotion.types';
import { adminNotFound } from '../domain/admin.errors';
import { normalizeListQuery } from '../domain/admin.policy';
import type {
  AdminCodRemittanceListItem,
  AdminDriverListItem,
  AdminDriverVerificationPackage,
  AdminListQuery,
  AdminMerchantBranchStoreItem,
  AdminMerchantListItem,
  AdminMerchantQueueItem,
  AdminOrderDetail,
  AdminOrderFinancialSnapshot,
  AdminOrderListItem,
  AdminPaginatedResult,
  AdminPaymentListItem,
  AdminPromotionListItem,
  AdminRefundListItem,
  AdminSettlementListItem,
} from '../domain/admin.types';

function orm(db: SpeedyGoDb) {
  return db.orm.public;
}

function parseCoordinate(value: unknown): number {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    return Number(value);
  }
  return Number.NaN;
}

function mapOrderFinancialSnapshot(
  row: {
    currency: string;
    grossMerchandiseSubtotalMinor: bigint | number | string;
    merchantDiscountMinor: bigint | number | string;
    platformDiscountMinor: bigint | number | string;
    totalDiscountMinor: bigint | number | string;
    commissionBaseMinor: bigint | number | string;
    merchantCommissionRateBps: number;
    merchantCommissionAmountMinor: bigint | number | string;
    merchantNetAmountMinor: bigint | number | string;
    customerDeliveryFeeMinor: bigint | number | string;
    driverRemunerationMinor: bigint | number | string;
    speedyGoDeliveryShareMinor: bigint | number | string;
    serviceFeeMinor: bigint | number | string;
    customerPayableMinor: bigint | number | string;
    commissionRuleId: string;
    pricingRuleId: string;
    createdAt: string;
  },
): AdminOrderFinancialSnapshot {
  return {
    currency: row.currency,
    grossMerchandiseSubtotalMinor: moneyMinorToDecimalString(
      row.grossMerchandiseSubtotalMinor,
    ),
    merchantDiscountMinor: moneyMinorToDecimalString(row.merchantDiscountMinor),
    platformDiscountMinor: moneyMinorToDecimalString(row.platformDiscountMinor),
    totalDiscountMinor: moneyMinorToDecimalString(row.totalDiscountMinor),
    commissionBaseMinor: moneyMinorToDecimalString(row.commissionBaseMinor),
    merchantCommissionRateBps: row.merchantCommissionRateBps,
    merchantCommissionAmountMinor: moneyMinorToDecimalString(
      row.merchantCommissionAmountMinor,
    ),
    merchantNetAmountMinor: moneyMinorToDecimalString(
      row.merchantNetAmountMinor,
    ),
    customerDeliveryFeeMinor: moneyMinorToDecimalString(
      row.customerDeliveryFeeMinor,
    ),
    driverRemunerationMinor: moneyMinorToDecimalString(
      row.driverRemunerationMinor,
    ),
    speedyGoDeliveryShareMinor: moneyMinorToDecimalString(
      row.speedyGoDeliveryShareMinor,
    ),
    serviceFeeMinor: moneyMinorToDecimalString(row.serviceFeeMinor),
    customerPayableMinor: moneyMinorToDecimalString(row.customerPayableMinor),
    commissionRuleId: row.commissionRuleId,
    pricingRuleId: row.pricingRuleId,
    createdAt: row.createdAt,
  };
}

function pageResult<T>(
  items: T[],
  total: number,
  query: AdminListQuery,
): AdminPaginatedResult<T> {
  return {
    items,
    total,
    limit: query.limit,
    offset: query.offset,
  };
}

function adminPromotionListValue(
  type: string,
  value: unknown,
): number | string {
  const parsed = parsePromotionType(type);
  if (parsed.kind === PROMOTION_KIND_FIXED_MINOR) {
    return moneyMinorToDecimalString(value as bigint | number | string);
  }
  return Number(value);
}

@Injectable()
export class AdminQueryRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly openingHours: OpeningHoursService,
  ) {}

  private db(): SpeedyGoDb {
    return this.prisma.getDb();
  }

  async listMerchants(input: {
    limit?: number;
    offset?: number;
    status?: string;
  }): Promise<AdminPaginatedResult<AdminMerchantListItem>> {
    const query = normalizeListQuery(input);
    const where = input.status ? { status: pgVarchar<64>(input.status) } : {};
    const counted = await orm(this.db())
      .Merchant.where(where)
      .aggregate((agg) => ({ total: agg.count() }));
    const rows = await orm(this.db())
      .Merchant.where(where)
      .orderBy((row) => row.createdAt.desc())
      .offset(query.offset)
      .limit(query.limit)
      .all();
    return pageResult(
      rows.map((row) => ({
        id: row.id,
        name: row.name,
        status: row.status,
        verifiedAt: row.verifiedAt,
        publicReference: row.publicReference,
        createdAt: row.createdAt,
      })),
      Number(counted.total),
      query,
    );
  }

  async getMerchant(id: string): Promise<AdminMerchantListItem> {
    const row = await orm(this.db()).Merchant.where({ id }).first();
    if (!row) {
      throw adminNotFound('Merchant not found');
    }
    return {
      id: row.id,
      name: row.name,
      status: row.status,
      verifiedAt: row.verifiedAt,
      publicReference: row.publicReference,
      createdAt: row.createdAt,
    };
  }

  async listMerchantBranchesStore(
    merchantId: string,
  ): Promise<{ items: AdminMerchantBranchStoreItem[] }> {
    await this.getMerchant(merchantId);
    const branches = await orm(this.db())
      .MerchantBranch.where({ merchantId })
      .orderBy((branch) => branch.createdAt.asc())
      .all();
    const now = new Date();
    const items: AdminMerchantBranchStoreItem[] = [];
    for (const branch of branches) {
      const projection = await this.openingHours.getCustomerProjection(
        branch.id,
        now,
      );
      const override = await orm(this.db())
        .MerchantBranchAvailabilityOverride.where({ branchId: branch.id })
        .first();
      const overrideSnapshot = override
        ? {
            mode: override.mode as AvailabilityMode,
            reasonCode: (override.reasonCode ??
              null) as AvailabilityReasonCode | null,
            customerMessage: override.customerMessage ?? null,
            closedUntil: override.closedUntil
              ? new Date(override.closedUntil)
              : null,
            version: override.version,
            updatedAt: override.updatedAt,
          }
        : null;
      const resolved = resolveEffectiveMode(overrideSnapshot, now);
      items.push({
        id: branch.id,
        merchantId: branch.merchantId,
        name: branch.name,
        phone: branch.phone,
        addressText: branch.addressText,
        wilayaCode: branch.wilayaCode ?? null,
        communeId: branch.communeId ?? null,
        operationalStatus: branch.operationalStatus,
        description: branch.description ?? null,
        nameAr: branch.nameAr ?? null,
        publicEmail: branch.publicEmail ?? null,
        availability: {
          hoursConfigured: projection.hoursConfigured,
          acceptingOrders: projection.isOpenNow,
          availabilityMode: override?.mode ?? 'FOLLOW_SCHEDULE',
          effectiveMode: resolved.effectiveMode,
          closedUntil: override?.closedUntil
            ? new Date(override.closedUntil).toISOString()
            : null,
          reasonCode: override?.reasonCode ?? null,
          customerMessage: override?.customerMessage ?? null,
          timezone: projection.timezone,
          currentClosesAt: projection.currentClosesAt
            ? new Date(projection.currentClosesAt).toISOString()
            : null,
          nextOpenAt: projection.nextOpenAt
            ? new Date(projection.nextOpenAt).toISOString()
            : null,
        },
      });
    }
    return { items };
  }

  /**
   * Formally submitted PENDING_REVIEW packages only.
   * SQL discovers ALL merchants with BUSINESS_IDENTITY + BUSINESS_REGISTRATION
   * both SUBMITTED; paginates in DB. verificationReady is derived for the page.
   */
  async listMerchantVerificationQueue(input: {
    limit?: number;
    offset?: number;
  }): Promise<AdminPaginatedResult<AdminMerchantQueueItem>> {
    const query = normalizeListQuery(input);
    const db = this.db();

    const countPlan = db.raw.sql`
        SELECT COUNT(*)::int8 AS total
        FROM merchants m
        WHERE m.status = 'PENDING_REVIEW'
        AND EXISTS (
          SELECT 1 FROM merchant_documents d
          WHERE d.merchant_id = m.id
            AND d.type = 'BUSINESS_IDENTITY'
            AND d.status = 'SUBMITTED'
        )
        AND EXISTS (
          SELECT 1 FROM merchant_documents d
          WHERE d.merchant_id = m.id
            AND d.type = 'BUSINESS_REGISTRATION'
            AND d.status = 'SUBMITTED'
        )
      `
      .returnsRow({
        total: 'pg/int8@1',
      })
      .build();

    let total = 0;
    for await (const row of db.runtime().query(countPlan)) {
      total = Number(row.total);
    }

    const pagePlan = db.raw.sql`
        SELECT m.id, m.name, m.status, m.verified_at, m.public_reference, m.created_at
        FROM merchants m
        WHERE m.status = 'PENDING_REVIEW'
        AND EXISTS (
          SELECT 1 FROM merchant_documents d
          WHERE d.merchant_id = m.id
            AND d.type = 'BUSINESS_IDENTITY'
            AND d.status = 'SUBMITTED'
        )
        AND EXISTS (
          SELECT 1 FROM merchant_documents d
          WHERE d.merchant_id = m.id
            AND d.type = 'BUSINESS_REGISTRATION'
            AND d.status = 'SUBMITTED'
        )
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT ${query.limit} OFFSET ${query.offset}
      `
      .returnsRow({
        id: 'pg/uuid@1',
        name: 'sql/varchar@1',
        status: 'sql/varchar@1',
        verified_at: {
          codecId: 'pg/timestamptz-string@1',
          nullable: true,
        },
        public_reference: 'sql/varchar@1',
        created_at: 'pg/timestamptz-string@1',
      })
      .build();

    const pageRows: Array<{
      id: string;
      name: string;
      status: string;
      verified_at: string | null;
      public_reference: string;
      created_at: string;
    }> = [];
    for await (const row of db.runtime().query(pagePlan)) {
      pageRows.push(row);
    }

    const items: AdminMerchantQueueItem[] = [];
    for (const merchant of pageRows) {
      const documents = await orm(db)
        .MerchantDocument.where({ merchantId: merchant.id })
        .all();
      const summaries = documents.map((doc) => ({
        type: doc.type,
        status: doc.status,
        expiryDate: doc.expiryDate,
      }));
      items.push({
        id: merchant.id,
        name: merchant.name,
        status: merchant.status,
        verifiedAt: merchant.verified_at,
        publicReference: merchant.public_reference,
        createdAt: merchant.created_at,
        verificationReady: isVerificationReady({
          name: merchant.name,
          documents: summaries,
        }),
        // SQL WHERE already requires formal submission of both required docs.
        verificationSubmitted: true,
      });
    }

    return pageResult(items, total, query);
  }

  async listDrivers(input: {
    limit?: number;
    offset?: number;
    verificationStatus?: string;
  }): Promise<AdminPaginatedResult<AdminDriverListItem>> {
    const query = normalizeListQuery(input);
    const where = input.verificationStatus
      ? {
          verificationStatus: pgVarchar<64>(input.verificationStatus),
        }
      : {};
    const counted = await orm(this.db())
      .DriverProfile.where(where)
      .aggregate((agg) => ({ total: agg.count() }));
    const rows = await orm(this.db())
      .DriverProfile.where(where)
      .orderBy((row) => row.createdAt.desc())
      .offset(query.offset)
      .limit(query.limit)
      .all();
    return pageResult(
      rows.map((row) => ({
        id: row.id,
        fullName: row.fullName,
        verificationStatus: row.verificationStatus,
        approvedAt: row.approvedAt,
        createdAt: row.createdAt,
      })),
      Number(counted.total),
      query,
    );
  }

  async getDriver(id: string): Promise<AdminDriverListItem> {
    const row = await orm(this.db()).DriverProfile.where({ id }).first();
    if (!row) {
      throw adminNotFound('Driver not found');
    }
    return {
      id: row.id,
      fullName: row.fullName,
      verificationStatus: row.verificationStatus,
      approvedAt: row.approvedAt,
      createdAt: row.createdAt,
    };
  }

  /**
   * Internal Admin verification package for Driver Web review.
   * Mirrors merchant `:id/verification` shape expected by Admin Web.
   * Never returns storage keys / file URLs.
   */
  async getDriverVerificationPackage(
    id: string,
  ): Promise<AdminDriverVerificationPackage> {
    const profile = await orm(this.db()).DriverProfile.where({ id }).first();
    if (!profile) {
      throw adminNotFound('Driver not found');
    }
    const [documents, vehicles] = await Promise.all([
      orm(this.db()).DriverDocument.where({ driverId: id }).all(),
      orm(this.db())
        .Vehicle.where({ driverId: id })
        .orderBy((vehicle) => vehicle.createdAt.asc())
        .all(),
    ]);
    const active =
      vehicles.find((v) => v.status === DRIVER_VEHICLE_STATUS_ACTIVE) ?? null;
    return {
      driverId: profile.id,
      fullName: profile.fullName,
      verificationStatus: profile.verificationStatus,
      approvedAt: profile.approvedAt,
      createdAt: profile.createdAt,
      documents: documents.map((doc) => ({
        id: doc.id,
        type: doc.type,
        status: doc.status,
        expiryDate: doc.expiryDate,
      })),
      vehicle: active
        ? {
            type: active.type,
            plateNumber: active.plateNumber,
            model: active.model,
          }
        : null,
    };
  }

  async listOrders(input: {
    limit?: number;
    offset?: number;
    status?: string;
  }): Promise<AdminPaginatedResult<AdminOrderListItem>> {
    const query = normalizeListQuery(input);
    const where = input.status
      ? {
          status: input.status as
            | 'CREATED'
            | 'CONFIRMED'
            | 'ACTIVE'
            | 'COMPLETED'
            | 'CANCELLED'
            | 'FAILED',
        }
      : {};
    const counted = await orm(this.db())
      .Order.where(where)
      .aggregate((agg) => ({ total: agg.count() }));
    const rows = await orm(this.db())
      .Order.where(where)
      .orderBy((row) => row.createdAt.desc())
      .offset(query.offset)
      .limit(query.limit)
      .all();
    return pageResult(
      rows.map((row) => ({
        id: row.id,
        publicReference: row.publicReference,
        orderReference: row.orderReference,
        customerId: row.customerId,
        merchantBranchId: row.merchantBranchId,
        status: row.status,
        fulfillmentStatus: row.fulfillmentStatus,
        createdAt: row.createdAt,
        confirmedAt: row.confirmedAt,
        completedAt: row.completedAt,
      })),
      Number(counted.total),
      query,
    );
  }

  async getOrder(id: string): Promise<AdminOrderDetail> {
    const db = this.db();
    const row = await orm(db).Order.where({ id }).first();
    if (!row) {
      throw adminNotFound('Order not found');
    }

    const [
      financialRow,
      paymentRow,
      address,
      itemRows,
      customer,
      branch,
      delivery,
      orderEvents,
    ] = await Promise.all([
      orm(db).OrderFinancialSnapshot.where({ orderId: id }).first(),
      orm(db).Payment.where({ orderId: id }).first(),
      orm(db).OrderDeliveryAddressSnapshot.where({ orderId: id }).first(),
      orm(db).OrderItem.where({ orderId: id }).all(),
      orm(db).CustomerProfile.where({ id: row.customerId }).first(),
      orm(db).MerchantBranch.where({ id: row.merchantBranchId }).first(),
      orm(db).Delivery.where({ orderId: id }).first(),
      orm(db)
        .OrderStatusEvent.where({ orderId: id })
        .orderBy((event) => event.occurredAt.asc())
        .all(),
    ]);

    const merchant = branch
      ? await orm(db).Merchant.where({ id: branch.merchantId }).first()
      : null;
    const customerAccount = customer
      ? await orm(db).Account.where({ id: customer.accountId }).first()
      : null;

    const itemIds = itemRows.map((item) => item.id);
    const optionRows =
      itemIds.length === 0
        ? []
        : await orm(db)
            .OrderItemOption.where((option) => option.orderItemId.in(itemIds))
            .all();
    const optionsByItem = new Map<
      string,
      Array<{ optionNameSnapshot: string; additionalPriceMinor: string }>
    >();
    for (const option of optionRows) {
      const list = optionsByItem.get(option.orderItemId) ?? [];
      list.push({
        optionNameSnapshot: option.optionNameSnapshot,
        additionalPriceMinor: moneyMinorToDecimalString(
          option.additionalPriceMinor,
        ),
      });
      optionsByItem.set(option.orderItemId, list);
    }

    let driver: AdminOrderDetail['driver'] = null;
    let deliveryEvents: Array<{
      eventType: string;
      actorType: string | null;
      fromStatus: string | null;
      toStatus: string | null;
      occurredAt: string;
      driverId: string | null;
    }> = [];
    if (delivery) {
      const [assignment, events] = await Promise.all([
        orm(db)
          .DriverAssignment.where({ deliveryId: delivery.id })
          .orderBy((a) => a.assignedAt.desc())
          .first(),
        orm(db)
          .DeliveryEvent.where({ deliveryId: delivery.id })
          .orderBy((event) => event.occurredAt.asc())
          .all(),
      ]);
      deliveryEvents = events.map((event) => ({
        eventType: event.type,
        actorType: null,
        fromStatus: null,
        toStatus: null,
        occurredAt: event.occurredAt,
        driverId: event.driverId ?? null,
      }));
      if (assignment) {
        const driverProfile = await orm(db)
          .DriverProfile.where({ id: assignment.driverId })
          .first();
        driver = {
          driverId: assignment.driverId,
          fullName: driverProfile?.fullName ?? '—',
          assignmentStatus: assignment.status,
          deliveryStatus: delivery.status,
        };
      }
    }

    const financial = financialRow
      ? mapOrderFinancialSnapshot(financialRow)
      : null;

    const timeline: AdminOrderDetail['timeline'] = [
      ...orderEvents.map((event) => ({
        source: 'ORDER_STATUS' as const,
        eventType: event.eventType,
        actorType: event.actorType ?? null,
        fromStatus: event.fromStatus ?? null,
        toStatus: event.toStatus ?? null,
        occurredAt: event.occurredAt,
        driverId: null,
        driverFullName: null,
      })),
      ...deliveryEvents.map((event) => ({
        source: 'DELIVERY' as const,
        eventType: event.eventType,
        actorType: event.actorType,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        occurredAt: event.occurredAt,
        driverId: event.driverId,
        driverFullName:
          event.driverId && driver?.driverId === event.driverId
            ? driver.fullName
            : null,
      })),
    ].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));

    return {
      id: row.id,
      publicReference: row.publicReference,
      orderReference: row.orderReference,
      customerId: row.customerId,
      merchantBranchId: row.merchantBranchId,
      status: row.status,
      fulfillmentStatus: row.fulfillmentStatus,
      createdAt: row.createdAt,
      confirmedAt: row.confirmedAt,
      completedAt: row.completedAt,
      customerFullName: customer?.fullName ?? null,
      customerAvatarUrl: customer?.avatarUrl ?? null,
      merchantName: merchant?.name ?? null,
      merchantBranchName: branch?.name ?? null,
      customerPayableMinor: financial?.customerPayableMinor ?? null,
      currency: financial?.currency ?? paymentRow?.currency ?? null,
      items: itemRows.map((item) => ({
        id: item.id,
        productId: item.productId,
        productNameSnapshot: item.productNameSnapshot,
        quantity: item.quantity,
        unitPriceMinor: moneyMinorToDecimalString(item.unitPriceMinor),
        lineTotalMinor: moneyMinorToDecimalString(item.lineTotalMinor),
        options: optionsByItem.get(item.id) ?? [],
      })),
      financial,
      deliveryAddress: address
        ? {
            addressText: address.addressText,
            latitude: parseCoordinate(address.latitude),
            longitude: parseCoordinate(address.longitude),
            instructions: address.instructions,
          }
        : null,
      payment: paymentRow
        ? {
            id: paymentRow.id,
            method: paymentRow.method,
            status: paymentRow.status,
            amountMinor: moneyMinorToDecimalString(paymentRow.amountMinor),
            currency: paymentRow.currency,
          }
        : null,
      customer: customer
        ? {
            id: customer.id,
            fullName: customer.fullName,
            avatarUrl: customer.avatarUrl ?? null,
            phone: customerAccount?.phone ?? null,
          }
        : null,
      merchant:
        merchant && branch
          ? {
              merchantId: merchant.id,
              merchantName: merchant.name,
              publicReference: merchant.publicReference,
              branchId: branch.id,
              branchName: branch.name,
              phone: branch.phone,
              addressText: branch.addressText,
              wilayaCode: branch.wilayaCode ?? null,
            }
          : null,
      driver,
      delivery: delivery ? { id: delivery.id, status: delivery.status } : null,
      timeline,
    };
  }

  async listPayments(input: {
    limit?: number;
    offset?: number;
    status?: string;
  }): Promise<AdminPaginatedResult<AdminPaymentListItem>> {
    const query = normalizeListQuery(input);
    const where = input.status
      ? {
          status: input.status as
            'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED',
        }
      : {};
    const counted = await orm(this.db())
      .Payment.where(where)
      .aggregate((agg) => ({ total: agg.count() }));
    const rows = await orm(this.db())
      .Payment.where(where)
      .orderBy((row) => row.createdAt.desc())
      .offset(query.offset)
      .limit(query.limit)
      .all();
    return pageResult(
      rows.map((row) => ({
        id: row.id,
        orderId: row.orderId,
        method: row.method,
        status: row.status,
        amountMinor: moneyMinorToDecimalString(row.amountMinor),
        currency: row.currency,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      Number(counted.total),
      query,
    );
  }

  async getPayment(id: string): Promise<AdminPaymentListItem> {
    const row = await orm(this.db()).Payment.where({ id }).first();
    if (!row) {
      throw adminNotFound('Payment not found');
    }
    return {
      id: row.id,
      orderId: row.orderId,
      method: row.method,
      status: row.status,
      amountMinor: moneyMinorToDecimalString(row.amountMinor),
      currency: row.currency,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async listRefunds(input: {
    limit?: number;
    offset?: number;
    status?: string;
    orderId?: string;
  }): Promise<AdminPaginatedResult<AdminRefundListItem>> {
    const query = normalizeListQuery(input);
    const where: Record<string, unknown> = {};
    if (input.status) {
      where.status = pgVarchar<64>(input.status);
    }
    if (input.orderId) {
      where.orderId = input.orderId;
    }
    const counted = await orm(this.db())
      .Refund.where(where)
      .aggregate((agg) => ({ total: agg.count() }));
    const rows = await orm(this.db())
      .Refund.where(where)
      .orderBy((row) => row.createdAt.desc())
      .offset(query.offset)
      .limit(query.limit)
      .all();
    return pageResult(
      rows.map((row) => ({
        id: row.id,
        orderId: row.orderId,
        paymentTransactionId: row.paymentTransactionId,
        refundMethod: row.refundMethod,
        amountMinor: moneyMinorToDecimalString(row.amountMinor),
        status: row.status,
        reason: row.reason,
        internalNote: row.internalNote,
        requestedByAdminId: row.requestedByAdminId,
        requestedAt: row.requestedAt,
        completedAt: row.completedAt,
        createdAt: row.createdAt,
      })),
      Number(counted.total),
      query,
    );
  }

  async getRefund(id: string): Promise<AdminRefundListItem> {
    const row = await orm(this.db()).Refund.where({ id }).first();
    if (!row) {
      throw adminNotFound('Refund not found');
    }
    return {
      id: row.id,
      orderId: row.orderId,
      paymentTransactionId: row.paymentTransactionId,
      refundMethod: row.refundMethod,
      amountMinor: moneyMinorToDecimalString(row.amountMinor),
      status: row.status,
      reason: row.reason,
      internalNote: row.internalNote,
      requestedByAdminId: row.requestedByAdminId,
      requestedAt: row.requestedAt,
      completedAt: row.completedAt,
      createdAt: row.createdAt,
    };
  }

  async listSettlements(input: {
    limit?: number;
    offset?: number;
    merchantId?: string;
    status?: string;
  }): Promise<AdminPaginatedResult<AdminSettlementListItem>> {
    const query = normalizeListQuery(input);
    const where: Record<string, unknown> = {};
    if (input.merchantId) {
      where.merchantId = input.merchantId;
    }
    if (input.status) {
      where.status = pgVarchar<64>(input.status);
    }
    const counted = await orm(this.db())
      .MerchantSettlement.where(where)
      .aggregate((agg) => ({ total: agg.count() }));
    const rows = await orm(this.db())
      .MerchantSettlement.where(where)
      .orderBy((row) => row.createdAt.desc())
      .offset(query.offset)
      .limit(query.limit)
      .all();
    return pageResult(
      rows.map((row) => ({
        id: row.id,
        merchantId: row.merchantId,
        periodStart: row.periodStart,
        periodEnd: row.periodEnd,
        status: row.status,
        grossSalesMinor: moneyMinorToDecimalString(row.grossSalesMinor),
        commissionMinor: moneyMinorToDecimalString(row.commissionMinor),
        refundAdjustmentsMinor: moneyMinorToDecimalString(
          row.refundAdjustmentsMinor,
        ),
        manualAdjustmentsMinor: moneyMinorToDecimalString(
          row.manualAdjustmentsMinor,
        ),
        netPayableMinor: moneyMinorToDecimalString(row.netPayableMinor),
        paidAt: row.paidAt,
        createdAt: row.createdAt,
      })),
      Number(counted.total),
      query,
    );
  }

  async getSettlement(id: string): Promise<AdminSettlementListItem> {
    const row = await orm(this.db()).MerchantSettlement.where({ id }).first();
    if (!row) {
      throw adminNotFound('Settlement not found');
    }
    return {
      id: row.id,
      merchantId: row.merchantId,
      periodStart: row.periodStart,
      periodEnd: row.periodEnd,
      status: row.status,
      grossSalesMinor: moneyMinorToDecimalString(row.grossSalesMinor),
      commissionMinor: moneyMinorToDecimalString(row.commissionMinor),
      refundAdjustmentsMinor: moneyMinorToDecimalString(
        row.refundAdjustmentsMinor,
      ),
      manualAdjustmentsMinor: moneyMinorToDecimalString(
        row.manualAdjustmentsMinor,
      ),
      netPayableMinor: moneyMinorToDecimalString(row.netPayableMinor),
      paidAt: row.paidAt,
      createdAt: row.createdAt,
    };
  }

  async listPromotions(input: {
    limit?: number;
    offset?: number;
    active?: boolean;
  }): Promise<AdminPaginatedResult<AdminPromotionListItem>> {
    const query = normalizeListQuery(input);
    const where = input.active === undefined ? {} : { active: input.active };
    const counted = await orm(this.db())
      .Promotion.where(where)
      .aggregate((agg) => ({ total: agg.count() }));
    const rows = await orm(this.db())
      .Promotion.where(where)
      .orderBy((row) => row.createdAt.desc())
      .offset(query.offset)
      .limit(query.limit)
      .all();
    return pageResult(
      rows.map((row) => ({
        id: row.id,
        code: row.code,
        type: row.type,
        value: adminPromotionListValue(row.type, row.value),
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        active: row.active,
        customerDiscoverable: Boolean(row.customerDiscoverable),
        customerLabel:
          row.customerLabel == null ? null : String(row.customerLabel),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      Number(counted.total),
      query,
    );
  }

  async getPromotion(id: string): Promise<AdminPromotionListItem> {
    const row = await orm(this.db()).Promotion.where({ id }).first();
    if (!row) {
      throw adminNotFound('Promotion not found');
    }
    return {
      id: row.id,
      code: row.code,
      type: row.type,
      value: adminPromotionListValue(row.type, row.value),
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      active: row.active,
      customerDiscoverable: Boolean(row.customerDiscoverable),
      customerLabel:
        row.customerLabel == null ? null : String(row.customerLabel),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async listCodRemittances(input: {
    limit?: number;
    offset?: number;
    driverId?: string;
    status?: string;
  }): Promise<AdminPaginatedResult<AdminCodRemittanceListItem>> {
    const query = normalizeListQuery(input);
    const where: Record<string, unknown> = {};
    if (input.driverId) {
      where.driverId = input.driverId;
    }
    if (input.status) {
      where.status = pgVarchar<64>(input.status);
    }
    const counted = await orm(this.db())
      .CodRemittance.where(where)
      .aggregate((agg) => ({ total: agg.count() }));
    const rows = await orm(this.db())
      .CodRemittance.where(where)
      .orderBy((row) => row.createdAt.desc())
      .offset(query.offset)
      .limit(query.limit)
      .all();
    return pageResult(
      rows.map((row) => ({
        id: row.id,
        driverId: row.driverId,
        submittedAmountMinor: moneyMinorToDecimalString(
          row.submittedAmountMinor,
        ),
        confirmedAmountMinor: moneyMinorToDecimalString(
          row.confirmedAmountMinor,
        ),
        status: row.status,
        reference: row.reference,
        submittedAt: row.submittedAt,
        confirmedAt: row.confirmedAt,
        createdAt: row.createdAt,
      })),
      Number(counted.total),
      query,
    );
  }

  async getCodRemittance(id: string): Promise<AdminCodRemittanceListItem> {
    const row = await orm(this.db()).CodRemittance.where({ id }).first();
    if (!row) {
      throw adminNotFound('COD remittance not found');
    }
    return {
      id: row.id,
      driverId: row.driverId,
      submittedAmountMinor: moneyMinorToDecimalString(row.submittedAmountMinor),
      confirmedAmountMinor: moneyMinorToDecimalString(row.confirmedAmountMinor),
      status: row.status,
      reference: row.reference,
      submittedAt: row.submittedAt,
      confirmedAt: row.confirmedAt,
      createdAt: row.createdAt,
    };
  }
}
