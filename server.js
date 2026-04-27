require('dotenv').config();
const express    = require('express');
const http       = require('http');
const { Server } = require('socket.io');
const session    = require('express-session');
const pgSession  = require('connect-pg-simple')(session);
const path       = require('path');
const pool       = require('./db');

const authRoutes      = require('./routes/auth');
const userRoutes      = require('./routes/users');
const dmRequestRoutes = require('./routes/dmRequests');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server);

const sessionMiddleware = session({
    store: new pgSession({ pool, createTableIfMissing: true }),
    secret: process.env.SESSION_SECRET || 'vibechat-dev-secret',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 7 * 24 * 60 * 60 * 1000, httpOnly: true, secure: false }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use(sessionMiddleware);
app.use('/api/auth',        authRoutes);
app.use('/api/users',       userRoutes);
app.use('/api/dm-requests', dmRequestRoutes);

// Share session with Socket.IO
io.use((socket, next) => sessionMiddleware(socket.request, {}, next));

// online[dbId] = { socketId, username, avatar, status, dbId }
const online   = {};
const sockToDb = {};

function parsePositiveInt(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function roomFor(a, b) {
    return `dm_${Math.min(a, b)}_${Math.max(a, b)}`;
}

function parseDmRoom(room) {
    if (typeof room !== 'string') return null;
    const match = /^dm_(\d+)_(\d+)$/.exec(room);
    if (!match) return null;
    const id1 = parsePositiveInt(match[1]);
    const id2 = parsePositiveInt(match[2]);
    if (!id1 || !id2 || id1 === id2) return null;
    return { id1, id2 };
}

function emitToUser(userId, event, payload) {
    const user = online[userId];
    if (user) io.to(user.socketId).emit(event, payload);
}

io.on('connection', (socket) => {
    const sess = socket.request.session;
    if (!sess || !sess.userId) { socket.disconnect(true); return; }

    const dbId = parsePositiveInt(sess.userId);
    if (!dbId) { socket.disconnect(true); return; }
    online[dbId]        = { socketId: socket.id, username: sess.username, avatar: sess.avatar, status: 'online', dbId };
    sockToDb[socket.id] = dbId;

    // Send current online users to new user (excluding self)
    socket.emit('users:list', Object.values(online).filter(u => u.dbId !== dbId));

    // Notify everyone this user came online (includes avatar so others can cache it)
    socket.broadcast.emit('user:joined', { dbId, username: sess.username, avatar: sess.avatar, status: 'online' });

    // NEW: tell all clients about this user so they update their "all users" panel
    socket.broadcast.emit('user:registered', { id: dbId, username: sess.username, avatar: sess.avatar });

    // Push pending DM requests
    pool.query(
        `SELECT dr.id, dr.sender_id, u.username AS sender_username, u.avatar AS sender_avatar
         FROM dm_requests dr JOIN users u ON u.id=dr.sender_id
         WHERE dr.receiver_id=$1 AND dr.status='pending'`, [dbId]
    ).then(r => { if (r.rows.length) socket.emit('dm-requests:pending', r.rows); }).catch(console.error);

    // ── DM Message (FIXED: toDbId now included in payload) ─────────────────────
    socket.on('msg:dm', async ({ toDbId: rawToDbId, message, timestamp }) => {
        const toDbId = parsePositiveInt(rawToDbId);
        const u = online[dbId];
        if (!u || !toDbId || toDbId === dbId || !message?.trim()) return;

        // Verify accepted DM relationship
        const chk = await pool.query(
            `SELECT 1 FROM dm_requests
             WHERE ((sender_id=$1 AND receiver_id=$2) OR (sender_id=$2 AND receiver_id=$1))
             AND status='accepted'`,
            [dbId, toDbId]
        );
        if (!chk.rows.length) { socket.emit('error:dm', 'Not authorized to DM this user'); return; }

        const room = roomFor(dbId, toDbId);

        const inserted = await pool.query(
            'INSERT INTO messages(sender_id,room,content) VALUES($1,$2,$3) RETURNING id',
            [dbId, room, message.trim()]
        );

        // FIXED: toDbId is now included so sender can match the message to the correct chat
        const payload = {
            senderDbId: dbId,
            toDbId,        // ← this was missing before, causing one-way display bug
            messageId: inserted.rows[0].id,
            username: u.username,
            avatar: u.avatar,
            message: message.trim(),
            timestamp,
            room
        };

        // Echo back to sender
        socket.emit('msg:dm', { ...payload, fromSelf: true });

        // Send to recipient if online
        const recipient = online[toDbId];
        if (recipient) {
            io.to(recipient.socketId).emit('msg:dm', { ...payload, fromSelf: false });
        }
    });

    // ── Typing indicators (both directions) ────────────────────────────────────
    socket.on('typing:dm', ({ toDbId: rawToDbId, isTyping }) => {
        const toDbId = parsePositiveInt(rawToDbId);
        const u = online[dbId];
        const recipient = online[toDbId];
        if (!u || !recipient) return;
        io.to(recipient.socketId).emit('typing:dm', {
            username: u.username,
            isTyping,
            fromDbId: dbId
        });
    });

    // ── Status change ──────────────────────────────────────────────────────────
    socket.on('status:change', (newStatus) => {
        if (!['online', 'dnd', 'invisible'].includes(newStatus)) return;
        if (online[dbId]) online[dbId].status = newStatus;
        // Broadcast to all — invisible is only a display hint, user is still connected
        io.emit('user:status', { dbId, status: newStatus });
    });

    // ── DM Request: send ───────────────────────────────────────────────────────
    socket.on('dm-req:send', async ({ receiverDbId: rawId }) => {
        const receiverDbId = parsePositiveInt(rawId);
        const u = online[dbId];
        if (!u || !receiverDbId || receiverDbId === dbId) return;
        try {
            const existing = await pool.query(
                `SELECT id, status FROM dm_requests
                 WHERE (sender_id=$1 AND receiver_id=$2) OR (sender_id=$2 AND receiver_id=$1)`,
                [dbId, receiverDbId]
            );
            if (existing.rows.length) {
                if (existing.rows[0].status !== 'declined') return;
                await pool.query('DELETE FROM dm_requests WHERE id=$1', [existing.rows[0].id]);
            }

            const { rows } = await pool.query(
                'INSERT INTO dm_requests(sender_id,receiver_id) VALUES($1,$2) RETURNING *',
                [dbId, receiverDbId]
            );
            if (!rows.length) return;
            socket.emit('dm-req:sent', { requestId: rows[0].id, receiverDbId });
            const recipient = online[receiverDbId];
            if (recipient) {
                io.to(recipient.socketId).emit('dm-req:received', {
                    id: rows[0].id, senderId: dbId,
                    senderUsername: u.username, senderAvatar: u.avatar
                });
            }
        } catch (e) { console.error(e); }
    });

    // ── DM Request: respond ────────────────────────────────────────────────────
    socket.on('dm-req:respond', async ({ requestId, status }) => {
        if (!['accepted', 'declined'].includes(status)) return;
        try {
            const { rows } = await pool.query(
                `UPDATE dm_requests SET status=$1 WHERE id=$2 AND receiver_id=$3 RETURNING *,
                 (SELECT username FROM users WHERE id=sender_id) AS sender_username,
                 (SELECT avatar   FROM users WHERE id=sender_id) AS sender_avatar`,
                [status, requestId, dbId]
            );
            if (!rows.length) return;
            const req = rows[0];
            // Tell the accepter/decliner (receiver of original request)
            socket.emit('dm-req:respond-ok', {
                requestId, status,
                senderDbId:      req.sender_id,
                senderUsername:  req.sender_username,
                senderAvatar:    req.sender_avatar
            });
            // Tell the original sender of the request
            const senderOnline = online[req.sender_id];
            if (senderOnline) {
                io.to(senderOnline.socketId).emit('dm-req:response', {
                    requestId, status,
                    responderDbId:      dbId,
                    responderUsername:  online[dbId]?.username,
                    responderAvatar:    online[dbId]?.avatar
                });
            }
        } catch (e) { console.error(e); }
    });

    // ── Load message history ───────────────────────────────────────────────────
    socket.on('dm:remove', async ({ partnerDbId: rawPartnerDbId }) => {
        const partnerDbId = parsePositiveInt(rawPartnerDbId);
        if (!partnerDbId || partnerDbId === dbId) return;

        try {
            const room = roomFor(dbId, partnerDbId);
            const { rows } = await pool.query(
                `DELETE FROM dm_requests
                 WHERE (sender_id=$1 AND receiver_id=$2) OR (sender_id=$2 AND receiver_id=$1)
                 RETURNING status`,
                [dbId, partnerDbId]
            );
            if (!rows.length) return;

            await pool.query('DELETE FROM messages WHERE room=$1', [room]);

            socket.emit('dm:removed', { partnerDbId, room });
            emitToUser(partnerDbId, 'dm:removed', { partnerDbId: dbId, room });
        } catch (e) { console.error(e); }
    });

    socket.on('messages:load', async ({ room }) => {
        try {
            const parsed = parseDmRoom(room);
            if (!parsed || (parsed.id1 !== dbId && parsed.id2 !== dbId)) return;

            const otherId = parsed.id1 === dbId ? parsed.id2 : parsed.id1;
            const expectedRoom = roomFor(dbId, otherId);
            if (room !== expectedRoom) return;

            const chk = await pool.query(
                `SELECT 1 FROM dm_requests
                 WHERE ((sender_id=$1 AND receiver_id=$2) OR (sender_id=$2 AND receiver_id=$1))
                 AND status='accepted'`,
                [dbId, otherId]
            );
            if (!chk.rows.length) return;

            const { rows } = await pool.query(
                `SELECT m.id, m.content AS message, m.created_at, m.sender_id AS sender_db_id,
                        u.username, u.avatar
                 FROM messages m JOIN users u ON u.id=m.sender_id
                 WHERE m.room=$1 ORDER BY m.created_at ASC LIMIT 100`,
                [expectedRoom]
            );
            socket.emit('messages:loaded', { room: expectedRoom, messages: rows });
        } catch (e) { console.error(e); }
    });

    // ── Disconnect ─────────────────────────────────────────────────────────────
    socket.on('msg:delete', async ({ messageId: rawMessageId }) => {
        const messageId = parsePositiveInt(rawMessageId);
        if (!messageId) return;

        try {
            const { rows } = await pool.query(
                'SELECT id, sender_id, room FROM messages WHERE id=$1',
                [messageId]
            );
            if (!rows.length || rows[0].sender_id !== dbId) return;

            const parsed = parseDmRoom(rows[0].room);
            if (!parsed || (parsed.id1 !== dbId && parsed.id2 !== dbId)) return;

            await pool.query('DELETE FROM messages WHERE id=$1 AND sender_id=$2', [messageId, dbId]);

            const otherId = parsed.id1 === dbId ? parsed.id2 : parsed.id1;
            const payload = { messageId, room: rows[0].room };
            socket.emit('msg:deleted', payload);
            emitToUser(otherId, 'msg:deleted', payload);
        } catch (e) { console.error(e); }
    });

    socket.on('disconnect', () => {
        delete online[dbId];
        delete sockToDb[socket.id];
        io.emit('user:left', { dbId });
    });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`✅ VibeChat running → http://localhost:${PORT}`));
