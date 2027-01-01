-- ============================================================
-- FIX ADMIN LOGIN FOR admin@wrapstore.com
-- Run this in Supabase Dashboard -> SQL Editor
-- ============================================================

-- Step 1: Create or update password for admin@wrapstore.com in auth.users
-- The password is a placeholder. Put a strong, private one in before running, and
-- never commit it: this script stops if it has not been changed.

DO $$
DECLARE
  v_user_id UUID;
  v_password TEXT := 'CHANGE_ME';
BEGIN
  IF v_password = 'CHANGE_ME' OR length(v_password) < 14 THEN
    RAISE EXCEPTION 'Set a strong password (14+ characters) in v_password first.';
  END IF;

  -- Check if user exists in auth.users
  SELECT id INTO v_user_id FROM auth.users WHERE email = 'admin@wrapstore.com';

  IF v_user_id IS NOT NULL THEN
    -- Update existing user's password
    UPDATE auth.users
    SET 
      encrypted_password = crypt(v_password, gen_salt('bf')),
      email_confirmed_at = COALESCE(email_confirmed_at, now()),
      updated_at = now()
    WHERE id = v_user_id;
  ELSE
    -- Generate new UUID for user
    v_user_id := gen_random_uuid();
    
    -- Insert user into auth.users
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
      '00000000-0000-0000-0000-000000000000', v_user_id, 'authenticated', 'authenticated',
      'admin@wrapstore.com', crypt(v_password, gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{"full_name":"Super Admin"}', now(), now()
    );
  END IF;

  -- Ensure profile exists and has super_admin role
  INSERT INTO public.profiles (id, email, full_name, role, is_active)
  VALUES (v_user_id, 'admin@wrapstore.com', 'Super Admin', 'super_admin', TRUE)
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    role = 'super_admin',
    is_active = TRUE;

END $$;
