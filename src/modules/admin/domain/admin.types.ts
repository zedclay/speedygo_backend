export type CurrentAdminContext = {
  adminProfileId: string;
  accountId: string;
  sessionId: string;
  displayName: string;
  roleId: string;
  roleName: string;
  permissions: string[];
  /** Admin UI + IN_APP notification emit locale (AdminProfile.preferred_locale). */
  preferredLocale: 'fr' | 'ar';
};

export const ADMIN_LIST_DEFAULT_LIMIT = 50;
export const ADMIN_LIST_MAX_LIMIT = 100;
export const ADMIN_LIST_MAX_OFFSET = 10_000;

export type AdminListQuery = {
  limit: number;
  offset: number;
};

export type AdminMerchantListItem = {
  id: string;
  name: string;
  status: string;
  verifiedAt: string | null;
  publicReference: string;
  createdAt: string;
};

export type AdminMerchantQueueItem = AdminMerchantListItem & {
  verificationReady: boolean;
  verificationSubmitted: boolean;
};

export type AdminDriverListItem = {
  id: string;
  fullName: string;
  verificationStatus: string;
  approvedAt: string | null;
  createdAt: string;
};

/** Admin Web driver verification package — no storage keys / file URLs. */
export type AdminDriverVerificationPackage = {
  driverId: string;
  fullName: string;
  verificationStatus: string;
  approvedAt: string | null;
  createdAt: string;
  documents: Array<{
    id: string;
    type: string;
    status: string;
    expiryDate: string | null;
  }>;
  vehicle: {
    type: string;
    plateNumber: string;
    model: string;
  } | null;
};

export type AdminCustomerListItem = {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  phone: string | null;
  /** Account.status (Account-wide; CustomerProfile has no status column). */
  accountStatus: string;
  createdAt: string;
};

export type AdminCustomerColocated = {
  hasAdminProfile: boolean;
  hasDriverProfile: boolean;
  hasMerchantMembership: boolean;
};

export type AdminCustomerDetail = AdminCustomerListItem & {
  accountId: string;
  colocated: AdminCustomerColocated;
};

export type AdminCustomerAddressItem = {
  id: string;
  customerId: string;
  label: string;
  addressText: string;
  latitude: number;
  longitude: number;
  isDefault: boolean;
  building: string | null;
  floor: string | null;
  entrance: string | null;
  landmark: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminCustomerComplaintItem = {
  id: string;
  publicReference: string;
  subject: string | null;
  topicCode: string | null;
  status: string;
  priority: string;
  createdAt: string;
  updatedAt: string;
};

export type AdminCustomerLifecycleResult = {
  customerId: string;
  accountId: string;
  accountStatus: string;
  alreadyApplied: boolean;
  sessionsRevoked: number;
  colocated: AdminCustomerColocated;
};

export type AdminCustomerInternalNoteItem = {
  id: string;
  customerId: string;
  adminId: string;
  authorDisplayName: string;
  category: string;
  body: string;
  createdAt: string;
};

export type AdminOrderListItem = {
  id: string;
  publicReference: string;
  orderReference: string;
  customerId: string;
  merchantBranchId: string;
  status: string;
  fulfillmentStatus: string;
  createdAt: string;
  confirmedAt: string | null;
  completedAt: string | null;
};

/** Immutable OrderFinancialSnapshot fields for Admin order detail (string minor units). */
export type AdminOrderFinancialSnapshot = {
  currency: string;
  grossMerchandiseSubtotalMinor: string;
  merchantDiscountMinor: string;
  platformDiscountMinor: string;
  totalDiscountMinor: string;
  commissionBaseMinor: string;
  merchantCommissionRateBps: number;
  merchantCommissionAmountMinor: string;
  merchantNetAmountMinor: string;
  customerDeliveryFeeMinor: string;
  driverRemunerationMinor: string;
  speedyGoDeliveryShareMinor: string;
  serviceFeeMinor: string;
  customerPayableMinor: string;
  commissionRuleId: string;
  pricingRuleId: string;
  createdAt: string;
};

export type AdminOrderDetail = AdminOrderListItem & {
  customerFullName: string | null;
  customerAvatarUrl: string | null;
  merchantName: string | null;
  merchantBranchName: string | null;
  customerPayableMinor: string | null;
  currency: string | null;
  items: Array<{
    id: string;
    productId: string | null;
    productNameSnapshot: string;
    quantity: number;
    unitPriceMinor: string;
    lineTotalMinor: string;
    options: Array<{
      optionNameSnapshot: string;
      additionalPriceMinor: string;
    }>;
  }>;
  financial: AdminOrderFinancialSnapshot | null;
  deliveryAddress: {
    addressText: string;
    latitude: number;
    longitude: number;
    instructions: string | null;
  } | null;
  payment: {
    id: string;
    method: string;
    status: string;
    amountMinor: string;
    currency: string;
  } | null;
  customer: {
    id: string;
    fullName: string;
    avatarUrl: string | null;
    phone: string | null;
  } | null;
  merchant: {
    merchantId: string;
    merchantName: string;
    publicReference: string;
    branchId: string;
    branchName: string;
    phone: string;
    addressText: string;
    wilayaCode: string | null;
  } | null;
  driver: {
    driverId: string;
    fullName: string;
    assignmentStatus: string;
    deliveryStatus: string;
  } | null;
  delivery: { id: string; status: string } | null;
  timeline: Array<{
    source: 'ORDER_STATUS' | 'DELIVERY';
    eventType: string;
    actorType: string | null;
    fromStatus: string | null;
    toStatus: string | null;
    occurredAt: string;
    driverId: string | null;
    driverFullName: string | null;
  }>;
};


export type AdminMerchantBranchStoreItem = {
  id: string;
  merchantId: string;
  name: string;
  phone: string;
  addressText: string;
  wilayaCode: string | null;
  communeId: number | null;
  /** Branch operationalStatus — distinct from Merchant.status. */
  operationalStatus: string;
  description: string | null;
  nameAr: string | null;
  publicEmail: string | null;
  availability: {
    hoursConfigured: boolean;
    acceptingOrders: boolean;
    availabilityMode: string;
    effectiveMode: string;
    closedUntil: string | null;
    reasonCode: string | null;
    customerMessage: string | null;
    timezone: string;
    currentClosesAt: string | null;
    nextOpenAt: string | null;
  };
};

export type AdminPaymentListItem = {
  id: string;
  orderId: string;
  method: string;
  status: string;
  amountMinor: string;
  currency: string;
  createdAt: string;
  updatedAt: string;
};

export type AdminRefundListItem = {
  id: string;
  orderId: string;
  paymentTransactionId: string | null;
  refundMethod: string;
  amountMinor: string;
  status: string;
  reason: string;
  internalNote: string | null;
  requestedByAdminId: string | null;
  requestedAt: string;
  completedAt: string | null;
  createdAt: string;
};

export type AdminSettlementListItem = {
  id: string;
  merchantId: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  grossSalesMinor: string;
  commissionMinor: string;
  refundAdjustmentsMinor: string;
  manualAdjustmentsMinor: string;
  netPayableMinor: string;
  paidAt: string | null;
  createdAt: string;
};

export type AdminPromotionListItem = {
  id: string;
  code: string;
  type: string;
  /** Rate BPS for percentage promos; fixed discount minor (string) for FIXED_MINOR types. */
  value: number | string;
  startsAt: string;
  endsAt: string;
  active: boolean;
  customerDiscoverable: boolean;
  customerLabel: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminCodRemittanceListItem = {
  id: string;
  driverId: string;
  submittedAmountMinor: string;
  confirmedAmountMinor: string;
  status: string;
  reference: string;
  submittedAt: string;
  confirmedAt: string | null;
  createdAt: string;
};

export type AdminAuditListItem = {
  id: string;
  adminId: string;
  action: string;
  targetType: string;
  targetId: string;
  beforeJson: unknown;
  afterJson: unknown;
  ipAddress: string | null;
  sessionId: string | null;
  createdAt: string;
};

export type AdminAuditListQuery = AdminListQuery & {
  adminId?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
  createdFrom?: string;
  createdTo?: string;
};

export type AdminPaginatedResult<T> = {
  items: T[];
  total: number;
  limit: number;
  offset: number;
};
