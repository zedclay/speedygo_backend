import { Module, forwardRef } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { DriversModule } from '../drivers/drivers.module';
import { MatchingModule } from '../matching/matching.module';
import { RecipientPresenceService } from './application/recipient-presence.service';
import { TrackingService } from './application/tracking.service';
import { RedisRecipientPresenceStore } from './infrastructure/redis-recipient-presence.store';
import { TrackingCleanupService } from './infrastructure/tracking-cleanup.service';
import { TrackingGateway } from './infrastructure/tracking.gateway';
import { CustomerRecipientPresenceController } from './presentation/http/customer-recipient-presence.controller';
import { CustomerTrackingController } from './presentation/http/customer-tracking.controller';
import { DriverLocationController } from './presentation/http/driver-location.controller';
import { DriverRecipientPresenceController } from './presentation/http/driver-recipient-presence.controller';
import { MerchantTrackingController } from './presentation/http/merchant-tracking.controller';

@Module({
  imports: [
    AuthModule,
    forwardRef(() => DeliveryModule),
    DriversModule,
    // Matching ↔ Delivery ↔ Tracking; Auth password providers change load order.
    forwardRef(() => MatchingModule),
  ],
  controllers: [
    DriverLocationController,
    CustomerTrackingController,
    MerchantTrackingController,
    CustomerRecipientPresenceController,
    DriverRecipientPresenceController,
  ],
  providers: [
    TrackingService,
    TrackingGateway,
    TrackingCleanupService,
    RedisRecipientPresenceStore,
    RecipientPresenceService,
  ],
  exports: [TrackingService, TrackingGateway, RecipientPresenceService],
})
export class TrackingModule {}
