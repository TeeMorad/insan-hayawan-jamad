// ===== SOCKET.IO CLIENT =====
const socket = io();

// ===== STATE =====
let state = {
  playerName: '',
  roomId: '',
  isHost: false,
  currentLetter: '',
  round: 0,
  countdownInterval: null,
};

// ===== DOM ELEMENTS =====
const screens = {
  lobby: document.getElementById('screen-lobby'),
  waiting: document.getElementById('screen-waiting'),
  play: document.getElementById('screen-play'),
  results: document.getElementById('screen-results'),
};

const els = {
  // Lobby
  playerName: document.getElementById('player-name'),
  btnCreate: document.getElementById('btn-create'),
  roomCodeInput: document.getElementById('room-code-input'),
  btnJoin: document.getElementById('btn-join'),
  lobbyError: document.getElementById('lobby-error'),

  // Waiting
  roomCode: document.getElementById('room-code'),
  btnCopyLink: document.getElementById('btn-copy-link'),
  playersList: document.getElementById('players-list'),
  playerCount: document.getElementById('player-count'),
  btnStart: document.getElementById('btn-start'),
  waitingHint: document.getElementById('waiting-hint'),

  // Play
  roundNumber: document.getElementById('round-number'),
  letterChar: document.getElementById('letter-char'),
  letterDisplay: document.getElementById('letter-display'),
  countdownBar: document.getElementById('countdown-bar'),
  countdownText: document.getElementById('countdown-text'),
  countdownFill: document.getElementById('countdown-fill'),
  btnStop: document.getElementById('btn-stop'),
  inputNames: document.getElementById('input-names'),
  inputAnimals: document.getElementById('input-animals'),
  inputPlants: document.getElementById('input-plants'),
  inputObjects: document.getElementById('input-objects'),
  inputPlaces: document.getElementById('input-places'),

  // Results
  aiLoading: document.getElementById('ai-loading'),
  resultsLetter: document.getElementById('results-letter'),
  resultsTable: document.getElementById('results-table'),
  leaderboard: document.getElementById('leaderboard'),
  btnNextRound: document.getElementById('btn-next-round'),

  // Voting Modal
  votingModal: document.getElementById('voting-modal'),
  votePlayerName: document.getElementById('vote-player-name'),
  voteCategory: document.getElementById('vote-category'),
  voteWordValue: document.getElementById('vote-word-value'),
  btnVoteYes: document.getElementById('btn-vote-yes'),
  btnVoteNo: document.getElementById('btn-vote-no'),
  voteWaiting: document.getElementById('vote-waiting'),

  // Toast
  toastContainer: document.getElementById('toast-container'),
};

// ===== UTILITY =====

function showScreen(name) {
  Object.values(screens).forEach(s => s.classList.remove('active'));
  screens[name].classList.add('active');
}

function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

function getBaseLetter(char) {
  const alefVariants = ['أ', 'إ', 'آ', 'ا', 'ٱ'];
  if (alefVariants.includes(char)) return 'ا';
  return char;
}

function stripAl(text) {
  if (text.startsWith('ال') && text.length > 2) {
    return text.substring(2);
  }
  return text;
}

function removeTashkeel(text) {
  return text.replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g, '');
}

// ===== PARTICLES =====

function createParticles() {
  const container = document.getElementById('particles');
  const count = 25;
  for (let i = 0; i < count; i++) {
    const particle = document.createElement('div');
    particle.className = 'particle';
    const size = Math.random() * 4 + 1;
    particle.style.width = size + 'px';
    particle.style.height = size + 'px';
    particle.style.left = Math.random() * 100 + '%';
    particle.style.animationDuration = (Math.random() * 15 + 10) + 's';
    particle.style.animationDelay = (Math.random() * 10) + 's';
    container.appendChild(particle);
  }
}
createParticles();

// ===== AUTO-JOIN FROM URL =====

function checkUrlRoom() {
  const params = new URLSearchParams(window.location.search);
  const roomId = params.get('room');
  if (roomId) {
    els.roomCodeInput.value = roomId.toUpperCase();
  }
}
checkUrlRoom();

// ===== REAL-TIME INPUT VALIDATION =====

const categoryInputs = [
  { el: els.inputNames, hint: document.getElementById('hint-names') },
  { el: els.inputAnimals, hint: document.getElementById('hint-animals') },
  { el: els.inputPlants, hint: document.getElementById('hint-plants') },
  { el: els.inputObjects, hint: document.getElementById('hint-objects') },
  { el: els.inputPlaces, hint: document.getElementById('hint-places') },
];

categoryInputs.forEach(({ el, hint }) => {
  el.addEventListener('input', () => {
    const value = removeTashkeel(el.value.trim());
    if (!value) {
      el.classList.remove('input-valid', 'input-invalid');
      hint.textContent = '';
      hint.className = 'letter-hint';
      return;
    }

    const stripped = stripAl(value);
    const firstChar = getBaseLetter(stripped.charAt(0));
    const expected = getBaseLetter(state.currentLetter);

    if (firstChar === expected) {
      el.classList.add('input-valid');
      el.classList.remove('input-invalid');
      hint.textContent = '✓';
      hint.className = 'letter-hint valid';
    } else {
      el.classList.add('input-invalid');
      el.classList.remove('input-valid');
      hint.textContent = '✗';
      hint.className = 'letter-hint invalid';
    }
  });
});

// ===== LOBBY ACTIONS =====

els.btnCreate.addEventListener('click', () => {
  const name = els.playerName.value.trim();
  if (!name) {
    els.lobbyError.textContent = 'الرجاء إدخال اسمك';
    return;
  }
  els.lobbyError.textContent = '';
  state.playerName = name;
  socket.emit('create-room', name);
});

els.btnJoin.addEventListener('click', () => {
  const name = els.playerName.value.trim();
  const roomId = els.roomCodeInput.value.trim().toUpperCase();
  if (!name) {
    els.lobbyError.textContent = 'الرجاء إدخال اسمك';
    return;
  }
  if (!roomId || roomId.length < 4) {
    els.lobbyError.textContent = 'الرجاء إدخال كود الغرفة';
    return;
  }
  els.lobbyError.textContent = '';
  state.playerName = name;
  state.roomId = roomId;
  socket.emit('join-room', { roomId, playerName: name });
});

// Allow Enter key to submit
els.playerName.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    if (els.roomCodeInput.value.trim()) {
      els.btnJoin.click();
    } else {
      els.btnCreate.click();
    }
  }
});

els.roomCodeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') els.btnJoin.click();
});

// ===== WAITING ROOM ACTIONS =====

els.btnCopyLink.addEventListener('click', () => {
  const link = `${window.location.origin}${window.location.pathname}?room=${state.roomId}`;
  navigator.clipboard.writeText(link).then(() => {
    showToast('تم نسخ الرابط!', 'success');
  }).catch(() => {
    // Fallback
    prompt('انسخ هذا الرابط:', link);
  });
});

els.btnStart.addEventListener('click', () => {
  socket.emit('start-game');
});

// ===== PLAY ACTIONS =====

els.btnStop.addEventListener('click', () => {
  const answers = getAnswers();
  socket.emit('submit-answers', answers);
  socket.emit('stop-round');
  els.btnStop.disabled = true;
  els.btnStop.textContent = '⏳ تم الإيقاف...';
});

function getAnswers() {
  return {
    names: els.inputNames.value.trim(),
    animals: els.inputAnimals.value.trim(),
    plants: els.inputPlants.value.trim(),
    objects: els.inputObjects.value.trim(),
    places: els.inputPlaces.value.trim(),
  };
}

function clearInputs() {
  categoryInputs.forEach(({ el, hint }) => {
    el.value = '';
    el.classList.remove('input-valid', 'input-invalid');
    hint.textContent = '';
    hint.className = 'letter-hint';
  });
}

// ===== RESULTS ACTIONS =====

els.btnNextRound.addEventListener('click', () => {
  socket.emit('start-game');
});

// ===== VOTING ACTIONS =====
els.btnVoteYes.addEventListener('click', () => {
  socket.emit('submit-vote', { yes: true });
  hideVotingButtons();
});

els.btnVoteNo.addEventListener('click', () => {
  socket.emit('submit-vote', { yes: false });
  hideVotingButtons();
});

function hideVotingButtons() {
  els.btnVoteYes.style.display = 'none';
  els.btnVoteNo.style.display = 'none';
  els.voteWaiting.style.display = 'block';
}

function showVotingModal(playerName, category, word, isMe) {
  els.votePlayerName.textContent = playerName;
  els.voteCategory.textContent = categoryLabels[category];
  els.voteWordValue.textContent = word;
  
  if (isMe) {
    hideVotingButtons();
    els.voteWaiting.style.display = 'block';
    els.voteWaiting.textContent = '⏳ في انتظار تصويت باقي اللاعبين...';
  } else {
    els.btnVoteYes.style.display = 'block';
    els.btnVoteNo.style.display = 'block';
    els.voteWaiting.style.display = 'none';
  }
  
  els.votingModal.style.display = 'flex';
}

function hideVotingModal() {
  els.votingModal.style.display = 'none';
}

// ===== SOCKET EVENTS =====

// Room created
socket.on('room-created', ({ roomId, players }) => {
  state.roomId = roomId;
  state.isHost = true;
  els.roomCode.textContent = roomId;
  updatePlayersList(players);
  els.btnStart.style.display = 'inline-flex';
  els.waitingHint.textContent = 'في انتظار اللاعبين للانضمام...';
  showScreen('waiting');
  showToast('تم إنشاء الغرفة!', 'success');
});

// Player joined
socket.on('player-joined', ({ players }) => {
  if (!state.roomId) {
    // We just joined
    state.roomId = els.roomCodeInput.value.trim().toUpperCase();
    els.roomCode.textContent = state.roomId;
    showScreen('waiting');
    showToast('تم الانضمام!', 'success');
  }
  updatePlayersList(players);
});

// Host changed
socket.on('host-changed', ({ hostId }) => {
  if (hostId === socket.id) {
    state.isHost = true;
    els.btnStart.style.display = 'inline-flex';
    els.waitingHint.textContent = 'أنت المضيف الآن! ابدأ اللعبة عندما تكون جاهزاً.';
    showToast('أنت المضيف الآن!', 'info');
  }
});

// Player left
socket.on('player-left', ({ players, leftPlayer }) => {
  updatePlayersList(players);
  if (leftPlayer) {
    showToast(`${leftPlayer} غادر الغرفة`, 'error');
  }
});

// Game started
socket.on('game-started', ({ letter, round }) => {
  state.currentLetter = letter;
  state.round = round;
  clearInputs();

  els.roundNumber.textContent = round;
  els.letterChar.textContent = letter;
  els.letterDisplay.style.animation = 'none';
  // Force reflow
  void els.letterDisplay.offsetWidth;
  els.letterDisplay.style.animation = 'letterReveal 0.8s cubic-bezier(0.34, 1.56, 0.64, 1)';

  els.countdownBar.style.display = 'none';
  els.btnStop.disabled = false;
  els.btnStop.innerHTML = '<span class="btn-icon">⛔</span> إيقاف!';

  // Set placeholders with letter hint
  els.inputNames.placeholder = `اسم يبدأ بحرف ${letter}...`;
  els.inputAnimals.placeholder = `حيوان يبدأ بحرف ${letter}...`;
  els.inputPlants.placeholder = `نبات يبدأ بحرف ${letter}...`;
  els.inputObjects.placeholder = `جماد يبدأ بحرف ${letter}...`;
  els.inputPlaces.placeholder = `بلد/مدينة يبدأ بحرف ${letter}...`;

  showScreen('play');
});

// Round stopping (countdown)
socket.on('round-stopping', ({ stoppedBy, countdown }) => {
  // Submit answers if not already
  const answers = getAnswers();
  socket.emit('submit-answers', answers);

  els.btnStop.disabled = true;
  els.btnStop.innerHTML = '⏳ تم الإيقاف...';
  els.countdownBar.style.display = 'block';

  let remaining = countdown;
  els.countdownText.textContent = `${stoppedBy} أوقف اللعبة! متبقي ${remaining} ثوانٍ`;
  els.countdownFill.style.width = '100%';

  // Clear any existing interval
  if (state.countdownInterval) clearInterval(state.countdownInterval);

  state.countdownInterval = setInterval(() => {
    remaining--;
    if (remaining <= 0) {
      clearInterval(state.countdownInterval);
      els.countdownText.textContent = 'انتهى الوقت!';
      els.countdownFill.style.width = '0%';
      // Submit latest answers
      socket.emit('submit-answers', getAnswers());
      return;
    }
    els.countdownText.textContent = `${stoppedBy} أوقف اللعبة! متبقي ${remaining} ثوانٍ`;
    els.countdownFill.style.width = ((remaining / countdown) * 100) + '%';
  }, 1000);
});

// AI Calculating Results
socket.on('calculating-results', () => {
  if (state.countdownInterval) clearInterval(state.countdownInterval);
  els.countdownBar.style.display = 'none';
  els.aiLoading.style.display = 'flex';
});

// Round results
socket.on('round-results', ({ results, letter, round, leaderboard }) => {
  if (state.countdownInterval) {
    clearInterval(state.countdownInterval);
    state.countdownInterval = null;
  }
  
  els.aiLoading.style.display = 'none';

  els.resultsLetter.textContent = letter;
  buildResultsTable(results, letter);
  buildLeaderboard(leaderboard);

  // Show next round button only for host
  if (state.isHost) {
    els.btnNextRound.style.display = 'inline-flex';
  } else {
    els.btnNextRound.style.display = 'none';
  }

  showScreen('results');
});

// Voting Events
socket.on('start-voting', ({ word, category, disputedByName, disputerId }) => {
  const isMe = disputerId === socket.id;
  showVotingModal(disputedByName, category, word, isMe);
});

socket.on('vote-result', ({ approved, word }) => {
  hideVotingModal();
  if (approved) {
    showToast(`✅ تم قبول كلمة "${word}" بالتصويت!`, 'success');
  } else {
    showToast(`❌ تم رفض كلمة "${word}" بالتصويت`, 'error');
  }
});

// Error
socket.on('error-msg', (msg) => {
  // Show error in lobby if on lobby screen, otherwise toast
  if (screens.lobby.classList.contains('active')) {
    els.lobbyError.textContent = msg;
  } else {
    showToast(msg, 'error');
  }
});

// ===== UI BUILDERS =====

function updatePlayersList(players) {
  els.playerCount.textContent = players.length;
  els.playersList.innerHTML = '';

  players.forEach((player, index) => {
    const li = document.createElement('li');

    const avatar = document.createElement('span');
    avatar.className = 'player-avatar';
    avatar.textContent = player.name.charAt(0);
    li.appendChild(avatar);

    const name = document.createElement('span');
    name.textContent = player.name;
    li.appendChild(name);

    if (index === 0) {
      const tag = document.createElement('span');
      tag.className = 'host-tag';
      tag.textContent = 'المضيف';
      li.appendChild(tag);
    }

    // Show if player is "me"
    if (player.name === state.playerName) {
      name.style.color = 'var(--gold)';
    }

    els.playersList.appendChild(li);
  });
}

const categoryLabels = {
  names: '👤 انسان',
  animals: '🐾 حيوان',
  plants: '🌿 نبات',
  objects: '🏺 جماد',
  places: '🌍 بلاد',
};

function buildResultsTable(results, letter) {
  const thead = els.resultsTable.querySelector('thead');
  const tbody = els.resultsTable.querySelector('tbody');
  thead.innerHTML = '';
  tbody.innerHTML = '';

  const playerIds = Object.keys(results);

  // Header row
  const headerRow = document.createElement('tr');
  const thCategory = document.createElement('th');
  thCategory.textContent = 'الفئة';
  headerRow.appendChild(thCategory);

  playerIds.forEach(pid => {
    const th = document.createElement('th');
    th.textContent = results[pid].name;
    headerRow.appendChild(th);
  });
  thead.appendChild(headerRow);

  // Category rows
  const cats = ['names', 'animals', 'plants', 'objects', 'places'];
  cats.forEach(cat => {
    const row = document.createElement('tr');

    const tdCat = document.createElement('td');
    tdCat.className = 'category-col';
    tdCat.textContent = categoryLabels[cat];
    row.appendChild(tdCat);

    playerIds.forEach(pid => {
      const td = document.createElement('td');
      const entry = results[pid].answers[cat];
      const cell = document.createElement('div');
      cell.className = 'result-cell';

      const answerSpan = document.createElement('span');
      answerSpan.className = 'result-answer';

      const scoreSpan = document.createElement('span');
      scoreSpan.className = 'result-score';

      if (!entry.answer) {
        answerSpan.textContent = '—';
        cell.classList.add('result-empty');
        scoreSpan.textContent = '0';
      } else if (!entry.valid) {
        answerSpan.textContent = `❌ ${entry.answer}`;
        cell.classList.add('result-invalid');
        scoreSpan.textContent = '0';
        
        // Add dispute button for invalid answers (if it's my answer)
        if (results[pid].name === state.playerName && entry.reason !== 'wrong_letter') {
           const btnDispute = document.createElement('button');
           btnDispute.className = 'btn-dispute';
           btnDispute.textContent = '⚠️ اعتراض';
           btnDispute.title = 'طلب تصويت من اللاعبين لقبول الكلمة';
           btnDispute.onclick = () => {
             socket.emit('dispute-answer', { word: entry.answer, category: cat });
             btnDispute.disabled = true;
             btnDispute.textContent = '⏳ جاري التصويت...';
           };
           cell.appendChild(btnDispute);
        }

      } else if (entry.shared) {
        // ... (rest of valid cases handled below)
        answerSpan.textContent = `🔄 ${entry.answer}`;
        cell.classList.add('result-shared');
        scoreSpan.textContent = `+${entry.score}`;
      } else {
        answerSpan.textContent = `✅ ${entry.answer}`;
        cell.classList.add('result-valid');
        scoreSpan.textContent = `+${entry.score}`;
      }

      // Prepend answer and score to cell (since btnDispute might be appended last)
      cell.insertBefore(scoreSpan, cell.firstChild);
      cell.insertBefore(answerSpan, cell.firstChild);
      
      td.appendChild(cell);
      row.appendChild(td);
    });

    tbody.appendChild(row);
  });

  // Score rows
  const roundRow = document.createElement('tr');
  roundRow.className = 'score-row';
  const roundLabel = document.createElement('td');
  roundLabel.className = 'category-col';
  roundLabel.textContent = '📊 نقاط الجولة';
  roundRow.appendChild(roundLabel);

  playerIds.forEach(pid => {
    const td = document.createElement('td');
    td.textContent = results[pid].roundScore;
    roundRow.appendChild(td);
  });
  tbody.appendChild(roundRow);

  const totalRow = document.createElement('tr');
  totalRow.className = 'score-row';
  const totalLabel = document.createElement('td');
  totalLabel.className = 'category-col';
  totalLabel.textContent = '🏆 المجموع الكلي';
  totalRow.appendChild(totalLabel);

  playerIds.forEach(pid => {
    const td = document.createElement('td');
    td.textContent = results[pid].totalScore;
    totalRow.appendChild(td);
  });
  tbody.appendChild(totalRow);
}

function buildLeaderboard(leaderboard) {
  els.leaderboard.innerHTML = '';
  leaderboard.forEach(player => {
    const li = document.createElement('li');

    const name = document.createElement('span');
    name.className = 'player-name';
    name.textContent = player.name;

    const score = document.createElement('span');
    score.className = 'player-score';
    score.textContent = player.score;

    li.appendChild(name);
    li.appendChild(score);

    // Highlight current player
    if (player.name === state.playerName) {
      li.style.borderRight = '3px solid var(--gold)';
      name.style.color = 'var(--gold)';
    }

    els.leaderboard.appendChild(li);
  });
}
