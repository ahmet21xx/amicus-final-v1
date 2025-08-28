// Uygulama durumu
let currentUser = null;
let socket = null;
let localStream = null;
let remoteStream = null;
let peerConnection = null;
let isCallActive = false;
let currentPartner = null;

// WebRTC konfigürasyonu
const rtcConfig = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
    ]
};

// Backend URL'si - production için değiştirin
const API_URL = 'https://amicus-final-v1.onrender.com';
const SOCKET_URL = 'https://amicus-final-v1.onrender.com';

// DOM elementleri
const loginScreen = document.getElementById('loginScreen');
const registerScreen = document.getElementById('registerScreen');
const chatScreen = document.getElementById('chatScreen');
const currentUserSpan = document.getElementById('currentUser');

// Video elementleri
const localVideo = document.getElementById('localVideo');
const remoteVideo = document.getElementById('remoteVideo');
const waitingMessage = document.getElementById('waitingMessage');

// Form elementleri
const loginForm = document.getElementById('loginForm');
const registerForm = document.getElementById('registerForm');

// Buton elementleri
const showRegisterBtn = document.getElementById('showRegister');
const showLoginBtn = document.getElementById('showLogin');
const logoutBtn = document.getElementById('logoutBtn');
const findMatchBtn = document.getElementById('findMatchBtn');
const endCallBtn = document.getElementById('endCallBtn');
const toggleVideoBtn = document.getElementById('toggleVideo');
const toggleAudioBtn = document.getElementById('toggleAudio');
const addFriendBtn = document.getElementById('addFriendBtn');
const refreshFriendsBtn = document.getElementById('refreshFriends');

// Arkadaş elementleri
const friendUsernameInput = document.getElementById('friendUsername');
const friendsList = document.getElementById('friendsList');

// Sayfa yüklendiğinde
document.addEventListener('DOMContentLoaded', function() {
    initializeApp();
    setupEventListeners();
});

// Uygulama başlatma
function initializeApp() {
    showScreen('loginScreen');
    getUserMedia();
}

// Event listener'ları kurma
function setupEventListeners() {
    // Ekran geçişleri
    showRegisterBtn.addEventListener('click', () => showScreen('registerScreen'));
    showLoginBtn.addEventListener('click', () => showScreen('loginScreen'));
    logoutBtn.addEventListener('click', logout);

    // Form gönderme
    loginForm.addEventListener('submit', handleLogin);
    registerForm.addEventListener('submit', handleRegister);

    // Kontrol butonları
    findMatchBtn.addEventListener('click', findMatch);
    endCallBtn.addEventListener('click', endCall);
    toggleVideoBtn.addEventListener('click', toggleVideo);
    toggleAudioBtn.addEventListener('click', toggleAudio);

    // Arkadaş yönetimi
    addFriendBtn.addEventListener('click', addFriend);
    refreshFriendsBtn.addEventListener('click', loadFriends);
}

// Ekran gösterme fonksiyonu
function showScreen(screenName) {
    document.querySelectorAll('.screen').forEach(screen => {
        screen.classList.remove('active');
    });
    document.getElementById(screenName).classList.add('active');
}

// Kullanıcı medyasını alma
async function getUserMedia() {
    try {
        localStream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: true
        });
        localVideo.srcObject = localStream;
        console.log('Kamera ve mikrofon erişimi sağlandı');
    } catch (error) {
        console.error('Medya erişimi hatası:', error);
        alert('Kamera ve mikrofon erişimi gereklidir. Lütfen tarayıcı izinlerini kontrol edin.');
    }
}

// Socket bağlantısını kurma
function connectSocket() {
    socket = io(SOCKET_URL);

    socket.on('connect', () => {
        console.log('Socket bağlantısı kuruldu:', socket.id);
        socket.emit('authenticate', currentUser.id);
    });

    socket.on('matchFound', async (data) => {
        console.log('Eşleşme bulundu:', data.partnerId);
        currentPartner = data.partnerId;
        waitingMessage.style.display = 'none';
        findMatchBtn.disabled = false;
        findMatchBtn.textContent = '🔍 Yeni Eşleşme Bul';
        endCallBtn.disabled = false;
        
        // WebRTC bağlantısını başlat (offer gönderen taraf)
        await initializePeerConnection();
        await createOffer();
    });

    socket.on('receiveCall', async (data) => {
        console.log('Sinyal alındı:', data.type);
        currentPartner = data.from;
        
        if (data.type === 'offer') {
            waitingMessage.style.display = 'none';
            endCallBtn.disabled = false;
            await initializePeerConnection();
            await handleOffer(data.signalData);
        } else if (data.type === 'answer') {
            await handleAnswer(data.signalData);
        } else if (data.type === 'candidate') {
            await handleCandidate(data.signalData);
        }
    });

    socket.on('disconnect', () => {
        console.log('Socket bağlantısı koptu');
        endCall();
    });
}

// Giriş işlemi
async function handleLogin(e) {
    e.preventDefault();
    
    const username = document.getElementById('loginUsername').value;
    const password = document.getElementById('loginPassword').value;
    
    try {
        const response = await fetch(`${API_URL}/login`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ username, password })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            currentUser = { id: data.userId, username: data.username };
            currentUserSpan.textContent = currentUser.username;
            showScreen('chatScreen');
            connectSocket();
            loadFriends();
        } else {
            alert(data.error || 'Giriş başarısız');
        }
    } catch (error) {
        console.error('Giriş hatası:', error);
        alert('Bağlantı hatası oluştu');
    }
}

// Kayıt işlemi
async function handleRegister(e) {
    e.preventDefault();
    
    const username = document.getElementById('registerUsername').value;
    const password = document.getElementById('registerPassword').value;
    const confirmPassword = document.getElementById('registerConfirmPassword').value;
    
    if (password !== confirmPassword) {
        alert('Şifreler eşleşmiyor');
        return;
    }
    
    try {
        const response = await fetch(`${API_URL}/register`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ username, password })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            alert('Kayıt başarılı! Şimdi giriş yapabilirsiniz.');
            showScreen('loginScreen');
            // Formu temizle
            document.getElementById('registerForm').reset();
        } else {
            alert(data.error || 'Kayıt başarısız');
        }
    } catch (error) {
        console.error('Kayıt hatası:', error);
        alert('Bağlantı hatası oluştu');
    }
}

// Çıkış işlemi
function logout() {
    endCall();
    if (socket) {
        socket.disconnect();
        socket = null;
    }
    currentUser = null;
    currentPartner = null;
    showScreen('loginScreen');
    
    // Formu temizle
    document.getElementById('loginForm').reset();
}

// Eşleşme bulma
function findMatch() {
    if (!socket) {
        alert('Bağlantı hatası. Lütfen sayfayı yenileyin.');
        return;
    }
    
    endCall(); // Mevcut aramayı sonlandır
    
    findMatchBtn.disabled = true;
    findMatchBtn.textContent = '🔍 Eşleşme Aranıyor...';
    waitingMessage.style.display = 'block';
    
    socket.emit('findMatch');
}

// Aramayı sonlandırma
function endCall() {
    isCallActive = false;
    currentPartner = null;
    
    if (peerConnection) {
        peerConnection.close();
        peerConnection = null;
    }
    
    if (remoteVideo.srcObject) {
        remoteVideo.srcObject = null;
    }
    
    waitingMessage.style.display = 'block';
    endCallBtn.disabled = true;
    findMatchBtn.disabled = false;
    findMatchBtn.textContent = '🔍 Yeni Eşleşme Bul';
}

// Video açma/kapama
function toggleVideo() {
    if (localStream) {
        const videoTrack = localStream.getVideoTracks()[0];
        if (videoTrack) {
            videoTrack.enabled = !videoTrack.enabled;
            toggleVideoBtn.innerHTML = videoTrack.enabled ? 
                '<span>📹</span> Kamerayı Kapat' : 
                '<span>📹</span> Kamerayı Aç';
        }
    }
}

// Ses açma/kapama
function toggleAudio() {
    if (localStream) {
        const audioTrack = localStream.getAudioTracks()[0];
        if (audioTrack) {
            audioTrack.enabled = !audioTrack.enabled;
            toggleAudioBtn.innerHTML = audioTrack.enabled ? 
                '<span>🎤</span> Sesi Kapat' : 
                '<span>🎤</span> Sesi Aç';
        }
    }
}

// WebRTC Peer Connection başlatma
async function initializePeerConnection() {
    peerConnection = new RTCPeerConnection(rtcConfig);
    
    // Local stream'i ekle
    if (localStream) {
        localStream.getTracks().forEach(track => {
            peerConnection.addTrack(track, localStream);
        });
    }
    
    // Remote stream'i handle et
    peerConnection.ontrack = (event) => {
        console.log('Remote stream alındı');
        remoteVideo.srcObject = event.streams[0];
        isCallActive = true;
    };
    
    // ICE candidate'ları handle et
    peerConnection.onicecandidate = (event) => {
        if (event.candidate && socket && currentPartner) {
            socket.emit('callUser', {
                to: currentPartner,
                signalData: event.candidate,
                type: 'candidate'
            });
        }
    };
    
    // Bağlantı durumu değişikliklerini izle
    peerConnection.onconnectionstatechange = () => {
        console.log('Bağlantı durumu:', peerConnection.connectionState);
        if (peerConnection.connectionState === 'disconnected' || 
            peerConnection.connectionState === 'failed') {
            endCall();
        }
    };
}

// Offer oluşturma ve gönderme
async function createOffer() {
    try {
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);
        
        socket.emit('callUser', {
            to: currentPartner,
            signalData: offer,
            type: 'offer'
        });
        
        console.log('Offer gönderildi');
    } catch (error) {
        console.error('Offer oluşturma hatası:', error);
    }
}

// Offer'ı handle etme
async function handleOffer(offer) {
    try {
        await peerConnection.setRemoteDescription(offer);
        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);
        
        socket.emit('callUser', {
            to: currentPartner,
            signalData: answer,
            type: 'answer'
        });
        
        console.log('Answer gönderildi');
    } catch (error) {
        console.error('Offer handle etme hatası:', error);
    }
}

// Answer'ı handle etme
async function handleAnswer(answer) {
    try {
        await peerConnection.setRemoteDescription(answer);
        console.log('Answer alındı ve set edildi');
    } catch (error) {
        console.error('Answer handle etme hatası:', error);
    }
}

// ICE Candidate'ı handle etme
async function handleCandidate(candidate) {
    try {
        await peerConnection.addIceCandidate(candidate);
        console.log('ICE candidate eklendi');
    } catch (error) {
        console.error('ICE candidate ekleme hatası:', error);
    }
}

// Arkadaş ekleme
async function addFriend() {
    const friendUsername = friendUsernameInput.value.trim();
    
    if (!friendUsername) {
        alert('Lütfen bir kullanıcı adı girin');
        return;
    }
    
    try {
        const response = await fetch(`${API_URL}/add-friend`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                userId: currentUser.id,
                friendUsername: friendUsername
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            alert('Arkadaş başarıyla eklendi!');
            friendUsernameInput.value = '';
            loadFriends();
        } else {
            alert(data.error || 'Arkadaş ekleme başarısız');
        }
    } catch (error) {
        console.error('Arkadaş ekleme hatası:', error);
        alert('Bağlantı hatası oluştu');
    }
}

// Arkadaş listesini yükleme
async function loadFriends() {
    if (!currentUser) return;
    
    try {
        const response = await fetch(`${API_URL}/friends/${currentUser.id}`);
        const data = await response.json();
        
        if (response.ok) {
            displayFriends(data.friends);
        } else {
            console.error('Arkadaş listesi yükleme hatası:', data.error);
        }
    } catch (error) {
        console.error('Arkadaş listesi yükleme hatası:', error);
    }
}

// Arkadaş listesini gösterme
function displayFriends(friends) {
    if (friends.length === 0) {
        friendsList.innerHTML = '<div class="no-friends">Henüz arkadaşınız yok</div>';
        return;
    }
    
    friendsList.innerHTML = friends.map(friend => `
        <div class="friend-item">
            <div class="friend-info">
                <div class="friend-status ${friend.online ? 'online' : ''}"></div>
                <span class="friend-name">${friend.username}</span>
                <span class="friend-status-text">${friend.online ? 'Çevrimiçi' : 'Çevrimdışı'}</span>
            </div>
            <div class="friend-actions">
                ${friend.online ? 
                    `<button class="btn btn-primary btn-small" onclick="callFriend('${friend.id}')">
                        <span>📞</span> Ara
                    </button>` : 
                    '<span style="color: #6c757d;">Çevrimdışı</span>'
                }
            </div>
        </div>
    `).join('');
}

// Arkadaşı arama
async function callFriend(friendId) {
    try {
        // Arkadaşın socket ID'sini al
        const response = await fetch(`${API_URL}/get-user-socket-id/${friendId}`);
        const data = await response.json();
        
        if (response.ok) {
            currentPartner = data.socketId;
            endCall(); // Mevcut aramayı sonlandır
            waitingMessage.style.display = 'none';
            endCallBtn.disabled = false;
            
            // WebRTC bağlantısını başlat
            await initializePeerConnection();
            await createOfferForFriend();
        } else {
            alert('Arkadaşınız şu anda çevrimiçi değil');
        }
    } catch (error) {
        console.error('Arkadaş arama hatası:', error);
        alert('Arama başlatılamadı');
    }
}

// Arkadaş için offer oluşturma
async function createOfferForFriend() {
    try {
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);
        
        socket.emit('callFriend', {
            friendSocketId: currentPartner,
            signalData: offer,
            type: 'offer'
        });
        
        console.log('Arkadaş araması offer gönderildi');
    } catch (error) {
        console.error('Arkadaş için offer oluşturma hatası:', error);
    }
}
