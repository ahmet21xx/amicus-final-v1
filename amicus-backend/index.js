const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

app.use(cors());
app.use(express.json());

// Kullanıcı verilerini yönetmek için
const usersFile = path.join(__dirname, 'users.json');

// Kullanıcı verilerini okuma
function readUsers() {
    try {
        if (fs.existsSync(usersFile)) {
            const data = fs.readFileSync(usersFile, 'utf8');
            return JSON.parse(data);
        }
        return [];
    } catch (error) {
        console.error('Kullanıcı verileri okunamadı:', error);
        return [];
    }
}

// Kullanıcı verilerini yazma
function writeUsers(users) {
    try {
        fs.writeFileSync(usersFile, JSON.stringify(users, null, 2));
    } catch (error) {
        console.error('Kullanıcı verileri yazılamadı:', error);
    }
}

// Online kullanıcılar ve eşleşme havuzu
let onlineUsers = new Map(); // socketId -> userId
let userSockets = new Map(); // userId -> socketId
let matchingPool = [];

// Kullanıcı kaydı
app.post('/register', (req, res) => {
    const { username, password } = req.body;
    
    if (!username || !password) {
        return res.status(400).json({ error: 'Kullanıcı adı ve şifre gereklidir' });
    }

    const users = readUsers();
    
    // Kullanıcı adı zaten var mı kontrol et
    if (users.find(user => user.username === username)) {
        return res.status(400).json({ error: 'Bu kullanıcı adı zaten kullanılıyor' });
    }

    // Yeni kullanıcı oluştur
    const newUser = {
        id: Date.now().toString(),
        username,
        password,
        friends: [],
        friendRequests: []
    };

    users.push(newUser);
    writeUsers(users);

    res.json({ message: 'Kayıt başarılı', userId: newUser.id });
});

// Kullanıcı girişi
app.post('/login', (req, res) => {
    const { username, password } = req.body;
    
    if (!username || !password) {
        return res.status(400).json({ error: 'Kullanıcı adı ve şifre gereklidir' });
    }

    const users = readUsers();
    const user = users.find(u => u.username === username && u.password === password);

    if (!user) {
        return res.status(401).json({ error: 'Geçersiz kullanıcı adı veya şifre' });
    }

    res.json({ message: 'Giriş başarılı', userId: user.id, username: user.username });
});

// Arkadaş ekleme
app.post('/add-friend', (req, res) => {
    const { userId, friendUsername } = req.body;
    
    if (!userId || !friendUsername) {
        return res.status(400).json({ error: 'Kullanıcı ID ve arkadaş kullanıcı adı gereklidir' });
    }

    const users = readUsers();
    const user = users.find(u => u.id === userId);
    const friend = users.find(u => u.username === friendUsername);

    if (!user) {
        return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
    }

    if (!friend) {
        return res.status(404).json({ error: 'Eklemek istediğiniz kullanıcı bulunamadı' });
    }

    if (user.id === friend.id) {
        return res.status(400).json({ error: 'Kendinizi arkadaş olarak ekleyemezsiniz' });
    }

    // Zaten arkadaş mı kontrol et
    if (user.friends.includes(friend.id)) {
        return res.status(400).json({ error: 'Bu kullanıcı zaten arkadaşınız' });
    }

    // Her iki kullanıcının arkadaş listesine ekle
    user.friends.push(friend.id);
    friend.friends.push(user.id);

    writeUsers(users);

    res.json({ message: 'Arkadaş başarıyla eklendi' });
});

// Arkadaş listesi getirme
app.get('/friends/:userId', (req, res) => {
    const { userId } = req.params;
    
    const users = readUsers();
    const user = users.find(u => u.id === userId);

    if (!user) {
        return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
    }

    const friends = user.friends.map(friendId => {
        const friend = users.find(u => u.id === friendId);
        return {
            id: friend.id,
            username: friend.username,
            online: userSockets.has(friend.id)
        };
    });

    res.json({ friends });
});

// Kullanıcının socket ID'sini getirme
app.get('/get-user-socket-id/:userId', (req, res) => {
    const { userId } = req.params;
    const socketId = userSockets.get(userId);
    
    if (socketId) {
        res.json({ socketId });
    } else {
        res.status(404).json({ error: 'Kullanıcı çevrimiçi değil' });
    }
});

// Socket.IO bağlantı yönetimi
io.on('connection', (socket) => {
    console.log('Yeni bağlantı:', socket.id);

    // Kullanıcı kimlik doğrulama
    socket.on('authenticate', (userId) => {
        onlineUsers.set(socket.id, userId);
        userSockets.set(userId, socket.id);
        console.log(`Kullanıcı ${userId} kimlik doğrulandı: ${socket.id}`);
    });

    // Rastgele eşleşme arama
    socket.on('findMatch', () => {
        const userId = onlineUsers.get(socket.id);
        if (!userId) return;

        // Kullanıcı zaten havuzda mı kontrol et
        if (matchingPool.includes(socket.id)) return;

        matchingPool.push(socket.id);
        console.log(`Kullanıcı ${userId} eşleşme havuzuna eklendi. Havuz boyutu: ${matchingPool.length}`);

        // Eğer havuzda 2 veya daha fazla kullanıcı varsa eşleştir
        if (matchingPool.length >= 2) {
            const user1Socket = matchingPool.shift();
            const user2Socket = matchingPool.shift();

            // Eşleşme bilgisini gönder
            socket.to(user1Socket).emit('matchFound', { partnerId: user2Socket });
            socket.to(user2Socket).emit('matchFound', { partnerId: user1Socket });
            
            console.log(`Eşleşme bulundu: ${user1Socket} <-> ${user2Socket}`);
        }
    });

    // WebRTC sinyallerini iletme
    socket.on('callUser', (data) => {
        const { to, signalData, type } = data;
        console.log(`${type} sinyali ${socket.id} -> ${to}`);
        socket.to(to).emit('receiveCall', {
            from: socket.id,
            signalData,
            type
        });
    });

    // Özel arama başlatma
    socket.on('callFriend', (data) => {
        const { friendSocketId, signalData, type } = data;
        console.log(`Arkadaş araması ${type} sinyali: ${socket.id} -> ${friendSocketId}`);
        socket.to(friendSocketId).emit('receiveCall', {
            from: socket.id,
            signalData,
            type
        });
    });

    // Bağlantı kopması
    socket.on('disconnect', () => {
        const userId = onlineUsers.get(socket.id);
        console.log('Bağlantı koptu:', socket.id, 'UserId:', userId);

        // Kullanıcıyı eşleşme havuzundan çıkar
        const poolIndex = matchingPool.indexOf(socket.id);
        if (poolIndex > -1) {
            matchingPool.splice(poolIndex, 1);
        }

        // Kullanıcıyı online listelerden çıkar
        onlineUsers.delete(socket.id);
        if (userId) {
            userSockets.delete(userId);
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`AMICUS Backend sunucusu ${PORT} portunda çalışıyor`);
});
