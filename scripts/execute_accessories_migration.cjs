const { createClient } = require('@supabase/supabase-js')
const fs = require('fs')

const supabaseUrl = process.env.VITE_SUPABASE_URL
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY

const supabase = createClient(supabaseUrl, supabaseAnonKey)

async function executeMigration() {
  console.log('=== ATTEMPTING ACCESSORIES MIGRATION EXECUTION ===')
  const sql = fs.readFileSync('./database/accessories_schema.sql', 'utf8')

  // Attempt via rpc 'exec_sql' or 'exec' if available
  const { data: rpcData, error: rpcErr } = await supabase.rpc('exec_sql', { sql_query: sql })
  if (rpcErr) {
    console.log('RPC exec_sql not available:', rpcErr.message)
  } else {
    console.log('RPC exec_sql succeeded:', rpcData)
    return
  }
}

executeMigration()
