export type CustomerProfileRecord = {
  id: string;
  accountId: string;
  fullName: string;
  avatarUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AddressRecord = {
  id: string;
  customerId: string;
  label: string;
  addressText: string;
  latitude: number;
  longitude: number;
  isDefault: boolean;
  building: string | null;
  floor: string | null;
  entrance: string | null;
  landmark: string | null;
  /** C02: optional delivery recipient name (not the account holder name). */
  recipientName: string | null;
  /** C02: optional delivery recipient phone. Never the Account auth phone. */
  recipientPhone: string | null;
  createdAt: string;
  updatedAt: string;
};

export const CUSTOMER_ADDRESS_TEXT_MAX_LENGTH = 500;

export type CreateProfileInput = {
  fullName: string;
};

export type UpdateProfileInput = {
  fullName?: string;
};

export type CreateAddressInput = {
  label: string;
  addressText: string;
  latitude: number;
  longitude: number;
  building?: string | null;
  floor?: string | null;
  entrance?: string | null;
  landmark?: string | null;
  /** C02: optional. Null or absent = no recipient override. */
  recipientName?: string | null;
  /** C02: optional. Null or absent = no recipient phone override. */
  recipientPhone?: string | null;
};

export type UpdateAddressInput = {
  label?: string;
  addressText?: string;
  latitude?: number;
  longitude?: number;
  /** undefined = do not change; null = clear; string = set. */
  building?: string | null;
  floor?: string | null;
  entrance?: string | null;
  landmark?: string | null;
  /** C02: undefined = do not change; null = clear; string = set. */
  recipientName?: string | null;
  /** C02: undefined = do not change; null = clear; string = set. */
  recipientPhone?: string | null;
};

export type CustomerProfileView = {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CustomerAddressView = {
  id: string;
  label: string;
  addressText: string;
  latitude: number;
  longitude: number;
  isDefault: boolean;
  building: string | null;
  floor: string | null;
  entrance: string | null;
  landmark: string | null;
  recipientName: string | null;
  recipientPhone: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CustomerMeView = {
  customerProfileExists: boolean;
  profileComplete: boolean;
  addressReady: boolean;
  profile: CustomerProfileView | null;
  addresses: CustomerAddressView[];
  defaultAddressId: string | null;
};

export function isProfileComplete(fullName: string): boolean {
  return fullName.trim().length > 0;
}

export function isAddressReady(
  addresses: Pick<AddressRecord, 'isDefault'>[],
): boolean {
  return addresses.length > 0 && addresses.some((address) => address.isDefault);
}

export function toProfileView(
  profile: CustomerProfileRecord,
): CustomerProfileView {
  return {
    id: profile.id,
    fullName: profile.fullName,
    avatarUrl: profile.avatarUrl,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

export function toAddressView(address: AddressRecord): CustomerAddressView {
  return {
    id: address.id,
    label: address.label,
    addressText: address.addressText,
    latitude: address.latitude,
    longitude: address.longitude,
    isDefault: address.isDefault,
    building: address.building,
    floor: address.floor,
    entrance: address.entrance,
    landmark: address.landmark,
    recipientName: address.recipientName,
    recipientPhone: address.recipientPhone,
    createdAt: address.createdAt,
    updatedAt: address.updatedAt,
  };
}

export function hasValidCoordinates(
  latitude: number,
  longitude: number,
): boolean {
  return (
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180
  );
}
