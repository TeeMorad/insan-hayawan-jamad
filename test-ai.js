const { io } = require("socket.io-client");

const socket1 = io("http://localhost:3000");
const socket2 = io("http://localhost:3000");

let roomId = null;

// Player 1
socket1.on("connect", () => {
  socket1.emit("create-room", "Player1");
});

socket1.on("room-created", (data) => {
  roomId = data.roomId;
  // Player 2 joins
  socket2.emit("join-room", { roomId, playerName: "Player2" });
});

socket1.on("player-joined", (data) => {
    // Only start if player 2 is in
    if (data && data.players && data.players.length === 2) {
      socket1.emit("start-game");
    }
});

socket1.on("game-started", ({ letter, round }) => {
  console.log(`\nGame Started! Round: ${round}, Letter: ${letter}`);
  
  // Submit answers (Valid but maybe rare)
  socket1.emit("submit-answers", {
    names: letter + "حمد", // Might be weird but let's see what Gemini does
    animals: letter + "طريق",
    plants: letter + "طيخ",
    objects: letter + "اب",
    places: letter + "غداد",
  });
  
  // Submitting intentional gibberish for Player 2
  socket2.emit("submit-answers", {
    names: letter + "شسيبشسيب",
    animals: letter + "يبلاتبلا",
    plants: "", // empty
    objects: letter + "123",
    places: letter + " ",
  });
  
  socket1.emit("stop-round");
});

socket1.on("round-results", ({ results, letter, round, leaderboard }) => {
  console.log("\n--- AI Validation Results ---");
  console.log(JSON.stringify(results, null, 2));
  console.log("----------------------------\n");
  
  socket1.disconnect();
  socket2.disconnect();
  process.exit(0);
});

socket1.on("error-msg", (msg) => {
  console.error("Server Error:", msg);
});

setTimeout(() => {
  console.log("Test timed out.");
  process.exit(1);
}, 20000);
