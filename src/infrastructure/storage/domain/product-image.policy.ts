import {
  COVER_MAX_BYTES,
  COVER_MAX_DIMENSION_PX,
  COVER_MIN_DIMENSION_PX,
} from './cover-media.policy';

export const PRODUCT_IMAGE_PURPOSE = 'PRODUCT_IMAGE';
export const PRODUCT_IMAGE_LOCATOR_PREFIX = 'sg-product-image:v1:';
export const PRODUCT_IMAGE_NAMESPACE = 'product-images/';
/** C09: maximum gallery size per product (cover included). */
export const PRODUCT_IMAGE_MAX_COUNT = 8;
export const PRODUCT_IMAGE_MAX_BYTES = COVER_MAX_BYTES;
export const PRODUCT_IMAGE_MIN_DIMENSION_PX = COVER_MIN_DIMENSION_PX;
export const PRODUCT_IMAGE_MAX_DIMENSION_PX = COVER_MAX_DIMENSION_PX;

export function productImageObjectKey(objectId: string): string {
  return `${PRODUCT_IMAGE_NAMESPACE}${objectId}`;
}

export function toProductImageLocator(objectId: string): string {
  return `${PRODUCT_IMAGE_LOCATOR_PREFIX}${objectId}`;
}

export function parseProductImageLocator(ref: string): string | null {
  if (typeof ref !== 'string' || !ref.startsWith(PRODUCT_IMAGE_LOCATOR_PREFIX)) {
    return null;
  }
  const id = ref.slice(PRODUCT_IMAGE_LOCATOR_PREFIX.length).trim();
  if (!/^[0-9a-f]{32}$/i.test(id)) {
    return null;
  }
  return id.toLowerCase();
}

export function customerProductImagePath(
  branchId: string,
  productId: string,
): string {
  return `/customer/branches/${branchId}/products/${productId}/image`;
}

/** C09: Customer path for one specific gallery image (cover is sortOrder 0). */
export function customerProductGalleryImagePath(
  branchId: string,
  productId: string,
  imageId: string,
): string {
  return `/customer/branches/${branchId}/products/${productId}/images/${imageId}`;
}

/** C09: Merchant path for one specific gallery image. */
export function merchantProductGalleryImagePath(
  merchantId: string,
  branchId: string,
  productId: string,
  imageId: string,
): string {
  return `/merchant/${merchantId}/branches/${branchId}/products/${productId}/images/${imageId}`;
}
