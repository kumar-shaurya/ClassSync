// ==========================================
// 1. CONFIGURATION & STATE
// ==========================================

// Dynamically binds to your Render URL in production, or localhost during testing
const SERVER_URL = window.location.origin;

let localStream;
let socket;
let currentRoom = '';
let userName = '';
const peers = {}; // Track active RTCPeerConnections mapped by Socket ID

// Hard constraints optimizing data payload overhead over decentralized P2P tracks
const mediaConstraints = {
    audio: { echoCancellation: true, noiseSuppression: true },
    video: {
        width: { ideal: 480, max: 640 },  // Standard Definition (SD)
        height: { ideal: 360, max: 480 },
        frameRate: { ideal: 15, max: 15 } // Capped at 15 FPS to reduce processing loads
    }
};

const rtcConfig = {
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] // Public STUN coordinates extraction
};

// ==========================================
// 2. DOM ELEMENTS
// ==========================================
const selectionScreen = document.getElementById('selection-screen');
const createScreen = document.getElementById('create-screen');
const joinScreen = document.getElementById('join-screen');
const callScreen = document.getElementById('call-screen');

const createError = document.getElementById('create-error');
const joinError = document.getElementById('join-error');

const localVideo = document.getElementById('local-video');
const videoGrid = document.getElementById('video-grid');
const currentRoomText = document.getElementById('current-room');
const displayClassNameText = document.getElementById('display-class-name');

const chatMessages = document.getElementById('chat-messages');
const chatInput = document.getElementById('chat-input');
const btnSendChat = document.getElementById('btn-send-chat');

const fileInput = document.getElementById('file-input');
const btnAttach = document.getElementById('btn-attach');

// ==========================================
// 3. UI NAVIGATION LOGIC
// ==========================================
document.getElementById('show-create').addEventListener('click', () => {
    selectionScreen.classList.add('hidden');
    createScreen.classList.remove('hidden');
    createScreen.classList.add('flex');
});

document.getElementById('show-join').addEventListener('click', () => {
    selectionScreen.classList.add('hidden');
    joinScreen.classList.remove('hidden');
    joinScreen.classList.add('flex');
});

document.querySelectorAll('.btn-back').forEach(btn => {
    btn.addEventListener('click', () => {
        createScreen.classList.add('hidden');
        createScreen.classList.remove('flex');
        joinScreen.classList.add('hidden');
        joinScreen.classList.remove('flex');
        selectionScreen.classList.remove('hidden');
        selectionScreen.classList.add('flex');
        createError.classList.add('hidden');
        joinError.classList.add('hidden');
    });
});

function showError(element, msg) {
    element.textContent = msg;
    element.classList.remove('hidden');
}

// ==========================================
// 4. DATABASE SERVICE CALLS
// ==========================================
document.getElementById('btn-create').addEventListener('click', async () => {
    userName = document.getElementById('create-username').value.trim();
    const className = document.getElementById('class-name').value.trim();
    
    if (!userName || !className) return showError(createError, "Enter your name and class name.");

    try {
        const res = await fetch(`${SERVER_URL}/create-room`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ host_name: userName, class_name: className })
        });
        const data = await res.json();
        
        if (data.success) {
            currentRoom = data.meeting.room_code; // Extracted generated alphanumeric code
            displayClassNameText.textContent = data.meeting.class_name;
            joinCall();
        } else {
            showError(createError, data.error);
        }
    } catch (err) {
        showError(createError, "Failed to reach Database Server.");
    }
});

document.getElementById('btn-join').addEventListener('click', async () => {
    userName = document.getElementById('join-username').value.trim();
    currentRoom = document.getElementById('join-room-code').value.trim().toUpperCase();
    
    if (!userName || !currentRoom) return showError(joinError, "Enter name and room code.");

    try {
        const res = await fetch(`${SERVER_URL}/verify-room/${currentRoom}`);
        const data = await res.json();
        
        if (data.valid) {
            displayClassNameText.textContent = data.meeting.class_name || "Class Session";
            joinCall();
        } else {
            showError(joinError, "Room not found or expired.");
        }
    } catch (err) {
        showError(joinError, "Failed to reach Database Server.");
    }
});

// ==========================================
// 5. HARDWARE CAPTURE & MEDIA SETUP
// ==========================================
async function startLocalVideo() {
    try {
        localStream = await navigator.mediaDevices.getUserMedia(mediaConstraints);
        localVideo.srcObject = localStream;
        
        // Prevent OS thread suspension during call inactivity
        if ('wakeLock' in navigator) {
            navigator.wakeLock.request('screen').catch(err => console.log('Wake Lock request deferred', err));
        }
    } catch (error) {
        alert("CRITICAL ERROR: Camera or Microphone access denied.");
        throw error;
    }
}

// ==========================================
// 6. P2P DECENTRALIZED MESH NETWORKING LOGIC
// ==========================================
async function joinCall() {
    await startLocalVideo();
    
    // Hide pre-flight screens and present full data plane grid
    createScreen.classList.add('hidden');
    createScreen.classList.remove('flex');
    joinScreen.classList.add('hidden');
    joinScreen.classList.remove('flex');
    callScreen.classList.remove('hidden');
    callScreen.classList.add('flex');
    
    currentRoomText.textContent = currentRoom;

    // Connect to Unified Signaling Server
    socket = io(SERVER_URL);

    // Announce presence into room layout
    socket.emit('join-room', currentRoom, userName);

    // --- Signaling Handshake Routing ---

    // A newcomer joined. The existing client instantiates the connection loop.
    socket.on('user-joined', async (data) => {
        console.log(`Orchestrating P2P Handshake with newcomer: ${data.userName}`);
        const peerConnection = createPeerConnection(data.userId, data.userName);
        
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);
        
        socket.emit('offer', { target: data.userId, sdp: offer });
    });

    // Handle inbound SDP offers from peers
    socket.on('offer', async (data) => {
        console.log(`Receiving inbound SDP Offer from: ${data.callerName}`);
        const peerConnection = createPeerConnection(data.callerId, data.callerName);
        await peerConnection.setRemoteDescription(new RTCSessionDescription(data.sdp));
        
        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);
        
        socket.emit('answer', { target: data.callerId, sdp: answer });
    });

    // Handle incoming answer to your handshake offer
    socket.on('answer', async (data) => {
        const peerConnection = peers[data.answererId];
        if (peerConnection) {
            await peerConnection.setRemoteDescription(new RTCSessionDescription(data.sdp));
        }
    });

    // Receive ICE Candidates coordinates to bypass NAT barriers
    socket.on('ice-candidate', (data) => {
        const peerConnection = peers[data.senderId];
        if (peerConnection) {
            peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
        }
    });

    // Handle peer disconnection
    socket.on('user-left', (data) => {
        console.log(`User disconnected, cleaning up: ${data.userId}`);
        
        // 1. Terminate the active P2P background connection
        if (peers[data.userId]) {
            peers[data.userId].close();
            delete peers[data.userId];
        }

        // 2. Remove the frozen video tile from the DOM
        const videoElement = document.getElementById(`video-container-${data.userId}`);
        if (videoElement) {
            videoElement.remove();
        }
    });

    // Handle incoming chat messages
    socket.on('chat-message', (data) => {
        appendMessage(data.senderName, data.message, data.timestamp, false);
    });

    // Handle incoming file drops
    socket.on('file-share', (data) => {
        appendFileMessage(data.senderName, data.fileName, data.fileData, data.timestamp, false);
    });
}

// ==========================================
// 7. WEBRTC ENGINE INITIALIZATION HELPERS
// ==========================================
function createPeerConnection(targetId, targetName) {
    const peerConnection = new RTCPeerConnection(rtcConfig);
    peers[targetId] = peerConnection;

    // Attach local media track blocks to connection pipeline
    localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));

    // Handle ICE configuration generation updates
    peerConnection.onicecandidate = event => {
        if (event.candidate) {
            socket.emit('ice-candidate', { target: targetId, candidate: event.candidate });
        }
    };

    // Render remote media stream as soon as tracks bind successfully
    peerConnection.ontrack = event => {
        if (!document.getElementById(`video-container-${targetId}`)) {
            const container = document.createElement('div');
            container.id = `video-container-${targetId}`;
            container.className = "relative bg-gray-800 rounded-lg overflow-hidden border border-gray-700 flex flex-col h-64 shadow-lg";
            
            const video = document.createElement('video');
            video.srcObject = event.streams[0];
            video.autoplay = true;
            video.playsinline = true;
            video.className = "w-full h-full object-cover";

            const label = document.createElement('span');
            label.className = "absolute bottom-2 left-2 bg-black/60 px-2 py-1 rounded text-sm font-semibold backdrop-blur-sm";
            label.textContent = targetName || "Student";

            container.appendChild(video);
            container.appendChild(label);
            videoGrid.appendChild(container);
        }
    };

    return peerConnection;
}

// Full page teardown and stream termination on termination click
document.getElementById('btn-leave').addEventListener('click', () => {
    window.location.reload();
});

// ==========================================
// 8. TEXT CHAT LOGIC
// ==========================================
function appendMessage(sender, text, time, isSelf) {
    const msgDiv = document.createElement('div');
    msgDiv.className = `flex flex-col max-w-[90%] ${isSelf ? 'self-end items-end' : 'self-start items-start'}`;
    
    msgDiv.innerHTML = `
        <span class="text-xs text-gray-400 mb-1">${sender} • ${time}</span>
        <div class="px-3 py-2 rounded-lg ${isSelf ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-200'}">
            ${text}
        </div>
    `;
    chatMessages.appendChild(msgDiv);
    chatMessages.scrollTop = chatMessages.scrollHeight; // Auto-scroll to bottom
}

function sendChatMessage() {
    const text = chatInput.value.trim();
    if (!text || !socket) return;

    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    
    // Show locally
    appendMessage("You", text, timestamp, true);
    
    // Send to signaling server
    socket.emit('chat-message', { message: text });
    
    chatInput.value = '';
}

function appendFileMessage(sender, fileName, fileData, time, isSelf) {
    const msgDiv = document.createElement('div');
    msgDiv.className = `flex flex-col max-w-[90%] ${isSelf ? 'self-end items-end' : 'self-start items-start'}`;
    
    msgDiv.innerHTML = `
        <span class="text-xs text-gray-400 mb-1">${sender} • ${time}</span>
        <div class="px-3 py-2 rounded-lg ${isSelf ? 'bg-blue-700 text-white' : 'bg-gray-600 text-gray-200'} flex items-center gap-2">
            <svg class="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path></svg>
            <a href="${fileData}" download="${fileName}" class="underline truncate max-w-[150px] hover:text-blue-300" title="${fileName}">${fileName}</a>
        </div>
    `;
    chatMessages.appendChild(msgDiv);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

// Trigger hidden file input
btnAttach.addEventListener('click', () => fileInput.click());

// Handle file conversion and broadcast
fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    // Free tier memory protection (5MB cap)
    if (file.size > 5 * 1024 * 1024) {
        alert("File size exceeds 5MB limit for this deployment.");
        fileInput.value = '';
        return;
    }

    const reader = new FileReader();
    reader.onload = () => {
        const base64Data = reader.result;
        const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        appendFileMessage("You", file.name, base64Data, timestamp, true);
        socket.emit('file-share', { fileName: file.name, fileData: base64Data });
    };
    reader.readAsDataURL(file);
    fileInput.value = ''; // Reset input
});

btnSendChat.addEventListener('click', sendChatMessage);
chatInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') sendChatMessage();
});