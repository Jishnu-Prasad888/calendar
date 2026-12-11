-- Events are filtered by real instants instead of comparing timestamp text,
-- which broke for events stored with different UTC offsets.
ALTER TABLE events ADD COLUMN start_ts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN end_ts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN recurring_event_id TEXT;
CREATE INDEX events_ts_idx ON events(deleted, start_ts, end_ts);
CREATE INDEX events_recurring_idx ON events(account_id, calendar_id, recurring_event_id);
CREATE INDEX pending_mutations_event_idx ON pending_mutations(account_id, calendar_id, event_id);

ALTER TABLE accounts ADD COLUMN needs_reauth INTEGER NOT NULL DEFAULT 0;
