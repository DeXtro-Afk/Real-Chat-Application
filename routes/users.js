const express     = require('express');
const router      = express.Router();
const db          = require('../db');
const requireAuth = require('../middleware/requireAuth');

// GET /api/users/search?q=
router.get('/search', requireAuth, async (req, res) => {
    try {
        const q = (req.query.q || '').trim();
        if (q.length < 1) return res.json({ users: [] });
        const { rows } = await db.query(
            `SELECT id, username, avatar FROM users WHERE username ILIKE $1 AND id != $2 LIMIT 15`,
            [`%${q}%`, req.session.userId]
        );
        res.json({ users: rows });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server error' });
    }
});

// GET /api/users/all — all users except self
router.get('/all', requireAuth, async (req, res) => {
    try {
        const { rows } = await db.query(
            `SELECT id, username, avatar FROM users WHERE id != $1 ORDER BY username ASC`,
            [req.session.userId]
        );
        res.json({ users: rows });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server error' });
    }
});

module.exports = router;
