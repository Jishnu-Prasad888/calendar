type EventColor = { name: string; color: string };

/** Display order of the palette, as in Google Calendar's color menu. */
export const EVENT_COLOR_ORDER = [
  '11',
  '4',
  '6',
  '5',
  '2',
  '10',
  '7',
  '9',
  '1',
  '3',
  '8',
] as const;
export type EventColorId = (typeof EVENT_COLOR_ORDER)[number];

/** Google Calendar's event colors, keyed by colorId. */
export const PALETTE: Record<EventColorId, EventColor> = {
  '11': { name: 'Tomato', color: '#d50000' },
  '4': { name: 'Flamingo', color: '#e67c73' },
  '6': { name: 'Tangerine', color: '#f4511e' },
  '5': { name: 'Banana', color: '#f6bf26' },
  '2': { name: 'Sage', color: '#33b679' },
  '10': { name: 'Basil', color: '#0b8043' },
  '7': { name: 'Peacock', color: '#039be5' },
  '9': { name: 'Blueberry', color: '#3f51b5' },
  '1': { name: 'Lavender', color: '#7986cb' },
  '3': { name: 'Grape', color: '#8e24aa' },
  '8': { name: 'Graphite', color: '#616161' },
};

/** Lookup by an arbitrary colorId from the API; unknown ids give undefined. */
export const EVENT_COLORS: Partial<Record<string, EventColor>> = PALETTE;
