-- ============================================================================
-- POS bill returns (whole bill)
-- ============================================================================
--
-- APPLIED TO LIVE 26 Dec 2026 (owner approved) as migration pos_invoice_returns_20261226.
--
-- Before this there was no way to take back a POS bill: the stock stayed out
-- and the sale stayed in every total. return_pos_invoice() now:
--   * puts back exactly what the bill took out, read from the bill's SALE
--     movements in inventory_movements (products, combo components and
--     accessory variants), each with a CUSTOMER_RETURN movement;
--   * marks the bill payment_status CANCELLED / order_status cancelled, which
--     already removes it from Reports, Dashboard and Sales (they count PAID);
--   * notes the refund on the bill's payments row and takes the amount off
--     the customer's totals;
--   * keeps a pos_invoice_returns row: who, when, why, how the money went back.
-- A bill can be returned once. Any active staff member can do it, the same
-- people who can make a bill.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.pos_invoice_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id UUID NOT NULL UNIQUE REFERENCES public.invoices(id) ON DELETE CASCADE,
  refund_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  refund_method TEXT NOT NULL,
  reason TEXT NOT NULL,
  restocked JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.pos_invoice_returns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_invoice_returns FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pos_invoice_returns TO authenticated;
GRANT ALL ON public.pos_invoice_returns TO service_role;

DROP POLICY IF EXISTS pos_invoice_returns_staff_read ON public.pos_invoice_returns;
CREATE POLICY pos_invoice_returns_staff_read ON public.pos_invoice_returns
  FOR SELECT TO authenticated
  USING (public.is_active_staff());

CREATE OR REPLACE FUNCTION public.return_pos_invoice(
  p_invoice_id UUID,
  p_reason TEXT,
  p_refund_method TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_is_service BOOLEAN := COALESCE(auth.jwt() ->> 'role', '') = 'service_role';
  v_actor UUID := auth.uid();
  v_inv RECORD;
  v_mov RECORD;
  v_prod RECORD;
  v_var RECORD;
  v_reason TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '');
  v_method TEXT;
  v_restocked JSONB := '[]'::jsonb;
  v_return RECORD;
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF NOT (v_is_service OR public.is_active_staff()) THEN
    RAISE EXCEPTION 'Forbidden: active staff login required' USING ERRCODE = '42501';
  END IF;

  IF p_invoice_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Bill is required.');
  END IF;
  IF v_reason IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Please give a reason for the return.');
  END IF;

  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Bill not found.');
  END IF;

  IF v_inv.sale_channel IS DISTINCT FROM 'POS' THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Only shop (POS) bills can be returned here.');
  END IF;

  IF v_inv.payment_status = 'CANCELLED' OR EXISTS (
    SELECT 1 FROM public.pos_invoice_returns WHERE invoice_id = p_invoice_id
  ) THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'This bill has already been returned.');
  END IF;

  IF v_inv.payment_status IS DISTINCT FROM 'PAID' THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Only paid bills can be returned.');
  END IF;

  v_method := CASE
    WHEN p_refund_method IN ('Cash', 'UPI', 'Card', 'Other') THEN p_refund_method
    ELSE v_inv.payment_method
  END;

  -- Products (and combo components), locked in product_id order.
  FOR v_mov IN
    SELECT m.product_id, SUM(m.quantity)::INT AS qty
    FROM public.inventory_movements m
    WHERE m.reference_id = p_invoice_id::TEXT
      AND m.movement_type = 'SALE'
      AND m.product_id IS NOT NULL
    GROUP BY m.product_id
    ORDER BY m.product_id
  LOOP
    SELECT id, name, current_stock INTO v_prod
    FROM public.products WHERE id = v_mov.product_id FOR UPDATE;
    IF NOT FOUND THEN
      CONTINUE; -- product deleted since; nothing to put back
    END IF;

    UPDATE public.products
    SET current_stock = COALESCE(current_stock, 0) + v_mov.qty,
        updated_at = v_now
    WHERE id = v_mov.product_id;

    INSERT INTO public.inventory_movements (
      product_id, movement_type, quantity, previous_stock, new_stock,
      reason, reference_id, channel, performed_by
    ) VALUES (
      v_mov.product_id, 'CUSTOMER_RETURN', v_mov.qty,
      COALESCE(v_prod.current_stock, 0), COALESCE(v_prod.current_stock, 0) + v_mov.qty,
      'POS return: ' || v_inv.invoice_number || ' (' || v_reason || ')',
      p_invoice_id::TEXT, 'offline', v_actor
    );

    v_restocked := v_restocked || pg_catalog.jsonb_build_object(
      'product_id', v_mov.product_id, 'name', v_prod.name, 'quantity', v_mov.qty
    );
  END LOOP;

  -- Accessory variants.
  FOR v_mov IN
    SELECT m.accessory_variant_id, SUM(m.quantity)::INT AS qty
    FROM public.inventory_movements m
    WHERE m.reference_id = p_invoice_id::TEXT
      AND m.movement_type = 'SALE'
      AND m.product_id IS NULL
      AND m.accessory_variant_id IS NOT NULL
    GROUP BY m.accessory_variant_id
    ORDER BY m.accessory_variant_id
  LOOP
    SELECT id, quantity INTO v_var
    FROM public.accessory_variants WHERE id = v_mov.accessory_variant_id FOR UPDATE;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    UPDATE public.accessory_variants
    SET quantity = COALESCE(quantity, 0) + v_mov.qty,
        updated_at = v_now
    WHERE id = v_mov.accessory_variant_id;

    INSERT INTO public.inventory_movements (
      product_id, accessory_variant_id, movement_type, quantity, previous_stock, new_stock,
      reason, reference_id, channel, performed_by
    ) VALUES (
      NULL, v_mov.accessory_variant_id, 'CUSTOMER_RETURN', v_mov.qty,
      COALESCE(v_var.quantity, 0), COALESCE(v_var.quantity, 0) + v_mov.qty,
      'POS return: ' || v_inv.invoice_number || ' (' || v_reason || ')',
      p_invoice_id::TEXT, 'offline', v_actor
    );

    v_restocked := v_restocked || pg_catalog.jsonb_build_object(
      'accessory_variant_id', v_mov.accessory_variant_id, 'quantity', v_mov.qty
    );
  END LOOP;

  UPDATE public.invoices SET
    payment_status = 'CANCELLED',
    order_status = 'cancelled',
    updated_at = v_now
  WHERE id = p_invoice_id;

  UPDATE public.payments SET
    refund_status = 'PROCESSED',
    refund_amount = COALESCE(amount, v_inv.grand_total),
    updated_at = v_now
  WHERE invoice_id = p_invoice_id;

  IF v_inv.customer_id IS NOT NULL THEN
    UPDATE public.customers SET
      total_orders = GREATEST(0, COALESCE(total_orders, 0) - 1),
      total_spent = GREATEST(0, COALESCE(total_spent, 0) - COALESCE(v_inv.grand_total, 0))
    WHERE id = v_inv.customer_id;
  END IF;

  INSERT INTO public.pos_invoice_returns (
    invoice_id, refund_amount, refund_method, reason, restocked, created_by, created_at
  ) VALUES (
    p_invoice_id, COALESCE(v_inv.grand_total, 0), v_method, v_reason, v_restocked,
    CASE WHEN EXISTS (SELECT 1 FROM public.profiles WHERE id = v_actor) THEN v_actor ELSE NULL END,
    v_now
  )
  RETURNING * INTO v_return;

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE,
    'invoice_id', p_invoice_id,
    'invoice_number', v_inv.invoice_number,
    'return', pg_catalog.to_jsonb(v_return)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.return_pos_invoice(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_pos_invoice(UUID, TEXT, TEXT) TO authenticated, service_role;
