// index.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET","POST"]
  }
});

app.use(cors());
app.use(express.json());

// ---------- STATIC SERVE: public klasöründeki frontend dosyalarını sun ----------
const publicPath = path.join(__dirname, 'public');
app.use(express.static(publicPath));

// Fallback: kök isteğine index.html dön
app.get('/', (req, res) => {
  res.sendFile(path.join(publicPath, 'index.html'));
});

// Sağlık kontrolü
app.get('/health', (req, res) => res.json({ status: 'ok' }));

// ---------- Basit in-memory kullanıcı / arkadaş / socket yönetimi (demo) ----------
// Eğer siz zaten DB ve route'larınız varsa, burayı ona göre değiştirin.
// Kullanıcıları gerçek bir DB ile eşleştirin. Aşağıdakiler yalnızca örnek/demo amaçlıdır.

let nextUserId = 1;
const users = {};             // id -> { id, username, password, socketId }
const usersByUsername = {};   // username -> id
const friends = {};           // userId -> [ friendId, ... ]

// register
app.post('/register', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Eksik alan' });
  if (usersByUsername[username]) return res.status(400).json({ error: 'Kullanıcı zaten var' });

  const id = String(nextUserId++);
  users[id] = { id, username, password, socketId: null };
  usersByUsername[username] = id;
  friends[id] = [];
  return res.json({ userId: id, username });
});

// login
app.post('/login', (req, res) => {
  const { username, password } = req.body;
  const id = usersByUsername[username];
  if (!id) return res.status(400).json({ error: 'Kullanıcı bulunamadı' });
  const user = users[id];
  if (user.password !== password) return res.status(400).json({ error: 'Şifre yanlış' });
  return res.json({ userId: id, username: user.username });
});

// add-friend
app.post('/add-friend', (req, res) => {
  const { userId, friendUsername } = req.body;
  if (!userId || !friendUsername) return res.status(400).json({ error: 'Eksik alan' });
  const friendId = usersByUsername[friendUsername];
  if (!friendId) return res.status(404).json({ error: 'Arkadaş bulunamadı' });
  if (!friends[userId]) friends[userId] = [];
  if (friends[userId].includes(friendId)) return res.status(400).json({ error: 'Zaten arkadaş' });
  friends[userId].push(friendId);
  return res.json({ message: 'Arkadaş eklendi' });
});

// friends list
app.get('/friends/:id', (req, res) => {
  const id = req.params.id;
  if (!users[id]) return res.status(404).json({ error: 'Kullanıcı yok' });
  const userFriends = (friends[id] || []).map(fid => {
    const u = users[fid];
    return { id: fid, username: u ? u.username : 'Unknown', online: !!(u && u.socketId) };
  });
  return res.json({ friends: userFriends });
});

// get-user-socket-id
app.get('/get-user-socket-id/:id', (req, res) => {
  const id = req.params.id;
  const u = users[id];
  if (!u) return res.status(404).json({ error: 'Kullanıcı yok' });
  return res.json({ socketId: u.socketId || null });
});

// ---------- Socket.IO: kullanıcı-socket map, basit eşleştirme kuyruğu, çağrı iletimi ----------
const socketIdToUserId = {};   // socketId -> userId
const waitingQueue = [];       // basit queue of socketIds waiting for match

io.on('connection', (socket) => {
  console.log('Socket bağlandı:', socket.id);

  // Eğer client query ile userId gönderdi ise eşleştir
  const queryUserId = socket.handshake.query && socket.handshake.query.userId;
  if (queryUserId && users[queryUserId]) {
    users[queryUserId].socketId = socket.id;
    socketIdToUserId[socket.id] = queryUserId;
    socket.emit('yourId', socket.id);
    console.log(`User ${queryUserId} mapped to socket ${socket.id}`);
  } else {
    // yine emit edelim, client kendi socket id'sini alır
    socket.emit('yourId', socket.id);
  }

  // Alternatif: client 'authenticate' gönderirse mapleyelim
  socket.on('authenticate', (userId) => {
    if (users[userId]) {
      users[userId].socketId = socket.id;
      socketIdToUserId[socket.id] = userId;
      console.log(`Authenticate: user ${userId} -> socket ${socket.id}`);
    }
  });

  // Basit eşleştirme (findMatch) - kuyruğa sok ve eşleştir
  socket.on('findMatch', () => {
    // eğer zaten bekliyorsa ignore
    if (waitingQueue.includes(socket.id)) return;
    // rakip varsa eşleştir
    if (waitingQueue.length > 0) {
      const partnerSocketId = waitingQueue.shift();
      // notify both sides
      io.to(socket.id).emit('matchFound', { partnerId: partnerSocketId });
      io.to(partnerSocketId).emit('matchFound', { partnerId: socket.id });
      console.log('Eşleştirildi:', socket.id, '<->', partnerSocketId);
    } else {
      waitingQueue.push(socket.id);
      console.log('Kuyruğa eklendi:', socket.id);
    }
  });

  // Çağrı iletimi: client 'callUser' gönderiyor -> hedefe 'receiveCall' olarak ilet
  socket.on('callUser', (payload) => {
    // payload.to expected to be socketId of target
    const to = payload.to || payload.userToCall || payload.friendSocketId;
    if (!to) return;
    io.to(to).emit('receiveCall', {
      from: socket.id,
      type: payload.type || (payload.signalData && payload.signalData.type) || 'signal',
      signalData: payload.signalData
    });
  });

  // callFriend: benzer - hedef socket id ilet
  socket.on('callFriend', (payload) => {
    const to = payload.friendSocketId || payload.to;
    if (!to) return;
    io.to(to).emit('receiveCall', {
      from: socket.id,
      type: payload.type || 'offer',
      signalData: payload.signalData
    });
  });

  // disconnect cleanup
  socket.on('disconnect', () => {
    console.log('Socket ayrıldı:', socket.id);
    // kuyruktan çıkar
    const idx = waitingQueue.indexOf(socket.id);
    if (idx !== -1) waitingQueue.splice(idx, 1);
    // userId mapping temizle
    const uid = socketIdToUserId[socket.id];
    if (uid && users[uid]) users[uid].socketId = null;
    delete socketIdToUserId[socket.id];
  });
});

// Start server
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server dinliyor : http://localhost:${PORT} (PORT=${PORT})`);
});
