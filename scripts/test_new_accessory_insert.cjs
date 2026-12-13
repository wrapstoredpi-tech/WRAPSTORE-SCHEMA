const { createClient } = require('@supabase/supabase-js')

const supabaseUrl = process.env.VITE_SUPABASE_URL
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY

const supabase = createClient(supabaseUrl, supabaseAnonKey)

async function testNewInsert() {
  console.log('=== VERIFYING NEW ACCESSORY INSERTION ===')

  // Query highest product_id
  const { data: latest } = await supabase
    .from('accessories')
    .select('id, product_id, product_name, created_at')
    .order('product_id', { ascending: false })

  console.log('Current accessories in database:')
  console.table(latest)
}

testNewInsert()
