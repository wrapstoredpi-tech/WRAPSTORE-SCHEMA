-- ============================================================
-- WRAPSTORE - ADD COLOR_HEX COLUMN TO PRODUCTS TABLE
-- ============================================================

ALTER TABLE IF EXISTS public.products
ADD COLUMN IF NOT EXISTS color_hex TEXT;

-- Index for searching and filtering by color_hex
CREATE INDEX IF NOT EXISTS idx_products_color_hex ON public.products(color_hex);
