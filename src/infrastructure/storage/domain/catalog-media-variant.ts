/**
 * Catalog display variants (covers / product images / logos only).
 * Never applied to permanent/ verification documents.
 */
export type CatalogMediaVariant = 'full' | 'card';

export function parseCatalogMediaVariant(
  raw: string | undefined,
): CatalogMediaVariant {
  const value = raw?.trim().toLowerCase();
  if (value === 'card') {
    return 'card';
  }
  return 'full';
}

/** Sibling object key for a lazily generated JPEG card. */
export function catalogCardObjectKey(originalKey: string): string {
  return `${originalKey}.card`;
}

export const CATALOG_CARD_JPEG_QUALITY = 78;

/** Max long-edge pixels for card variants by media class. */
export const CATALOG_CARD_MAX_EDGE = {
  cover: 720,
  product: 320,
  logo: 256,
} as const;
