const express = require('express');
const router  = express.Router();
const db      = require('../db');

// POST /api/auth/register — plain text password, unique username enforced by DB
router.post('/register', async (req, res) => {
    try {
        const { username, password, avatar } = req.body;
        if (!username || !password || !avatar)
            return res.status(400).json({ error: 'All fields required' });
        if (username.length < 3 || username.length > 30)
            return res.status(400).json({ error: 'Username must be 3–30 characters' });
        if (password.length < 4)
            return res.status(400).json({ error: 'Password must be at least 4 characters' });

        const { rows } = await db.query(
            'INSERT INTO users (username, password_hash, avatar) VALUES ($1, $2, $3) RETURNING id, username, avatar',
            [username.toLowerCase().trim(), password, avatar]
        );
        const user = rows[0];
        req.session.userId   = user.id;
        req.session.username = user.username;
        req.session.avatar   = user.avatar;
        res.json({ success: true, user });
    } catch (err) {
        if (err.code === '23505') return res.status(409).json({ error: 'Username already taken. Choose another.' });
        console.error(err);
        res.status(500).json({ error: 'Server error' });
    }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password)
            return res.status(400).json({ error: 'Username and password required' });

        const { rows } = await db.query('SELECT * FROM users WHERE username = $1', [username.toLowerCase().trim()]);
        if (!rows.length) return res.status(401).json({ error: 'Invalid username or password' });

        const user = rows[0];
        if (user.password_hash !== password)
            return res.status(401).json({ error: 'Invalid username or password' });

        req.session.userId   = user.id;
        req.session.username = user.username;
        req.session.avatar   = user.avatar;
        res.json({ success: true, user: { id: user.id, username: user.username, avatar: user.avatar } });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server error' });
    }
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
    req.session.destroy(() => res.json({ success: true }));
});

// GET /api/auth/me
router.get('/me', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    res.json({ user: { id: req.session.userId, username: req.session.username, avatar: req.session.avatar } });
});

module.exports = router;
