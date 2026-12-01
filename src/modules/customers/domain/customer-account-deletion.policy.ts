import { isTerminalOrderStatus } from '../../orders/domain/order.policy';

export const CUSTOMER_DELETED_FULL_NAME = 'Compte supprimé';
export const CUSTOMER_DELETION_PENDING_FULL_NAME = 'Suppression demandée';

export type CustomerAccountDeletionStatus =
  | 'COMPLETED'
  | 'ACCEPTED_PENDING';

export type CustomerAccountDeletionResult = {
  status: CustomerAccountDeletionStatus;
  deleted: boolean;
  alreadyApplied: boolean;
  reason: string | null;
  nextStep: string | null;
  retentionNotice: string;
  sessionsRevoked: number;
};

export const CUSTOMER_ACCOUNT_RETENTION_NOTICE =
  'Les commandes, paiements, remboursements et écritures financières restent conservés sous une identité anonymisée pour la conformité et la réconciliation. SpeedyGo et ses sous-traitants SMS (ex. smssak) peuvent conserver des traces techniques limitées selon leur politique.';

export function hasOpenCustomerOrders(
  statuses: readonly string[],
): boolean {
  return statuses.some((status) => !isTerminalOrderStatus(status));
}

export function buildDeletionResult(input: {
  status: CustomerAccountDeletionStatus;
  alreadyApplied: boolean;
  sessionsRevoked: number;
  openOrderCount: number;
}): CustomerAccountDeletionResult {
  if (input.status === 'ACCEPTED_PENDING') {
    return {
      status: 'ACCEPTED_PENDING',
      deleted: false,
      alreadyApplied: input.alreadyApplied,
      reason: `Une livraison ou commande active (${input.openOrderCount}) empêche la finalisation immédiate.`,
      nextStep:
        'L’accès au compte est déjà révoqué. Réessayez la suppression après la fin des commandes actives, ou utilisez la page publique SpeedyGo de suppression de compte.',
      retentionNotice: CUSTOMER_ACCOUNT_RETENTION_NOTICE,
      sessionsRevoked: input.sessionsRevoked,
    };
  }
  return {
    status: 'COMPLETED',
    deleted: true,
    alreadyApplied: input.alreadyApplied,
    reason: null,
    nextStep: null,
    retentionNotice: CUSTOMER_ACCOUNT_RETENTION_NOTICE,
    sessionsRevoked: input.sessionsRevoked,
  };
}
