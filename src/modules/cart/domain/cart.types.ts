export { CART_QUANTITY_MAX } from './cart.policy';

export type CartStatus = 'ACTIVE' | 'ABANDONED' | 'CONVERTED';

export type CartRecord = {
  id: string;
  customerId: string;
  merchantBranchId: string;
  status: CartStatus;
  createdAt: string;
  updatedAt: string;
};

export type CartItemRecord = {
  id: string;
  cartId: string;
  productId: string;
  quantity: number;
  unitPriceMinor: number;
  optionIds: string[];
  /** C10: kitchen/item note. Null = no note. Not delivery instructions. */
  note: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CartProductSnapshot = {
  productId: string;
  name: string;
  merchantId: string;
  merchantBranchId: string;
  categoryId: string;
  categoryActive: boolean;
  productAvailable: boolean;
  livePriceMinor: number;
  merchantStatus: string;
  merchantVerifiedAt: string | null;
  merchantName: string;
  branchOperationalStatus: string;
  merchantOperationalReady: boolean;
  groups: Array<{
    id: string;
    required: boolean;
    minSelections: number;
    maxSelections: number;
  }>;
  options: Array<{
    id: string;
    optionGroupId: string;
    name: string;
    available: boolean;
    additionalPriceMinor: number;
  }>;
};

export type CartWarningCode =
  | 'CART_PRODUCT_NOT_AVAILABLE'
  | 'CART_REQUIRED_OPTION_MISSING'
  | 'CART_OPTION_NOT_AVAILABLE'
  | 'CART_OPTION_INVALID';

export type CartItemView = {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  baseUnitPriceMinor: string;
  optionUnitAdditionalMinor: string;
  unitPriceMinor: string;
  lineSubtotalMinor: string;
  storedUnitPriceMinor: string;
  itemAvailable: boolean;
  /** C10: kitchen/item note or null. */
  note: string | null;
  selectedOptions: Array<{
    optionId: string;
    name: string | null;
    additionalPriceMinor: string;
    available: boolean;
  }>;
  warnings: CartWarningCode[];
};

export type CartView = {
  id: string;
  status: CartStatus;
  branchId: string;
  merchantId: string;
  itemCount: number;
  cartSubtotalMinor: string;
  cartReady: boolean;
  warnings: CartWarningCode[];
  items: CartItemView[];
  createdAt: string;
  updatedAt: string;
};

export type CartBootstrapView = {
  cartExists: boolean;
  cart: CartView | null;
};

export type AddCartItemInput = {
  productId: string;
  quantity: number;
  optionIds: string[];
  /** C10: optional kitchen/item note. Null or absent = no note. */
  note?: string | null;
};

export type UpdateCartItemInput = {
  quantity: number;
  optionIds?: string[];
  /** C10: undefined = do not change; null = clear; string = set. */
  note?: string | null;
};
