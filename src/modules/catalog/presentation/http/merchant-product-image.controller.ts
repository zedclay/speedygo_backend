import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthenticatedPrincipal } from '../../../auth/domain/auth.types';
import { CurrentPrincipal } from '../../../auth/presentation/http/decorators/current-principal.decorator';
import { parseCatalogMediaVariant } from '../../../../infrastructure/storage/domain/catalog-media-variant';
import { PRODUCT_IMAGE_MAX_BYTES } from '../../../../infrastructure/storage/domain/product-image.policy';
import { storageMalformedMultipart } from '../../../../infrastructure/storage/domain/storage.errors';
import { MerchantProductImageService } from '../../application/merchant-product-image.service';
import {
  BindProductImageDto,
  ReorderProductImagesDto,
} from './dto/catalog-write.dto';

@ApiTags('catalog-product-images')
@ApiBearerAuth()
@Controller('merchant/:merchantId/branches/:branchId/products/:productId')
export class MerchantProductImageController {
  constructor(private readonly images: MerchantProductImageService) {}

  @Get('image')
  @ApiOperation({
    summary: 'Stream the bound product image',
    description:
      'CATALOG_READ (and stronger roles). Streams the bound product-images/ object for an owned Branch Product. Missing image → STORAGE_OBJECT_MISSING. Never a verification document or storefront cover.',
  })
  async getImage(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('merchantId', new ParseUUIDPipe()) merchantId: string,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Query('variant') variant: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.images.readForMerchant(
      principal.accountId,
      merchantId,
      branchId,
      productId,
      parseCatalogMediaVariant(variant),
    );
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    return new StreamableFile(file.body);
  }

  @Post('image/content')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'JPEG or PNG. 400–4096 px. Max 2 MiB.',
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Upload pending product image bytes',
    description:
      'OWNER and MANAGER (PRODUCT_MANAGE). Multipart field `file`. Purpose PRODUCT_IMAGE only. Pending token is bound to this Account, Merchant, Branch, and Product. Never a verification document or storefront cover.',
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: PRODUCT_IMAGE_MAX_BYTES, files: 1, fields: 0 },
    }),
  )
  uploadContent(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('merchantId', new ParseUUIDPipe()) merchantId: string,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file?.buffer?.length) {
      throw storageMalformedMultipart('Expected multipart field "file"');
    }
    return this.images.uploadContent(
      principal.accountId,
      merchantId,
      branchId,
      productId,
      {
        body: file.buffer,
        declaredMime: file.mimetype,
        originalFilename: file.originalname,
      },
    );
  }

  @Put('image')
  @ApiOperation({
    summary: 'Bind or replace the product image',
    description:
      'OWNER and MANAGER. uploadReference must be a PRODUCT_IMAGE pending token owned by this Account, Merchant, Branch, and Product. Rechecks authorization. Replaces the previous product-images/ object.',
  })
  bind(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('merchantId', new ParseUUIDPipe()) merchantId: string,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Body() body: BindProductImageDto,
  ) {
    return this.images.bind(
      principal.accountId,
      merchantId,
      branchId,
      productId,
      body.uploadReference,
    );
  }

  @Delete('image')
  @ApiOperation({
    summary: 'Delete the product image',
    description:
      'OWNER and MANAGER. Removes metadata and the product-images/ object when unreferenced.',
  })
  remove(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('merchantId', new ParseUUIDPipe()) merchantId: string,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
  ) {
    return this.images.remove(
      principal.accountId,
      merchantId,
      branchId,
      productId,
    );
  }

  // ---- C09: ordered gallery ------------------------------------------------

  @Get('images')
  @ApiOperation({
    summary: 'List the ordered product gallery',
    description:
      'CATALOG_READ. Images in display order; index 0 is the cover (isCover=true).',
  })
  listGallery(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('merchantId', new ParseUUIDPipe()) merchantId: string,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
  ) {
    return this.images.listGallery(
      principal.accountId,
      merchantId,
      branchId,
      productId,
    );
  }

  @Post('images')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Append an image to the product gallery',
    description:
      'OWNER and MANAGER (PRODUCT_MANAGE). uploadReference from POST .../image/content. First image becomes the cover; later images are appended. Max 8 per product (CATALOG_PRODUCT_IMAGE_LIMIT_REACHED).',
  })
  addImage(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('merchantId', new ParseUUIDPipe()) merchantId: string,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Body() body: BindProductImageDto,
  ) {
    return this.images.addImage(
      principal.accountId,
      merchantId,
      branchId,
      productId,
      body.uploadReference,
    );
  }

  @Put('images/order')
  @ApiOperation({
    summary: 'Reorder the product gallery',
    description:
      'PRODUCT_MANAGE. imageIds must contain every image exactly once; first becomes the cover (CATALOG_PRODUCT_IMAGE_ORDER_INVALID otherwise).',
  })
  reorderImages(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('merchantId', new ParseUUIDPipe()) merchantId: string,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Body() body: ReorderProductImagesDto,
  ) {
    return this.images.reorderImages(
      principal.accountId,
      merchantId,
      branchId,
      productId,
      body.imageIds,
    );
  }

  @Get('images/:imageId')
  @ApiOperation({
    summary: 'Stream one gallery image',
    description: 'CATALOG_READ. Streams the bytes of one gallery image.',
  })
  async getGalleryImage(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('merchantId', new ParseUUIDPipe()) merchantId: string,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Param('imageId', new ParseUUIDPipe()) imageId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.images.readGalleryImageForMerchant(
      principal.accountId,
      merchantId,
      branchId,
      productId,
      imageId,
    );
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    return new StreamableFile(file.body);
  }

  @Put('images/:imageId/cover')
  @ApiOperation({
    summary: 'Make a gallery image the cover',
    description:
      'PRODUCT_MANAGE. Moves the image to position 0; others keep relative order.',
  })
  setCover(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('merchantId', new ParseUUIDPipe()) merchantId: string,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Param('imageId', new ParseUUIDPipe()) imageId: string,
  ) {
    return this.images.setCoverImage(
      principal.accountId,
      merchantId,
      branchId,
      productId,
      imageId,
    );
  }

  @Delete('images/:imageId')
  @ApiOperation({
    summary: 'Remove one gallery image',
    description:
      'PRODUCT_MANAGE. If the cover is removed the next image is promoted to cover.',
  })
  removeImage(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('merchantId', new ParseUUIDPipe()) merchantId: string,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Param('imageId', new ParseUUIDPipe()) imageId: string,
  ) {
    return this.images.removeImage(
      principal.accountId,
      merchantId,
      branchId,
      productId,
      imageId,
    );
  }
}
