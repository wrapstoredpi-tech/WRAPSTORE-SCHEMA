-- ==============================================================================
-- WRAPSTORE POS — ATOMIC POS BILLING MIGRATION (FOR REVIEW ONLY — DO NOT AUTO-RUN)
-- Reconciled for shared Supabase security & inventory compatibility.
-- ==============================================================================
-- Purpose:
--   Provides a single atomic PostgreSQL RPC `finalize_pos_invoice` so offline POS
--   billing creates the invoice, invoice_items, payment record, customer stats,
--   and all product/combo/accessory stock deductions + inventory_movements in
--   one transaction (all succeed or all roll back).
-- Security & Compatibility:
--   - Enforces active POS staff (`super_admin` / `store_manager`) via `public.profiles`
--     or explicit `service_role`.
--   - Revokes `EXECUTE` from `PUBLIC` and `anon`.
--   - Sets safe `search_path = pg_catalog, public`.
--   - Uses `products.current_stock` consistently; preserves `reserved_stock`.
--   - Depends on `database/20261203_inventory_integrity.sql` (`inventory_movements.accessory_variant_id`).
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.finalize_pos_invoice(
  p_invoice_number TEXT,
  p_customer_id UUID,
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_subtotal NUMERIC,
  p_discount_amount NUMERIC,
  p_taxable_amount NUMERIC,
  p_gst_amount NUMERIC,
  p_grand_total NUMERIC,
  p_payment_method TEXT,
  p_notes TEXT DEFAULT NULL,
  p_performed_by UUID DEFAULT NULL,
  p_invoice_items JSONB DEFAULT '[]'::jsonb,
  p_stock_items JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_raw_claims TEXT := pg_catalog.btrim(COALESCE(pg_catalog.current_setting('request.jwt.claims', TRUE), ''));
  v_jwt_role TEXT := pg_catalog.lower(COALESCE(
    NULLIF(pg_catalog.btrim(COALESCE(pg_catalog.current_setting('request.jwt.claim.role', TRUE), '')), ''),
    CASE
      WHEN v_raw_claims LIKE '{%' THEN NULLIF(pg_catalog.btrim(COALESCE((v_raw_claims::jsonb ->> 'role'), '')), '')
      ELSE NULL
    END,
    ''
  ));
  v_is_service_role BOOLEAN := FALSE;
  v_effective_performed_by UUID := p_performed_by;
  v_existing_invoice RECORD;
  v_invoice RECORD;
  v_item JSONB;
  v_ci RECORD;
  v_lock RECORD;
  v_product RECORD;
  v_variant RECORD;
  v_req_qty INT;
  v_avail INT;
  v_affected_ids UUID[] := ARRAY[]::UUID[];
  v_stock_errors JSONB := '[]'::jsonb;
  v_kind TEXT;
  v_item_id UUID;
  v_item_qty INT;
  v_item_name TEXT;
BEGIN
  -- 0. Enforce active POS staff privilege or trusted service_role
  v_is_service_role := (
    v_jwt_role = 'service_role'
    OR (
      v_jwt_role = ''
      AND pg_catalog.lower(COALESCE(session_user, '')) IN ('postgres', 'supabase_admin', 'service_role')
      AND auth.uid() IS NULL
    )
  );

  IF NOT v_is_service_role THEN
    IF v_jwt_role IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Unauthorized: anonymous or unauthenticated POS billing is prohibited.'
        USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND pg_catalog.lower(pg_catalog.btrim(COALESCE(p.role, ''))) IN ('super_admin', 'store_manager', 'admin')
        AND p.is_active IS TRUE
    ) THEN
      RAISE EXCEPTION 'Forbidden: active POS staff privilege (super_admin or store_manager) required.'
        USING ERRCODE = '42501';
    END IF;

    v_effective_performed_by := auth.uid();
  END IF;

  IF p_invoice_number IS NULL OR pg_catalog.btrim(p_invoice_number) = '' THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Invoice number is required.');
  END IF;

  -- Idempotency guard: if this invoice_number was already finalized, return it without re-deducting
  SELECT * INTO v_existing_invoice
  FROM public.invoices
  WHERE invoice_number = p_invoice_number
  LIMIT 1;

  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', TRUE,
      'idempotent', TRUE,
      'invoice', pg_catalog.to_jsonb(v_existing_invoice),
      'affected_product_ids', '[]'::jsonb
    );
  END IF;

  -- Pre-lock all involved products and accessory variants in deterministic UUID order
  -- to prevent multi-terminal concurrent deadlocks across mixed carts.
  FOR v_lock IN
    SELECT DISTINCT pid AS target_id
    FROM (
      SELECT NULLIF(elem->>'id', '')::uuid AS pid
      FROM pg_catalog.jsonb_array_elements(COALESCE(p_stock_items, '[]'::jsonb)) AS elem
      WHERE COALESCE(elem->>'kind', 'product') = 'product'
        AND NULLIF(elem->>'id', '') IS NOT NULL
      UNION ALL
      SELECT ci.product_id AS pid
      FROM pg_catalog.jsonb_array_elements(COALESCE(p_stock_items, '[]'::jsonb)) AS elem
      JOIN public.combo_items ci ON ci.combo_id = NULLIF(elem->>'id', '')::uuid
      WHERE elem->>'kind' = 'combo'
        AND NULLIF(elem->>'id', '') IS NOT NULL
    ) s
    WHERE pid IS NOT NULL
    ORDER BY pid ASC
  LOOP
    PERFORM 1 FROM public.products WHERE id = v_lock.target_id FOR UPDATE;
  END LOOP;

  FOR v_lock IN
    SELECT DISTINCT NULLIF(elem->>'id', '')::uuid AS target_id
    FROM pg_catalog.jsonb_array_elements(COALESCE(p_stock_items, '[]'::jsonb)) AS elem
    WHERE elem->>'kind' = 'accessory'
      AND NULLIF(elem->>'id', '') IS NOT NULL
    ORDER BY target_id ASC
  LOOP
    PERFORM 1 FROM public.accessory_variants WHERE id = v_lock.target_id FOR UPDATE;
  END LOOP;

  -- 1. Create invoice header (rolled back automatically if any later step fails)
  INSERT INTO public.invoices (
    invoice_number,
    customer_id,
    customer_name,
    customer_phone,
    subtotal,
    discount_amount,
    taxable_amount,
    gst_amount,
    grand_total,
    payment_method,
    payment_status,
    notes,
    created_by,
    sale_channel,
    channel,
    order_status
  ) VALUES (
    p_invoice_number,
    p_customer_id,
    p_customer_name,
    p_customer_phone,
    COALESCE(p_subtotal, 0),
    COALESCE(p_discount_amount, 0),
    COALESCE(p_taxable_amount, 0),
    COALESCE(p_gst_amount, 0),
    COALESCE(p_grand_total, 0),
    COALESCE(p_payment_method, 'Cash'),
    'PAID',
    p_notes,
    v_effective_performed_by,
    'POS',
    'offline',
    'confirmed'
  )
  RETURNING * INTO v_invoice;

  -- 2. Insert invoice line items snapshot
  INSERT INTO public.invoice_items (
    invoice_id,
    product_id,
    product_id_code,
    product_name,
    product_type,
    mobile_brand,
    mobile_model,
    billed_model,
    quantity,
    unit_price,
    discount_pct,
    gst_pct,
    line_total
  )
  SELECT
    v_invoice.id,
    NULLIF(elem->>'product_id', '')::uuid,
    elem->>'product_id_code',
    COALESCE(elem->>'product_name', 'Item'),
    COALESCE(elem->>'product_type', 'general'),
    elem->>'mobile_brand',
    elem->>'mobile_model',
    elem->>'billed_model',
    GREATEST(1, COALESCE((elem->>'quantity')::int, 1)),
    COALESCE((elem->>'unit_price')::numeric, 0),
    COALESCE((elem->>'discount_pct')::numeric, 0),
    COALESCE((elem->>'gst_pct')::numeric, 0),
    COALESCE((elem->>'line_total')::numeric, 0)
  FROM pg_catalog.jsonb_array_elements(COALESCE(p_invoice_items, '[]'::jsonb)) AS elem;

  -- 3. Validate & deduct current_stock atomically, recording inventory_movements
  FOR v_item IN SELECT * FROM pg_catalog.jsonb_array_elements(COALESCE(p_stock_items, '[]'::jsonb))
  LOOP
    v_kind := COALESCE(v_item->>'kind', 'product');
    v_item_id := NULLIF(v_item->>'id', '')::uuid;
    v_item_qty := GREATEST(1, COALESCE((v_item->>'qty')::int, 1));
    v_item_name := COALESCE(v_item->>'name', 'Item');

    IF v_kind = 'combo' THEN
      FOR v_ci IN
        SELECT
          ci.product_id,
          SUM(GREATEST(1, COALESCE(ci.qty_per_combo, 1)))::int AS qty_per_combo,
          MAX(COALESCE(ci.product_name, 'Component')) AS fallback_name
        FROM public.combo_items ci
        WHERE ci.combo_id = v_item_id
        GROUP BY ci.product_id
        ORDER BY ci.product_id ASC
      LOOP
        SELECT * INTO v_product
        FROM public.products
        WHERE id = v_ci.product_id
        FOR UPDATE;

        v_req_qty := v_ci.qty_per_combo * v_item_qty;
        v_avail := GREATEST(0, COALESCE(v_product.current_stock, 0));

        IF NOT FOUND OR v_avail < v_req_qty THEN
          v_stock_errors := v_stock_errors || pg_catalog.jsonb_build_object(
            'name', v_item_name || ' (' || COALESCE(v_product.name, v_ci.fallback_name) || ')',
            'requested', v_req_qty,
            'available', v_avail
          );
          RAISE EXCEPTION 'INSUFFICIENT_STOCK';
        END IF;

        UPDATE public.products
        SET current_stock = current_stock - v_req_qty,
            updated_at = pg_catalog.now()
        WHERE id = v_ci.product_id;

        INSERT INTO public.inventory_movements (
          product_id, movement_type, quantity, previous_stock, new_stock,
          reason, reference_id, channel, performed_by
        ) VALUES (
          v_ci.product_id, 'SALE', v_req_qty, v_product.current_stock, v_product.current_stock - v_req_qty,
          'POS Combo Sale: ' || v_item_name, v_invoice.id::text, 'offline', v_effective_performed_by
        );

        v_affected_ids := array_append(v_affected_ids, v_ci.product_id);
      END LOOP;

    ELSIF v_kind = 'accessory' THEN
      SELECT * INTO v_variant
      FROM public.accessory_variants
      WHERE id = v_item_id
      FOR UPDATE;

      v_avail := GREATEST(0, COALESCE(v_variant.quantity, 0));
      IF NOT FOUND OR v_avail < v_item_qty THEN
        v_stock_errors := v_stock_errors || pg_catalog.jsonb_build_object(
          'name', v_item_name,
          'requested', v_item_qty,
          'available', v_avail
        );
        RAISE EXCEPTION 'INSUFFICIENT_STOCK';
      END IF;

      UPDATE public.accessory_variants
      SET quantity = quantity - v_item_qty,
          updated_at = pg_catalog.now()
      WHERE id = v_item_id;

      INSERT INTO public.inventory_movements (
        product_id, accessory_variant_id, movement_type, quantity, previous_stock, new_stock,
        reason, reference_id, channel, performed_by
      ) VALUES (
        NULL, v_item_id, 'SALE', v_item_qty, v_avail, v_avail - v_item_qty,
        'POS Accessory Sale: ' || v_item_name, v_invoice.id::text, 'offline', v_effective_performed_by
      );

    ELSE
      SELECT * INTO v_product
      FROM public.products
      WHERE id = v_item_id
      FOR UPDATE;

      v_avail := GREATEST(0, COALESCE(v_product.current_stock, 0));
      IF NOT FOUND OR v_avail < v_item_qty THEN
        v_stock_errors := v_stock_errors || pg_catalog.jsonb_build_object(
          'name', COALESCE(v_product.name, v_item_name),
          'requested', v_item_qty,
          'available', v_avail
        );
        RAISE EXCEPTION 'INSUFFICIENT_STOCK';
      END IF;

      UPDATE public.products
      SET current_stock = current_stock - v_item_qty,
          updated_at = pg_catalog.now()
      WHERE id = v_item_id;

      INSERT INTO public.inventory_movements (
        product_id, movement_type, quantity, previous_stock, new_stock,
        reason, reference_id, channel, performed_by
      ) VALUES (
        v_item_id, 'SALE', v_item_qty, v_avail, v_avail - v_item_qty,
        'POS Sale: ' || p_invoice_number, v_invoice.id::text, 'offline', v_effective_performed_by
      );

      v_affected_ids := array_append(v_affected_ids, v_item_id);
    END IF;
  END LOOP;

  -- 4. Record payment
  INSERT INTO public.payments (
    invoice_id,
    amount,
    payment_method,
    reference
  ) VALUES (
    v_invoice.id,
    COALESCE(p_grand_total, 0),
    COALESCE(p_payment_method, 'Cash'),
    NULL
  );

  -- 5. Update customer stats atomically
  IF p_customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET name = COALESCE(NULLIF(pg_catalog.btrim(p_customer_name), ''), name),
        total_orders = COALESCE(total_orders, 0) + 1,
        total_spent = COALESCE(total_spent, 0) + COALESCE(p_grand_total, 0),
        last_purchase_at = pg_catalog.now()
    WHERE id = p_customer_id;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE,
    'invoice', pg_catalog.to_jsonb(v_invoice),
    'affected_product_ids', pg_catalog.to_jsonb(v_affected_ids)
  );

EXCEPTION
  WHEN SQLSTATE 'P0001' THEN
    -- Rolled back automatically
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'error', 'Insufficient stock for one or more items.',
      'stock_errors', v_stock_errors
    );
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_pos_invoice(
  TEXT, UUID, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, UUID, JSONB, JSONB
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.finalize_pos_invoice(
  TEXT, UUID, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, UUID, JSONB, JSONB
) FROM anon;
GRANT EXECUTE ON FUNCTION public.finalize_pos_invoice(
  TEXT, UUID, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, UUID, JSONB, JSONB
) TO authenticated, service_role;

COMMIT;
