import type { EventItem } from "../../src/lib/types";

const BASE_EVENT: EventItem = {
  id: "evt_1",
  title: "Test Event",
  description: null,
  location: null,
  venue: null,
  venueId: null,
  latitude: null,
  longitude: null,
  category: null,
  startTime: "2030-06-01T10:00:00.000Z",
  endTime: null,
  status: "upcoming",
  imageUrl: null,
  priceAmount: null,
  priceCurrency: null,
  visibility: "public",
  guestListVisibility: "public",
  joinPolicy: "open",
  allowInterested: true,
  commsChannels: '["email"]',
  chatId: null,
  seriesId: null,
  instanceOverride: false,
  createdByProfileId: "prof_1",
  createdByName: null,
  createdByAvatar: null,
  cancelledAt: null,
  hardDeleteAt: null,
  cancellationReason: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

export function makeEvent(overrides: Partial<EventItem> = {}): EventItem {
  return { ...BASE_EVENT, ...overrides };
}
