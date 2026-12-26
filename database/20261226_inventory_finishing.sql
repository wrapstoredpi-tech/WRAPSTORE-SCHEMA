-- ============================================================
-- Inventory finishing pieces (26 Dec 2026)
--   1. Manual channel sales (Instagram / WhatsApp / Other ...):
--      record_manual_channel_sale  saves the sale and takes the stock in one step
--      delete_manual_channel_sale  deletes the sale and puts the stock back
--   2. product_costs: purchase cost per product, staff only.
--      (products.purchase_price is readable by the public website, so real
--       costs must never go there.)
--   3. system_connection_test: the table the System Status page checks.
-- Safe to run more than once.
-- ============================================================

-- ------------------------------------------------------------
-- 1a. Record a manual channel sale and take the stock together
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_manual_channel_sale(
  p_product_id     uuid,
  p_quantity       integer,
  p_channel        text,
  p_unit_price     numeric,
  p_customer_name  text DEFAULT NULL,
  p_customer_phone text DEFAULT NULL,
  p_notes          text DEFAULT NULL,
  p_sale_date      date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_channel  text := lower(coalesce(p_channel, ''));
  v_stock    integer;
  v_new      integer;
  v_sale_id  uuid;
  v_sale_no  text;
BEGIN
  IF NOT (public.is_active_staff() OR coalesce(auth.jwt() ->> 'role', '') = 'service_role') THEN
    RAISE EXCEPTION 'Forbidden: active staff login required' USING ERRCODE = '42501';
  END IF;

  IF v_channel NOT IN ('amazon', 'flipkart', 'instagram', 'whatsapp', 'other') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unknown sales channel');
  END IF;
  IF p_quantity IS NULL OR p_quantity < 1 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Quantity must be at least 1');
  END IF;
  IF p_unit_price IS NULL OR p_unit_price <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Enter a valid unit price');
  END IF;

  SELECT current_stock INTO v_stock
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Product not found');
  END IF;

  IF coalesce(v_stock, 0) < p_quantity THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Not enough stock',
      'available', coalesce(v_stock, 0),
      'requested', p_quantity
    );
  END IF;

  INSERT INTO public.online_sales (
    product_id, quantity, channel, unit_price, total_amount,
    customer_name, customer_phone, notes, sale_date, created_by
  ) VALUES (
    p_product_id, p_quantity, v_channel, p_unit_price, round(p_unit_price * p_quantity, 2),
    nullif(btrim(p_customer_name), ''), nullif(btrim(p_customer_phone), ''),
    nullif(btrim(p_notes), ''), coalesce(p_sale_date, current_date), auth.uid()
  )
  RETURNING id, sale_number INTO v_sale_id, v_sale_no;

  v_new := v_stock - p_quantity;

  UPDATE public.products SET
    current_stock  = v_new,
    reserved_stock = GREATEST(0, coalesce(reserved_stock, 0) - p_quantity),
    updated_at     = now()
  WHERE id = p_product_id;

  INSERT INTO public.inventory_movements (
    product_id, movement_type, quantity, previous_stock, new_stock,
    reason, reference_id, performed_by, channel
  ) VALUES (
    p_product_id, 'SALE', p_quantity, v_stock, v_new,
    'Manual ' || v_channel || ' sale ' || coalesce(v_sale_no, ''),
    v_sale_id::text, auth.uid(), v_channel
  );

  RETURN jsonb_build_object(
    'success', true,
    'sale_id', v_sale_id,
    'sale_number', v_sale_no,
    'previous_stock', v_stock,
    'new_stock', v_new
  );
END;
$function$;

-- ------------------------------------------------------------
-- 1b. Delete a manual channel sale and put the stock back
-- ------------------------------------------------------------
-- Sales saved by record_manual_channel_sale are linked to their stock
-- movement by sale id, so exactly that quantity goes back.
-- Older sales were saved with reference '<channel>-manual'. For those,
-- stock goes back only if such a movement exists for the same product
-- within 10 minutes of the sale being saved (if the old deduction had
-- failed, nothing was taken, so nothing is put back).
CREATE OR REPLACE FUNCTION public.delete_manual_channel_sale(p_sale_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_sale     public.online_sales%ROWTYPE;
  v_qty      integer := 0;
  v_stock    integer;
  v_new      integer;
BEGIN
  IF NOT (public.is_active_staff() OR coalesce(auth.jwt() ->> 'role', '') = 'service_role') THEN
    RAISE EXCEPTION 'Forbidden: active staff login required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_sale FROM public.online_sales WHERE id = p_sale_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sale not found');
  END IF;

  -- Linked sales: the exact quantity taken for this sale, minus anything already put back
  SELECT coalesce(sum(CASE WHEN movement_type = 'SALE' THEN quantity
                           WHEN movement_type = 'CUSTOMER_RETURN' THEN -quantity
                           ELSE 0 END), 0)::integer
  INTO v_qty
  FROM public.inventory_movements
  WHERE reference_id = p_sale_id::text
    AND product_id = v_sale.product_id;

  -- Older, unlinked sales
  IF v_qty = 0 AND NOT EXISTS (
       SELECT 1 FROM public.inventory_movements WHERE reference_id = p_sale_id::text
     ) AND EXISTS (
       SELECT 1 FROM public.inventory_movements m
       WHERE m.product_id = v_sale.product_id
         AND m.movement_type = 'SALE'
         AND m.reference_id = v_sale.channel || '-manual'
         AND m.created_at BETWEEN v_sale.created_at - interval '10 minutes'
                              AND v_sale.created_at + interval '10 minutes'
     ) THEN
    v_qty := v_sale.quantity;
  END IF;

  IF v_qty > 0 AND v_sale.product_id IS NOT NULL THEN
    SELECT current_stock INTO v_stock
    FROM public.products WHERE id = v_sale.product_id FOR UPDATE;

    IF FOUND THEN
      v_new := coalesce(v_stock, 0) + v_qty;
      UPDATE public.products SET current_stock = v_new, updated_at = now()
      WHERE id = v_sale.product_id;

      INSERT INTO public.inventory_movements (
        product_id, movement_type, quantity, previous_stock, new_stock,
        reason, reference_id, performed_by, channel
      ) VALUES (
        v_sale.product_id, 'CUSTOMER_RETURN', v_qty, coalesce(v_stock, 0), v_new,
        'Manual sale deleted ' || coalesce(v_sale.sale_number, ''),
        p_sale_id::text, auth.uid(), v_sale.channel
      );
    ELSE
      v_qty := 0;
    END IF;
  END IF;

  DELETE FROM public.online_sales WHERE id = p_sale_id;

  RETURN jsonb_build_object(
    'success', true,
    'restored', v_qty,
    'previous_stock', v_stock,
    'new_stock', v_new
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_manual_channel_sale(uuid, integer, text, numeric, text, text, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_manual_channel_sale(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_manual_channel_sale(uuid, integer, text, numeric, text, text, text, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_manual_channel_sale(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 2. Purchase cost per product (staff only)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_costs (
  product_id     uuid PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  purchase_price numeric(12,2) NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     uuid
);

ALTER TABLE public.product_costs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_all ON public.product_costs;
CREATE POLICY staff_all ON public.product_costs
  FOR ALL TO authenticated
  USING (public.is_active_staff())
  WITH CHECK (public.is_active_staff());

REVOKE ALL ON public.product_costs FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_costs TO authenticated;
GRANT ALL ON public.product_costs TO service_role;

-- ------------------------------------------------------------
-- 3. System Status check table (staff only)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.system_connection_test (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message     text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_system_connection_test_created
  ON public.system_connection_test (created_at DESC);

ALTER TABLE public.system_connection_test ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_all ON public.system_connection_test;
CREATE POLICY staff_all ON public.system_connection_test
  FOR ALL TO authenticated
  USING (public.is_active_staff())
  WITH CHECK (public.is_active_staff());

REVOKE ALL ON public.system_connection_test FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.system_connection_test TO authenticated;
GRANT ALL ON public.system_connection_test TO service_role;

INSERT INTO public.system_connection_test (message)
SELECT 'WrapStore connection test row'
WHERE NOT EXISTS (SELECT 1 FROM public.system_connection_test);
