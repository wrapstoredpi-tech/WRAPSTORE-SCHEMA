const { createClient } = require('@supabase/supabase-js')

const supabaseUrl = process.env.VITE_SUPABASE_URL
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY

const supabase = createClient(supabaseUrl, supabaseAnonKey)

async function verify() {
  console.log('=== VERIFYING ACCESSORIES SCHEMA ===')

  // Check tables
  const tables = ['mobile_models', 'accessories', 'accessory_compatible_models', 'accessory_variants', 'accessory_variant_images']
  
  for (const table of tables) {
    const { data, error } = await supabase.from(table).select('*').limit(1)
    if (error) {
      console.log(`❌ Table '${table}' check error:`, error.message)
    } else {
      console.log(`✅ Table '${table}' exists and accessible. (Row count: ${data.length})`)
    }
  }
}

verify()
