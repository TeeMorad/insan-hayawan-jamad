const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));

// Load word lists
const wordLists = {};
const dataDir = path.join(__dirname, 'data');
const categories = ['names', 'animals', 'plants', 'objects', 'places'];
categories.forEach(cat => {
  const filePath = path.join(dataDir, `${cat}.json`);
  wordLists[cat] = JSON.parse(fs.readFileSync(filePath, 'utf8'));
});

// Game rooms (in-memory)
const rooms = {};

// Arabic letters available for the game
const ARABIC_LETTERS = [
  'ا', 'ب', 'ت', 'ث', 'ج', 'ح', 'خ', 'د',
  'ر', 'ز', 'س', 'ش', 'ص', 'ط', 'ع', 'غ',
  'ف', 'ق', 'ك', 'ل', 'م', 'ن', 'ه', 'و', 'ي'
];

// --- Utility Functions ---

function generateRoomId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = '';
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

function removeTashkeel(text) {
  return text.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g, '');
}

function normalizeArabic(text) {
  if (!text) return '';
  let normalized = removeTashkeel(text.trim());
  // Normalize alef variants
  normalized = normalized.replace(/[أإآٱ]/g, 'ا');
  // Normalize taa marbuta to haa
  normalized = normalized.replace(/ة/g, 'ه');
  // Normalize alef maqsura to yaa
  normalized = normalized.replace(/ى/g, 'ي');
  return normalized;
}

function stripAl(text) {
  // Strip definite article "ال" from beginning
  if (text.startsWith('ال') && text.length > 2) {
    return text.substring(2);
  }
  return text;
}

function getBaseLetter(char) {
  const alefVariants = ['أ', 'إ', 'آ', 'ا', 'ٱ'];
  if (alefVariants.includes(char)) return 'ا';
  return char;
}

function validateAnswer(answer, letter, category) {
  if (!answer || answer.trim() === '') {
    return { valid: false, reason: 'empty' };
  }

  const trimmed = answer.trim();
  const stripped = stripAl(removeTashkeel(trimmed));
  const firstChar = getBaseLetter(stripped.charAt(0));
  const baseLetter = getBaseLetter(letter);

  // Check first letter matches
  if (firstChar !== baseLetter) {
    return { valid: false, reason: 'wrong_letter' };
  }

  // Look up in word list
  const list = wordLists[category];
  if (!list) return { valid: false, reason: 'not_found' };

  // Build a set of normalized words for this letter from all keys
  const normalizedWordSet = new Set();
  Object.entries(list).forEach(([key, words]) => {
    words.forEach(word => {
      normalizedWordSet.add(normalizeArabic(stripAl(word)));
    });
  });

  const normalizedAnswer = normalizeArabic(stripped);
  if (normalizedWordSet.has(normalizedAnswer)) {
    return { valid: true };
  }

  return { valid: false, reason: 'not_found' };
}

// --- Socket.io Events ---

io.on('connection', (socket) => {
  console.log('User connected:', socket.id);

  // Create a new room
  socket.on('create-room', (playerName) => {
    const roomId = generateRoomId();
    rooms[roomId] = {
      id: roomId,
      host: socket.id,
      players: [{ id: socket.id, name: playerName, score: 0 }],
      currentLetter: null,
      usedLetters: [],
      round: 0,
      answers: {},
      status: 'waiting',
      stopTimer: null,
      stoppedBy: null,
    };
    socket.join(roomId);
    socket.roomId = roomId;
    socket.playerName = playerName;
    socket.emit('room-created', { roomId, players: rooms[roomId].players });
    console.log(`Room ${roomId} created by ${playerName}`);
  });

  // Join an existing room
  socket.on('join-room', ({ roomId, playerName }) => {
    const room = rooms[roomId];
    if (!room) {
      socket.emit('error-msg', 'الغرفة غير موجودة');
      return;
    }
    if (room.status !== 'waiting') {
      socket.emit('error-msg', 'اللعبة بدأت بالفعل');
      return;
    }
    if (room.players.length >= 8) {
      socket.emit('error-msg', 'الغرفة ممتلئة');
      return;
    }

    room.players.push({ id: socket.id, name: playerName, score: 0 });
    socket.join(roomId);
    socket.roomId = roomId;
    socket.playerName = playerName;
    io.to(roomId).emit('player-joined', { players: room.players });
    console.log(`${playerName} joined room ${roomId}`);
  });

  // Start a new round
  socket.on('start-game', () => {
    const room = rooms[socket.roomId];
    if (!room || room.host !== socket.id) return;
    if (room.players.length < 2) {
      socket.emit('error-msg', 'تحتاج على الأقل لاعبين اثنين لبدء اللعبة');
      return;
    }

    // Pick a random unused letter
    let availableLetters = ARABIC_LETTERS.filter(l => !room.usedLetters.includes(l));
    if (availableLetters.length === 0) {
      room.usedLetters = [];
      availableLetters = [...ARABIC_LETTERS];
    }
    const letter = availableLetters[Math.floor(Math.random() * availableLetters.length)];

    room.currentLetter = letter;
    room.usedLetters.push(letter);
    room.round++;
    room.status = 'playing';
    room.answers = {};
    room.stoppedBy = null;

    io.to(socket.roomId).emit('game-started', { letter, round: room.round });
    console.log(`Round ${room.round} started in room ${socket.roomId} with letter: ${letter}`);
  });

  // Player presses "Stop!"
  socket.on('stop-round', () => {
    const room = rooms[socket.roomId];
    if (!room || room.status !== 'playing') return;

    room.status = 'stopped';
    room.stoppedBy = socket.id;
    const stopperName = room.players.find(p => p.id === socket.id)?.name;

    io.to(socket.roomId).emit('round-stopping', {
      stoppedBy: stopperName,
      countdown: 10
    });

    // Auto-end after 10 seconds
    room.stopTimer = setTimeout(() => {
      calculateResults(socket.roomId);
    }, 10000);

    console.log(`${stopperName} stopped round in room ${socket.roomId}`);
  });

  // Player submits their answers
  socket.on('submit-answers', (answers) => {
    const room = rooms[socket.roomId];
    if (!room) return;

    room.answers[socket.id] = answers;

    // If all players submitted and round is stopped, calculate immediately
    const allSubmitted = room.players.every(p => room.answers[p.id]);
    if (allSubmitted && room.status === 'stopped') {
      clearTimeout(room.stopTimer);
      calculateResults(socket.roomId);
    }
  });

  // Player disconnects
  socket.on('disconnect', () => {
    const roomId = socket.roomId;
    if (!roomId || !rooms[roomId]) return;

    const room = rooms[roomId];
    room.players = room.players.filter(p => p.id !== socket.id);
    delete room.answers[socket.id];

    if (room.players.length === 0) {
      clearTimeout(room.stopTimer);
      delete rooms[roomId];
      console.log(`Room ${roomId} deleted (empty)`);
    } else {
      // Transfer host if needed
      if (room.host === socket.id) {
        room.host = room.players[0].id;
        io.to(roomId).emit('host-changed', { hostId: room.host });
      }
      io.to(roomId).emit('player-left', {
        players: room.players,
        leftPlayer: socket.playerName
      });
      console.log(`${socket.playerName} left room ${roomId}`);
    }
  });
});

// --- Scoring ---

function calculateResults(roomId) {
  const room = rooms[roomId];
  if (!room) return;

  room.status = 'results';
  const cats = ['names', 'animals', 'plants', 'objects', 'places'];
  const results = {};

  // Validate each player's answers
  room.players.forEach(player => {
    const playerAnswers = room.answers[player.id] || {};
    results[player.id] = {
      name: player.name,
      answers: {},
      roundScore: 0,
    };

    cats.forEach(cat => {
      const answer = (playerAnswers[cat] || '').trim();
      const validation = validateAnswer(answer, room.currentLetter, cat);
      results[player.id].answers[cat] = {
        answer: answer,
        valid: validation.valid,
        reason: validation.reason || null,
        score: 0,
      };
    });
  });

  // Calculate scores — check for shared answers
  cats.forEach(cat => {
    const validAnswers = {};

    // Group valid answers by normalized form
    room.players.forEach(player => {
      const entry = results[player.id].answers[cat];
      if (entry.valid) {
        const normalized = normalizeArabic(stripAl(entry.answer));
        if (!validAnswers[normalized]) validAnswers[normalized] = [];
        validAnswers[normalized].push(player.id);
      }
    });

    // Assign 10 for unique, 5 for shared
    Object.entries(validAnswers).forEach(([, playerIds]) => {
      const score = playerIds.length > 1 ? 5 : 10;
      playerIds.forEach(pid => {
        results[pid].answers[cat].score = score;
        results[pid].answers[cat].shared = playerIds.length > 1;
        results[pid].roundScore += score;
      });
    });
  });

  // Update total scores
  room.players.forEach(player => {
    player.score += results[player.id].roundScore;
    results[player.id].totalScore = player.score;
  });

  // Sort players by total score for leaderboard
  const leaderboard = room.players
    .map(p => ({ name: p.name, score: p.score }))
    .sort((a, b) => b.score - a.score);

  io.to(roomId).emit('round-results', {
    results,
    letter: room.currentLetter,
    round: room.round,
    leaderboard
  });

  room.status = 'waiting';
  console.log(`Results calculated for room ${roomId}, round ${room.round}`);
}

// --- Start Server ---

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🎮 Server running on http://localhost:${PORT}`);
});
