const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 1e6,
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

// ── State ──────────────────────────────────────────────
const users = new Map();        // socketId → { callsign, frequency }
const chatHistory = new Map();  // frequency → [messages]  (last 50)

function getUsersOnFrequency(freq) {
  const list = [];
  users.forEach((u, id) => {
    if (Math.abs(u.frequency - freq) < 0.001) {
      list.push({ id, callsign: u.callsign, frequency: u.frequency });
    }
  });
  return list;
}

function getNearbyUsers(freq, range = 0.05) {
  const list = [];
  users.forEach((u, id) => {
    const diff = Math.abs(u.frequency - freq);
    if (diff <= range) {
      list.push({ id, callsign: u.callsign, frequency: u.frequency, offset: diff });
    }
  });
  return list;
}

function broadcastUserList() {
  const allFreqs = new Set();
  users.forEach(u => allFreqs.add(u.frequency.toFixed(3)));

  const summary = {};
  allFreqs.forEach(f => {
    const freq = parseFloat(f);
    summary[f] = getUsersOnFrequency(freq).map(u => u.callsign);
  });

  io.emit('user-list', summary);
}

function addChatMessage(frequency, message) {
  const key = frequency.toFixed(3);
  if (!chatHistory.has(key)) chatHistory.set(key, []);
  const history = chatHistory.get(key);
  history.push(message);
  if (history.length > 50) history.shift();
}

// ── Socket.IO ──────────────────────────────────────────
io.on('connection', (socket) => {
  console.log(`[+] Connected: ${socket.id}`);

  socket.on('join', ({ callsign, frequency }) => {
    const freq = parseFloat(frequency) || 7.100;
    users.set(socket.id, { callsign: callsign || 'ANON', frequency: freq });
    socket.join(`freq-${freq.toFixed(3)}`);
    console.log(`[JOIN] ${callsign} → ${freq.toFixed(3)} MHz`);

    // Send chat history for this frequency
    const key = freq.toFixed(3);
    const history = chatHistory.get(key) || [];
    socket.emit('chat-history', history);

    broadcastUserList();
  });

  socket.on('tune', ({ frequency }) => {
    const user = users.get(socket.id);
    if (!user) return;

    const oldFreq = user.frequency;
    const newFreq = parseFloat(frequency) || 7.100;

    socket.leave(`freq-${oldFreq.toFixed(3)}`);
    user.frequency = newFreq;
    socket.join(`freq-${newFreq.toFixed(3)}`);

    console.log(`[TUNE] ${user.callsign}: ${oldFreq.toFixed(3)} → ${newFreq.toFixed(3)} MHz`);

    // Send chat history for new frequency
    const key = newFreq.toFixed(3);
    const history = chatHistory.get(key) || [];
    socket.emit('chat-history', history);

    broadcastUserList();
  });

  socket.on('audio-data', (data) => {
    const user = users.get(socket.id);
    if (!user) return;
    if (!data || !data.audio || !data.audio.length) return;

    // Broadcast to users near this frequency
    const nearby = getNearbyUsers(user.frequency);
    let sentTo = 0;
    nearby.forEach(u => {
      if (u.id !== socket.id) {
        const offset = Math.abs(u.frequency - user.frequency);
        io.to(u.id).volatile.emit('audio-data', {
          from: user.callsign,
          fromFreq: user.frequency,
          offset: offset,
          audio: data.audio
        });
        sentTo++;
      }
    });
    
    // Periodically log audio transmission for debugging (1 out of every 20 packets)
    if (Math.random() < 0.05) {
      console.log(`[AUDIO] Relayed voice chunk from ${user.callsign} on ${user.frequency.toFixed(3)} MHz to ${sentTo} listeners`);
    }
  });

  socket.on('ptt-start', () => {
    const user = users.get(socket.id);
    if (!user) return;
    const nearby = getNearbyUsers(user.frequency);
    nearby.forEach(u => {
      if (u.id !== socket.id) {
        io.to(u.id).emit('ptt-indicator', { callsign: user.callsign, active: true });
      }
    });
  });

  socket.on('ptt-end', () => {
    const user = users.get(socket.id);
    if (!user) return;
    const nearby = getNearbyUsers(user.frequency);
    nearby.forEach(u => {
      if (u.id !== socket.id) {
        io.to(u.id).emit('ptt-indicator', { callsign: user.callsign, active: false });
      }
    });
  });

  socket.on('chat-message', ({ text }) => {
    const user = users.get(socket.id);
    if (!user || !text.trim()) return;

    const message = {
      callsign: user.callsign,
      text: text.trim(),
      timestamp: Date.now(),
      frequency: user.frequency
    };

    addChatMessage(user.frequency, message);

    // Broadcast to same frequency
    io.to(`freq-${user.frequency.toFixed(3)}`).emit('chat-message', message);
    console.log(`[CHAT] ${user.callsign}@${user.frequency.toFixed(3)}: ${text.trim()}`);
  });

  socket.on('disconnect', () => {
    const user = users.get(socket.id);
    if (user) {
      console.log(`[-] Disconnected: ${user.callsign}`);
      users.delete(socket.id);
      broadcastUserList();
    }
  });
});

// ── Start ──────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n  ╔══════════════════════════════════════╗`);
  console.log(`  ║       SSB Online - Server Active     ║`);
  console.log(`  ║       http://localhost:${PORT}          ║`);
  console.log(`  ╚══════════════════════════════════════╝\n`);
});
