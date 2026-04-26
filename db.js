require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

pool.connect((err, client, release) => {
    if (err) {
        console.error('❌ DB connection error:', err.message || err);
        console.error('   Code:', err.code);
        console.error('   Detail:', err.detail || '—');
    } else {
        console.log('✅ Connected to PostgreSQL');
        release();
    }
});

module.exports = pool;
