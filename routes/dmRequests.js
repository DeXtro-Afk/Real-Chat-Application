const express     = require('express');
const router      = express.Router();
const db          = require('../db');
const requireAuth = require('../middleware/requireAuth');

// GET /api/dm-requests  — get my accepted DM partners + pending received
router.get('/', requireAuth, async (req, res) => {
    try {
        const uid = req.session.userId;
        const accepted = await db.query(
            `SELECT
                dr.id, dr.sender_id, dr.receiver_id,
                CASE WHEN dr.sender_id=$1 THEN r.id  ELSE s.id  END AS partner_id,
                CASE WHEN dr.sender_id=$1 THEN r.username ELSE s.username END AS partner_username,
                CASE WHEN dr.sender_id=$1 THEN r.avatar ELSE s.avatar END AS partner_avatar
             FROM dm_requests dr
             JOIN users s ON s.id = dr.sender_id
             JOIN users r ON r.id = dr.receiver_id
             WHERE (dr.sender_id=$1 OR dr.receiver_id=$1) AND dr.status='accepted'`,
            [uid]
        );
        const pending = await db.query(
            `SELECT dr.id, dr.sender_id, u.username AS sender_username, u.avatar AS sender_avatar
             FROM dm_requests dr JOIN users u ON u.id=dr.sender_id
             WHERE dr.receiver_id=$1 AND dr.status='pending'`,
            [uid]
        );
        const sent = await db.query(
            `SELECT dr.id, dr.receiver_id, dr.status, u.username AS receiver_username
             FROM dm_requests dr JOIN users u ON u.id=dr.receiver_id
             WHERE dr.sender_id=$1`,
            [uid]
        );
        res.json({ accepted: accepted.rows, pending: pending.rows, sent: sent.rows });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server error' });
    }
});

// POST /api/dm-requests — send a DM request
router.post('/', requireAuth, async (req, res) => {
    try {
        const { receiverId } = req.body;
        const uid = req.session.userId;
        if (!receiverId) return res.status(400).json({ error: 'receiverId required' });
        if (receiverId === uid) return res.status(400).json({ error: 'Cannot DM yourself' });

        const existing = await db.query(
            'SELECT * FROM dm_requests WHERE (sender_id=$1 AND receiver_id=$2) OR (sender_id=$2 AND receiver_id=$1)',
            [uid, receiverId]
        );
        if (existing.rows.length) return res.status(409).json({ error: 'Request already exists', request: existing.rows[0] });

        const { rows } = await db.query(
            'INSERT INTO dm_requests (sender_id, receiver_id) VALUES ($1,$2) RETURNING *',
            [uid, receiverId]
        );
        res.json({ success: true, request: rows[0] });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server error' });
    }
});

// PATCH /api/dm-requests/:id — accept or decline
router.patch('/:id', requireAuth, async (req, res) => {
    try {
        const { status } = req.body;
        if (!['accepted', 'declined'].includes(status))
            return res.status(400).json({ error: 'Invalid status' });

        const { rows } = await db.query(
            'UPDATE dm_requests SET status=$1 WHERE id=$2 AND receiver_id=$3 RETURNING *',
            [status, req.params.id, req.session.userId]
        );
        if (!rows.length) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, request: rows[0] });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server error' });
    }
});

module.exports = router;
