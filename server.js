const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(cors());
app.use(express.json());

// Serve frontend static files
app.use(express.static(path.join(__dirname, 'public')));

// Database Logic
const DB_FILE = path.join(__dirname, 'meetings.json');
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, JSON.stringify({ scheduled_meetings: [] }));
const readDB = () => JSON.parse(fs.readFileSync(DB_FILE));
const writeDB = (data) => fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));

app.post('/create-room', (req, res) => {
    const { host_name, class_name } = req.body;
    if (!host_name || !class_name) return res.status(400).json({ error: "Missing data" });

    const db = readDB();
    const generateCode = () => Math.random().toString(36).substring(2, 8).toUpperCase();
    let newCode = generateCode();
    while (db.scheduled_meetings.some(m => m.room_code === newCode)) newCode = generateCode();

    const newMeeting = {
        room_code: newCode, class_name, host_id: host_name, 
        scheduled_for: new Date().toISOString(), is_active: true 
    };
    db.scheduled_meetings.push(newMeeting);
    writeDB(db);
    res.json({ success: true, meeting: newMeeting });
});

app.get('/verify-room/:room_code', (req, res) => {
    const db = readDB();
    const meeting = db.scheduled_meetings.find(m => m.room_code === req.params.room_code);
    if (meeting) res.json({ valid: true, meeting });
    else res.status(404).json({ valid: false, error: "Room not found" });
});

// Signaling Logic
io.on('connection', (socket) => {
    socket.on('join-room', (roomCode, userName) => {
        socket.join(roomCode);
        socket.userName = userName;
        socket.roomCode = roomCode;
        socket.to(roomCode).emit('user-joined', { userId: socket.id, userName });
    });

    socket.on('offer', payload => io.to(payload.target).emit('offer', { callerId: socket.id, callerName: socket.userName, sdp: payload.sdp }));
    socket.on('answer', payload => io.to(payload.target).emit('answer', { answererId: socket.id, sdp: payload.sdp }));
    socket.on('ice-candidate', payload => io.to(payload.target).emit('ice-candidate', { senderId: socket.id, candidate: payload.candidate }));

    // NEW: Chat Message Relay
    socket.on('chat-message', (data) => {
        socket.to(socket.roomCode).emit('chat-message', {
            senderId: socket.id,
            senderName: socket.userName,
            message: data.message,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        });
    });

    // NEW: File Sharing Relay
    socket.on('file-share', (data) => {
        socket.to(socket.roomCode).emit('file-share', {
            senderId: socket.id,
            senderName: socket.userName,
            fileName: data.fileName,
            fileData: data.fileData,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        });
    });

    socket.on('disconnect', () => {
        if (socket.roomCode) socket.to(socket.roomCode).emit('user-left', { userId: socket.id });
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));