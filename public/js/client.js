// ── DOM refs ──────────────────────────────────────────────────────────────────
const authScreen     = document.getElementById('auth-screen');
const loginPage      = document.getElementById('login-page');
const signupPage     = document.getElementById('signup-page');
const appScreen      = document.getElementById('app-screen');
const loginError     = document.getElementById('login-error');
const signupError    = document.getElementById('signup-error');
const loginBtn       = document.getElementById('login-btn');
const signupBtn      = document.getElementById('signup-btn');
const avatarSel      = document.getElementById('avatar-selection');

const chatMessages   = document.getElementById('chat-messages');
const chatForm       = document.getElementById('chat-form');
const messageInput   = document.getElementById('message-input');
const chatInputWrap  = document.getElementById('chat-input-wrapper');
const typingBar      = document.getElementById('typing-indicator');
const typingText     = document.getElementById('typing-text');
const emptyState     = document.getElementById('empty-state');
const messagesLoading = document.getElementById('messages-loading');

const myAvatarImg    = document.getElementById('my-avatar-img');
const myStripName    = document.getElementById('my-strip-name');
const myStripStatus  = document.getElementById('my-strip-status');
const myStatusDot    = document.getElementById('my-status-dot');
const myProfileBtn   = document.getElementById('my-profile-btn');
const logoutBtn      = document.getElementById('logout-btn');

const chatTitle      = document.getElementById('chat-title');
const chatSub        = document.getElementById('chat-sub');
const chAvatarWrap   = document.getElementById('ch-avatar-wrap');
const chAvatar       = document.getElementById('ch-avatar');
const chStatusDot    = document.getElementById('ch-status-dot');

const statusModal    = document.getElementById('status-modal');
const modalBackdrop  = document.getElementById('modal-backdrop');
const closeModalBtn  = document.getElementById('close-modal-btn');
const modalUsername  = document.getElementById('modal-username');
const modalAvatarEl  = document.getElementById('modal-avatar');
const modalStatusDot = document.getElementById('modal-status-dot');

const userProfileModal     = document.getElementById('user-profile-modal');
const closeProfileModalBtn = document.getElementById('close-profile-modal-btn');
const profileAvatar        = document.getElementById('profile-avatar');
const profileStatusDot     = document.getElementById('profile-status-dot');
const profileUsername      = document.getElementById('profile-username');
const profileSubtitle      = document.getElementById('profile-subtitle');
const profileOpenDmBtn     = document.getElementById('profile-open-dm-btn');
const profileAcceptDmBtn   = document.getElementById('profile-accept-dm-btn');
const profileRequestDmBtn  = document.getElementById('profile-request-dm-btn');
const profileRemoveDmBtn   = document.getElementById('profile-remove-dm-btn');

const dmList         = document.getElementById('dm-list');
const dmSearchInput  = document.getElementById('dm-search-input');
const searchResults  = document.getElementById('search-results');
const allUsersList   = document.getElementById('all-users-list');
const usersToggleBtn = document.getElementById('users-toggle-btn');

// FIX: replaced single toast element with container for multiple toasts
const toastContainer = document.getElementById('toast-container');

// ── State ─────────────────────────────────────────────────────────────────────
let myUser             = null;
let socket             = null;
let currentPartnerDbId = null;
let currentRoom        = null;
let onlineUsers        = {};
let dmPartners         = {};
let sentRequests       = {};
let pendingRequests    = {};
let activeProfileUser  = null;
let typingTimer        = null;
// FIX: userList cache now lives outside render fn to avoid accidental wipes
let allUsersCache      = [];
// FIX: track pending toasts per-sender to avoid duplicates
const activeToasts     = {};

const SEEDS   = ['Calico','Mittens','Zephyr','Nova','Cosmo','Blaze','Echo','Pixel','Lyra','Orion','Sage','Atlas','Neon','Storm','Drift'];
const AVATARS = SEEDS.map(s => `https://api.dicebear.com/7.x/bottts/svg?seed=${s}`);
let selAvatar = AVATARS[0];

// ── Helpers ───────────────────────────────────────────────────────────────────
const esc         = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const statusLabel = s => ({ online:'Online', dnd:'Do Not Disturb', invisible:'Invisible' }[s] || 'Online');
const roomFor     = (a, b) => `dm_${Math.min(a,b)}_${Math.max(a,b)}`;

function fmtTime(d) {
    let h = d.getHours(), m = d.getMinutes(), ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${m < 10 ? '0'+m : m} ${ap}`;
}

function addUserToCache(user) {
    const id = parseInt(user.senderId ?? user.partner_id ?? user.dbId ?? user.id);
    if (!id || id === myUser?.id) return;

    const cached = allUsersCache.find(u => u.id === id);
    const username = user.username || user.senderUsername || user.partner_username || cached?.username || 'Unknown User';
    const avatar = user.avatar || user.senderAvatar || user.partner_avatar || cached?.avatar || '';

    if (cached) {
        cached.username = username;
        cached.avatar = avatar;
    } else {
        allUsersCache.push({ id, username, avatar });
        allUsersCache.sort((a, b) => a.username.localeCompare(b.username));
    }
}

function rememberPendingRequest(req) {
    if (!req?.senderId) return;
    pendingRequests[req.senderId] = {
        id: req.id,
        senderId: req.senderId,
        senderUsername: req.senderUsername,
        senderAvatar: req.senderAvatar
    };
    addUserToCache(req);
}

function getUserProfile(userId, fallback = {}) {
    const id = parseInt(userId);
    const cached = allUsersCache.find(u => u.id === id) || {};
    const onlineInfo = onlineUsers[id] || {};
    const partner = dmPartners[id] || {};
    const pending = pendingRequests[id] || null;
    const sent = sentRequests[id] || null;

    return {
        id,
        username: fallback.username || onlineInfo.username || partner.partner_username || pending?.senderUsername || cached.username || 'Unknown User',
        avatar: fallback.avatar || onlineInfo.avatar || partner.partner_avatar || pending?.senderAvatar || cached.avatar || '',
        status: onlineInfo.status || 'invisible',
        isPartner: !!dmPartners[id],
        pending,
        sent
    };
}

function hideActionButtons() {
    [profileOpenDmBtn, profileAcceptDmBtn, profileRequestDmBtn, profileRemoveDmBtn].forEach(btn => btn.classList.add('hidden'));
}

function clearCurrentChat() {
    currentPartnerDbId = null;
    currentRoom = null;
    chAvatarWrap.style.display = 'none';
    chAvatarWrap.style.cursor = '';
    chAvatarWrap.onclick = null;
    chatTitle.textContent = 'VibeChat';
    chatSub.textContent = 'Select someone to start chatting';
    emptyState.classList.remove('hidden');
    typingBar.classList.add('hidden');
    messagesLoading.classList.add('hidden');
    chatMessages.classList.add('hidden');
    chatMessages.innerHTML = '';
    chatInputWrap.classList.add('hidden');
}

// ── Build avatar grid ─────────────────────────────────────────────────────────
AVATARS.forEach((url, i) => {
    const img = document.createElement('img');
    img.src = url;
    img.className = 'avatar-opt' + (i === 0 ? ' selected' : '');
    img.onclick = () => {
        document.querySelectorAll('.avatar-opt').forEach(el => el.classList.remove('selected'));
        img.classList.add('selected');
        selAvatar = url;
    };
    avatarSel.appendChild(img);
});

document.querySelectorAll('.pw-toggle').forEach(btn => {
    btn.onclick = () => {
        const inp = document.getElementById(btn.dataset.target);
        inp.type = inp.type === 'password' ? 'text' : 'password';
    };
});

document.getElementById('go-signup').onclick = e => {
    e.preventDefault();
    loginPage.classList.add('hidden');
    signupPage.classList.remove('hidden');
};
document.getElementById('go-login').onclick = e => {
    e.preventDefault();
    signupPage.classList.add('hidden');
    loginPage.classList.remove('hidden');
};

// ── Login ─────────────────────────────────────────────────────────────────────
loginBtn.onclick = async () => {
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    if (!username || !password) { showErr(loginError, 'Fill in all fields.'); return; }
    loginBtn.disabled = true; loginBtn.textContent = 'Logging in…';
    try {
        const res  = await fetch('/api/auth/login', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username, password }) });
        const data = await res.json();
        if (!res.ok) showErr(loginError, data.error || 'Login failed.');
        else { myUser = { ...data.user, status:'online' }; launchApp(); }
    } catch { showErr(loginError, 'Connection error.'); }
    loginBtn.disabled = false; loginBtn.textContent = 'Log In';
};

// ── Signup ────────────────────────────────────────────────────────────────────
signupBtn.onclick = async () => {
    const username = document.getElementById('signup-username').value.trim();
    const password = document.getElementById('signup-password').value;
    const confirm  = document.getElementById('signup-confirm').value;
    if (!username || !password) { showErr(signupError, 'Fill in all fields.'); return; }
    if (password !== confirm)   { showErr(signupError, 'Passwords do not match.'); return; }
    signupBtn.disabled = true; signupBtn.textContent = 'Creating…';
    try {
        const res  = await fetch('/api/auth/register', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username, password, avatar: selAvatar }) });
        const data = await res.json();
        if (!res.ok) showErr(signupError, data.error || 'Registration failed.');
        else { myUser = { ...data.user, status:'online' }; launchApp(); }
    } catch { showErr(signupError, 'Connection error.'); }
    signupBtn.disabled = false; signupBtn.textContent = 'Create Account';
};

// Enter key on login fields
['login-username','login-password'].forEach(id => {
    document.getElementById(id).addEventListener('keypress', e => { if (e.key === 'Enter') loginBtn.click(); });
});
// Enter key on signup fields
['signup-username','signup-password','signup-confirm'].forEach(id => {
    document.getElementById(id).addEventListener('keypress', e => { if (e.key === 'Enter') signupBtn.click(); });
});

function showErr(el, msg) { el.textContent = msg; el.classList.remove('hidden'); }

// ── Logout ────────────────────────────────────────────────────────────────────
logoutBtn.onclick = async () => {
    logoutBtn.disabled = true;
    await fetch('/api/auth/logout', { method:'POST' });
    location.reload();
};

// ── Check session ─────────────────────────────────────────────────────────────
async function init() {
    try {
        const res = await fetch('/api/auth/me');
        if (res.ok) { const d = await res.json(); myUser = { ...d.user, status:'online' }; launchApp(); }
    } catch {}
}

function launchApp() {
    authScreen.classList.add('hidden');
    appScreen.classList.remove('hidden');
    myAvatarImg.src           = myUser.avatar;
    myStripName.textContent   = myUser.username;
    modalAvatarEl.src         = myUser.avatar;
    modalUsername.textContent = myUser.username;
    loadDmData();
    loadAllUsers();
    connectSocket();
}

// ── Load DM data ──────────────────────────────────────────────────────────────
async function loadDmData() {
    try {
        const res  = await fetch('/api/dm-requests');
        const data = await res.json();
        data.accepted.forEach(p => { dmPartners[p.partner_id]    = p; });
        data.sent.forEach(r     => { sentRequests[r.receiver_id] = { status: r.status }; });
        data.pending.forEach(r  => {
            rememberPendingRequest({
                id: r.id,
                senderId: r.sender_id,
                senderUsername: r.sender_username,
                senderAvatar: r.sender_avatar
            });
        });
        renderDmList();
        renderAllUsers();
    } catch(e) { console.error(e); }
}

// ── Load all users ────────────────────────────────────────────────────────────
async function loadAllUsers() {
    try {
        const res  = await fetch('/api/users/all');
        const data = await res.json();
        // FIX: store in module-level cache, not as property of render fn
        allUsersCache = data.users || [];
        renderAllUsers();
    } catch(e) { console.error(e); }
}

// ── Socket ────────────────────────────────────────────────────────────────────
function connectSocket() {
    socket = io({ transports: ['websocket', 'polling'] });

    socket.on('users:list', list => {
        list.forEach(u => { onlineUsers[u.dbId] = u; });
        refreshUserStatuses();
    });

    socket.on('user:joined', u => {
        onlineUsers[u.dbId] = u;
        addUserToCache(u);
        refreshUserStatuses();
    });

    socket.on('user:registered', u => {
        addUserToCache(u);
        renderAllUsers();
    });

    socket.on('user:left', ({ dbId }) => {
        delete onlineUsers[dbId];
        refreshUserStatuses();
    });

    socket.on('user:status', ({ dbId, status }) => {
        if (dbId === myUser.id) {
            myUser.status = status;
            setStatusDot(myStatusDot, status);
            myStripStatus.textContent = statusLabel(status);
            setStatusDot(modalStatusDot, status);
        }
        if (onlineUsers[dbId]) onlineUsers[dbId].status = status;
        refreshUserStatuses();
        if (dbId === currentPartnerDbId) {
            setStatusDot(chStatusDot, status);
            chatSub.textContent = statusLabel(status);
        }
    });

    socket.on('msg:dm', data => {
        const partnerId = data.fromSelf ? data.toDbId : data.senderDbId;
        const room = roomFor(myUser.id, partnerId);
        if (room === currentRoom) {
            // Hide loading if still shown
            messagesLoading.classList.add('hidden');
            chatMessages.classList.remove('hidden');
            appendMessage(data);
            typingBar.classList.add('hidden');
        }
    });

    socket.on('typing:dm', ({ username, isTyping, fromDbId }) => {
        if (fromDbId !== currentPartnerDbId) return;
        typingText.textContent = `${esc(username)} is typing`;
        if (isTyping) {
            typingBar.classList.remove('hidden');
            typingBar.classList.add('visible');
        } else {
            typingBar.classList.add('hidden');
            typingBar.classList.remove('visible');
        }
    });

    socket.on('dm-req:received', req => {
        rememberPendingRequest(req);
        showToast(req);
        renderAllUsers();
    });
    socket.on('dm-requests:pending', reqs => {
        reqs.forEach(r => {
            const req = { id: r.id, senderId: r.sender_id, senderUsername: r.sender_username, senderAvatar: r.sender_avatar };
            rememberPendingRequest(req);
            showToast(req);
        });
        renderAllUsers();
    });

    socket.on('dm-req:response', ({ status, responderDbId, responderUsername, responderAvatar }) => {
        if (sentRequests[responderDbId]) sentRequests[responderDbId].status = status;
        if (status === 'accepted') {
            const avatar = responderAvatar || onlineUsers[responderDbId]?.avatar || '';
            dmPartners[responderDbId] = { partner_id: responderDbId, partner_username: responderUsername, partner_avatar: avatar };
            addUserToCache({ id: responderDbId, username: responderUsername, avatar });
            renderDmList();
        }
        renderAllUsers();
    });

    socket.on('dm-req:sent', ({ receiverDbId }) => {
        sentRequests[receiverDbId] = { status: 'pending' };
        renderAllUsers();
    });

    socket.on('dm-req:respond-ok', ({ status, senderDbId, senderUsername, senderAvatar }) => {
        delete pendingRequests[senderDbId];
        if (status === 'accepted') {
            const avatar = senderAvatar || onlineUsers[senderDbId]?.avatar || '';
            dmPartners[senderDbId] = { partner_id: senderDbId, partner_username: senderUsername, partner_avatar: avatar };
            addUserToCache({ id: senderDbId, username: senderUsername, avatar });
            renderDmList();
        }
        renderAllUsers();
        if (activeProfileUser?.id === senderDbId) openUserProfile(senderDbId);
    });

    socket.on('messages:loaded', ({ room, messages }) => {
        if (room !== currentRoom) return;
        // FIX: hide loading spinner, show messages
        messagesLoading.classList.add('hidden');
        chatMessages.classList.remove('hidden');
        chatMessages.innerHTML = '';
        messages.forEach(m => appendMessage({
            messageId:  m.id,
            senderDbId: m.sender_db_id,
            toDbId:     currentPartnerDbId,
            username:   m.username,
            avatar:     m.avatar,
            message:    m.message,
            timestamp:  fmtTime(new Date(m.created_at)),
            fromSelf:   m.sender_db_id === myUser.id
        }));
        // Instant scroll to bottom on load (no animation lag)
        chatMessages.scrollTop = chatMessages.scrollHeight;
    });

    socket.on('msg:deleted', ({ messageId, room }) => {
        if (room !== currentRoom) return;
        removeMessageEl(messageId);
    });

    socket.on('dm:removed', ({ partnerDbId, room }) => {
        delete dmPartners[partnerDbId];
        delete sentRequests[partnerDbId];
        delete pendingRequests[partnerDbId];
        if (activeToasts[partnerDbId]) {
            activeToasts[partnerDbId].remove();
            delete activeToasts[partnerDbId];
        }
        if (currentPartnerDbId === partnerDbId || currentRoom === room) clearCurrentChat();
        if (activeProfileUser?.id === partnerDbId) closeUserProfile();
        renderDmList();
        renderAllUsers();
    });

    socket.on('connect_error', () => {
        console.warn('Socket connection error – retrying…');
    });
}

// ── Render left DM list ───────────────────────────────────────────────────────
function renderDmList() {
    dmList.innerHTML = '';
    const partners = Object.values(dmPartners);
    if (!partners.length) {
        dmList.innerHTML = `<div style="padding:1rem;color:var(--text-dim);font-size:.8rem;text-align:center;">No conversations yet.<br>Click a user on the right.</div>`;
        return;
    }
    partners.forEach(p => {
        const onlineInfo = onlineUsers[p.partner_id];
        const status   = onlineInfo?.status || 'invisible';
        const avatar   = onlineInfo?.avatar || p.partner_avatar || '';
        const room     = roomFor(myUser.id, p.partner_id);

        const div = document.createElement('div');
        div.className = 'dm-entry' + (currentRoom === room ? ' active' : '');
        div.innerHTML = `
            <div class="de-avatar-wrap">
                <img src="${esc(avatar)}" class="de-avatar" alt="" loading="lazy">
                <span class="status-dot ${status}"></span>
            </div>
            <div class="de-info">
                <div class="de-name">${esc(p.partner_username)}</div>
                <div class="de-sub">${statusLabel(status)}</div>
            </div>`;
        div.querySelector('.de-avatar-wrap').onclick = e => {
            e.stopPropagation();
            openUserProfile(p.partner_id, { username: p.partner_username, avatar });
        };
        div.onclick = () => openDm(p.partner_id, p.partner_username, avatar, status);
        dmList.appendChild(div);
    });
}

// ── Render right Users panel ──────────────────────────────────────────────────
// FIX: no longer uses function property as cache; uses allUsersCache
function renderAllUsers() {
    allUsersList.innerHTML = '';
    allUsersCache.forEach(u => {
        // Don't show self in user list
        if (u.id === myUser.id) return;

        const onlineInfo = onlineUsers[u.id];
        const status    = onlineInfo?.status || 'invisible';
        const isPartner = !!dmPartners[u.id];
        const pendingIn = pendingRequests[u.id];
        const reqInfo   = sentRequests[u.id];

        let badge = '';
        if (isPartner)                          badge = `<span class="ur-badge open">Open DM</span>`;
        else if (pendingIn)                     badge = `<span class="ur-badge request">Accept</span>`;
        else if (reqInfo?.status === 'pending') badge = `<span class="ur-badge pending">Pending…</span>`;
        else                                    badge = `<span class="ur-badge request">+ Request</span>`;

        const div = document.createElement('div');
        div.className = 'user-row';
        div.innerHTML = `
            <div class="ur-avatar-wrap">
                <img src="${esc(onlineInfo?.avatar || u.avatar)}" class="ur-avatar" alt="" loading="lazy">
                <span class="status-dot ${status}"></span>
            </div>
            <div class="ur-info"><div class="ur-name">${esc(u.username)}</div></div>
            ${badge}`;

        div.onclick = () => openUserProfile(u.id, { username: u.username, avatar: onlineInfo?.avatar || u.avatar });
        allUsersList.appendChild(div);
    });
}

// FIX: refreshUserStatuses no longer risks clearing cache
function refreshUserStatuses() {
    renderDmList();
    renderAllUsers();
}

// ── Open DM ───────────────────────────────────────────────────────────────────
function openDm(partnerId, username, avatar, status) {
    currentPartnerDbId = parseInt(partnerId);
    currentRoom        = roomFor(myUser.id, currentPartnerDbId);

    chAvatarWrap.style.display = 'flex';
    chAvatarWrap.style.cursor  = 'pointer';
    chAvatarWrap.onclick       = () => openUserProfile(currentPartnerDbId, { username, avatar });
    chAvatar.src               = avatar || '';
    setStatusDot(chStatusDot, status || 'invisible');
    chatTitle.textContent      = username;
    chatSub.textContent        = statusLabel(status || 'invisible');

    emptyState.classList.add('hidden');
    typingBar.classList.add('hidden');

    // FIX: show loading spinner while fetching messages
    chatMessages.classList.add('hidden');
    chatMessages.innerHTML = '';
    messagesLoading.classList.remove('hidden');
    chatInputWrap.classList.remove('hidden');

    messageInput.placeholder = `Message ${username}`;

    renderDmList();
    socket.emit('messages:load', { room: currentRoom });
    messageInput.focus();
}

// ── Send message ──────────────────────────────────────────────────────────────
chatForm.addEventListener('submit', e => {
    e.preventDefault();
    const msg = messageInput.value.trim();
    if (!msg || !socket || !currentPartnerDbId) return;
    socket.emit('msg:dm', { toDbId: currentPartnerDbId, message: msg, timestamp: fmtTime(new Date()) });
    messageInput.value = '';
    // Stop typing indicator immediately on send
    clearTimeout(typingTimer);
    socket.emit('typing:dm', { toDbId: currentPartnerDbId, isTyping: false });
    messageInput.focus();
});

messageInput.addEventListener('input', () => {
    if (!socket || !currentPartnerDbId) return;
    socket.emit('typing:dm', { toDbId: currentPartnerDbId, isTyping: true });
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => {
        socket.emit('typing:dm', { toDbId: currentPartnerDbId, isTyping: false });
    }, 1500);
});

// FIX: prevent Enter key from doing nothing when input is focused but not in a chat
messageInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        chatForm.dispatchEvent(new Event('submit'));
    }
});

// ── Append message ────────────────────────────────────────────────────────────
function appendMessage(data) {
    const isSelf = data.fromSelf || data.senderDbId === myUser.id;
    const messageId = data.messageId || data.id;

    // Check if we're near the bottom before appending (for auto-scroll logic)
    const isNearBottom = chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight < 80;

    const div = document.createElement('div');
    div.className = 'message';
    if (messageId) div.dataset.messageId = messageId;
    div.innerHTML = `
        <img src="${esc(data.avatar)}" class="msg-avatar" alt="" loading="lazy">
        <div class="msg-content">
            <div class="msg-header">
                <span class="msg-username ${isSelf ? 'self' : ''}">${esc(data.username)}</span>
                <span class="msg-time">${data.timestamp || ''}</span>
            </div>
            <div class="msg-text">${esc(data.message)}</div>
        </div>
        ${isSelf && messageId ? `<button class="msg-delete-btn" type="button" title="Delete message" aria-label="Delete message">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15">
                <path d="M3 6h18"/>
                <path d="M8 6V4h8v2"/>
                <path d="M19 6l-1 14H6L5 6"/>
                <path d="M10 11v5"/>
                <path d="M14 11v5"/>
            </svg>
        </button>` : ''}`;

    const deleteBtn = div.querySelector('.msg-delete-btn');
    if (deleteBtn) {
        deleteBtn.onclick = () => {
            div.classList.add('removing');
            socket?.emit('msg:delete', { messageId });
        };
    }
    chatMessages.appendChild(div);

    // FIX: only auto-scroll if already near bottom (don't disrupt reading history)
    if (isNearBottom || isSelf) {
        // Use requestAnimationFrame to batch with paint, avoiding jank
        requestAnimationFrame(() => {
            chatMessages.scrollTop = chatMessages.scrollHeight;
        });
    }
}

function removeMessageEl(messageId) {
    const el = chatMessages.querySelector(`[data-message-id="${messageId}"]`);
    if (el) el.remove();
}

// ── Status modal ──────────────────────────────────────────────────────────────
function openModal()  { closeUserProfile(); statusModal.classList.remove('hidden'); modalBackdrop.classList.remove('hidden'); }
function closeModal() { statusModal.classList.add('hidden');    modalBackdrop.classList.add('hidden'); }

function openUserProfile(userId, fallback = {}) {
    closeModal();
    const profile = getUserProfile(userId, fallback);
    if (!profile.id) return;

    activeProfileUser = profile;
    profileAvatar.src = profile.avatar || '';
    profileUsername.textContent = profile.username;
    profileSubtitle.textContent = profile.isPartner
        ? statusLabel(profile.status)
        : profile.pending
            ? 'Incoming DM request'
            : profile.sent?.status === 'pending'
                ? 'DM request pending'
                : statusLabel(profile.status);
    setStatusDot(profileStatusDot, profile.status);

    hideActionButtons();
    if (profile.isPartner) {
        profileOpenDmBtn.classList.remove('hidden');
        profileRemoveDmBtn.classList.remove('hidden');
    } else if (profile.pending) {
        profileAcceptDmBtn.classList.remove('hidden');
        profileRemoveDmBtn.classList.remove('hidden');
    } else if (profile.sent?.status === 'pending') {
        profileRemoveDmBtn.classList.remove('hidden');
    } else {
        profileRequestDmBtn.classList.remove('hidden');
    }

    userProfileModal.classList.remove('hidden');
    modalBackdrop.classList.remove('hidden');
}

function closeUserProfile() {
    userProfileModal.classList.add('hidden');
    if (statusModal.classList.contains('hidden')) modalBackdrop.classList.add('hidden');
    activeProfileUser = null;
}

myProfileBtn.onclick = () => openModal();
closeModalBtn.onclick = () => closeModal();
closeProfileModalBtn.onclick = () => closeUserProfile();
modalBackdrop.onclick = () => { closeModal(); closeUserProfile(); };

profileOpenDmBtn.onclick = () => {
    if (!activeProfileUser) return;
    const { id, username, avatar, status } = activeProfileUser;
    closeUserProfile();
    openDm(id, username, avatar, status);
};

profileAcceptDmBtn.onclick = () => {
    if (!activeProfileUser?.pending) return;
    respondReq(activeProfileUser.pending, 'accepted');
    closeUserProfile();
};

profileRequestDmBtn.onclick = () => {
    if (!activeProfileUser) return;
    socket?.emit('dm-req:send', { receiverDbId: activeProfileUser.id });
    closeUserProfile();
};

profileRemoveDmBtn.onclick = () => {
    if (!activeProfileUser) return;
    const name = activeProfileUser.username;
    if (!confirm(`Remove DM with ${name}?`)) return;
    socket?.emit('dm:remove', { partnerDbId: activeProfileUser.id });
    closeUserProfile();
};

usersToggleBtn.onclick = () => {
    const collapsed = appScreen.classList.toggle('users-collapsed');
    usersToggleBtn.setAttribute('aria-expanded', String(!collapsed));
};

// Close modal on Escape
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
        if (!statusModal.classList.contains('hidden')) closeModal();
        if (!userProfileModal.classList.contains('hidden')) closeUserProfile();
        if (!searchResults.classList.contains('hidden')) {
            searchResults.classList.add('hidden');
            dmSearchInput.value = '';
        }
    }
});

document.querySelectorAll('.status-option').forEach(opt => {
    opt.onclick = () => { socket?.emit('status:change', opt.dataset.status); closeModal(); };
});

// ── DM Request Toast (FIX: supports multiple queued toasts) ───────────────────
function showToast(req) {
    // FIX: don't show duplicate toast for same sender
    if (activeToasts[req.senderId]) return;

    const toastEl = document.createElement('div');
    toastEl.className = 'dm-req-toast';
    toastEl.innerHTML = `
        <img class="toast-avatar" src="${esc(req.senderAvatar || '')}" alt="">
        <div class="toast-info">
            <div class="toast-label">DM Request from</div>
            <div class="toast-username">${esc(req.senderUsername)}</div>
        </div>
        <button class="toast-btn accept">Accept</button>
        <button class="toast-btn decline">Decline</button>`;

    const acceptBtn  = toastEl.querySelector('.toast-btn.accept');
    const declineBtn = toastEl.querySelector('.toast-btn.decline');

    function dismissToast() {
        toastEl.classList.add('dismissing');
        toastEl.addEventListener('animationend', () => toastEl.remove(), { once: true });
        delete activeToasts[req.senderId];
    }

    acceptBtn.onclick  = () => { respondReq(req, 'accepted');  dismissToast(); };
    declineBtn.onclick = () => { respondReq(req, 'declined');  dismissToast(); };

    activeToasts[req.senderId] = toastEl;
    toastContainer.appendChild(toastEl);

    // Auto-dismiss after 12 seconds
    setTimeout(() => {
        if (activeToasts[req.senderId]) dismissToast();
    }, 12000);
}

function respondReq(req, status) {
    if (!req) return;
    socket.emit('dm-req:respond', { requestId: req.id, status });
}

// ── Left sidebar search ───────────────────────────────────────────────────────
let searchTimer = null;
dmSearchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = dmSearchInput.value.trim();
    if (!q) { searchResults.classList.add('hidden'); return; }
    searchTimer = setTimeout(() => doSearch(q), 280);
});

// Close search results when clicking outside
document.addEventListener('click', e => {
    if (!searchResults.contains(e.target) && e.target !== dmSearchInput) {
        searchResults.classList.add('hidden');
    }
});

async function doSearch(q) {
    try {
        const res  = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        const list = data.users || [];
        searchResults.innerHTML = '';
        if (!list.length) {
            searchResults.innerHTML = `<div style="padding:.8rem 1rem;color:var(--text-dim);font-size:.82rem;">No users found.</div>`;
        } else {
            list.forEach(u => {
                const div = document.createElement('div');
                div.className = 'sr-item';
                div.innerHTML = `<img src="${esc(u.avatar)}" alt="" loading="lazy"><span class="sr-name">${esc(u.username)}</span>`;
                div.onclick = () => {
                    openUserProfile(u.id, { username: u.username, avatar: u.avatar });
                    searchResults.classList.add('hidden');
                    dmSearchInput.value = '';
                };
                searchResults.appendChild(div);
            });
        }
        searchResults.classList.remove('hidden');
    } catch(e) { console.error(e); }
}

// ── Utility ───────────────────────────────────────────────────────────────────
function setStatusDot(el, status) {
    if (!el) return;
    el.className = `status-dot ${status}`;
}

// ── Boot ──────────────────────────────────────────────────────────────────────
init();
