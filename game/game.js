// WordBlend — the portmanteau game.
// Two words go in, one blended word comes out. Ten rounds, twenty seconds each:
// type the blend, beat the clock, build a streak. Keyboard + mouse, no network.
(function () {
  "use strict";

  var ROUNDS_PER_GAME = 10;
  var SECONDS_PER_ROUND = 20;
  var BASE_POINTS = 100;
  var MAX_TIME_BONUS = 100;
  var HINT_COST = 25;
  var MAX_HINTS_PER_ROUND = 3;

  // ---------- helpers ----------
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function shuffle(list, rand) {
    var a = list.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  // Tiny seeded RNG (mulberry32) so screenshot scenes are reproducible.
  function seededRand(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function params() {
    var out = {};
    var q = window.location.search.replace(/^\?/, "");
    if (!q) return out;
    q.split("&").forEach(function (pair) {
      var kv = pair.split("=");
      out[decodeURIComponent(kv[0] || "")] = decodeURIComponent(kv[1] || "");
    });
    return out;
  }

  // ---------- sound (tiny WebAudio beeps, guarded, mutable) ----------
  var audio = null;
  var muted = false;
  function beep(freq, dur, type, when) {
    if (muted) return;
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === "suspended") audio.resume();
      var osc = audio.createOscillator();
      var gain = audio.createGain();
      osc.type = type || "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.12, audio.currentTime + (when || 0));
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + (when || 0) + dur);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(audio.currentTime + (when || 0));
      osc.stop(audio.currentTime + (when || 0) + dur + 0.02);
    } catch (e) { /* sound is decoration; never break the game */ }
  }
  function soundCorrect() { beep(523, 0.12, "sine", 0); beep(659, 0.12, "sine", 0.09); beep(784, 0.2, "sine", 0.18); }
  function soundWrong() { beep(160, 0.18, "square", 0); }
  function soundTick() { beep(880, 0.05, "sine", 0); }
  function soundWin() { [523, 659, 784, 1047].forEach(function (f, i) { beep(f, 0.16, "sine", i * 0.11); }); }

  // ---------- state ----------
  var screen = "title";
  var rounds = [];
  var roundIndex = 0;
  var score = 0;
  var streak = 0;
  var bestStreak = 0;
  var correctCount = 0;
  var hintsUsed = 0;
  var revealed = []; // per-letter: true when a hint revealed it
  var timeLeft = SECONDS_PER_ROUND;
  var timerId = null;
  var lastTickSecond = -1;
  var missed = []; // {word, answer}
  var frozen = false; // screenshot scenes freeze the clock
  var best = 0;
  try { best = Number(window.localStorage.getItem("wordblend-best") || 0) || 0; } catch (e) { best = 0; }

  var q = params();
  var shot = q.shot || "";
  var seed = parseInt(q.seed || "1", 10) || 1;

  // ---------- screens ----------
  function show(name) {
    screen = name;
    ["title", "play", "end"].forEach(function (s) {
      $("screen-" + s).classList.toggle("hidden", s !== name);
    });
  }

  function pickRounds(rand) {
    var byTier = { 1: [], 2: [], 3: [] };
    WORDS.forEach(function (w) { byTier[w.tier].push(w); });
    var picked = shuffle(byTier[1], rand).slice(0, 4)
      .concat(shuffle(byTier[2], rand).slice(0, 3))
      .concat(shuffle(byTier[3], rand).slice(0, 3));
    return shuffle(picked, rand);
  }

  function startGame() {
    var rand = shot ? seededRand(seed) : Math.random;
    rounds = pickRounds(rand);
    roundIndex = 0;
    score = 0;
    streak = 0;
    bestStreak = 0;
    correctCount = 0;
    missed = [];
    show("play");
    startRound();
    $("answer").focus();
  }

  // ---------- a round ----------
  function startRound() {
    var w = rounds[roundIndex];
    hintsUsed = 0;
    revealed = w.answer.split("").map(function () { return false; });
    timeLeft = SECONDS_PER_ROUND;
    lastTickSecond = -1;
    $("word-a").textContent = w.a;
    $("word-b").textContent = w.b;
    $("clue").textContent = "\u201C" + w.clue + "\u201D";
    $("tier").textContent = w.tier === 1 ? "Easy" : w.tier === 2 ? "Medium" : "Hard";
    $("tier").className = "tier tier-" + w.tier;
    $("round-label").textContent = "Round " + (roundIndex + 1) + " of " + ROUNDS_PER_GAME;
    $("answer").value = "";
    $("answer").disabled = false;
    $("feedback").textContent = "";
    $("feedback").className = "feedback";
    $("fact").textContent = "";
    $("fact").className = "fact";
    $("hint-btn").disabled = false;
    $("skip-btn").disabled = false;
    $("submit-btn").disabled = false;
    renderTiles();
    renderDots();
    updateHud();
    stopTimer();
    if (!frozen) {
      timerId = window.setInterval(function () {
        timeLeft = Math.max(0, timeLeft - 0.1);
        var whole = Math.ceil(timeLeft);
        if (whole <= 5 && whole !== lastTickSecond && whole > 0) {
          lastTickSecond = whole;
          soundTick();
        }
        renderTimer();
        if (timeLeft <= 0) {
          stopTimer();
          timeUp();
        }
      }, 100);
    }
    renderTimer();
  }

  function stopTimer() {
    if (timerId !== null) { window.clearInterval(timerId); timerId = null; }
  }

  function renderTiles() {
    var w = rounds[roundIndex];
    var guess = $("answer").value.toLowerCase().replace(/[^a-z]/g, "");
    var box = $("tiles");
    box.innerHTML = "";
    w.answer.split("").forEach(function (ch, i) {
      var tile = el("span", "tile");
      if (revealed[i]) { tile.textContent = ch.toUpperCase(); tile.classList.add("revealed"); }
      else if (guess[i]) { tile.textContent = guess[i].toUpperCase(); tile.classList.add("filled"); }
      else { tile.textContent = ""; }
      box.appendChild(tile);
    });
    $("length-note").textContent = w.answer.length + " letters";
  }

  function renderDots() {
    var box = $("dots");
    box.innerHTML = "";
    for (var i = 0; i < ROUNDS_PER_GAME; i++) {
      var d = el("span", "dot");
      if (i < roundIndex) d.classList.add("done");
      else if (i === roundIndex) d.classList.add("current");
      box.appendChild(d);
    }
  }

  function renderTimer() {
    var pct = (timeLeft / SECONDS_PER_ROUND) * 100;
    $("timer-fill").style.width = pct + "%";
    $("timer-fill").classList.toggle("low", timeLeft <= 5);
    $("timer-text").textContent = Math.ceil(timeLeft) + "s";
  }

  function updateHud() {
    $("score").textContent = score;
    $("streak").textContent = streak > 1 ? "\uD83D\uDD25 " + streak + " in a row" : streak === 1 ? "Streak 1" : "No streak yet";
    $("streak").classList.toggle("hot", streak >= 3);
  }

  function feedback(msg, kind) {
    var f = $("feedback");
    f.textContent = msg;
    f.className = "feedback " + kind;
  }

  function pointsFor() {
    var timeBonus = Math.round((timeLeft / SECONDS_PER_ROUND) * MAX_TIME_BONUS);
    var streakBonus = Math.min(streak * 10, 50);
    return { base: BASE_POINTS, time: timeBonus, streak: streakBonus, total: BASE_POINTS + timeBonus + streakBonus };
  }

  function submitGuess() {
    if (screen !== "play" || $("answer").disabled) return;
    var w = rounds[roundIndex];
    var guess = $("answer").value.trim().toLowerCase();
    if (!guess) { feedback("Type a blend first!", "nudge"); return; }
    if (guess === w.answer.toLowerCase()) {
      stopTimer();
      var pts = pointsFor();
      score += pts.total;
      streak += 1;
      bestStreak = Math.max(bestStreak, streak);
      correctCount += 1;
      soundCorrect();
      feedback("Correct! +" + pts.total + "  (100 + " + pts.time + " speed + " + pts.streak + " streak)", "good");
      var factBox = $("fact");
      factBox.textContent = "Did you know? " + w.fact;
      factBox.className = "fact shown";
      $("answer").disabled = true;
      $("hint-btn").disabled = true;
      $("skip-btn").disabled = true;
      $("submit-btn").disabled = true;
      updateHud();
      window.setTimeout(nextRound, 1400);
    } else {
      soundWrong();
      var box = $("tiles");
      box.classList.remove("shake");
      void box.offsetWidth; // restart the shake animation
      box.classList.add("shake");
      feedback("Not quite \u2014 try again! The blend starts with \u201C" + w.answer[0].toUpperCase() + "\u201D", "bad");
      $("answer").select();
    }
  }

  function useHint() {
    if (screen !== "play" || $("answer").disabled) return;
    if (hintsUsed >= MAX_HINTS_PER_ROUND) { feedback("No hints left this round.", "nudge"); return; }
    var w = rounds[roundIndex];
    var guess = $("answer").value.toLowerCase().replace(/[^a-z]/g, "");
    for (var i = 0; i < w.answer.length; i++) {
      if (!revealed[i] && guess[i] !== w.answer[i]) {
        revealed[i] = true;
        hintsUsed += 1;
        score = Math.max(0, score - HINT_COST);
        updateHud();
        renderTiles();
        feedback("Hint: letter " + (i + 1) + " is \u201C" + w.answer[i].toUpperCase() + "\u201D  (\u221225 pts)", "nudge");
        return;
      }
    }
    feedback("Every letter is already shown \u2014 just type it!", "nudge");
  }

  function skipRound() {
    if (screen !== "play" || $("answer").disabled) return;
    stopTimer();
    var w = rounds[roundIndex];
    streak = 0;
    missed.push({ word: w, answer: w.answer });
    updateHud();
    feedback("Skipped \u2014 it was " + w.answer.toUpperCase() + ". No points, streak reset.", "bad");
    $("answer").disabled = true;
    $("hint-btn").disabled = true;
    $("skip-btn").disabled = true;
    $("submit-btn").disabled = true;
    window.setTimeout(nextRound, 1600);
  }

  function timeUp() {
    var w = rounds[roundIndex];
    streak = 0;
    missed.push({ word: w, answer: w.answer });
    updateHud();
    feedback("Time's up! It was " + w.answer.toUpperCase() + ".", "bad");
    $("answer").disabled = true;
    $("hint-btn").disabled = true;
    $("skip-btn").disabled = true;
    $("submit-btn").disabled = true;
    window.setTimeout(nextRound, 1600);
  }

  function nextRound() {
    roundIndex += 1;
    if (roundIndex >= ROUNDS_PER_GAME) endGame();
    else startRound();
  }

  function endGame() {
    stopTimer();
    show("end");
    $("final-score").textContent = score;
    $("final-correct").textContent = correctCount + " / " + ROUNDS_PER_GAME + " blends";
    $("final-streak").textContent = "Best streak: " + bestStreak;
    var acc = Math.round((correctCount / ROUNDS_PER_GAME) * 100);
    $("final-message").textContent =
      acc === 100 ? "Flawless! You speak fluent blend."
      : acc >= 70 ? "Brilliant blending \u2014 the words fear you."
      : acc >= 40 ? "Solid! Your blend muscles are warming up."
      : "A brave first blend. The words will come.";
    var list = $("missed-list");
    list.innerHTML = "";
    if (missed.length === 0) {
      list.appendChild(el("li", "missed-none", "Nothing missed \u2014 every blend landed!"));
    } else {
      missed.forEach(function (m) {
        var li = el("li", "");
        li.appendChild(el("span", "missed-pair", m.word.a + " + " + m.word.b + " = "));
        li.appendChild(el("strong", "", m.answer));
        list.appendChild(li);
      });
    }
    if (score > best) {
      best = score;
      try { window.localStorage.setItem("wordblend-best", String(best)); } catch (e) { /* ignore */ }
      $("new-best").classList.remove("hidden");
    } else {
      $("new-best").classList.add("hidden");
    }
    $("best-line").textContent = "Best score: " + best;
    soundWin();
  }

  // ---------- wire up ----------
  $("start-btn").addEventListener("click", function () { beep(660, 0.08, "sine", 0); startGame(); });
  $("again-btn").addEventListener("click", function () { startGame(); });
  $("submit-btn").addEventListener("click", submitGuess);
  $("hint-btn").addEventListener("click", useHint);
  $("skip-btn").addEventListener("click", skipRound);
  $("answer").addEventListener("input", renderTiles);
  $("answer").addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); submitGuess(); }
  });
  $("mute-btn").addEventListener("click", function () {
    muted = !muted;
    $("mute-btn").textContent = muted ? "Sound: off" : "Sound: on";
  });
  $("how-btn").addEventListener("click", function () {
    $("how-panel").classList.toggle("hidden");
    $("how-btn").textContent = $("how-panel").classList.contains("hidden") ? "How to play" : "Hide how to play";
  });

  // ---------- boot ----------
  if (best > 0) $("best-line-title").textContent = "Best score: " + best;
  if (shot === "play" || shot === "end") {
    // Screenshot scenes: a fixed, real game state, clock frozen.
    frozen = true;
    var rand = seededRand(seed);
    rounds = pickRounds(rand);
    if (shot === "play") {
      roundIndex = 2;
      score = 320;
      streak = 2;
      bestStreak = 2;
      correctCount = 2;
      show("play");
      startRound();
      stopTimer();
      timeLeft = 14;
      renderTimer();
      var w = rounds[roundIndex];
      $("answer").value = w.answer.slice(0, 2);
      renderTiles();
      feedback("", "");
    } else {
      roundIndex = ROUNDS_PER_GAME;
      score = 1240;
      correctCount = 8;
      bestStreak = 5;
      missed = [
        { word: rounds[3], answer: rounds[3].answer },
        { word: rounds[7], answer: rounds[7].answer },
      ];
      show("end");
      $("final-score").textContent = score;
      $("final-correct").textContent = correctCount + " / " + ROUNDS_PER_GAME + " blends";
      $("final-streak").textContent = "Best streak: " + bestStreak;
      $("final-message").textContent = "Brilliant blending \u2014 the words fear you.";
      var list = $("missed-list");
      list.innerHTML = "";
      missed.forEach(function (m) {
        var li = el("li", "");
        li.appendChild(el("span", "missed-pair", m.word.a + " + " + m.word.b + " = "));
        li.appendChild(el("strong", "", m.answer));
        list.appendChild(li);
      });
      $("new-best").classList.add("hidden");
      $("best-line").textContent = "Best score: 1240";
    }
  } else {
    show("title");
  }
})();
