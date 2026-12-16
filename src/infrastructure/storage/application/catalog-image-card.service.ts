import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  CATALOG_CARD_JPEG_QUALITY,
  catalogCardObjectKey,
} from '../domain/catalog-media-variant';
import {
  OBJECT_STORAGE_PORT,
  type ObjectStoragePort,
} from '../domain/storage.ports';

type SharpFactory = (input?: Buffer | string) => {
  rotate: () => {
    resize: (opts: {
      width: number;
      height: number;
      fit: 'inside';
      withoutEnlargement: boolean;
    }) => {
      jpeg: (opts: { quality: number; mozjpeg: boolean }) => {
        toBuffer: () => Promise<Buffer>;
      };
    };
  };
};

/**
 * Lazy, once-per-object JPEG card generation for catalog media.
 * Cards are stored as `{originalKey}.card` and reused on subsequent GETs.
 * Fail-open: if sharp is unavailable or resize fails, callers keep the original.
 */
@Injectable()
export class CatalogImageCardService {
  private readonly logger = new Logger(CatalogImageCardService.name);
  private sharpPromise: Promise<SharpFactory | null> | null = null;
  private readonly inFlight = new Map<string, Promise<Buffer | null>>();

  constructor(
    @Inject(OBJECT_STORAGE_PORT) private readonly objects: ObjectStoragePort,
  ) {}

  /**
   * Returns card JPEG bytes, generating and persisting once when missing.
   * Returns null when generation is not possible (caller should use original).
   */
  async getOrCreateCard(input: {
    originalKey: string;
    originalBody: Buffer;
    maxEdgePx: number;
  }): Promise<{ body: Buffer; contentType: 'image/jpeg' } | null> {
    const cardKey = catalogCardObjectKey(input.originalKey);
    const existing = await this.objects.getObject(cardKey).catch(() => null);
    if (existing?.body?.length) {
      return { body: existing.body, contentType: 'image/jpeg' };
    }

    const pending = this.inFlight.get(cardKey);
    if (pending) {
      const body = await pending;
      return body ? { body, contentType: 'image/jpeg' } : null;
    }

    const work = this.buildAndStoreCard(cardKey, input);
    this.inFlight.set(cardKey, work);
    try {
      const body = await work;
      return body ? { body, contentType: 'image/jpeg' } : null;
    } finally {
      this.inFlight.delete(cardKey);
    }
  }

  async deleteCard(originalKey: string): Promise<void> {
    await this.objects
      .deleteObject(catalogCardObjectKey(originalKey))
      .catch(() => undefined);
  }

  private async buildAndStoreCard(
    cardKey: string,
    input: {
      originalKey: string;
      originalBody: Buffer;
      maxEdgePx: number;
    },
  ): Promise<Buffer | null> {
    const sharp = await this.loadSharp();
    if (!sharp) {
      return null;
    }
    try {
      const body = await sharp(input.originalBody)
        .rotate()
        .resize({
          width: input.maxEdgePx,
          height: input.maxEdgePx,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .jpeg({
          quality: CATALOG_CARD_JPEG_QUALITY,
          mozjpeg: true,
        })
        .toBuffer();
      if (!body.length) {
        return null;
      }
      await this.objects.putObject({
        key: cardKey,
        body,
        contentType: 'image/jpeg',
      });
      return body;
    } catch (error) {
      this.logger.warn(
        `Card generation failed for ${input.originalKey}: ${
          error instanceof Error ? error.message : 'unknown'
        }`,
      );
      return null;
    }
  }

  private loadSharp(): Promise<SharpFactory | null> {
    if (!this.sharpPromise) {
      this.sharpPromise = import('sharp')
        .then((mod) => {
          const factory = (mod as { default?: SharpFactory }).default ??
            (mod as unknown as SharpFactory);
          return factory;
        })
        .catch((error: unknown) => {
          this.logger.warn(
            `sharp unavailable; catalog cards disabled (${
              error instanceof Error ? error.message : 'import failed'
            })`,
          );
          return null;
        });
    }
    return this.sharpPromise;
  }
}
