import type { MerchantDeliveryImpactState } from './merchant-delivery-impact';

export type OrderPaymentMethod = 'COD' | 'ELECTRONIC';

export type OrderStatus = 'CREATED';

export type OrderFulfillmentStatus = 'PENDING_ACCEPTANCE';

export type OrderAddressRecord = {
  id: string;
  customerId: string;
  addressText: string;
  latitude: number;
  longitude: number;
  building: string | null;
  floor: string | null;
  entrance: string | null;
  landmark: string | null;
  /** C02: optional live Address recipient; snapshotted at Order create. */
  recipientName: string | null;
  /** C02: optional live Address recipient phone; not Account.phone. */
  recipientPhone: string | null;
};

export type OrderZoneRecord = {
  id: string;
  name: string;
};

export type OrderCommissionRuleRecord = {
  id: string;
  scope: string;
  merchantId: string | null;
  rateBps: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  active: boolean;
};

export type OrderLineSnapshot = {
  productId: string;
  productNameSnapshot: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
  options: Array<{
    optionNameSnapshot: string;
    additionalPriceMinor: number;
  }>;
  /** C10: kitchen/item note snapshotted from CartItem at order creation. */
  noteSnapshot: string | null;
};

export type OrderFinancialAmounts = {
  currency: string;
  grossMerchandiseSubtotalMinor: number;
  merchantDiscountMinor: number;
  platformDiscountMinor: number;
  totalDiscountMinor: number;
  commissionBaseMinor: number;
  merchantCommissionRateBps: number;
  merchantCommissionAmountMinor: number;
  merchantNetAmountMinor: number;
  customerDeliveryFeeMinor: number;
  driverRemunerationMinor: number;
  speedyGoDeliveryShareMinor: number;
  serviceFeeMinor: number;
  customerPayableMinor: number;
  commissionRuleId: string;
  pricingRuleId: string;
};

export type CreateOrderInput = {
  addressId: string;
  paymentMethod: string;
  expectedMerchandiseSubtotalMinor: number;
  expectedDeliveryFeeMinor: number;
  expectedCustomerTotalMinor: number;
  promoCode?: string;
};

export type OrderListQuery = {
  limit: number;
  offset: number;
};

export type OrderItemOptionView = {
  optionNameSnapshot: string;
  additionalPriceMinor: string;
};

export type OrderItemView = {
  id: string;
  productId: string | null;
  productNameSnapshot: string;
  quantity: number;
  unitPriceMinor: string;
  lineTotalMinor: string;
  /** C10: kitchen/item note snapshotted at order creation. Null = no note. */
  noteSnapshot: string | null;
  options: OrderItemOptionView[];
};

export type OrderAddressSnapshotView = {
  addressText: string;
  latitude: number;
  longitude: number;
  instructions: string | null;
  building: string | null;
  floor: string | null;
  entrance: string | null;
  landmark: string | null;
  /** C02: frozen recipient at Order create. Null = none / legacy. */
  recipientName: string | null;
  /** C02: frozen recipient phone at Order create. Null = none / legacy. */
  recipientPhone: string | null;
};

export type OrderCustomerFinancialView = {
  currency: string;
  merchandiseSubtotalMinor: string;
  deliveryFeeMinor: string;
  customerTotalMinor: string;
};

export type OrderSummaryView = {
  id: string;
  publicReference: string;
  /** Short human reference (SG-000123). Display only; APIs stay keyed by id. */
  orderReference: string;
  status: string;
  fulfillmentStatus: string;
  paymentMethod: string;
  createdAt: string;
  financial: OrderCustomerFinancialView;
};

export type OrderDetailView = OrderSummaryView & {
  merchantBranchId: string;
  items: OrderItemView[];
  deliveryAddress: OrderAddressSnapshotView;
};

export type OrderListView = {
  items: OrderSummaryView[];
  limit: number;
  offset: number;
  total: number;
};

export type MerchantOrderListQuery = {
  limit: number;
  offset: number;
  branchId?: string;
  orderStatus?: string;
  fulfillmentStatus?: string;
};

export type MerchantOrderFinancialView = {
  currency: string;
  grossMerchandiseSubtotalMinor: string;
  merchantDiscountMinor: string;
  merchantCommissionRateBps: number;
  merchantCommissionAmountMinor: string;
  merchantNetAmountMinor: string;
  deliveryFeeMinor: string;
};

export type MerchantOrderPaymentView = {
  method: string;
  status: string;
};

export type MerchantOrderStatusEventView = {
  eventType: string;
  actorType: string;
  fromStatus: string | null;
  toStatus: string;
  occurredAt: string;
};

export type MerchantOrderSummaryView = {
  id: string;
  publicReference: string;
  orderReference: string;
  status: string;
  fulfillmentStatus: string;
  merchantBranchId: string;
  createdAt: string;
  confirmedAt: string | null;
  customerFullName: string | null;
  payment: MerchantOrderPaymentView;
  financial: MerchantOrderFinancialView;
  preparationMinutes: number | null;
  originalPreparationMinutes: number | null;
  estimatedReadyAt: string | null;
  originalEstimatedReadyAt: string | null;
  preparationEstimateVersion: number;
  isPreparationLate: boolean;
};

export type MerchantOrderDetailView = MerchantOrderSummaryView & {
  items: OrderItemView[];
  deliveryAddress: OrderAddressSnapshotView;
  statusHistory: MerchantOrderStatusEventView[];
  cancellation: {
    reason: string;
    /** Structured Merchant reject code; null for legacy cancellations. */
    reasonCode: string | null;
    cancelledAt: string;
  } | null;
  /** Whole minutes past estimatedReadyAt when late; null otherwise. */
  delayMinutes: number | null;
  latestPreparationRevision: MerchantPreparationRevisionView | null;
  deliveryImpact: MerchantDeliveryImpactView | null;
};

export type MerchantPreparationRevisionView = {
  revisionNumber: number;
  addMinutes: number;
  reason: string | null;
  createdAt: string;
};

export type MerchantDeliveryImpactView = {
  state: MerchantDeliveryImpactState;
  /** Persisted Delivery.status, or null when no Delivery row exists. */
  deliveryStatus: string | null;
};

export type MerchantOrderListView = {
  items: MerchantOrderSummaryView[];
  limit: number;
  offset: number;
  total: number;
};

/** Merchant Order money visible to every MerchantMember role. */
export type MerchantOrderOperationalFinancialView = Pick<
  MerchantOrderFinancialView,
  'currency' | 'grossMerchandiseSubtotalMinor' | 'deliveryFeeMinor'
>;

/**
 * Role-projected financial block. Restricted keys are absent (not zero, not
 * null) when financialAccess is ROLE_RESTRICTED.
 */
export type MerchantOrderVisibleFinancialView =
  MerchantOrderOperationalFinancialView &
    Partial<
      Omit<
        MerchantOrderFinancialView,
        keyof MerchantOrderOperationalFinancialView
      >
    >;

export type MerchantOrderFinancialAccess = 'GRANTED' | 'ROLE_RESTRICTED';

type RoleProjected<T extends { financial: MerchantOrderFinancialView }> = Omit<
  T,
  'financial'
> & {
  financialAccess: MerchantOrderFinancialAccess;
  financial: MerchantOrderVisibleFinancialView;
};

export type MerchantOrderSummaryResponseView =
  RoleProjected<MerchantOrderSummaryView>;

export type MerchantOrderDetailResponseView =
  RoleProjected<MerchantOrderDetailView>;

export type MerchantOrderListResponseView = {
  items: MerchantOrderSummaryResponseView[];
  limit: number;
  offset: number;
  total: number;
};

/**
 * Customer cancellation response.
 * refundRequired means durable Refund workflow intent — not money returned.
 * Never set refunded=true; clients must use refundStatus === REFUNDED + completedAt via Refunds API.
 */
export type CustomerOrderCancellationView = {
  orderId: string;
  orderStatus: string;
  cancellationAccepted: boolean;
  refundRequired: boolean;
  refundId: string | null;
  refundStatus: string | null;
  refundAmountMinor: string | null;
  cancelledAt: string | null;
};

export type PersistCreatedOrderInput = {
  orderId: string;
  publicReference: string;
  customerId: string;
  accountId: string;
  merchantBranchId: string;
  deliveryZoneId: string;
  cartId: string;
  paymentMethod: OrderPaymentMethod;
  address: OrderAddressRecord;
  lines: OrderLineSnapshot[];
  financial: OrderFinancialAmounts;
};
