"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildDeck,
  compareRanks,
  createCard,
  createPokerTable,
  evaluateBestHand,
  performNextPokerBotAction,
  performPokerAction,
  playPokerBots,
  serializePokerTable,
} = require("../src/pokerEngine");

test("buildDeck creates a standard 52-card poker deck", () => {
  const deck = buildDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map((card) => card.id)).size, 52);
});

test("evaluateBestHand picks the strongest five-card hand from seven cards", () => {
  const straightFlush = evaluateBestHand([
    createCard("A", "S"),
    createCard("K", "S"),
    createCard("Q", "S"),
    createCard("J", "S"),
    createCard("10", "S"),
    createCard("2", "D"),
    createCard("2", "C"),
  ]);
  const quads = evaluateBestHand([
    createCard("9", "S"),
    createCard("9", "H"),
    createCard("9", "D"),
    createCard("9", "C"),
    createCard("A", "D"),
    createCard("3", "S"),
    createCard("2", "C"),
  ]);

  assert.equal(straightFlush.label, "Straight flush");
  assert.equal(quads.label, "Four of a kind");
  assert.equal(compareRanks(straightFlush.rank, quads.rank) > 0, true);
});

test("evaluateBestHand supports ace-low wheel straights", () => {
  const hand = evaluateBestHand([
    createCard("A", "S"),
    createCard("2", "H"),
    createCard("3", "D"),
    createCard("4", "C"),
    createCard("5", "S"),
    createCard("K", "D"),
    createCard("9", "C"),
  ]);

  assert.equal(hand.label, "Straight");
  assert.deepEqual(hand.rank, [4, 5]);
});

test("createPokerTable exposes platform roles and dealer system actor", () => {
  const table = createPokerTable({
    playerName: "Alex",
    userRole: "host",
    rolePassword: "poker-test",
    seatCount: 2,
    smallBlind: 10,
    bigBlind: 20,
    startingStack: 1000,
  });
  const serialized = serializePokerTable(table);

  assert.equal(serialized.roles.userRole, "host");
  assert.equal(serialized.roles.current.label, "Host");
  assert.equal(serialized.roles.current.permissions.includes("create_table"), true);
  assert.equal(serialized.roles.catalog.admin.permissions.includes("manage_roles"), true);
  assert.deepEqual(serialized.roles.gameActors, ["player", "spectator", "dealer_system"]);
  assert.equal(serialized.players[0].name, "Alex");
  assert.equal(serialized.players[0].actorRole, "player");
});

test("createPokerTable requires the test password for Host and Admin roles", () => {
  assert.throws(
    () =>
      createPokerTable({
        playerName: "Alex",
        userRole: "admin",
        seatCount: 2,
        smallBlind: 10,
        bigBlind: 20,
        startingStack: 1000,
      }),
    (error) => error.status === 403 && /test password/.test(error.message),
  );
});

test("createPokerTable supports nine-seat tables", () => {
  const table = createPokerTable({
    playerName: "Alex",
    seatCount: 9,
    smallBlind: 10,
    bigBlind: 20,
    startingStack: 1500,
  });
  const serialized = serializePokerTable(table);

  assert.equal(serialized.config.seatCount, 9);
  assert.equal(serialized.players.length, 9);
  assert.equal(serialized.players.at(-1).name, "Lina");
});

test("masked poker mode keeps opponent hole cards hidden during betting", () => {
  const table = createPokerTable({
    playerName: "Alex",
    mode: "masked",
    seatCount: 2,
    smallBlind: 10,
    bigBlind: 20,
    startingStack: 1000,
  });
  const serialized = serializePokerTable(table);
  const bot = serialized.players.find((player) => player.type === "bot");

  assert.equal(serialized.status, "playing");
  assert.equal(serialized.mode, "masked");
  assert.equal(serialized.config.mode, "masked");
  assert.deepEqual(bot.hole, [{ hidden: true }, { hidden: true }]);
  assert.equal(typeof serialized.players[0].winChance.percent, "number");
  assert.equal(bot.winChance.percent, null);
});

test("unmasked poker mode reveals opponent hole cards during betting", () => {
  const table = createPokerTable({
    playerName: "Alex",
    mode: "unmasked",
    seatCount: 2,
    smallBlind: 10,
    bigBlind: 20,
    startingStack: 1000,
  });
  const serialized = serializePokerTable(table);
  const bot = serialized.players.find((player) => player.type === "bot");

  assert.equal(serialized.status, "playing");
  assert.equal(serialized.mode, "unmasked");
  assert.equal(serialized.config.mode, "unmasked");
  assert.equal(bot.hole.length, 2);
  assert.equal(bot.hole.some((card) => card.hidden), false);
  assert.equal(typeof bot.hole[0].rank, "string");
  assert.equal(serialized.players.every((player) => typeof player.winChance.percent === "number"), true);
  assert.equal(
    serialized.players.reduce((sum, player) => sum + player.winChance.percent, 0),
    100,
  );
});

test("performPokerAction pauses on bot turns before continuing", () => {
  const table = createPokerTable({
    playerName: "Alex",
    seatCount: 2,
    smallBlind: 10,
    bigBlind: 20,
    startingStack: 1000,
  });

  assert.equal(serializePokerTable(table).isHumanTurn, true);
  performPokerAction(table, { action: "call" }, () => 0.5);

  let serialized = serializePokerTable(table);
  assert.equal(serialized.isHumanTurn, false);
  assert.equal(serialized.currentPlayerName, "Mira");

  const eventCount = serialized.events.length;
  performNextPokerBotAction(table, () => 0.5);
  serialized = serializePokerTable(table);
  assert.equal(serialized.events.length > eventCount, true);

  playPokerBots(table, () => 0.5);

  serialized = serializePokerTable(table);
  assert.equal(["playing", "hand-complete"].includes(serialized.status), true);
  assert.equal(serialized.status === "hand-complete" || serialized.isHumanTurn, true);
});
