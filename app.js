"use strict";

const els = {
  topbarStats: document.querySelector("#topbarStats"),
  authStatus: document.querySelector("#authStatus"),
  signInLink: document.querySelector("#signInLink"),
  signUpLink: document.querySelector("#signUpLink"),
  signOutButton: document.querySelector("#signOutButton"),
  soundToggleButton: document.querySelector("#soundToggleButton"),
  setupPanel: document.querySelector("#setupPanel"),
  tableForm: document.querySelector("#tableForm"),
  authPanel: document.querySelector("#authPanel"),
  authPanelTitle: document.querySelector("#authPanelTitle"),
  authCloseButton: document.querySelector("#authCloseButton"),
  authName: document.querySelector("#authName"),
  authSubmitButton: document.querySelector("#authSubmitButton"),
  authNotice: document.querySelector("#authNotice"),
  setupNotice: document.querySelector("#setupNotice"),
  openTableButton: document.querySelector("#openTableButton"),
  playerName: document.querySelector("#playerName"),
  rolePasswordGroup: document.querySelector("#rolePasswordGroup"),
  rolePassword: document.querySelector("#rolePassword"),
  tablePanel: document.querySelector("#tablePanel"),
  tableTitle: document.querySelector("#tableTitle"),
  potTotal: document.querySelector("#potTotal"),
  phaseLabel: document.querySelector("#phaseLabel"),
  roleLabel: document.querySelector("#roleLabel"),
  modeLabel: document.querySelector("#modeLabel"),
  roleGuideTitle: document.querySelector("#roleGuideTitle"),
  leaveButton: document.querySelector("#leaveButton"),
  playersGrid: document.querySelector("#playersGrid"),
  communityRow: document.querySelector("#communityRow"),
  centerPot: document.querySelector("#centerPot"),
  tableMessage: document.querySelector("#tableMessage"),
  eventLog: document.querySelector("#eventLog"),
  showdownList: document.querySelector("#showdownList"),
  handStatus: document.querySelector("#handStatus"),
  humanWinChance: document.querySelector("#humanWinChance"),
  humanCards: document.querySelector("#humanCards"),
  amountInput: document.querySelector("#amountInput"),
  amountOutput: document.querySelector("#amountOutput"),
  foldButton: document.querySelector("#foldButton"),
  checkButton: document.querySelector("#checkButton"),
  callButton: document.querySelector("#callButton"),
  betButton: document.querySelector("#betButton"),
  raiseButton: document.querySelector("#raiseButton"),
  allInButton: document.querySelector("#allInButton"),
  nextHandButton: document.querySelector("#nextHandButton"),
  actionNotice: document.querySelector("#actionNotice"),
};

const state = {
  table: null,
  authMode: "signin",
  account: null,
  setupNotice: "",
  actionNotice: "",
  botTurnTimer: null,
  botTurnKey: "",
  botTurnBusy: false,
  thinkingTickTimer: null,
  thinkingTickKey: "",
  soundEnabled: true,
  audioContext: null,
  actionSoundKeys: new Map(),
  actionSoundTableKey: "",
};

const BOT_THINK_DELAY_MS = 3000;
const THINKING_TICK_MS = 420;

els.signInLink.addEventListener("click", () => showAuthPanel("signin"));
els.signUpLink.addEventListener("click", () => showAuthPanel("signup"));
els.signOutButton.addEventListener("click", () => {
  state.account = null;
  state.setupNotice = "";
  renderAuthState();
  renderSetupNotice();
});
els.soundToggleButton.addEventListener("click", () => {
  state.soundEnabled = !state.soundEnabled;
  if (state.soundEnabled) {
    ensureAudio();
  } else {
    stopThinkingTick();
  }
  renderSoundState();
});
els.authCloseButton.addEventListener("click", () => {
  els.authPanel.classList.add("is-hidden");
  els.authNotice.textContent = "";
});
els.authSubmitButton.addEventListener("click", applyAuthProfile);
els.authName.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    applyAuthProfile();
  }
});

els.tableForm.addEventListener("submit", (event) => {
  event.preventDefault();
  ensureAudio();
  createTable();
});
els.openTableButton.addEventListener("click", () => {
  ensureAudio();
  createTable();
});

els.tableForm.addEventListener("change", (event) => {
  if (event.target?.name === "userRole") {
    renderRoleGuide();
    renderRolePassword();
  }
});

els.leaveButton.addEventListener("click", () => {
  clearBotTurnTimer();
  stopThinkingTick();
  state.table = null;
  state.actionNotice = "";
  render();
});

els.amountInput.addEventListener("input", () => {
  els.amountOutput.textContent = chips(Number(els.amountInput.value));
  renderAmountActionLabels();
});

els.foldButton.addEventListener("click", () => sendAction("fold"));
els.checkButton.addEventListener("click", () => sendAction("check"));
els.callButton.addEventListener("click", () => sendAction("call"));
els.betButton.addEventListener("click", () => sendAction("bet", Number(els.amountInput.value)));
els.raiseButton.addEventListener("click", () => sendIncreaseAction());
els.allInButton.addEventListener("click", () => sendAction("all-in"));
els.nextHandButton.addEventListener("click", startNextHand);

async function createTable() {
  clearBotTurnTimer();
  stopThinkingTick();
  const formData = new FormData(els.tableForm);
  const [smallBlind, bigBlind] = String(formData.get("blindPreset")).split(":").map(Number);
  const userRole = String(formData.get("userRole") || "player");

  if (requiresRolePassword(userRole) && !String(formData.get("rolePassword") || "").trim()) {
    state.setupNotice = "Enter the Host/Admin test password before opening the table.";
    renderSetupNotice();
    renderRolePassword();
    return;
  }

  state.setupNotice = "Opening table...";
  renderSetupNotice();

  try {
    state.table = await apiFetch("/api/poker/tables", {
      method: "POST",
      body: {
        playerName: formData.get("playerName"),
        tableName: formData.get("tableName"),
        userRole,
        rolePassword: formData.get("rolePassword"),
        mode: formData.get("mode"),
        seatCount: Number(formData.get("seatCount")),
        smallBlind,
        bigBlind,
        startingStack: Number(formData.get("startingStack")),
      },
    });
    state.setupNotice = "";
    state.actionNotice = "";
    resetActionSoundTracking(state.table);
    render();
  } catch (error) {
    state.setupNotice = error.message;
    renderSetupNotice();
  }
}

async function sendAction(action, amount) {
  if (!state.table) return;

  ensureAudio();
  clearBotTurnTimer();
  stopThinkingTick();
  state.actionNotice = "Sending action...";
  renderNotice();

  try {
    state.table = await apiFetch(`/api/poker/tables/${state.table.id}/actions`, {
      method: "POST",
      body: { action, amount },
    });
    state.actionNotice = "";
    render();
  } catch (error) {
    state.actionNotice = error.message;
    renderNotice();
  }
}

async function startNextHand() {
  if (!state.table) return;

  ensureAudio();
  clearBotTurnTimer();
  stopThinkingTick();
  state.actionNotice = "Shuffling...";
  renderNotice();

  try {
    state.table = await apiFetch(`/api/poker/tables/${state.table.id}/new-hand`, {
      method: "POST",
      body: {},
    });
    state.actionNotice = "";
    resetActionSoundTracking(state.table);
    render();
  } catch (error) {
    state.actionNotice = error.message;
    renderNotice();
  }
}

function render() {
  const hasTable = Boolean(state.table);

  els.setupPanel.classList.toggle("is-hidden", hasTable);
  els.tablePanel.classList.toggle("is-hidden", !hasTable);
  renderAuthState();
  renderSoundState();
  renderSetupNotice();

  if (!hasTable) {
    stopThinkingTick();
    els.topbarStats.innerHTML = "<span>Lobby</span><strong>Roles first</strong>";
    renderRoleGuide();
    renderRolePassword();
    return;
  }

  renderTable();
}

function renderTable() {
  const table = state.table;
  const human = table.players.find((player) => player.type === "human");

  els.topbarStats.innerHTML = `<span>${escapeHtml(table.variant)} · ${escapeHtml(titleCase(table.mode))}</span><strong>${escapeHtml(table.status)}</strong>`;
  els.tableTitle.textContent = table.name;
  els.potTotal.textContent = chips(table.potTotal);
  els.centerPot.textContent = chips(table.potTotal);
  els.phaseLabel.textContent = titleCase(table.phase);
  els.roleLabel.textContent = table.roles.current?.label || titleCase(table.roles.userRole);
  els.modeLabel.textContent = titleCase(table.mode);
  els.tableMessage.textContent = table.message;
  els.handStatus.textContent = human?.handRank?.label || (table.isHumanTurn ? "Action on you" : "Hole cards");
  els.humanWinChance.textContent = `Win chance ${formatWinChance(human?.winChance)}`;

  els.playersGrid.innerHTML = table.players
    .map((player, index) => renderSeat(player, index, table.players.length))
    .join("");
  els.communityRow.innerHTML = renderCommunity(table.community);
  els.humanCards.innerHTML = (human?.hole || []).map(renderCard).join("");
  els.eventLog.innerHTML = table.events.map((event) => `<li>${escapeHtml(event)}</li>`).join("");
  els.showdownList.innerHTML = renderShowdown(table);

  renderControls(table, human);
  playActionSounds(table);
  scheduleBotTurn(table);
  renderNotice();
}

function showAuthPanel(mode) {
  state.authMode = mode;
  els.authPanel.classList.remove("is-hidden");
  els.authPanelTitle.textContent = mode === "signup" ? "Sign Up" : "Sign In";
  els.authSubmitButton.textContent = mode === "signup" ? "Create Player" : "Sign In as Player";
  els.authNotice.textContent = "Player access only for now.";
  els.authName.value = state.account?.name || els.playerName.value || "";
}

function applyAuthProfile() {
  const name = String(els.authName.value || "").trim().slice(0, 24);
  if (!name) {
    els.authNotice.textContent = "Enter a player name.";
    return;
  }

  state.account = {
    name,
    role: "player",
    mode: state.authMode,
  };
  els.playerName.value = name;
  setSelectedRole("player");
  els.rolePassword.value = "";
  els.authPanel.classList.add("is-hidden");
  els.authNotice.textContent = "";
  state.setupNotice = state.authMode === "signup" ? "Player profile created for this session." : "Signed in as Player.";
  renderAuthState();
  renderRoleGuide();
  renderRolePassword();
  renderSetupNotice();
}

function renderAuthState() {
  if (state.account) {
    els.authStatus.textContent = `${state.account.name} · ${titleCase(state.account.role)}`;
    els.signInLink.classList.add("is-hidden");
    els.signUpLink.classList.add("is-hidden");
    els.signOutButton.classList.remove("is-hidden");
    return;
  }

  els.authStatus.textContent = "Not signed in";
  els.signInLink.classList.remove("is-hidden");
  els.signUpLink.classList.remove("is-hidden");
  els.signOutButton.classList.add("is-hidden");
}

function renderSeat(player, index, totalSeats) {
  const classes = ["seat"];
  if (player.isCurrent) classes.push("is-current");
  if (player.isCurrent && player.type === "bot") classes.push("is-thinking");
  if (player.isCurrent && player.type === "human") classes.push("is-human-turn");
  if (player.folded) classes.push("is-folded");
  const actionState = getSeatActionState(player);

  const badges = [
    player.isDealer ? '<span class="badge">D</span>' : "",
    player.isSmallBlind ? '<span class="badge blue">SB</span>' : "",
    player.isBigBlind ? '<span class="badge blue">BB</span>' : "",
  ].join("");
  const cards = player.hole.map(renderCard).join("");
  const position = getSeatPosition(index, totalSeats);

  return `
    <article
      class="${classes.join(" ")}"
      data-seat-index="${index}"
      data-seat-count="${totalSeats}"
      style="--seat-x: ${position.x}%; --seat-y: ${position.y}%;"
    >
      <div class="seat-name">
        <span>${escapeHtml(player.name)}</span>
        <span class="seat-badges">${badges}</span>
      </div>
      <div class="seat-meta">
        <span><span class="metric-label">Stack</span><strong>${chips(player.stack)}</strong></span>
        <span><span class="metric-label">Bet</span><strong>${chips(player.bet)}</strong></span>
        <span class="seat-win ${player.winChance?.percent == null ? "is-hidden-chance" : ""}">
          <span class="metric-label">Win</span><strong>${escapeHtml(formatWinChance(player.winChance))}</strong>
        </span>
      </div>
      <div class="seat-cards">${cards}</div>
      <div class="seat-action ${escapeHtml(actionState.className)}">
        <span class="action-dot" aria-hidden="true"></span>
        <strong>${escapeHtml(actionState.label)}</strong>
      </div>
    </article>
  `;
}

function getSeatActionState(player) {
  const rawAction = String(player.lastAction || "").trim();
  const action = rawAction.toLowerCase();

  if (player.isCurrent) {
    return {
      className: "action-turn",
      label: player.type === "human" ? "Your turn" : "Thinking",
    };
  }

  if (player.folded || action === "fold") {
    return { className: "action-fold", label: "Fold" };
  }

  if (player.allIn || action.startsWith("all in")) {
    return { className: "action-all-in", label: compactActionLabel(rawAction || "All in") };
  }

  if (action.startsWith("raise")) {
    return { className: "action-raise", label: compactActionLabel(rawAction) };
  }

  if (action.startsWith("bet")) {
    return { className: "action-bet", label: compactActionLabel(rawAction) };
  }

  if (action.startsWith("call")) {
    return { className: "action-call", label: compactActionLabel(rawAction) };
  }

  if (action.startsWith("check")) {
    return { className: "action-check", label: "Check" };
  }

  if (action.startsWith("small blind")) {
    return { className: "action-blind", label: compactActionLabel(rawAction) };
  }

  if (action.startsWith("big blind")) {
    return { className: "action-blind", label: compactActionLabel(rawAction) };
  }

  if (action.startsWith("sitting out")) {
    return { className: "action-waiting", label: "Sitting out" };
  }

  return { className: "action-waiting", label: "Waiting" };
}

function compactActionLabel(action) {
  return String(action || "Waiting")
    .replace(/^Small blind\s+/i, "SB ")
    .replace(/^Big blind\s+/i, "BB ")
    .replace(/^Raise to\s+/i, "Raise ")
    .replace(/^Bet\s+/i, "Bet ")
    .replace(/^Call\s+/i, "Call ")
    .replace(/^All in\s+/i, "All in ");
}

function getSeatPosition(index, totalSeats) {
  const presets = {
    2: [
      { x: 50, y: 82 },
      { x: 50, y: 18 },
    ],
    3: [
      { x: 50, y: 82 },
      { x: 20, y: 34 },
      { x: 80, y: 34 },
    ],
    4: [
      { x: 50, y: 82 },
      { x: 18, y: 50 },
      { x: 50, y: 18 },
      { x: 82, y: 50 },
    ],
    5: [
      { x: 50, y: 82 },
      { x: 17, y: 58 },
      { x: 28, y: 22 },
      { x: 72, y: 22 },
      { x: 83, y: 58 },
    ],
    6: [
      { x: 50, y: 82 },
      { x: 18, y: 62 },
      { x: 18, y: 32 },
      { x: 50, y: 18 },
      { x: 82, y: 32 },
      { x: 82, y: 62 },
    ],
    7: [
      { x: 50, y: 84 },
      { x: 22, y: 68 },
      { x: 15, y: 44 },
      { x: 35, y: 18 },
      { x: 65, y: 18 },
      { x: 85, y: 44 },
      { x: 78, y: 68 },
    ],
    8: [
      { x: 50, y: 84 },
      { x: 22, y: 70 },
      { x: 14, y: 50 },
      { x: 22, y: 30 },
      { x: 50, y: 16 },
      { x: 78, y: 30 },
      { x: 86, y: 50 },
      { x: 78, y: 70 },
    ],
    9: [
      { x: 50, y: 84 },
      { x: 26, y: 74 },
      { x: 12, y: 52 },
      { x: 16, y: 25 },
      { x: 39, y: 14 },
      { x: 61, y: 14 },
      { x: 84, y: 25 },
      { x: 88, y: 52 },
      { x: 74, y: 74 },
    ],
  };
  const preset = presets[totalSeats];

  if (preset?.[index]) {
    return preset[index];
  }

  return { x: 50, y: 50 };
}

function renderCommunity(cards) {
  const rendered = cards.map(renderCard);
  while (rendered.length < 5) {
    rendered.push('<div class="card empty" aria-hidden="true"><span></span><span class="card-mid">·</span><span></span></div>');
  }
  return rendered.join("");
}

function renderShowdown(table) {
  if (!table.showdown.length) {
    return '<p>No reveal yet</p>';
  }

  return table.showdown
    .map(
      (item) => `
        <div class="showdown-item">
          <strong>${escapeHtml(item.name)} · ${escapeHtml(item.handLabel)}</strong>
          <div class="rank-cards">${item.cards.map(renderCard).join("")}</div>
        </div>
      `,
    )
    .join("");
}

function renderControls(table, human) {
  const legal = table.legalActions;
  const canAct = table.isHumanTurn && table.status === "playing";
  const maxBet = Math.max(0, legal.maxBet || human?.stack || 0);
  const minAmount = Math.max(0, legal.canRaise ? legal.minRaiseTo : legal.minBet || table.config.bigBlind);
  const step = Math.max(1, table.config.smallBlind);

  els.amountInput.min = String(Math.min(minAmount, maxBet || minAmount));
  els.amountInput.max = String(Math.max(maxBet, minAmount));
  els.amountInput.step = String(step);

  const currentAmount = Number(els.amountInput.value);
  if (!Number.isFinite(currentAmount) || currentAmount < Number(els.amountInput.min) || currentAmount > Number(els.amountInput.max)) {
    els.amountInput.value = String(Number(els.amountInput.min));
  }
  els.amountOutput.textContent = chips(Number(els.amountInput.value));

  els.amountInput.disabled = !canAct || (!legal.canBet && !legal.canRaise);
  els.foldButton.disabled = !canAct || !legal.canFold;
  els.checkButton.disabled = !canAct || !legal.canCheck;
  els.callButton.disabled = !canAct || !legal.canCall;
  els.betButton.disabled = !canAct || !legal.canBet;
  els.raiseButton.disabled = !canAct || (!legal.canRaise && !legal.canBet);
  els.allInButton.disabled = !canAct || !legal.canAllIn;
  els.callButton.textContent = legal.callAmount > 0 ? `Call ${chips(legal.callAmount)}` : "Call";
  renderAmountActionLabels(table);
  els.nextHandButton.classList.toggle("is-hidden", table.status === "playing");
}

function sendIncreaseAction() {
  if (!state.table) return;

  const legal = state.table.legalActions || {};
  const amount = Number(els.amountInput.value);
  if (legal.canRaise) {
    sendAction("raise", amount);
    return;
  }
  if (legal.canBet) {
    sendAction("bet", amount);
  }
}

function renderAmountActionLabels(table = state.table) {
  const legal = table?.legalActions || {};
  const amount = chips(Number(els.amountInput.value));

  els.betButton.textContent = legal.canBet ? `Bet ${amount}` : "Bet";
  if (legal.canRaise) {
    els.raiseButton.textContent = `Raise ${amount}`;
  } else if (legal.canBet) {
    els.raiseButton.textContent = `Open ${amount}`;
  } else {
    els.raiseButton.textContent = "Raise";
  }
}

function renderCard(card) {
  if (card.hidden) {
    return `
      <div class="card back" aria-label="Hidden card">
        <span></span>
        <span class="card-mid">◆</span>
        <span></span>
      </div>
    `;
  }

  const colorClass = card.color === "red" ? "red" : "black";
  return `
    <div class="card ${colorClass}" aria-label="${escapeHtml(card.display)}">
      <span>${escapeHtml(card.label)}</span>
      <span class="card-mid">${escapeHtml(card.suitSymbol)}</span>
      <span class="card-bottom">${escapeHtml(card.label)}</span>
    </div>
  `;
}

function renderSetupNotice() {
  els.setupNotice.textContent = state.setupNotice;
}

function renderNotice() {
  els.actionNotice.textContent = state.actionNotice;
}

function renderSoundState() {
  els.soundToggleButton.textContent = state.soundEnabled ? "Sound On" : "Sound Off";
  els.soundToggleButton.setAttribute("aria-pressed", String(state.soundEnabled));
  els.soundToggleButton.classList.toggle("is-off", !state.soundEnabled);
}

function ensureAudio() {
  if (!state.soundEnabled) {
    return null;
  }

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) {
    return null;
  }

  if (!state.audioContext) {
    state.audioContext = new AudioContextClass();
  }

  if (state.audioContext.state === "suspended") {
    state.audioContext.resume().catch(() => {});
  }

  return state.audioContext;
}

function playActionSounds(table) {
  const tableKey = `${table.id}:${table.handNumber}`;
  if (state.actionSoundTableKey !== tableKey) {
    resetActionSoundTracking(table);
    return;
  }

  for (const player of table.players) {
    const key = getActionSoundKey(player);
    const previousKey = state.actionSoundKeys.get(player.id);
    if (previousKey && previousKey !== key) {
      const sound = getSoundForAction(player.lastAction);
      if (sound) {
        playTableSound(sound);
      }
    }
    state.actionSoundKeys.set(player.id, key);
  }
}

function resetActionSoundTracking(table) {
  state.actionSoundTableKey = table ? `${table.id}:${table.handNumber}` : "";
  state.actionSoundKeys.clear();

  if (!table) {
    return;
  }

  for (const player of table.players) {
    state.actionSoundKeys.set(player.id, getActionSoundKey(player));
  }
}

function getActionSoundKey(player) {
  return [
    player.lastAction || "",
    player.stack,
    player.bet,
    player.totalCommitted,
    player.folded,
    player.allIn,
    player.acted,
  ].join(":");
}

function getSoundForAction(actionValue) {
  const action = String(actionValue || "").toLowerCase();
  if (!action) return "";
  if (action.startsWith("fold")) return "fold";
  if (
    action.startsWith("call") ||
    action.startsWith("bet") ||
    action.startsWith("raise") ||
    action.startsWith("all in") ||
    action.startsWith("small blind") ||
    action.startsWith("big blind")
  ) {
    return "chips";
  }
  return "";
}

function startThinkingTick(tickKey) {
  if (!state.soundEnabled) {
    return;
  }

  if (state.thinkingTickKey === tickKey && state.thinkingTickTimer) {
    return;
  }

  stopThinkingTick();
  state.thinkingTickKey = tickKey;
  playTableSound("tick");
  state.thinkingTickTimer = window.setInterval(() => playTableSound("tick"), THINKING_TICK_MS);
}

function stopThinkingTick() {
  if (state.thinkingTickTimer) {
    window.clearInterval(state.thinkingTickTimer);
  }
  state.thinkingTickTimer = null;
  state.thinkingTickKey = "";
}

function playTableSound(type) {
  const audio = ensureAudio();
  if (!audio) {
    return;
  }

  if (type === "tick") {
    playTone(audio, { frequency: 940, duration: 0.025, gain: 0.045, type: "square" });
    playTone(audio, { frequency: 1420, start: 0.018, duration: 0.018, gain: 0.02, type: "triangle" });
    return;
  }

  if (type === "chips") {
    playTone(audio, { frequency: 760, duration: 0.045, gain: 0.07, type: "triangle" });
    playTone(audio, { frequency: 1180, start: 0.035, duration: 0.04, gain: 0.052, type: "square" });
    playTone(audio, { frequency: 540, start: 0.078, duration: 0.05, gain: 0.05, type: "triangle" });
    playNoise(audio, { start: 0.01, duration: 0.08, gain: 0.035 });
    return;
  }

  if (type === "fold") {
    playTone(audio, { frequency: 190, duration: 0.09, gain: 0.07, type: "sawtooth" });
    playTone(audio, { frequency: 95, start: 0.055, duration: 0.12, gain: 0.045, type: "sine" });
    playNoise(audio, { start: 0.02, duration: 0.055, gain: 0.025 });
  }
}

function playTone(audio, options) {
  const startTime = audio.currentTime + (options.start || 0);
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();

  oscillator.type = options.type || "sine";
  oscillator.frequency.setValueAtTime(options.frequency, startTime);
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.exponentialRampToValueAtTime(options.gain, startTime + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + options.duration);

  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.start(startTime);
  oscillator.stop(startTime + options.duration + 0.02);
}

function playNoise(audio, options) {
  const sampleRate = audio.sampleRate;
  const frameCount = Math.max(1, Math.floor(sampleRate * options.duration));
  const buffer = audio.createBuffer(1, frameCount, sampleRate);
  const data = buffer.getChannelData(0);

  for (let index = 0; index < frameCount; index += 1) {
    data[index] = (Math.random() * 2 - 1) * (1 - index / frameCount);
  }

  const source = audio.createBufferSource();
  const gain = audio.createGain();
  const filter = audio.createBiquadFilter();
  const startTime = audio.currentTime + (options.start || 0);

  filter.type = "highpass";
  filter.frequency.setValueAtTime(620, startTime);
  gain.gain.setValueAtTime(options.gain, startTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + options.duration);

  source.buffer = buffer;
  source.connect(filter);
  filter.connect(gain);
  gain.connect(audio.destination);
  source.start(startTime);
  source.stop(startTime + options.duration + 0.02);
}

function scheduleBotTurn(table) {
  const currentPlayer = table.players[table.currentPlayerIndex];
  const shouldRun = table.status === "playing" && currentPlayer?.type === "bot";

  if (!shouldRun) {
    clearBotTurnTimer();
    stopThinkingTick();
    return;
  }

  const botKey = [
    table.id,
    table.handNumber,
    table.phase,
    table.currentPlayerIndex,
    table.currentBet,
    table.potTotal,
    table.events.length,
  ].join(":");

  state.actionNotice = `${currentPlayer.name} is thinking...`;

  if (state.botTurnBusy || (state.botTurnTimer && state.botTurnKey === botKey)) {
    startThinkingTick(botKey);
    return;
  }

  clearBotTurnTimer();
  state.botTurnKey = botKey;
  state.botTurnTimer = window.setTimeout(() => runBotTurn(botKey, table.id), BOT_THINK_DELAY_MS);
  startThinkingTick(botKey);
}

function clearBotTurnTimer() {
  if (state.botTurnTimer) {
    window.clearTimeout(state.botTurnTimer);
  }
  state.botTurnTimer = null;
  state.botTurnKey = "";
}

async function runBotTurn(botKey, tableId) {
  if (!state.table || state.table.id !== tableId || state.botTurnKey !== botKey) {
    return;
  }

  const currentPlayer = state.table.players[state.table.currentPlayerIndex];
  state.botTurnTimer = null;
  stopThinkingTick();
  state.botTurnBusy = true;
  state.actionNotice = currentPlayer ? `${currentPlayer.name} is acting...` : "Opponent is acting...";
  renderNotice();

  try {
    const table = await apiFetch(`/api/poker/tables/${tableId}/bot-turn`, {
      method: "POST",
      body: {},
    });

    if (!state.table || state.table.id !== tableId) {
      state.botTurnBusy = false;
      return;
    }

    state.table = table;
    state.botTurnBusy = false;
    state.botTurnKey = "";
    state.actionNotice = "";
    render();
  } catch (error) {
    state.botTurnBusy = false;
    state.actionNotice = error.message;
    renderNotice();
  }
}

function renderRoleGuide() {
  const role = new FormData(els.tableForm).get("userRole") || "player";
  els.roleGuideTitle.textContent = titleCase(role);

  document.querySelectorAll("[data-role-card]").forEach((card) => {
    card.classList.toggle("active", card.dataset.roleCard === role);
  });
}

function renderRolePassword() {
  const role = new FormData(els.tableForm).get("userRole") || "player";
  const needsPassword = requiresRolePassword(role);
  els.rolePasswordGroup.classList.toggle("is-hidden", !needsPassword);
  els.rolePassword.required = needsPassword;
  if (!needsPassword) {
    els.rolePassword.value = "";
  }
}

function requiresRolePassword(role) {
  return role === "host" || role === "admin";
}

function setSelectedRole(role) {
  const input = els.tableForm.querySelector(`input[name="userRole"][value="${role}"]`);
  if (input) {
    input.checked = true;
  }
}

async function apiFetch(url, options = {}) {
  const response = await fetch(url, {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error || "Request failed.");
  }

  return payload;
}

function chips(value) {
  return new Intl.NumberFormat("en-US").format(Number(value || 0));
}

function formatWinChance(winChance) {
  return winChance?.percent == null ? "--" : `${winChance.percent}%`;
}

function titleCase(value) {
  return String(value || "")
    .split(/[-\s]+/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

render();
