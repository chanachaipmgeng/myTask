-- Migration 025: Delivery reliability (Enterprise P2 #17)
--
-- outbound_messages   Teams messages that could not be delivered right away. The worker retries
--                     them with backoff; after the last attempt they become 'dead' for an admin
--                     to inspect and retry. The webhook URL is never stored here (it is a secret);
--                     it is resolved again at send time.
-- webhook_deliveries  Inbound GitLab webhooks keyed by X-Gitlab-Event-UUID, so a redelivery
--                     is recognised and not processed twice.

CREATE TABLE IF NOT EXISTS outbound_messages (
  id               bigserial PRIMARY KEY,
  channel          text NOT NULL CHECK (channel IN ('teams')),
  source           text NOT NULL,
  payload          jsonb NOT NULL,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'dead')),
  attempts         integer NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),
  last_error       text,
  created_by       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz
);
CREATE INDEX IF NOT EXISTS outbound_messages_due_idx
  ON outbound_messages (next_attempt_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS outbound_messages_status_idx ON outbound_messages (status, created_at DESC);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id            bigserial PRIMARY KEY,
  source        text NOT NULL,
  delivery_id   text NOT NULL,
  event         text,
  status        text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'ignored', 'failed')),
  error         text,
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz,
  UNIQUE (source, delivery_id)
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_recent_idx ON webhook_deliveries (received_at DESC);
