import { Inject, Injectable } from '@nestjs/common';
import {
  CHECKOUT_CLOCK,
  type CheckoutClock,
} from '../../checkout/domain/checkout.clock';
import {
  checkoutAddressNotFound,
  checkoutAddressOutsideZone,
  checkoutDeliveryZoneAmbiguous,
  checkoutPricingRuleNotFound,
} from '../../checkout/domain/checkout.errors';
import {
  selectApplicablePricingRules,
  requireSinglePricingRule,
} from '../../checkout/domain/checkout.policy';
import { CheckoutRepository } from '../../checkout/infrastructure/checkout.repository';
import { moneyMinorToDecimalString } from '../../../common/money/money-minor';
import { hasValidCoordinates } from '../../customers/domain/customer.types';
import {
  customerAddressNotFound,
  customerProfileNotFound,
} from '../../customers/domain/customer.errors';
import { MerchantProductImageService } from './merchant-product-image.service';
import { MerchantBranchCoverService } from '../../merchants/application/merchant-branch-cover.service';
import { OpeningHoursService } from '../../merchants/application/opening-hours.service';
import { OPENING_HOURS_TIMEZONE } from '../../merchants/domain/opening-hours.constants';
import type { OpeningHoursEvaluation } from '../../merchants/domain/opening-hours.evaluator';
import { captureOpenNowLocalParts } from '../../merchants/domain/opening-hours.open-now-filter';
import {
  commerceVerticalInactive,
  commerceVerticalNotFound,
} from '../domain/commerce-vertical.errors';
import type { CustomerCommerceVerticalView } from '../domain/commerce-vertical.types';
import {
  customerProductNotFound,
  customerStorefrontNotFound,
} from '../domain/customer-catalog.errors';
import {
  coverageForBranchAgainstPin,
  normalizeCustomerCatalogPagination,
  normalizeCustomerCatalogSearchQuery,
  resolveCustomerCatalogSort,
  resolvePinCoverage,
  type PinCoverageResolution,
} from '../domain/customer-catalog.policy';
import type {
  CustomerCatalogPage,
  CustomerCatalogSearchResult,
  CustomerCategorySummary,
  CustomerProductDetail,
  CustomerProductSummary,
  CustomerStorefrontDetail,
  CustomerStorefrontSummary,
  DeliveryCoverage,
} from '../domain/customer-catalog.types';
import { CommerceVerticalRepository } from '../infrastructure/commerce-vertical.repository';
import { CustomerCatalogRepository } from '../infrastructure/customer-catalog.repository';

@Injectable()
export class CustomerCatalogService {
  constructor(
    private readonly catalog: CustomerCatalogRepository,
    private readonly openingHours: OpeningHoursService,
    @Inject(CHECKOUT_CLOCK) private readonly clock: CheckoutClock,
    private readonly verticals: CommerceVerticalRepository,
    private readonly covers: MerchantBranchCoverService,
    private readonly productImages: MerchantProductImageService,
    private readonly checkoutRepo: CheckoutRepository,
  ) {}

  async listCommerceVerticals(
    accountId: string,
  ): Promise<{ items: CustomerCommerceVerticalView[] }> {
    await this.requireCustomerProfile(accountId);
    const rows = await this.verticals.listActive();
    return {
      items: rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        iconKey: row.iconKey,
        sortOrder: row.sortOrder,
      })),
    };
  }

  async listStorefronts(
    accountId: string,
    query: {
      limit?: number;
      offset?: number;
      sort?: string;
      verticalId?: string;
      openNow?: boolean;
      addressId?: string;
    },
  ): Promise<CustomerCatalogPage<CustomerStorefrontSummary>> {
    const profileId = await this.requireCustomerProfile(accountId);
    resolveCustomerCatalogSort(query.sort);
    const page = normalizeCustomerCatalogPagination(query);
    if (query.verticalId) {
      const vertical = await this.verticals.findById(query.verticalId);
      if (!vertical) {
        throw commerceVerticalNotFound();
      }
      if (!vertical.active) {
        throw commerceVerticalInactive();
      }
    }
    // One captured "now" for openNow SQL filter + hours enrichment so totals agree.
    const now = this.clock.now();
    const openNowLocal =
      query.openNow === true ? captureOpenNowLocalParts(now) : undefined;
    const result = await this.catalog.listStorefronts({
      ...page,
      verticalId: query.verticalId,
      openNowLocal,
    });
    const hours = await this.openingHours.evaluateBranches(
      result.items.map((item) => item.branchId),
      now,
    );
    const pin = await this.resolvePinCoverageForProfile(
      profileId,
      query.addressId,
    );
    let estimatedDeliveryFeeMinor: string | null = null;
    if (query.addressId && pin.coverage.reason === 'INSIDE') {
      estimatedDeliveryFeeMinor = await this.estimateDeliveryFeeForOwnedAddress(
        profileId,
        query.addressId,
      );
    }
    return {
      ...result,
      ...(query.addressId ? { coverage: pin.coverage } : {}),
      items: result.items.map((item) =>
        ({
          ...this.mergeHours(item, hours.get(item.branchId)),
          estimatedDeliveryFeeMinor,
        }),
      ),
    };
  }

  async getStorefront(
    accountId: string,
    branchId: string,
  ): Promise<CustomerStorefrontDetail> {
    await this.requireCustomerProfile(accountId);
    const storefront = await this.catalog.findVisibleStorefront(branchId);
    if (!storefront) {
      throw customerStorefrontNotFound();
    }
    const now = this.clock.now();
    const projection = await this.openingHours.getCustomerProjection(
      branchId,
      now,
      { includeDays: true },
    );
    return {
      ...this.mergeHours(storefront, projection),
      days: projection.days ?? [],
    };
  }

  async listCategories(
    accountId: string,
    branchId: string,
  ): Promise<{ branchId: string; items: CustomerCategorySummary[] }> {
    await this.requireCustomerProfile(accountId);
    const storefront = await this.catalog.findVisibleStorefront(branchId);
    if (!storefront) {
      throw customerStorefrontNotFound();
    }
    const items = await this.catalog.listVisibleCategories(branchId);
    return { branchId, items };
  }

  async listProducts(
    accountId: string,
    branchId: string,
    query: {
      limit?: number;
      offset?: number;
      categoryId?: string;
      sort?: string;
    },
  ): Promise<CustomerCatalogPage<CustomerProductSummary>> {
    await this.requireCustomerProfile(accountId);
    resolveCustomerCatalogSort(query.sort);
    const page = normalizeCustomerCatalogPagination(query);
    const storefront = await this.catalog.findVisibleStorefront(branchId);
    if (!storefront) {
      throw customerStorefrontNotFound();
    }
    return this.catalog.listVisibleProducts({
      branchId,
      categoryId: query.categoryId,
      ...page,
    });
  }

  async getProduct(
    accountId: string,
    branchId: string,
    productId: string,
  ): Promise<CustomerProductDetail> {
    await this.requireCustomerProfile(accountId);
    const product = await this.catalog.findVisibleProductDetail(
      branchId,
      productId,
    );
    if (!product) {
      throw customerProductNotFound();
    }
    return product;
  }

  async readCover(
    accountId: string,
    branchId: string,
    variant: 'full' | 'card' = 'full',
  ): Promise<{ body: Buffer; contentType: string }> {
    await this.requireCustomerProfile(accountId);
    const storefront = await this.catalog.findVisibleStorefront(branchId);
    if (!storefront) {
      throw customerStorefrontNotFound();
    }
    return this.covers.readCustomerCover(branchId, variant);
  }

  async readProductImage(
    accountId: string,
    branchId: string,
    productId: string,
    variant: 'full' | 'card' = 'full',
  ): Promise<{ body: Buffer; contentType: string }> {
    await this.requireCustomerProfile(accountId);
    const product = await this.catalog.findVisibleProductDetail(
      branchId,
      productId,
    );
    if (!product) {
      throw customerProductNotFound();
    }
    return this.productImages.readCustomerImage(productId, variant);
  }

  async readProductGalleryImage(
    accountId: string,
    branchId: string,
    productId: string,
    imageId: string,
  ): Promise<{ body: Buffer; contentType: string }> {
    await this.requireCustomerProfile(accountId);
    const product = await this.catalog.findVisibleProductDetail(
      branchId,
      productId,
    );
    if (!product) {
      throw customerProductNotFound();
    }
    return this.productImages.readGalleryImage(productId, imageId);
  }

  async search(
    accountId: string,
    query: { q: string; limit?: number; offset?: number; sort?: string },
  ): Promise<CustomerCatalogSearchResult> {
    await this.requireCustomerProfile(accountId);
    resolveCustomerCatalogSort(query.sort);
    const normalizedQ = normalizeCustomerCatalogSearchQuery(query.q);
    const page = normalizeCustomerCatalogPagination(query);
    const result = await this.catalog.search({
      query: normalizedQ,
      ...page,
    });
    const branchIds = [
      ...new Set(result.items.map((hit) => hit.storefront.branchId)),
    ];
    const now = this.clock.now();
    const hours = await this.openingHours.evaluateBranches(branchIds, now);
    return {
      ...result,
      items: result.items.map((hit) => ({
        ...hit,
        storefront: this.mergeHours(
          hit.storefront,
          hours.get(hit.storefront.branchId),
        ),
      })),
    };
  }

  private mergeHours(
    storefront: Omit<
      CustomerStorefrontSummary,
      | 'hoursConfigured'
      | 'isOpenNow'
      | 'timezone'
      | 'currentClosesAt'
      | 'nextOpenAt'
    > &
      Partial<CustomerStorefrontSummary>,
    evaluation: OpeningHoursEvaluation | undefined,
  ): CustomerStorefrontSummary {
    const hours = evaluation ?? {
      hoursConfigured: false,
      isOpenNow: false,
      timezone: OPENING_HOURS_TIMEZONE,
      currentClosesAt: null,
      nextOpenAt: null,
    };
    return {
      branchId: storefront.branchId,
      branchName: storefront.branchName,
      addressText: storefront.addressText,
      latitude: storefront.latitude,
      longitude: storefront.longitude,
      merchantId: storefront.merchantId,
      merchantName: storefront.merchantName,
      merchantPublicReference: storefront.merchantPublicReference,
      coverImageUrl: storefront.coverImageUrl ?? null,
      hoursConfigured: hours.hoursConfigured,
      isOpenNow: hours.isOpenNow,
      timezone: hours.timezone,
      currentClosesAt: hours.currentClosesAt
        ? hours.currentClosesAt.toISOString()
        : null,
      nextOpenAt: hours.nextOpenAt ? hours.nextOpenAt.toISOString() : null,
    };
  }

  /**
   * Resolve owned-pin delivery coverage for favorites/list annotations.
   * Unowned addressId → CUSTOMER_ADDRESS_NOT_FOUND. Zone ids stay internal.
   */
  async resolveOwnedPinCoverage(
    accountId: string,
    addressId?: string,
  ): Promise<PinCoverageResolution> {
    const profileId = await this.requireCustomerProfile(accountId);
    return this.resolvePinCoverageForProfile(profileId, addressId);
  }

  async coverageForStorefront(
    storefront: Pick<CustomerStorefrontSummary, 'latitude' | 'longitude'>,
    pin: PinCoverageResolution,
  ): Promise<DeliveryCoverage> {
    if (pin.coverage.reason !== 'INSIDE' || !pin.zoneId) {
      return pin.coverage;
    }
    const zones = await this.checkoutRepo.findCoveringZones(
      storefront.latitude,
      storefront.longitude,
    );
    return coverageForBranchAgainstPin({
      pin,
      branchZoneIds: zones.map((zone) => zone.id),
    });
  }

  /**
   * Estimate delivery fee for a branch from a customer address.
   * Reuses the same delivery-zone + pricing-rule logic as checkout preview.
   * Stateless: no order, cart, or reservation is created.
   * Returns `estimatedDeliveryFeeMinor` as an exact decimal string (minor units).
   */
  async estimateDeliveryFee(
    accountId: string,
    branchId: string,
    addressId: string,
  ): Promise<{ estimatedDeliveryFeeMinor: string }> {
    const profileId = await this.requireCustomerProfile(accountId);

    const address = await this.checkoutRepo.findOwnedAddress(
      profileId,
      addressId,
    );
    if (!address) {
      throw checkoutAddressNotFound();
    }
    if (!hasValidCoordinates(address.latitude, address.longitude)) {
      throw checkoutAddressNotFound();
    }

    // Verify the branch is visible (reuse storefront lookup).
    const branch = await this.catalog.findVisibleStorefront(branchId);
    if (!branch) {
      throw customerStorefrontNotFound();
    }
    return {
      estimatedDeliveryFeeMinor: await this.estimateDeliveryFeeForOwnedAddress(
        profileId,
        addressId,
      ),
    };
  }

  private async estimateDeliveryFeeForOwnedAddress(
    profileId: string,
    addressId: string,
  ): Promise<string> {
    const address = await this.checkoutRepo.findOwnedAddress(profileId, addressId);
    if (!address) {
      throw checkoutAddressNotFound();
    }
    if (!hasValidCoordinates(address.latitude, address.longitude)) {
      throw checkoutAddressNotFound();
    }

    const zones = await this.checkoutRepo.findCoveringZones(
      address.latitude,
      address.longitude,
    );
    if (zones.length === 0) {
      throw checkoutAddressOutsideZone();
    }
    if (zones.length > 1) {
      throw checkoutDeliveryZoneAmbiguous();
    }
    const zone = zones[0];

    const decisionAt = this.clock.now();
    const applicable = selectApplicablePricingRules(
      await this.checkoutRepo.listActivePricingRules(zone.id),
      decisionAt,
    );
    // requireSinglePricingRule throws checkoutPricingRuleNotFound when empty
    // or checkoutPricingConfigurationInvalid when ambiguous.
    const rule = requireSinglePricingRule(applicable);
    return moneyMinorToDecimalString(rule.customerDeliveryFeeMinor);
  }

  private async resolvePinCoverageForProfile(
    profileId: string,
    addressId?: string,
  ): Promise<PinCoverageResolution> {
    if (addressId == null || addressId === '') {
      return resolvePinCoverage({
        addressId,
        coordinatesValid: false,
        zones: [],
      });
    }
    const address = await this.checkoutRepo.findOwnedAddress(
      profileId,
      addressId,
    );
    if (!address) {
      throw customerAddressNotFound();
    }
    const coordinatesValid = hasValidCoordinates(
      address.latitude,
      address.longitude,
    );
    const zones = coordinatesValid
      ? await this.checkoutRepo.findCoveringZones(
          address.latitude,
          address.longitude,
        )
      : [];
    return resolvePinCoverage({
      addressId,
      coordinatesValid,
      zones,
    });
  }

  private async requireCustomerProfile(accountId: string): Promise<string> {
    const profileId = await this.catalog.findProfileIdByAccountId(accountId);
    if (!profileId) {
      throw customerProfileNotFound();
    }
    return profileId;
  }
}
