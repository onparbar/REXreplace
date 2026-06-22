-- GoTab sync tables (run after 001_reservations.sql)

ALTER TABLE public.reservations
  ADD COLUMN IF NOT EXISTS reservation_token text,
  ADD COLUMN IF NOT EXISTS gotab_tab_uuid text,
  ADD COLUMN IF NOT EXISTS gotab_deposit_tab_uuid text,
  ADD COLUMN IF NOT EXISTS gotab_last_sync_at timestamptz,
  ADD COLUMN IF NOT EXISTS gotab_sync_status text DEFAULT 'unknown';

CREATE UNIQUE INDEX IF NOT EXISTS reservations_reservation_token_idx
  ON public.reservations (reservation_token)
  WHERE reservation_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.gotab_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  target_uuid text,
  target_id text,
  location_uuid text,
  payload jsonb NOT NULL,
  signature_valid boolean,
  processed_at timestamptz,
  processing_error text,
  reservation_id uuid REFERENCES public.reservations(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS gotab_webhook_events_type_created_idx
  ON public.gotab_webhook_events (event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS gotab_webhook_events_unprocessed_idx
  ON public.gotab_webhook_events (created_at)
  WHERE processed_at IS NULL;

ALTER TABLE public.gotab_webhook_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "gotab_webhooks_select" ON public.gotab_webhook_events FOR SELECT USING (true);
CREATE POLICY "gotab_webhooks_insert" ON public.gotab_webhook_events FOR INSERT WITH CHECK (true);
CREATE POLICY "gotab_webhooks_update" ON public.gotab_webhook_events FOR UPDATE USING (true);
