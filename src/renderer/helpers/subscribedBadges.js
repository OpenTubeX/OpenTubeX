/**
 * Provided as true by pages whose results mark the channels the user
 * subscribes to or follows, such as search. Feeds of subscribed channels and
 * channel pages leave it out, where every result would carry the badge.
 */
export const subscribedBadgesKey = Symbol('subscribedBadges')
