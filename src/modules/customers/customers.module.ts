import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TrackingModule } from '../tracking/tracking.module';
import { CustomerAccountDeletionService } from './application/customer-account-deletion.service';
import { CustomerAddressService } from './application/customer-address.service';
import { CustomerProfileService } from './application/customer-profile.service';
import { CustomerRepository } from './infrastructure/customer.repository';
import { CustomerController } from './presentation/http/customer.controller';
import { PublicAccountDeletionController } from './presentation/http/public-account-deletion.controller';

@Module({
  imports: [AuthModule, TrackingModule],
  controllers: [CustomerController, PublicAccountDeletionController],
  providers: [
    CustomerRepository,
    CustomerProfileService,
    CustomerAddressService,
    CustomerAccountDeletionService,
  ],
})
export class CustomersModule {}
