-- ==============================================================================
-- WRAPSTORE POS — INVENTORY INTEGRITY MIGRATION (FOR REVIEW ONLY — DO NOT AUTO-RUN)
-- Reconciled for shared Supabase compatibility with WRAP-WEB.
-- ==============================================================================
-- Goals:
--   1. Atomic manual stock adjustment RPC (`adjust_product_stock`) with row locking,
--      negative-stock prevention, active POS staff authorization, and movement logging.
--   2. Atomic accessory variant stock deduction RPC (`deduct_accessory_stock`) with
--      `inventory_movements.accessory_variant_id` logging and active POS staff authorization.
--   3. Unified availability views (`products_with_availability` and
--      `combos_with_availability`) using `current_stock` as authoritative available
--      stock (preserving `products.reserved_stock` column untouched).
--   4. Eliminate the conflicting 5-argument `sell_combo` overload and preserve ONLY the
--      canonical 6-argument `public.sell_combo(UUID, INT, TEXT, TEXT, UUID, JSONB)`
--      backed by `private.sell_combo_core`, aggregating duplicate product_ids and
--      using `current_stock` consistently with zero `PUBLIC` or `anon` access.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Support accessory variant audit logging in inventory_movements
-- ------------------------------------------------------------------------------
ALTER TABLE public.inventory_movements
  ADD COLUMN IF NOT EXISTS accessory_variant_id UUID REFERENCES public.accessory_variants(id) ON DELETE CASCADE;

ALTER TABLE public.inventory_movements
  ALTER COLUMN product_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'inventory_movements_target_chk'
      AND conrelid = 'public.inventory_movements'::regclass
  ) THEN
    ALTER TABLE public.inventory_movements
      ADD CONSTRAINT inventory_movements_target_chk
      CHECK (product_id IS NOT NULL OR accessory_variant_id IS NOT NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_inventory_movements_accessory_variant_id
  ON public.inventory_movements(accessory_variant_id)
  WHERE accessory_variant_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 2. RPC: adjust_product_stock (Atomic manual adjustment + POS staff auth)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adjust_product_stock(
  p_product_id UUID,
  p_movement_type TEXT,
  p_quantity INT,
  p_reason TEXT DEFAULT NULL,
  p_performed_by UUID DEFAULT NULL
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
  v_product RECORD;
  v_prev_stock INT;
  v_new_stock INT;
  v_delta_qty INT;
BEGIN
  -- Enforce trusted service_role OR authenticated active POS staff profile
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
      RAISE EXCEPTION 'Unauthorized: anonymous or unauthenticated stock adjustments are prohibited.'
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

  IF p_product_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Product ID is required.');
  END IF;

  IF p_movement_type NOT IN ('ADD_STOCK', 'REMOVE_STOCK', 'MANUAL_ADJUSTMENT', 'DAMAGED', 'CUSTOMER_RETURN') THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Unsupported movement type: ' || COALESCE(p_movement_type, 'NULL'));
  END IF;

  IF p_quantity IS NULL OR p_quantity < 0 THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Quantity must be a non-negative whole number.');
  END IF;

  IF p_movement_type != 'MANUAL_ADJUSTMENT' AND p_quantity <= 0 THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Quantity must be greater than 0.');
  END IF;

  SELECT id, name, current_stock
  INTO v_product
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Product not found.');
  END IF;

  v_prev_stock := GREATEST(0, COALESCE(v_product.current_stock, 0));

  IF p_movement_type = 'MANUAL_ADJUSTMENT' THEN
    v_new_stock := p_quantity;
    v_delta_qty := ABS(v_new_stock - v_prev_stock);
  ELSIF p_movement_type IN ('ADD_STOCK', 'CUSTOMER_RETURN') THEN
    v_new_stock := v_prev_stock + p_quantity;
    v_delta_qty := p_quantity;
  ELSE
    -- REMOVE_STOCK or DAMAGED
    IF p_quantity > v_prev_stock THEN
      RETURN pg_catalog.jsonb_build_object(
        'success', FALSE,
        'error', 'Cannot remove more than current stock (' || v_prev_stock || ').'
      );
    END IF;
    v_new_stock := v_prev_stock - p_quantity;
    v_delta_qty := p_quantity;
  END IF;

  IF v_new_stock < 0 THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Stock cannot go below 0.');
  END IF;

  UPDATE public.products
  SET current_stock = v_new_stock,
      updated_at = pg_catalog.now()
  WHERE id = p_product_id;

  INSERT INTO public.inventory_movements (
    product_id,
    movement_type,
    quantity,
    previous_stock,
    new_stock,
    reason,
    performed_by
  ) VALUES (
    p_product_id,
    p_movement_type,
    v_delta_qty,
    v_prev_stock,
    v_new_stock,
    NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''),
    v_effective_performed_by
  );

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE,
    'product_id', p_product_id,
    'previous_stock', v_prev_stock,
    'new_stock', v_new_stock
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_product_stock(UUID, TEXT, INT, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.adjust_product_stock(UUID, TEXT, INT, TEXT, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.adjust_product_stock(UUID, TEXT, INT, TEXT, UUID)
  TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. RPC: deduct_accessory_stock (Atomic accessory deduction + POS staff auth)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.deduct_accessory_stock(
  p_variant_id UUID,
  p_quantity INT,
  p_reference_id TEXT DEFAULT NULL,
  p_performed_by UUID DEFAULT NULL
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
  v_variant RECORD;
  v_prev_stock INT;
  v_new_stock INT;
BEGIN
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
      RAISE EXCEPTION 'Unauthorized: anonymous or unauthenticated accessory stock deductions are prohibited.'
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

  IF p_variant_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Accessory variant ID is required.');
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Deduction quantity must be greater than 0.');
  END IF;

  SELECT id, quantity
  INTO v_variant
  FROM public.accessory_variants
  WHERE id = p_variant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Accessory variant not found.');
  END IF;

  v_prev_stock := GREATEST(0, COALESCE(v_variant.quantity, 0));

  IF v_prev_stock < p_quantity THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'available', v_prev_stock,
      'error', 'Insufficient accessory stock (available: ' || v_prev_stock || ', requested: ' || p_quantity || ').'
    );
  END IF;

  v_new_stock := v_prev_stock - p_quantity;

  UPDATE public.accessory_variants
  SET quantity = v_new_stock,
      updated_at = pg_catalog.now()
  WHERE id = p_variant_id;

  INSERT INTO public.inventory_movements (
    product_id,
    accessory_variant_id,
    movement_type,
    quantity,
    previous_stock,
    new_stock,
    reason,
    reference_id,
    channel,
    performed_by
  ) VALUES (
    NULL,
    p_variant_id,
    'SALE',
    p_quantity,
    v_prev_stock,
    v_new_stock,
    'POS Accessory Sale',
    p_reference_id,
    'offline',
    v_effective_performed_by
  );

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE,
    'variant_id', p_variant_id,
    'previous_stock', v_prev_stock,
    'new_stock', v_new_stock
  );
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_accessory_stock(UUID, INT, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.deduct_accessory_stock(UUID, INT, TEXT, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.deduct_accessory_stock(UUID, INT, TEXT, UUID)
  TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. VIEWS: products_with_availability & combos_with_availability
--    Use current_stock as authoritative available_stock (preserve reserved_stock column)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.products_with_availability AS
SELECT
  p.*,
  GREATEST(0, COALESCE(p.current_stock, 0)) AS available_stock,
  CASE
    WHEN GREATEST(0, COALESCE(p.current_stock, 0)) <= 0 THEN 'OUT_OF_STOCK'
    WHEN GREATEST(0, COALESCE(p.current_stock, 0)) <= COALESCE(p.min_stock_level, 0) THEN 'LOW_STOCK'
    ELSE 'IN_STOCK'
  END AS stock_status
FROM public.products p;

GRANT SELECT ON public.products_with_availability TO anon, authenticated, service_role;

CREATE OR REPLACE VIEW public.combos_with_availability AS
WITH aggregated_items AS (
  SELECT
    ci.combo_id,
    ci.product_id,
    SUM(GREATEST(1, COALESCE(ci.qty_per_combo, 1)))::int AS qty_per_combo,
    MAX(ci.product_name) AS fallback_product_name,
    MIN(ci.id::text)::uuid AS first_item_id
  FROM public.combo_items ci
  GROUP BY ci.combo_id, ci.product_id
),
item_avail AS (
  SELECT
    c.id AS combo_id,
    ai.first_item_id AS combo_item_id,
    ai.product_id,
    COALESCE(p.name, ai.fallback_product_name, 'Unknown Product') AS product_name,
    ai.qty_per_combo,
    GREATEST(0, COALESCE(p.current_stock, 0)) AS current_stock,
    0 AS reserved_stock,
    GREATEST(0, COALESCE(p.current_stock, 0)) AS available_stock,
    CASE
      WHEN p.id IS NULL OR p.is_active = FALSE OR p.approval_status != 'APPROVED' THEN 0
      ELSE FLOOR(GREATEST(0, COALESCE(p.current_stock, 0))::numeric / GREATEST(1, ai.qty_per_combo))::int
    END AS possible_from_item,
    ROW_NUMBER() OVER (
      PARTITION BY c.id
      ORDER BY
        CASE
          WHEN p.id IS NULL OR p.is_active = FALSE OR p.approval_status != 'APPROVED' THEN 0
          ELSE FLOOR(GREATEST(0, COALESCE(p.current_stock, 0))::numeric / GREATEST(1, ai.qty_per_combo))::int
        END ASC,
        GREATEST(0, COALESCE(p.current_stock, 0)) ASC,
        ai.first_item_id ASC
    ) AS rank_limiting
  FROM public.combos c
  JOIN aggregated_items ai ON ai.combo_id = c.id
  LEFT JOIN public.products p ON p.id = ai.product_id
),
combo_summary AS (
  SELECT
    combo_id,
    COUNT(*) AS total_items,
    MIN(possible_from_item) AS available_combos,
    MAX(CASE WHEN rank_limiting = 1 THEN product_id::text END)::uuid AS limiting_product_id,
    MAX(CASE WHEN rank_limiting = 1 THEN product_name END) AS limiting_product_name,
    MAX(CASE WHEN rank_limiting = 1 THEN available_stock END) AS limiting_product_stock,
    MAX(CASE WHEN rank_limiting = 1 THEN qty_per_combo END) AS limiting_qty_per_combo
  FROM item_avail
  GROUP BY combo_id
)
SELECT
  c.id,
  c.combo_code,
  c.code,
  c.name,
  c.description,
  c.selling_price,
  c.original_value,
  c.image_url,
  c.images,
  c.items,
  c.is_active,
  c.created_by,
  c.created_at,
  c.updated_at,
  COALESCE(cs.available_combos, 0)::int AS available_combos,
  cs.limiting_product_id,
  cs.limiting_product_name,
  cs.limiting_product_stock,
  cs.limiting_qty_per_combo,
  CASE
    WHEN c.is_active = FALSE THEN 'out'
    WHEN COALESCE(cs.total_items, 0) = 0 THEN 'out'
    WHEN COALESCE(cs.available_combos, 0) <= 0 THEN 'out'
    WHEN cs.available_combos <= 3 THEN 'low'
    ELSE 'in_stock'
  END AS status
FROM public.combos c
LEFT JOIN combo_summary cs ON cs.combo_id = c.id;

GRANT SELECT ON public.combos_with_availability TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. Resolve sell_combo conflict: remove 5-arg overload, preserve unified 6-arg
--    public.sell_combo + private.sell_combo_core using current_stock only
-- ------------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE ALL ON SCHEMA private FROM anon;
REVOKE ALL ON SCHEMA private FROM authenticated;
GRANT USAGE ON SCHEMA private TO service_role;

-- Remove legacy 5-argument overload so zero ambiguous resolution exists
DROP FUNCTION IF EXISTS public.sell_combo(UUID, INT, TEXT, TEXT, UUID);

CREATE OR REPLACE FUNCTION private.sell_combo_core(
  p_combo_id UUID,
  p_qty INT,
  p_channel TEXT DEFAULT 'POS',
  p_reference TEXT DEFAULT NULL,
  p_performed_by UUID DEFAULT NULL,
  p_snapshot_components JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_combo RECORD;
  v_item RECORD;
  v_product RECORD;
  v_elem JSONB;
  v_snap_prod_text TEXT;
  v_snap_qty_val JSONB;
  v_snap_qty_text TEXT;
  v_req_qty INT;
  v_available INT;
  v_movement_type TEXT;
  v_channel_norm TEXT;
  v_upper_channel TEXT;
  v_use_snapshot BOOLEAN := FALSE;
  v_deducted_items JSONB := '[]'::jsonb;
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Quantity must be at least 1');
  END IF;

  v_upper_channel := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_channel, '')));
  IF v_upper_channel NOT IN ('POS', 'ONLINE', 'ONLINE_RESERVED') THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'error', 'Invalid sell_combo channel: ' || COALESCE(p_channel, '<NULL>')
    );
  END IF;

  v_channel_norm := CASE WHEN v_upper_channel = 'POS' THEN 'offline' ELSE 'website' END;
  v_movement_type := CASE WHEN v_upper_channel = 'POS' THEN 'SALE' ELSE 'ONLINE_SALE' END;

  IF p_snapshot_components IS NOT NULL THEN
    IF pg_catalog.jsonb_typeof(p_snapshot_components) IS DISTINCT FROM 'array'
       OR pg_catalog.jsonb_array_length(p_snapshot_components) <= 0 THEN
      RAISE EXCEPTION 'Invalid p_snapshot_components for combo %: expected non-empty JSON array', p_combo_id
        USING ERRCODE = '22023';
    END IF;

    FOR v_elem IN
      SELECT value FROM pg_catalog.jsonb_array_elements(p_snapshot_components) AS t(value)
    LOOP
      IF pg_catalog.jsonb_typeof(v_elem) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Invalid snapshot element in combo %: expected JSON object', p_combo_id
          USING ERRCODE = '22023';
      END IF;

      v_snap_prod_text := pg_catalog.btrim(COALESCE(v_elem->>'product_id', ''));
      IF v_snap_prod_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Invalid or missing product_id ("%") in combo % snapshot', v_snap_prod_text, p_combo_id
          USING ERRCODE = '22023';
      END IF;

      IF v_elem ? 'qty_per_combo' AND (v_elem->'qty_per_combo') IS DISTINCT FROM 'null'::jsonb THEN
        v_snap_qty_val := v_elem->'qty_per_combo';
        v_snap_qty_text := pg_catalog.btrim(COALESCE(v_elem->>'qty_per_combo', ''));
      ELSIF v_elem ? 'quantity' AND (v_elem->'quantity') IS DISTINCT FROM 'null'::jsonb THEN
        v_snap_qty_val := v_elem->'quantity';
        v_snap_qty_text := pg_catalog.btrim(COALESCE(v_elem->>'quantity', ''));
      ELSE
        RAISE EXCEPTION 'Missing component quantity for product % in combo % snapshot', v_snap_prod_text, p_combo_id
          USING ERRCODE = '22023';
      END IF;

      IF pg_catalog.jsonb_typeof(v_snap_qty_val) IS DISTINCT FROM 'number'
         OR v_snap_qty_text !~ '^[1-9][0-9]*$' THEN
        RAISE EXCEPTION 'Invalid component quantity ("%") for product % in combo % snapshot: positive integer required',
          v_snap_qty_text, v_snap_prod_text, p_combo_id
          USING ERRCODE = '22023';
      END IF;
    END LOOP;

    v_use_snapshot := TRUE;
  ELSE
    v_use_snapshot := FALSE;
  END IF;

  SELECT * INTO v_combo
  FROM public.combos
  WHERE id = p_combo_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Combo not found');
  END IF;

  IF NOT v_use_snapshot AND v_combo.is_active IS DISTINCT FROM TRUE THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Combo is currently inactive');
  END IF;

  IF NOT v_use_snapshot AND NOT EXISTS (SELECT 1 FROM public.combo_items WHERE combo_id = p_combo_id) THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Combo has no constituent products');
  END IF;

  -- Lock & validate aggregated components using current_stock as authoritative available stock
  FOR v_item IN
    SELECT
      src.product_id,
      SUM(src.qty_per_combo)::int AS qty_per_combo,
      MAX(src.fallback_name) AS fallback_name
    FROM (
      SELECT
        (elem->>'product_id')::uuid AS product_id,
        (COALESCE(NULLIF(pg_catalog.btrim(elem->>'qty_per_combo'), ''), pg_catalog.btrim(elem->>'quantity')))::int AS qty_per_combo,
        COALESCE(elem->>'product_name', 'Component Item') AS fallback_name
      FROM pg_catalog.jsonb_array_elements(
        CASE WHEN v_use_snapshot THEN p_snapshot_components ELSE '[]'::jsonb END
      ) AS elem
      WHERE v_use_snapshot

      UNION ALL

      SELECT
        ci.product_id,
        GREATEST(1, COALESCE(ci.qty_per_combo, 1)) AS qty_per_combo,
        COALESCE(ci.product_name, 'Component Item') AS fallback_name
      FROM public.combo_items ci
      WHERE NOT v_use_snapshot
        AND ci.combo_id = p_combo_id
    ) src
    GROUP BY src.product_id
    ORDER BY src.product_id ASC NULLS FIRST
  LOOP
    IF v_item.product_id IS NULL OR v_item.qty_per_combo IS NULL OR v_item.qty_per_combo <= 0 THEN
      RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Combo contains an invalid product item or quantity');
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Product not found: ' || v_item.fallback_name);
    END IF;

    IF v_product.is_active IS DISTINCT FROM TRUE OR v_product.approval_status IS DISTINCT FROM 'APPROVED' THEN
      RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Product "' || v_product.name || '" is inactive or unapproved');
    END IF;

    IF v_upper_channel IN ('ONLINE', 'ONLINE_RESERVED') AND v_product.online_visible IS DISTINCT FROM TRUE THEN
      RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Product "' || v_product.name || '" is not visible for online sales');
    END IF;

    v_req_qty := v_item.qty_per_combo * p_qty;
    v_available := GREATEST(0, COALESCE(v_product.current_stock, 0));

    IF v_available < v_req_qty THEN
      RETURN pg_catalog.jsonb_build_object(
        'success', FALSE,
        'error', 'Insufficient stock for "' || v_product.name || '": requested ' || v_req_qty || ' units, current stock is ' || v_available
      );
    END IF;
  END LOOP;

  -- Deduct current_stock and log inventory_movements
  FOR v_item IN
    SELECT
      src.product_id,
      SUM(src.qty_per_combo)::int AS qty_per_combo
    FROM (
      SELECT
        (elem->>'product_id')::uuid AS product_id,
        (COALESCE(NULLIF(pg_catalog.btrim(elem->>'qty_per_combo'), ''), pg_catalog.btrim(elem->>'quantity')))::int AS qty_per_combo
      FROM pg_catalog.jsonb_array_elements(
        CASE WHEN v_use_snapshot THEN p_snapshot_components ELSE '[]'::jsonb END
      ) AS elem
      WHERE v_use_snapshot

      UNION ALL

      SELECT
        ci.product_id,
        GREATEST(1, COALESCE(ci.qty_per_combo, 1)) AS qty_per_combo
      FROM public.combo_items ci
      WHERE NOT v_use_snapshot
        AND ci.combo_id = p_combo_id
    ) src
    GROUP BY src.product_id
    ORDER BY src.product_id ASC
  LOOP
    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item.product_id
    FOR UPDATE;

    v_req_qty := v_item.qty_per_combo * p_qty;

    UPDATE public.products
    SET current_stock = current_stock - v_req_qty,
        updated_at = pg_catalog.now()
    WHERE id = v_item.product_id;

    INSERT INTO public.inventory_movements (
      product_id, movement_type, quantity, previous_stock, new_stock,
      reason, reference_id, channel, performed_by
    ) VALUES (
      v_item.product_id, v_movement_type, v_req_qty, v_product.current_stock,
      v_product.current_stock - v_req_qty,
      'Combo ' || COALESCE(v_combo.combo_code, v_combo.code, 'BUNDLE') || ' x ' || p_qty,
      p_reference, v_channel_norm, p_performed_by
    );

    v_deducted_items := v_deducted_items || pg_catalog.jsonb_build_object(
      'product_id', v_item.product_id,
      'product_name', v_product.name,
      'deducted_quantity', v_req_qty,
      'remaining_stock', v_product.current_stock - v_req_qty
    );
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE,
    'combo_id', p_combo_id,
    'combo_code', v_combo.combo_code,
    'quantity', p_qty,
    'used_snapshot', v_use_snapshot,
    'items', v_deducted_items
  );
END;
$$;

REVOKE ALL ON FUNCTION private.sell_combo_core(UUID, INT, TEXT, TEXT, UUID, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.sell_combo_core(UUID, INT, TEXT, TEXT, UUID, JSONB) FROM anon;
REVOKE ALL ON FUNCTION private.sell_combo_core(UUID, INT, TEXT, TEXT, UUID, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION private.sell_combo_core(UUID, INT, TEXT, TEXT, UUID, JSONB) TO service_role;

CREATE OR REPLACE FUNCTION public.sell_combo(
  p_combo_id UUID,
  p_qty INT,
  p_channel TEXT DEFAULT 'POS',
  p_reference TEXT DEFAULT NULL,
  p_performed_by UUID DEFAULT NULL,
  p_snapshot_components JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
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
  v_is_trusted_server BOOLEAN := FALSE;
  v_upper_channel TEXT := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_channel, '')));
  v_effective_performed_by UUID := p_performed_by;
BEGIN
  IF v_upper_channel NOT IN ('POS', 'ONLINE', 'ONLINE_RESERVED') THEN
    RAISE EXCEPTION 'Invalid channel "%" for sell_combo. Allowed: POS, ONLINE, ONLINE_RESERVED.', COALESCE(p_channel, '<NULL>')
      USING ERRCODE = '22023';
  END IF;

  v_is_trusted_server := (
    v_jwt_role = 'service_role'
    OR (
      v_jwt_role = ''
      AND pg_catalog.lower(COALESCE(session_user, '')) IN ('postgres', 'supabase_admin', 'service_role')
      AND auth.uid() IS NULL
    )
  );

  IF v_is_trusted_server THEN
    RETURN private.sell_combo_core(
      p_combo_id,
      p_qty,
      v_upper_channel,
      p_reference,
      v_effective_performed_by,
      p_snapshot_components
    );
  END IF;

  IF v_jwt_role IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Anonymous or unauthenticated access to sell_combo is strictly prohibited.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND pg_catalog.lower(pg_catalog.btrim(COALESCE(p.role, ''))) IN ('super_admin', 'admin', 'store_manager')
      AND p.is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Insufficient privilege: active POS staff profile required to execute sell_combo.'
      USING ERRCODE = '42501';
  END IF;

  IF v_upper_channel IS DISTINCT FROM 'POS' THEN
    RAISE EXCEPTION 'Client callers are restricted to POS channel sales.'
      USING ERRCODE = '42501';
  END IF;

  IF p_snapshot_components IS NOT NULL THEN
    RAISE EXCEPTION 'Client callers cannot supply custom p_snapshot_components.'
      USING ERRCODE = '42501';
  END IF;

  v_effective_performed_by := auth.uid();

  RETURN private.sell_combo_core(
    p_combo_id,
    p_qty,
    'POS',
    p_reference,
    v_effective_performed_by,
    NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sell_combo(UUID, INT, TEXT, TEXT, UUID, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sell_combo(UUID, INT, TEXT, TEXT, UUID, JSONB) FROM anon;
GRANT EXECUTE ON FUNCTION public.sell_combo(UUID, INT, TEXT, TEXT, UUID, JSONB) TO authenticated, service_role;

COMMIT;
