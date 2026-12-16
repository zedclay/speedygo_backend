import { Injectable } from '@nestjs/common';
import { ProductImageStorageService } from '../../../infrastructure/storage/application/product-image-storage.service';
import {
  customerProductGalleryImagePath,
  customerProductImagePath,
  merchantProductGalleryImagePath,
  PRODUCT_IMAGE_MAX_COUNT,
} from '../../../infrastructure/storage/domain/product-image.policy';
import { storageObjectMissing } from '../../../infrastructure/storage/domain/storage.errors';
import { MerchantAccessService } from '../../merchants/application/merchant-access.service';
import {
  MERCHANT_CAPABILITIES,
  type MerchantCapability,
} from '../../merchants/domain/merchant.policy';
import { MerchantRepository } from '../../merchants/infrastructure/merchant.repository';
import {
  catalogProductImageLimitReached,
  catalogProductImageNotFound,
  catalogProductImageOrderInvalid,
  catalogProductNotFound,
} from '../domain/catalog.errors';
import { CatalogRepository } from '../infrastructure/catalog.repository';
import {
  ProductImageRepository,
  type ProductImageRecord,
} from '../infrastructure/product-image.repository';

@Injectable()
export class MerchantProductImageService {
  constructor(
    private readonly access: MerchantAccessService,
    private readonly merchants: MerchantRepository,
    private readonly catalog: CatalogRepository,
    private readonly images: ProductImageRepository,
    private readonly media: ProductImageStorageService,
  ) {}

  async uploadContent(
    accountId: string,
    merchantId: string,
    branchId: string,
    productId: string,
    input: {
      body: Buffer;
      declaredMime?: string;
      originalFilename?: string;
    },
  ) {
    await this.requireOwnedProduct(accountId, merchantId, branchId, productId);
    return this.media.uploadPending(
      { accountId, merchantId, branchId, productId },
      input,
    );
  }

  async bind(
    accountId: string,
    merchantId: string,
    branchId: string,
    productId: string,
    uploadReference: string,
  ) {
    await this.requireOwnedProduct(accountId, merchantId, branchId, productId);
    const promoted = await this.media.promotePending({
      uploadReference,
      accountId,
      merchantId,
      branchId,
      productId,
    });
    try {
      const { previous, current } = await this.images.upsert({
        productId,
        objectId: promoted.objectId,
        contentType: promoted.contentType,
        byteSize: promoted.byteSize,
        widthPx: promoted.widthPx,
        heightPx: promoted.heightPx,
      });
      await this.deleteUnreferencedImage(previous?.objectId, current.objectId);
      return {
        productId,
        branchId,
        imageUrl: customerProductImagePath(branchId, productId),
        contentType: current.contentType,
        widthPx: current.widthPx,
        heightPx: current.heightPx,
      };
    } catch (error) {
      await this.deleteUnreferencedImage(promoted.objectId);
      throw error;
    }
  }

  async remove(
    accountId: string,
    merchantId: string,
    branchId: string,
    productId: string,
  ) {
    await this.requireOwnedProduct(accountId, merchantId, branchId, productId);
    const removed = await this.images.deleteByProduct(productId);
    if (removed) {
      await this.deleteUnreferencedImage(removed.objectId);
    }
    return { deleted: true as const };
  }

  /** C09: ordered gallery view (cover first). */
  async listGallery(
    accountId: string,
    merchantId: string,
    branchId: string,
    productId: string,
  ) {
    await this.requireOwnedProduct(
      accountId,
      merchantId,
      branchId,
      productId,
      MERCHANT_CAPABILITIES.CATALOG_READ,
    );
    return this.galleryView(
      merchantId,
      branchId,
      productId,
      await this.images.listGallery(productId),
    );
  }

  /** C09: append a pending upload as the last gallery image (first = cover). */
  async addImage(
    accountId: string,
    merchantId: string,
    branchId: string,
    productId: string,
    uploadReference: string,
  ) {
    await this.requireOwnedProduct(accountId, merchantId, branchId, productId);
    const promoted = await this.media.promotePending({
      uploadReference,
      accountId,
      merchantId,
      branchId,
      productId,
    });
    try {
      const outcome = await this.images.appendGallery(
        {
          productId,
          objectId: promoted.objectId,
          contentType: promoted.contentType,
          byteSize: promoted.byteSize,
          widthPx: promoted.widthPx,
          heightPx: promoted.heightPx,
        },
        PRODUCT_IMAGE_MAX_COUNT,
      );
      if (outcome.status === 'limit') {
        throw catalogProductImageLimitReached(PRODUCT_IMAGE_MAX_COUNT);
      }
    } catch (error) {
      await this.deleteUnreferencedImage(promoted.objectId);
      throw error;
    }
    return this.galleryView(
      merchantId,
      branchId,
      productId,
      await this.images.listGallery(productId),
    );
  }

  /** C09: remove one gallery image; next image is promoted to cover if needed. */
  async removeImage(
    accountId: string,
    merchantId: string,
    branchId: string,
    productId: string,
    imageId: string,
  ) {
    await this.requireOwnedProduct(accountId, merchantId, branchId, productId);
    const removed = await this.images.removeGalleryImage(productId, imageId);
    if (!removed) {
      throw catalogProductImageNotFound();
    }
    await this.deleteUnreferencedImage(removed.objectId);
    return this.galleryView(
      merchantId,
      branchId,
      productId,
      await this.images.listGallery(productId),
    );
  }

  /** C09: persist a full ordering; first id becomes cover. */
  async reorderImages(
    accountId: string,
    merchantId: string,
    branchId: string,
    productId: string,
    imageIds: string[],
  ) {
    await this.requireOwnedProduct(accountId, merchantId, branchId, productId);
    const rows = await this.images.reorder(productId, imageIds);
    if (!rows) {
      throw catalogProductImageOrderInvalid();
    }
    return this.galleryView(merchantId, branchId, productId, rows);
  }

  /** C09: make one image the cover (moves to position 0). */
  async setCoverImage(
    accountId: string,
    merchantId: string,
    branchId: string,
    productId: string,
    imageId: string,
  ) {
    await this.requireOwnedProduct(accountId, merchantId, branchId, productId);
    const rows = await this.images.setCover(productId, imageId);
    if (!rows) {
      throw catalogProductImageNotFound();
    }
    return this.galleryView(merchantId, branchId, productId, rows);
  }

  async readGalleryImageForMerchant(
    accountId: string,
    merchantId: string,
    branchId: string,
    productId: string,
    imageId: string,
  ): Promise<{ body: Buffer; contentType: string }> {
    await this.requireOwnedProduct(
      accountId,
      merchantId,
      branchId,
      productId,
      MERCHANT_CAPABILITIES.CATALOG_READ,
    );
    return this.readGalleryImage(productId, imageId);
  }

  /** C09: bytes for one specific gallery image (caller authorises visibility). */
  async readGalleryImage(
    productId: string,
    imageId: string,
  ): Promise<{ body: Buffer; contentType: string }> {
    const image = await this.images.findByIdForProduct(productId, imageId);
    if (!image) {
      throw catalogProductImageNotFound();
    }
    const stored = await this.media.readImage(image.objectId);
    return { body: stored.body, contentType: image.contentType };
  }

  private galleryView(
    merchantId: string,
    branchId: string,
    productId: string,
    rows: ProductImageRecord[],
  ) {
    return {
      productId,
      branchId,
      maxImages: PRODUCT_IMAGE_MAX_COUNT,
      images: rows.map((row) => ({
        id: row.id,
        sortOrder: row.sortOrder,
        isCover: row.isCover,
        contentType: row.contentType,
        widthPx: row.widthPx,
        heightPx: row.heightPx,
        merchantUrl: merchantProductGalleryImagePath(
          merchantId,
          branchId,
          productId,
          row.id,
        ),
        customerUrl: customerProductGalleryImagePath(
          branchId,
          productId,
          row.id,
        ),
      })),
    };
  }

  async readForMerchant(
    accountId: string,
    merchantId: string,
    branchId: string,
    productId: string,
    variant: 'full' | 'card' = 'full',
  ): Promise<{
    body: Buffer;
    contentType: string;
  }> {
    await this.access.requireCapability(
      accountId,
      merchantId,
      MERCHANT_CAPABILITIES.CATALOG_READ,
    );
    const product = await this.catalog.findProduct(productId);
    if (!product || product.merchantBranchId !== branchId) {
      throw catalogProductNotFound();
    }
    const branch = await this.merchants.findOwnedBranch(merchantId, branchId);
    if (!branch) {
      throw catalogProductNotFound();
    }
    return this.readCustomerImage(productId, variant);
  }

  async readCustomerImage(
    productId: string,
    variant: 'full' | 'card' = 'full',
  ): Promise<{
    body: Buffer;
    contentType: string;
  }> {
    const image = await this.images.findByProduct(productId);
    if (!image) {
      throw storageObjectMissing();
    }
    const stored = await this.media.readImage(image.objectId, variant);
    return {
      body: stored.body,
      contentType: variant === 'card' ? stored.contentType : image.contentType,
    };
  }

  async deleteUnreferencedImage(
    objectId?: string,
    keepObjectId?: string,
  ): Promise<void> {
    if (!objectId || objectId === keepObjectId) {
      return;
    }
    const referenced = await this.images.findByObjectId(objectId);
    if (referenced) {
      return;
    }
    await this.media.deleteImage(objectId);
  }

  private async requireOwnedProduct(
    accountId: string,
    merchantId: string,
    branchId: string,
    productId: string,
    capability: MerchantCapability = MERCHANT_CAPABILITIES.PRODUCT_MANAGE,
  ): Promise<void> {
    await this.access.requireCapability(accountId, merchantId, capability);
    const product = await this.catalog.findProduct(productId);
    if (!product || product.merchantBranchId !== branchId) {
      throw catalogProductNotFound();
    }
    const branch = await this.merchants.findOwnedBranch(merchantId, branchId);
    if (!branch) {
      throw catalogProductNotFound();
    }
  }
}
