import { Injectable } from '@nestjs/common';
import { createUuidV7 } from '../../../common/utils/uuid-v7';
import {
  PrismaService,
  type SpeedyGoDb,
} from '../../../infrastructure/database/database.module';
import { pgNow, pgVarchar } from '../../../infrastructure/database/pg-values';
import type { OrmClient } from '../../merchants/infrastructure/merchant.repository';

export type ProductImageRecord = {
  id: string;
  productId: string;
  objectId: string;
  contentType: string;
  byteSize: number;
  widthPx: number;
  heightPx: number;
  /** C09: display position within the gallery. 0 = first (cover slot). */
  sortOrder: number;
  /** C09: exactly one image per product has isCover=true. */
  isCover: boolean;
  createdAt: string;
  updatedAt: string;
};

function orm(client: { orm: SpeedyGoDb['orm'] }) {
  return client.orm.public;
}

function toImage(row: {
  id: string;
  productId: string;
  objectId: string;
  contentType: string;
  byteSize: number;
  widthPx: number;
  heightPx: number;
  sortOrder?: number | null;
  isCover?: boolean | null;
  createdAt: string;
  updatedAt: string;
}): ProductImageRecord {
  return {
    id: row.id,
    productId: row.productId,
    objectId: String(row.objectId),
    contentType: String(row.contentType),
    byteSize: Number(row.byteSize),
    widthPx: Number(row.widthPx),
    heightPx: Number(row.heightPx),
    sortOrder: row.sortOrder ?? 0,
    isCover: row.isCover ?? true,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class ProductImageRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(): SpeedyGoDb {
    return this.prisma.getDb();
  }

  /** Returns the cover image for the product, or null if none exists. */
  async findByProduct(
    productId: string,
    client?: OrmClient,
  ): Promise<ProductImageRecord | null> {
    const row = await orm(client ?? this.db())
      .ProductImage.where({ productId, isCover: true })
      .first();
    return row ? toImage(row) : null;
  }

  /** C09: returns all images for the product ordered by sortOrder (cover first). */
  async findAllByProduct(
    productId: string,
    client?: OrmClient,
  ): Promise<ProductImageRecord[]> {
    const rows = await orm(client ?? this.db())
      .ProductImage.where({ productId })
      .orderBy((img) => img.sortOrder.asc())
      .all();
    return rows.map(toImage);
  }

  async findByObjectId(
    objectId: string,
    client?: OrmClient,
  ): Promise<ProductImageRecord | null> {
    const row = await orm(client ?? this.db())
      .ProductImage.where({ objectId: pgVarchar<64>(objectId) })
      .first();
    return row ? toImage(row) : null;
  }

  /**
   * C09: upsert the cover image (isCover=true, sortOrder=0) for a product.
   * Replaces the existing cover in-place if one exists; inserts otherwise.
   * Gallery extras are managed separately.
   */
  async upsert(
    input: {
      productId: string;
      objectId: string;
      contentType: string;
      byteSize: number;
      widthPx: number;
      heightPx: number;
    },
    client?: OrmClient,
  ): Promise<{
    previous: ProductImageRecord | null;
    current: ProductImageRecord;
  }> {
    const existing = await this.findByProduct(input.productId, client);
    const now = pgNow();
    if (existing) {
      await orm(client ?? this.db())
        .ProductImage.where({ id: existing.id })
        .update({
          objectId: pgVarchar<64>(input.objectId),
          contentType: pgVarchar<64>(input.contentType),
          byteSize: input.byteSize,
          widthPx: input.widthPx,
          heightPx: input.heightPx,
          sortOrder: 0,
          isCover: true,
          updatedAt: now,
        });
      const current = await this.findByProduct(input.productId, client);
      return { previous: existing, current: current! };
    }
    const created = await orm(client ?? this.db()).ProductImage.create({
      id: createUuidV7(),
      productId: input.productId,
      objectId: pgVarchar<64>(input.objectId),
      contentType: pgVarchar<64>(input.contentType),
      byteSize: input.byteSize,
      widthPx: input.widthPx,
      heightPx: input.heightPx,
      sortOrder: 0,
      isCover: true,
      createdAt: now,
      updatedAt: now,
    });
    return { previous: null, current: toImage(created) };
  }

  /**
   * Delete the cover image for a product.
   * C09: gallery extras are kept; the next image (lowest sortOrder) is
   * promoted to cover so the one-cover invariant holds.
   */
  async deleteByProduct(
    productId: string,
    client?: OrmClient,
  ): Promise<ProductImageRecord | null> {
    const existing = await this.findByProduct(productId, client);
    if (!existing) {
      return null;
    }
    return this.removeGalleryImage(productId, existing.id, client);
  }

  /** C09: delete a specific gallery image by its row id. */
  async deleteById(
    imageId: string,
    client?: OrmClient,
  ): Promise<ProductImageRecord | null> {
    const row = await orm(client ?? this.db())
      .ProductImage.where({ id: imageId })
      .first();
    if (!row) {
      return null;
    }
    await orm(client ?? this.db())
      .ProductImage.where({ id: imageId })
      .delete();
    return toImage(row);
  }

  /** C09: find one image row owned by the product. */
  async findByIdForProduct(
    productId: string,
    imageId: string,
    client?: OrmClient,
  ): Promise<ProductImageRecord | null> {
    const row = await orm(client ?? this.db())
      .ProductImage.where({ id: imageId, productId })
      .first();
    return row ? toImage(row) : null;
  }

  /**
   * C09: append an image to the gallery (last position). The first image of a
   * product becomes the cover. Enforces `maxCount` inside the transaction.
   */
  async appendGallery(
    input: {
      productId: string;
      objectId: string;
      contentType: string;
      byteSize: number;
      widthPx: number;
      heightPx: number;
    },
    maxCount: number,
    client?: OrmClient,
  ): Promise<
    { status: 'created'; image: ProductImageRecord } | { status: 'limit' }
  > {
    return this.inTx(client, async (tx) => {
      const rows = await this.sortedRows(input.productId, tx);
      if (rows.length >= maxCount) {
        return { status: 'limit' as const };
      }
      const now = pgNow();
      const first = rows.length === 0;
      const created = await orm(tx).ProductImage.create({
        id: createUuidV7(),
        productId: input.productId,
        objectId: pgVarchar<64>(input.objectId),
        contentType: pgVarchar<64>(input.contentType),
        byteSize: input.byteSize,
        widthPx: input.widthPx,
        heightPx: input.heightPx,
        sortOrder: first ? 0 : rows[rows.length - 1].sortOrder + 1,
        isCover: first,
        createdAt: now,
        updatedAt: now,
      });
      return { status: 'created' as const, image: toImage(created) };
    });
  }

  /**
   * C09: delete one gallery image, then re-normalise sortOrder (0..n-1) and
   * promote the first remaining image to cover.
   */
  async removeGalleryImage(
    productId: string,
    imageId: string,
    client?: OrmClient,
  ): Promise<ProductImageRecord | null> {
    return this.inTx(client, async (tx) => {
      const row = await this.findByIdForProduct(productId, imageId, tx);
      if (!row) {
        return null;
      }
      await orm(tx).ProductImage.where({ id: imageId }).delete();
      const rest = (await this.sortedRows(productId, tx)).map((r) => r.id);
      await this.applyOrder(productId, rest, tx);
      return row;
    });
  }

  /**
   * C09: persist a complete ordering. `orderedIds` must list every image of the
   * product exactly once. First id becomes cover (sortOrder 0, isCover true).
   * Returns null when the id set does not match.
   */
  async reorder(
    productId: string,
    orderedIds: string[],
    client?: OrmClient,
  ): Promise<ProductImageRecord[] | null> {
    return this.inTx(client, async (tx) => {
      const rows = await this.sortedRows(productId, tx);
      const known = new Set(rows.map((r) => r.id));
      const given = new Set(orderedIds);
      if (
        given.size !== orderedIds.length ||
        given.size !== known.size ||
        orderedIds.some((id) => !known.has(id))
      ) {
        return null;
      }
      await this.applyOrder(productId, orderedIds, tx);
      return this.sortedRows(productId, tx);
    });
  }

  /** C09: move one image to position 0 (cover); others keep relative order. */
  async setCover(
    productId: string,
    imageId: string,
    client?: OrmClient,
  ): Promise<ProductImageRecord[] | null> {
    return this.inTx(client, async (tx) => {
      const rows = await this.sortedRows(productId, tx);
      if (!rows.some((r) => r.id === imageId)) {
        return null;
      }
      const ids = [
        imageId,
        ...rows.map((r) => r.id).filter((id) => id !== imageId),
      ];
      await this.applyOrder(productId, ids, tx);
      return this.sortedRows(productId, tx);
    });
  }

  /** C09: gallery rows in display order (sortOrder, createdAt, id). */
  async listGallery(
    productId: string,
    client?: OrmClient,
  ): Promise<ProductImageRecord[]> {
    return this.sortedRows(productId, client);
  }

  private async sortedRows(
    productId: string,
    client?: OrmClient,
  ): Promise<ProductImageRecord[]> {
    const rows = await this.findAllByProduct(productId, client);
    return rows.sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
  }

  /** Clears covers first so the partial unique cover index is never violated. */
  private async applyOrder(
    productId: string,
    orderedIds: string[],
    tx: OrmClient,
  ): Promise<void> {
    if (orderedIds.length === 0) {
      return;
    }
    const now = pgNow();
    await orm(tx)
      .ProductImage.where({ productId })
      .update({ isCover: false, updatedAt: now });
    for (let index = 0; index < orderedIds.length; index += 1) {
      await orm(tx)
        .ProductImage.where({ id: orderedIds[index] })
        .update({ sortOrder: index, isCover: index === 0, updatedAt: now });
    }
  }

  private async inTx<T>(
    client: OrmClient | undefined,
    fn: (tx: OrmClient) => Promise<T>,
  ): Promise<T> {
    if (client) {
      return fn(client);
    }
    return this.db().transaction(async (tx: OrmClient) => fn(tx));
  }

  async findProductIdsWithImages(
    productIds: string[],
    client?: OrmClient,
  ): Promise<Set<string>> {
    const unique = [
      ...new Set(productIds.filter((id) => id.trim().length > 0)),
    ];
    if (unique.length === 0) {
      return new Set();
    }
    const rows = await orm(client ?? this.db())
      .ProductImage.where((image) => image.productId.in(unique))
      .all();
    return new Set(rows.map((row) => String(row.productId)));
  }
}
