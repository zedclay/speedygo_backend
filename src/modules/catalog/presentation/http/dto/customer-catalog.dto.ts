import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MONEY_MINOR_NONNEGATIVE_DECIMAL_STRING_PATTERN } from '../../../../../common/money/money-minor';
import {
  CUSTOMER_CATALOG_LIST_DEFAULT_LIMIT,
  CUSTOMER_CATALOG_LIST_MAX_LIMIT,
  CUSTOMER_CATALOG_LIST_MAX_OFFSET,
  CUSTOMER_CATALOG_SEARCH_MAX_LENGTH,
  CUSTOMER_CATALOG_SEARCH_MIN_LENGTH,
  CUSTOMER_CATALOG_SORT_NAME,
} from '../../../domain/customer-catalog.policy';

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

/** Query-string safe: only the literals "true"/"false" coerce; "false" is never truthy. */
function toOptionalBoolean(value: unknown): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (value === true || value === 'true') {
    return true;
  }
  if (value === false || value === 'false') {
    return false;
  }
  return value;
}

export class CustomerCatalogPaginationQueryDto {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: CUSTOMER_CATALOG_LIST_MAX_LIMIT,
    default: CUSTOMER_CATALOG_LIST_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CUSTOMER_CATALOG_LIST_MAX_LIMIT)
  limit?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: CUSTOMER_CATALOG_LIST_MAX_OFFSET,
    default: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(CUSTOMER_CATALOG_LIST_MAX_OFFSET)
  offset?: number;

  @ApiPropertyOptional({
    enum: [CUSTOMER_CATALOG_SORT_NAME],
    default: CUSTOMER_CATALOG_SORT_NAME,
  })
  @IsOptional()
  @IsString()
  sort?: string;
}

export class CustomerStorefrontListQueryDto extends CustomerCatalogPaginationQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'When set, only visible branches explicitly classified to this active commerce vertical',
  })
  @IsOptional()
  @IsUUID()
  verticalId?: string;

  @ApiPropertyOptional({
    description:
      'When true, only storefronts the authoritative opening-hours evaluator considers open at request time. Unconfigured hours are excluded. Does not imply delivery eligibility. Default false/omitted = unfiltered. Query string "false" must not become true.',
    default: false,
  })
  @IsOptional()
  @Transform(({ value }) => toOptionalBoolean(value))
  @IsBoolean()
  openNow?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Owned Customer address id. When set, storefronts include an address-dependent delivery fee hint computed from active pricing rules at request time.',
  })
  @IsOptional()
  @IsUUID()
  addressId?: string;
}

export class CustomerCommerceVerticalResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  iconKey!: string;

  @ApiProperty()
  sortOrder!: number;
}

export class CustomerCommerceVerticalListResponseDto {
  @ApiProperty({ type: [CustomerCommerceVerticalResponseDto] })
  items!: CustomerCommerceVerticalResponseDto[];
}

export class CustomerCatalogProductListQueryDto extends CustomerCatalogPaginationQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;
}

export class CustomerCatalogSearchQueryDto extends CustomerCatalogPaginationQueryDto {
  @ApiProperty({
    minLength: CUSTOMER_CATALOG_SEARCH_MIN_LENGTH,
    maxLength: CUSTOMER_CATALOG_SEARCH_MAX_LENGTH,
    description:
      'Trimmed; LIKE wildcards (% _ \\) removed; normalized length must be 2..100. Case-insensitive contains match on storefront/merchant name or product name. Wildcard-only input is rejected.',
  })
  @Transform(({ value }) => trimString(value))
  @IsString()
  @MinLength(CUSTOMER_CATALOG_SEARCH_MIN_LENGTH)
  @MaxLength(CUSTOMER_CATALOG_SEARCH_MAX_LENGTH)
  q!: string;

  /** Older Customer builds still send these; accepted and ignored on search. */
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Ignored on search. Accepted so older Customer clients that still send addressId do not get 400.',
  })
  @IsOptional()
  @IsUUID()
  addressId?: string;

  @ApiPropertyOptional({
    enum: ['STOREFRONT', 'PRODUCT'],
    description:
      'Ignored on search. Accepted so older Customer clients that still send hitType do not get 400.',
  })
  @IsOptional()
  @IsIn(['STOREFRONT', 'PRODUCT'])
  hitType?: 'STOREFRONT' | 'PRODUCT';

  @ApiPropertyOptional({
    description:
      'Ignored on search. Accepted so older Customer clients that still send openNow do not get 400.',
    default: false,
  })
  @IsOptional()
  @Transform(({ value }) => toOptionalBoolean(value))
  @IsBoolean()
  openNow?: boolean;
}

export class CustomerStorefrontResponseDto {
  @ApiProperty({ format: 'uuid' })
  branchId!: string;

  @ApiProperty()
  branchName!: string;

  @ApiProperty()
  addressText!: string;

  @ApiProperty()
  latitude!: number;

  @ApiProperty()
  longitude!: number;

  @ApiProperty({ format: 'uuid' })
  merchantId!: string;

  @ApiProperty()
  merchantName!: string;

  @ApiProperty()
  merchantPublicReference!: string;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Authenticated Customer cover path `/customer/branches/:branchId/cover`, or null when unbound',
  })
  coverImageUrl!: string | null;

  @ApiProperty({
    description:
      'false when no MerchantBranchOpeningSchedule exists; checkout/order reject',
  })
  hoursConfigured!: boolean;

  @ApiProperty()
  isOpenNow!: boolean;

  @ApiProperty({ example: 'Africa/Algiers' })
  timezone!: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'ISO timestamptz when currently open; null when closed',
  })
  currentClosesAt!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'ISO timestamptz of next open when closed; null when open/unconfigured',
  })
  nextOpenAt!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'Estimated delivery fee for the selected address, in integer minor units as an exact decimal string. Omitted when no addressId query was supplied.',
    pattern: MONEY_MINOR_NONNEGATIVE_DECIMAL_STRING_PATTERN,
    example: '500',
  })
  estimatedDeliveryFeeMinor?: string | null;
}

export class CustomerStorefrontOpeningIntervalDto {
  @ApiProperty({ example: '09:00' })
  opens!: string;

  @ApiProperty({ example: '17:00' })
  closes!: string;

  @ApiProperty()
  opensMinute!: number;

  @ApiProperty()
  closesMinute!: number;

  @ApiProperty()
  closesNextDay!: boolean;
}

export class CustomerStorefrontOpeningDayDto {
  @ApiProperty({ minimum: 1, maximum: 7 })
  dayOfWeek!: number;

  @ApiProperty({ type: [CustomerStorefrontOpeningIntervalDto] })
  intervals!: CustomerStorefrontOpeningIntervalDto[];
}

export class CustomerStorefrontDetailResponseDto extends CustomerStorefrontResponseDto {
  @ApiProperty({
    type: [CustomerStorefrontOpeningDayDto],
    description:
      'Public weekly schedule when hoursConfigured; empty days when not configured. No version/actor/interval ids.',
  })
  days!: CustomerStorefrontOpeningDayDto[];
}

export class CustomerStorefrontListResponseDto {
  @ApiProperty({ type: [CustomerStorefrontResponseDto] })
  items!: CustomerStorefrontResponseDto[];

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  offset!: number;

  @ApiProperty()
  total!: number;
}

export class CustomerCategoryResponseDto {
  @ApiProperty({ format: 'uuid' })
  categoryId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  sortOrder!: number;
}

export class CustomerCategoryListResponseDto {
  @ApiProperty({ format: 'uuid' })
  branchId!: string;

  @ApiProperty({ type: [CustomerCategoryResponseDto] })
  items!: CustomerCategoryResponseDto[];
}

export class CustomerProductResponseDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Exact Product.id for POST /api/v1/customer/cart/items',
  })
  productId!: string;

  @ApiProperty({ format: 'uuid' })
  branchId!: string;

  @ApiProperty({ format: 'uuid' })
  categoryId!: string;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  description!: string | null;

  @ApiProperty({
    type: String,
    description:
      'Informational current Product.priceMinor as exact decimal string. Checkout remains authoritative.',
    pattern: MONEY_MINOR_NONNEGATIVE_DECIMAL_STRING_PATTERN,
    example: '1500',
  })
  priceMinor!: string;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Authenticated Customer image path `/customer/branches/:branchId/products/:productId/image`, or null when unbound. Never a storage key or branch cover.',
  })
  imageUrl!: string | null;

  /**
   * C09: ordered gallery of all image paths for this product.
   * Cover is first. Empty array when no images bound.
   * In list responses, equals [imageUrl] when imageUrl is non-null, otherwise [].
   * In detail responses, includes cover + all extra gallery images in sortOrder.
   */
  @ApiProperty({
    type: [String],
    description:
      'Ordered gallery paths. Each element is an authenticated Customer path. Empty when no images are bound.',
  })
  images!: string[];
}

export class CustomerProductListResponseDto {
  @ApiProperty({ type: [CustomerProductResponseDto] })
  items!: CustomerProductResponseDto[];

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  offset!: number;

  @ApiProperty()
  total!: number;
}

export class CustomerProductOptionResponseDto {
  @ApiProperty({ format: 'uuid' })
  optionId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({
    type: String,
    description:
      'DZD integer minor units as exact decimal string (ProductOption.additionalPriceMinor). Non-negative.',
    pattern: MONEY_MINOR_NONNEGATIVE_DECIMAL_STRING_PATTERN,
    example: '200',
  })
  additionalPriceMinor!: string;

  @ApiProperty()
  available!: boolean;
}

export class CustomerProductOptionGroupResponseDto {
  @ApiProperty({ format: 'uuid' })
  optionGroupId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  required!: boolean;

  @ApiProperty()
  minSelections!: number;

  @ApiProperty()
  maxSelections!: number;

  @ApiProperty({ type: [CustomerProductOptionResponseDto] })
  options!: CustomerProductOptionResponseDto[];
}

export class CustomerProductDetailResponseDto extends CustomerProductResponseDto {
  @ApiProperty({ type: [CustomerProductOptionGroupResponseDto] })
  optionGroups!: CustomerProductOptionGroupResponseDto[];
}

export class CustomerCatalogSearchStorefrontHitDto {
  @ApiProperty({ enum: ['STOREFRONT'] })
  type!: 'STOREFRONT';

  @ApiProperty({ type: CustomerStorefrontResponseDto })
  storefront!: CustomerStorefrontResponseDto;
}

export class CustomerCatalogSearchProductHitDto {
  @ApiProperty({ enum: ['PRODUCT'] })
  type!: 'PRODUCT';

  @ApiProperty({ type: CustomerProductResponseDto })
  product!: CustomerProductResponseDto;

  @ApiProperty({ type: CustomerStorefrontResponseDto })
  storefront!: CustomerStorefrontResponseDto;
}

export class CustomerCatalogSearchResponseDto {
  @ApiProperty({
    type: 'array',
    items: {
      oneOf: [
        { $ref: '#/components/schemas/CustomerCatalogSearchStorefrontHitDto' },
        { $ref: '#/components/schemas/CustomerCatalogSearchProductHitDto' },
      ],
    },
  })
  items!: Array<
    CustomerCatalogSearchStorefrontHitDto | CustomerCatalogSearchProductHitDto
  >;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  offset!: number;

  @ApiProperty()
  total!: number;
}

/** C05 — address-dependent delivery fee quote for a single branch. */
export class BranchDeliveryFeeQueryDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Authenticated Customer address id. Must be owned by this Customer Profile.',
  })
  @IsUUID()
  addressId!: string;
}

export class BranchDeliveryFeeResponseDto {
  @ApiProperty({
    type: String,
    description:
      'Estimated delivery fee for this branch from the given address, in integer minor units as an exact decimal string. Computed from active pricing rules at request time — not a reservation or guarantee.',
    pattern: MONEY_MINOR_NONNEGATIVE_DECIMAL_STRING_PATTERN,
    example: '500',
  })
  estimatedDeliveryFeeMinor!: string;
}
