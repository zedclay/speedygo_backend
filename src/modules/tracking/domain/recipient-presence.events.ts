export const RECIPIENT_PRESENCE_EVENT_LOCATION_UPDATE =
  'recipient:location:update';
export const RECIPIENT_PRESENCE_EVENT_SUBSCRIBE = 'recipient:presence:subscribe';
export const RECIPIENT_PRESENCE_EVENT_UNSUBSCRIBE =
  'recipient:presence:unsubscribe';
export const RECIPIENT_PRESENCE_EVENT_LOCATION = 'recipient:presence:location';
export const RECIPIENT_PRESENCE_EVENT_STATUS = 'recipient:presence:status';

export function recipientPresenceDriverRoom(
  orderId: string,
  driverId: string,
): string {
  return `recipient-presence:order:${orderId}:driver:${driverId}`;
}
