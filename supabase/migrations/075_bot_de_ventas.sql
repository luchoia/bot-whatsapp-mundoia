-- ============================================================
-- 075_bot_de_ventas.sql — Bot de seis piezas (Mundo IA)
--
-- Carta con precios, datos del negocio, ficha del cliente, seguimiento
-- y conexión de WhatsApp por Zernio.
-- ============================================================

-- La carta. El bot solo usa los precios de esta tabla.
CREATE TABLE IF NOT EXISTS public.products (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  slug         text NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name         text NOT NULL CHECK (length(btrim(name)) > 0),
  description  text NOT NULL DEFAULT '',
  ingredients  text[] NOT NULL DEFAULT '{}',
  price        numeric(14, 2) NOT NULL CHECK (price >= 0),
  category     text NOT NULL DEFAULT '',
  photo_url    text,
  is_available boolean NOT NULL DEFAULT true,
  -- NULL: el negocio no lleva la cuenta de este producto.
  stock_today  integer CHECK (stock_today >= 0),
  position     integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- También es el índice de la columna que usan las políticas.
  UNIQUE (account_id, slug)
);

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS products_select ON public.products;
CREATE POLICY products_select ON public.products FOR SELECT
  USING (public.is_account_member(account_id));
DROP POLICY IF EXISTS products_insert ON public.products;
CREATE POLICY products_insert ON public.products FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS products_update ON public.products;
CREATE POLICY products_update ON public.products FOR UPDATE
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (public.is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS products_delete ON public.products;
CREATE POLICY products_delete ON public.products FOR DELETE
  USING (public.is_account_member(account_id, 'agent'));

DROP TRIGGER IF EXISTS set_updated_at ON public.products;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Datos del negocio (`negocio/negocio.json`) y etapas del embudo.
CREATE TABLE IF NOT EXISTS public.business_profiles (
  account_id  uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  data        jsonb NOT NULL,
  pipeline_id uuid REFERENCES public.pipelines(id) ON DELETE SET NULL,
  -- { pregunta, cotizado, pedido, humano } → pipeline_stages.id
  stages      jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.business_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS business_profiles_select ON public.business_profiles;
CREATE POLICY business_profiles_select ON public.business_profiles FOR SELECT
  USING (public.is_account_member(account_id));
DROP POLICY IF EXISTS business_profiles_update ON public.business_profiles;
CREATE POLICY business_profiles_update ON public.business_profiles FOR UPDATE
  USING (public.is_account_member(account_id, 'admin'))
  WITH CHECK (public.is_account_member(account_id, 'admin'));

DROP TRIGGER IF EXISTS set_updated_at ON public.business_profiles;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.business_profiles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Memoria del bot por conversación.
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS bot_ficha        jsonb,
  ADD COLUMN IF NOT EXISTS bot_resumed_at   timestamptz,
  ADD COLUMN IF NOT EXISTS bot_reply_count  integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS bot_reply_window timestamptz,
  ADD COLUMN IF NOT EXISTS followup_due_at  timestamptz,
  ADD COLUMN IF NOT EXISTS followup_sent_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_conversations_followup_due
  ON public.conversations (followup_due_at)
  WHERE followup_due_at IS NOT NULL;

-- Aparta una respuesta del bot. El tope se cuenta por ventana de 24 horas,
-- así un cliente que vuelve la semana siguiente recibe respuesta.
CREATE OR REPLACE FUNCTION public.reservar_respuesta_bot(
  p_conversation_id uuid,
  p_max integer
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH reservada AS (
    UPDATE conversations
    SET bot_reply_count = CASE
          WHEN bot_reply_window > now() - interval '24 hours' THEN bot_reply_count + 1
          ELSE 1
        END,
        bot_reply_window = CASE
          WHEN bot_reply_window > now() - interval '24 hours' THEN bot_reply_window
          ELSE now()
        END
    WHERE id = p_conversation_id
      AND NOT ai_autoreply_disabled
      AND (
        bot_reply_window IS NULL
        OR bot_reply_window <= now() - interval '24 hours'
        OR bot_reply_count < p_max
      )
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM reservada);
$$;

REVOKE ALL ON FUNCTION public.reservar_respuesta_bot(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reservar_respuesta_bot(uuid, integer) TO service_role;

-- Aparta lo que el bot vendió. Una cantidad negativa lo devuelve a la carta.
CREATE OR REPLACE FUNCTION public.descontar_carta(p_account_id uuid, p_items jsonb)
RETURNS void
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE products p
  SET stock_today = greatest(p.stock_today - i.cantidad, 0)
  FROM jsonb_to_recordset(p_items) AS i(id text, cantidad integer)
  WHERE p.account_id = p_account_id
    AND p.slug = i.id
    AND p.stock_today IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.descontar_carta(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.descontar_carta(uuid, jsonb) TO service_role;

-- WhatsApp por Zernio. El secreto va cifrado y el navegador no lo lee:
-- `whatsapp_config` da permiso columna por columna (migración 074).
ALTER TABLE public.whatsapp_config
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'meta'
    CHECK (provider IN ('meta', 'zernio')),
  ADD COLUMN IF NOT EXISTS zernio_webhook_id text,
  ADD COLUMN IF NOT EXISTS zernio_webhook_secret text;
GRANT SELECT (provider) ON TABLE public.whatsapp_config TO authenticated;

-- Aviso al dueño cuando el bot cierra un pedido.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'bot_order'));

-- Igual que en la migración 047, más las dos tablas nuevas: una cuenta con
-- carta o negocio no se borra al aceptar una invitación.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM products WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM business_profiles WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
