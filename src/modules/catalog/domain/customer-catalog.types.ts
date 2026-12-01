export type DeliveryCoverageReason =
  | 'UNFILTERED'
  | 'INSIDE'
  | 'OUTSIDE'
  | 'AMBIGUOUS';

export type DeliveryCoverage = {
  inCoverage: boolean;
  zoneCount: number;
  reason: DeliveryCoverageReason;
};

export type CustomerStorefrontHours = {
  hoursConfigured: boolean;
  isOpenNow: boolean;
  timezone: string;
  currentClosesAt: string | null;
  nextOpenAt: string | null;
};

export type CustomerStorefrontPublicDay = {
  dayOfWeek: number;
  intervals: Array<{
    opens: string;
    closes: string;
    opensMinute: number;
    closesMinute: number;
    closesNextDay: boolean;
  }>;
};

export type CustomerStorefrontSummary = {
  branchId: string;
  branchName: string;
  addressText: string;
  latitude: number;
  longitude: number;
  merchantId: string;
  merchantName: string;
  merchantPublicReference: string;
  /** Authenticated Customer path, or null when no cover is bound. */
  coverImageUrl: string | null;
  hoursConfigured: boolean;
  isOpenNow: boolean;
  timezone: string;
  currentClosesAt: string | null;
  nextOpenAt: string | null;
  /** Exact customer delivery fee hint for the selected address, when requested. */
  estimatedDeliveryFeeMinor?: string | null;
  /**
   * Per-storefront delivery coverage vs the current owned pin.
   * Present on favorites list; optional on catalog list when addressId is set.
   * Never a stored favorite flag. Customer-safe: no zone ids or names.
   */
  coverage?: DeliveryCoverage;
};

export type CustomerStorefrontDetail = CustomerStorefrontSummary & {
  days: CustomerStorefrontPublicDay[];
};

export type CustomerCategorySummary = {
  categoryId: string;
  name: string;
  sortOrder: number;
};

export type CustomerProductSummary = {
  /** Exact Product.id accepted by POST /api/v1/customer/cart/items */
  productId: string;
  branchId: string;
  categoryId: string;
  name: string;
  description: string | null;
  /** Informational current catalog price; Checkout remains authoritative. */
  priceMinor: string;
  /** Authenticated Customer path for the cover image, or null when unbound. */
  imageUrl: string | null;
  /**
   * C09: ordered gallery paths for all images bound to this product.
   * Cover is first. Empty array when no images are bound.
   * For product lists this equals [imageUrl] when imageUrl is non-null, otherwise [].
   */
  images: string[];
};

export type CustomerProductOption = {
  optionId: string;
  name: string;
  additionalPriceMinor: string;
  available: boolean;
};

export type CustomerProductOptionGroup = {
  optionGroupId: string;
  name: string;
  required: boolean;
  minSelections: number;
  maxSelections: number;
  options: CustomerProductOption[];
};

export type CustomerProductDetail = CustomerProductSummary & {
  optionGroups: CustomerProductOptionGroup[];
};

export type CustomerCatalogPage<T> = {
  items: T[];
  limit: number;
  offset: number;
  total: number;
  /** Pin coverage when addressId was supplied. Customer-safe (no zone ids). */
  coverage?: DeliveryCoverage;
};

export type CustomerCatalogSearchHit =
  | {
      type: 'STOREFRONT';
      storefront: CustomerStorefrontSummary;
    }
  | {
      type: 'PRODUCT';
      product: CustomerProductSummary;
      storefront: CustomerStorefrontSummary;
    };

export type CustomerCatalogSearchResult =
  CustomerCatalogPage<CustomerCatalogSearchHit>;
