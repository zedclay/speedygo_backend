import {
  catalogCardObjectKey,
  parseCatalogMediaVariant,
} from './catalog-media-variant';

describe('catalog-media-variant', () => {
  it('parses card vs full', () => {
    expect(parseCatalogMediaVariant('card')).toBe('card');
    expect(parseCatalogMediaVariant('CARD')).toBe('card');
    expect(parseCatalogMediaVariant(undefined)).toBe('full');
    expect(parseCatalogMediaVariant('full')).toBe('full');
    expect(parseCatalogMediaVariant('evil')).toBe('full');
  });

  it('builds sibling card keys without leaving the object namespace', () => {
    expect(catalogCardObjectKey('product-images/abc')).toBe(
      'product-images/abc.card',
    );
    expect(catalogCardObjectKey('covers/xyz')).toBe('covers/xyz.card');
  });
});
