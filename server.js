const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
require('dotenv').config();
const { GoogleGenAI } = require('@google/genai');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Initialize Gemini
const aiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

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

// --- AI Validation ---

async function validateAnswersWithAI(letter, answersToValidate) {
  if (answersToValidate.length === 0) return {};

  const prompt = `
You are an expert Arabic linguist and judge for the game "انسان حيوان جماد" (Name, Animal, Plant, Object, Place).
Your task is to validate a list of answers submitted by players. Each answer must:
1. Start with the Arabic letter "${letter}" (pay attention to variations like أ, إ, آ matching ا).
2. Actually exist and be a valid Arabic word for the given category.

Categories:
- names (انسان): male or female human name
- animals (حيوان): animal, bird, insect, fish
- plants (نبات): plant, tree, flower, fruit, vegetable
- objects (جماد): inanimate object, non-living thing
- places (بلاد): country, city, geographical region

Here are the answers to validate:
${JSON.stringify(answersToValidate, null, 2)}

Return a JSON object where the keys are the original "word" provided, and the value is a boolean (true if valid, false if invalid). Be slightly generous with rare but real words, but strictly reject gibberish, wrong categories, or words starting with the wrong letter.
`;

  try {
    const response = await aiClient.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: {
        responseMimeType: "application/json",
      }
    });
    
    const resultText = response.text();
    return JSON.parse(resultText);
  } catch (err) {
    if (err.status === 503) {
      console.warn("⚠️ AI Service Unavailable (503). Using local dictionary fallback...");
    } else {
      console.error("⚠️ AI Validation Error:", err.message);
    }
    return null; // Signals to use fallback
  }
}

function validateAnswerFallback(answer, letter, category) {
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

  // --- Voting System ---
  socket.on('dispute-answer', ({ word, category }) => {
    const room = rooms[socket.roomId];
    if (!room || room.status !== 'waiting') return; // Only dispute during results phase

    // Initialize voting session
    room.votingSession = {
      word,
      category,
      disputedBy: socket.id,
      disputedByName: room.players.find(p => p.id === socket.id)?.name,
      votes: { yes: 0, no: 0 },
      voters: new Set(),
      targetVotes: room.players.length - 1 // Everyone except the disputer
    };

    // If I'm the only player, auto-approve
    if (room.votingSession.targetVotes <= 0) {
      resolveDispute(socket.roomId, true);
      return;
    }

    // Broadcast to others to vote
    io.to(socket.roomId).emit('start-voting', {
      word,
      category,
      disputedByName: room.votingSession.disputedByName,
      disputerId: socket.id
    });
  });

  socket.on('submit-vote', ({ yes }) => {
    const room = rooms[socket.roomId];
    if (!room || !room.votingSession) return;
    if (room.votingSession.voters.has(socket.id)) return; // Already voted

    room.votingSession.voters.add(socket.id);
    if (yes) room.votingSession.votes.yes++;
    else room.votingSession.votes.no++;

    // Check if voting is complete
    if (room.votingSession.voters.size >= room.votingSession.targetVotes) {
      const approved = room.votingSession.votes.yes > room.votingSession.votes.no;
      resolveDispute(socket.roomId, approved);
    }
  });
});

function resolveDispute(roomId, approved) {
  const room = rooms[roomId];
  const { word, category, disputedBy } = room.votingSession;
  
  if (approved) {
    // Recalculate everything with this word forced to true for this player
    // For simplicity, we just hack the last results and re-emit
    const cats = ['names', 'animals', 'plants', 'objects', 'places'];
    
    // Set to valid
    if (room.lastResults && room.lastResults[disputedBy] && room.lastResults[disputedBy].answers[category]) {
      room.lastResults[disputedBy].answers[category].valid = true;
      room.lastResults[disputedBy].answers[category].reason = 'approved_by_vote';
    }

    recalcScoresFromResults(room);

    // Emit updated results
    io.to(roomId).emit('round-results', {
      results: room.lastResults,
      letter: room.currentLetter,
      round: room.round,
      leaderboard: getLeaderboard(room)
    });
    
    io.to(roomId).emit('vote-result', { approved: true, word });
  } else {
    io.to(roomId).emit('vote-result', { approved: false, word });
  }

  room.votingSession = null;
}

function recalcScoresFromResults(room) {
  const cats = ['names', 'animals', 'plants', 'objects', 'places'];
  
  // First, subtract old round scores from total scores
  room.players.forEach(player => {
    if (room.lastResults[player.id]) {
       player.score -= room.lastResults[player.id].roundScore;
       room.lastResults[player.id].roundScore = 0;
    }
  });

  cats.forEach(cat => {
    const validAnswers = {};

    // Group valid answers by normalized form
    room.players.forEach(player => {
      const entry = room.lastResults[player.id].answers[cat];
      if (entry && entry.valid) {
        const normalized = normalizeArabic(stripAl(entry.answer));
        if (!validAnswers[normalized]) validAnswers[normalized] = [];
        validAnswers[normalized].push(player.id);
      } else if (entry) {
        entry.score = 0;
        entry.shared = false;
      }
    });

    // Assign points
    Object.entries(validAnswers).forEach(([, playerIds]) => {
      const score = playerIds.length > 1 ? 5 : 10;
      playerIds.forEach(pid => {
        room.lastResults[pid].answers[cat].score = score;
        room.lastResults[pid].answers[cat].shared = playerIds.length > 1;
        room.lastResults[pid].roundScore += score;
      });
    });
  });

  // Re-add round scores to total
  room.players.forEach(player => {
    if (room.lastResults[player.id]) {
      player.score += room.lastResults[player.id].roundScore;
      room.lastResults[player.id].totalScore = player.score;
    }
  });
}

function getLeaderboard(room) {
  return room.players
    .map(p => ({ name: p.name, score: p.score }))
    .sort((a, b) => b.score - a.score);
}

// --- Scoring ---

async function calculateResults(roomId) {
  const room = rooms[roomId];
  if (!room) return;

  room.status = 'calculating';
  io.to(roomId).emit('calculating-results'); // Tell UI to show spinner

  const cats = ['names', 'animals', 'plants', 'objects', 'places'];
  const results = {};
  const uniqueAnswersToValidate = [];

  // Initialize results and gather unique non-empty answers to validate
  room.players.forEach(player => {
    const playerAnswers = room.answers[player.id] || {};
    results[player.id] = {
      name: player.name,
      answers: {},
      roundScore: 0,
    };

    cats.forEach(cat => {
      const answer = (playerAnswers[cat] || '').trim();
      results[player.id].answers[cat] = {
        answer: answer,
        valid: false,
        reason: null,
        score: 0,
        shared: false
      };

      if (answer !== '') {
        // Only ask AI if first letter matches (saves AI calls and prevents obvious junk)
        const stripped = stripAl(removeTashkeel(answer));
        const firstChar = getBaseLetter(stripped.charAt(0));
        const baseLetter = getBaseLetter(room.currentLetter);

        if (firstChar === baseLetter) {
          // Check if we already have this exact word queued
          if (!uniqueAnswersToValidate.some(u => u.word === answer && u.category === cat)) {
            uniqueAnswersToValidate.push({ word: answer, category: cat });
          }
        } else {
          results[player.id].answers[cat].reason = 'wrong_letter';
        }
      } else {
         results[player.id].answers[cat].reason = 'empty';
      }
    });
  });

  // 1. Try AI Validation
  let aiResults = null;
  if (uniqueAnswersToValidate.length > 0) {
    console.log(`Sending ${uniqueAnswersToValidate.length} words to Gemini for validation...`);
    aiResults = await validateAnswersWithAI(room.currentLetter, uniqueAnswersToValidate);
  } else {
    aiResults = {}; // Nothing to validate
  }

  // 2. Apply Validation Results
  room.players.forEach(player => {
    cats.forEach(cat => {
      const entry = results[player.id].answers[cat];
      if (entry.answer && !entry.reason) { // Meaning it wasn't empty or wrong letter
        
        // If AI succeeded, use its verdict
        if (aiResults) {
          entry.valid = aiResults[entry.answer] === true;
          if (!entry.valid) entry.reason = 'rejected_by_ai';
        } else {
          // Fallback to local JSON dictionary
          const fallback = validateAnswerFallback(entry.answer, room.currentLetter, cat);
          entry.valid = fallback.valid;
          if (!entry.valid) entry.reason = 'rejected_by_fallback';
        }
      }
    });
  });

  // Store for dispute logic
  room.lastResults = results;

  // Calculate scores (handles shared vs unique points)
  recalcScoresFromResults(room);

  io.to(roomId).emit('round-results', {
    results: room.lastResults,
    letter: room.currentLetter,
    round: room.round,
    leaderboard: getLeaderboard(room)
  });

  room.status = 'waiting';
  console.log(`Results calculated for room ${roomId}, round ${room.round}`);
}

// --- Start Server ---

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🎮 Server running on http://localhost:${PORT}`);
});
