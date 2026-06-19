"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const {
  createPokerTable,
  joinPokerTable,
  performNextPokerBotAction,
  performPokerAction,
  serializePokerTable,
  startNextPokerHand,
} = require("./src/pokerEngine");
const { UserStore } = require("./src/userStore");

const PORT = Number(process.env.PORT || 3000);
const APP_MOUNT = "/poker";
const USERS_FILE = process.env.POKER_USERS_FILE || path.join(__dirname, "data", "users.json");
const ROLE_TEST_PASSWORD = process.env.POKER_ROLE_PASSWORD || "poker-test";
const pokerTables = new Map();
const pokerSessions = new Map();
const tableIdsByRoomCode = new Map();
const tableIdsByRoomName = new Map();
const spectatorTableIdsByPlayer = new Map();
const userStore = new UserStore(USERS_FILE);
const publicFiles = new Set([
  "index.html",
  "styles.css",
  "app.js",
  "assets/poker-aces-welcome.png",
]);

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
};

async function handleAuthApi(req, res, url) {
  if (url.pathname === "/api/auth/signup" && req.method === "POST") {
    const body = await readJson(req);
    if (String(body.role || "").toLowerCase() === "guest") {
      const session = createPokerSession({
        playerName: body.playerName,
        accountType: "guest",
        role: "guest",
        profileImage: body.profileImage,
      });
      sendJson(res, 201, session);
      return;
    }

    const user = await userStore.createUser(body);
    const session = createPokerSession({
      playerId: user.id,
      playerName: user.playerName,
      accountType: "account",
      userId: user.userId,
      role: user.role,
      profileImage: user.profileImage,
    });
    sendJson(res, 201, session);
    return;
  }

  if (url.pathname === "/api/auth/signin" && req.method === "POST") {
    const body = await readJson(req);
    const user = await userStore.authenticate(body.userId, body.password);
    const session = createPokerSession({
      playerId: user.id,
      playerName: user.playerName,
      accountType: "account",
      userId: user.userId,
      role: user.role,
      profileImage: user.profileImage,
    });
    sendJson(res, 200, session);
    return;
  }

  if (url.pathname === "/api/auth/guest" && req.method === "POST") {
    const body = await readJson(req);
    const session = createPokerSession({
      playerName: body.playerName,
      accountType: "guest",
      role: "guest",
      profileImage: body.profileImage,
    });
    sendJson(res, 201, session);
    return;
  }

  if (url.pathname === "/api/auth/session" && req.method === "GET") {
    sendJson(res, 200, getPokerSession(req));
    return;
  }

  if (url.pathname === "/api/auth/profile" && req.method === "PATCH") {
    const session = getPokerSession(req);
    const body = await readJson(req);
    let playerName;
    let profileImage;

    if (session.accountType === "account") {
      const user = await userStore.updateProfile(session.playerId, body);
      playerName = user.playerName;
      profileImage = user.profileImage;
    } else {
      playerName = normalizePlayerName(body.playerName);
      profileImage = normalizeProfileImage(body.profileImage);
    }

    updatePlayerIdentity(session.playerId, playerName, profileImage);
    updateSessionsForPlayer(session.playerId, playerName, profileImage);
    sendJson(res, 200, pokerSessions.get(session.token));
    return;
  }

  if (url.pathname === "/api/auth/signout" && req.method === "POST") {
    const token = getBearerToken(req);
    if (token) {
      const session = pokerSessions.get(token);
      if (session) {
        spectatorTableIdsByPlayer.delete(session.playerId);
      }
      pokerSessions.delete(token);
    }
    sendJson(res, 200, { signedOut: true });
    return;
  }

  if (url.pathname === "/api/auth/users" && req.method === "GET") {
    requireAdminSession(req);
    sendJson(res, 200, { users: await userStore.listUsers() });
    return;
  }

  if (url.pathname === "/api/auth/users/status" && req.method === "PATCH") {
    requireAdminSession(req);
    const body = await readJson(req);
    const users = await userStore.setUsersActive(body.userIds, body.active);
    if (body.active === false) {
      revokeSessionsForPlayers(new Set(body.userIds.map(String)));
    }
    sendJson(res, 200, { users });
    return;
  }

  sendJson(res, 404, { error: "Authentication API route not found." });
}

async function handlePokerApi(req, res, url) {
  if (url.pathname === "/api/poker/sessions" && req.method === "POST") {
    const body = await readJson(req);
    const session = createPokerSession({
        playerName: body.playerName,
        accountType: "guest",
        role: "guest",
        profileImage: body.profileImage,
    });
    sendJson(res, 201, session);
    return;
  }

  if (url.pathname === "/api/poker/tables") {
    if (req.method === "GET") {
      const session = getPokerSession(req, false);
      sendJson(
        res,
        200,
        [...pokerTables.values()].map((table) =>
          serializePokerTable(table, {
            viewerPlayerId: session?.playerId,
            publicView: !session,
          }),
        ),
      );
      return;
    }

    if (req.method === "POST") {
      const session = getPokerSession(req);
      if (session.role !== "host") {
        throw createHttpError(403, "Only a Host account can create a poker table.");
      }

      const body = await readJson(req);
      const roomNameKey = normalizeRoomName(body.tableName);
      if (tableIdsByRoomName.has(roomNameKey)) {
        throw createHttpError(409, "That room name is already in use.");
      }
      const table = createPokerTable({
        ...body,
        seatCount: 9,
        playerId: session.playerId,
        playerName: session.playerName,
        profileImage: session.profileImage,
        userRole: "host",
        rolePassword: ROLE_TEST_PASSWORD,
        hostAsSpectator: true,
        fillWithBots: false,
      });
      table.roomCode = makeRoomCode();
      table.hostPlayerId = session.playerId;
      pokerTables.set(table.id, table);
      tableIdsByRoomCode.set(table.roomCode, table.id);
      tableIdsByRoomName.set(roomNameKey, table.id);
      addSpectatorTable(session.playerId, table.id);
      sendJson(res, 201, serializeForSession(table, session));
      return;
    }
  }

  if (url.pathname === "/api/poker/tables/guest" && req.method === "POST") {
    const session = getPokerSession(req);
    if (session.role !== "guest") {
      throw createHttpError(403, "Quick play is available for Guest sessions.");
    }
    const table = createPokerTable({
      playerId: session.playerId,
      playerName: session.playerName,
      profileImage: session.profileImage,
      tableName: `${session.playerName}'s Game`,
      seatCount: 4,
      smallBlind: 10,
      bigBlind: 20,
      startingStack: 1500,
      mode: "masked",
      userRole: "player",
    });
    table.roomCode = makeRoomCode();
    table.hostPlayerId = session.playerId;
    pokerTables.set(table.id, table);
    tableIdsByRoomCode.set(table.roomCode, table.id);
    sendJson(res, 201, serializeForSession(table, session));
    return;
  }

  if (url.pathname === "/api/poker/tables/join" && req.method === "POST") {
    const session = getPokerSession(req);
    if (session.role === "guest") {
      throw createHttpError(403, "Guest access uses Play Game with bot opponents.");
    }
    const body = await readJson(req);
    const roomAccess = String(body.roomAccess || body.roomName || body.roomCode || "").trim();
    if (roomAccess.length < 2) {
      throw createHttpError(400, "Enter a room name or room code.");
    }
    const roomNameId = tableIdsByRoomName.get(normalizeRoomName(roomAccess));
    const roomCodeId = tableIdsByRoomCode.get(roomAccess.toUpperCase());
    const tableId = roomNameId || roomCodeId;
    const table = tableId ? pokerTables.get(tableId) : null;

    if (!table) {
      throw createHttpError(404, "Poker room name or code was not found.");
    }

    if (session.role === "host" || session.role === "admin") {
      addSpectatorTable(session.playerId, table.id);
    } else {
      const existingPlayer = table.players.find((player) => player.id === session.playerId);
      if (!existingPlayer && body.seatNumber == null) {
        addSpectatorTable(session.playerId, table.id);
      } else if (!existingPlayer) {
        joinPokerTable(table, {
          playerId: session.playerId,
          playerName: session.playerName,
          profileImage: session.profileImage,
          seat: Number(body.seatNumber),
        });
        removeSpectatorTable(session.playerId, table.id);
      }
    }
    sendJson(res, 200, serializeForSession(table, session));
    return;
  }

  const match = url.pathname.match(/^\/api\/poker\/tables\/([^/]+)(?:\/([^/]+))?$/);
  if (!match) {
    sendJson(res, 404, { error: "Poker API route not found." });
    return;
  }

  const [, tableId, action] = match;
  const table = pokerTables.get(tableId);

  if (!table) {
    sendJson(res, 404, { error: "Poker table not found." });
    return;
  }

  if (req.method === "GET" && !action) {
    const session = getPokerSession(req);
    sendJson(res, 200, serializeForSession(table, session));
    return;
  }

  if (req.method === "POST" && action === "actions") {
    const session = getPokerSession(req);
    if (
      !table.players.some((player) => player.id === session.playerId) &&
      spectatorTableIdsByPlayer.get(session.playerId)?.has(table.id)
    ) {
      throw createHttpError(403, "Host and Admin room access is view-only.");
    }
    const body = await readJson(req);
    performPokerAction(table, body, Math.random, session.playerId);
    sendJson(res, 200, serializeForSession(table, session));
    return;
  }

  if (req.method === "POST" && action === "bot-turn") {
    const session = requireHostSession(req, table);
    performNextPokerBotAction(table);
    sendJson(res, 200, serializeForSession(table, session));
    return;
  }

  if (req.method === "POST" && action === "new-hand") {
    const session = requireHostSession(req, table);
    startNextPokerHand(table);
    sendJson(res, 200, serializeForSession(table, session));
    return;
  }

  sendJson(res, 404, { error: "Poker API route not found." });
}

function createPokerSession(options = {}) {
  const playerName = String(options.playerName || "").trim().replace(/\s+/g, " ").slice(0, 24);
  if (playerName.length < 2) {
    throw createHttpError(400, "Player name must be at least 2 characters.");
  }

  const session = {
    token: randomUUID(),
    playerId: options.playerId || randomUUID(),
    playerName,
    accountType: options.accountType === "account" ? "account" : "guest",
    userId: options.userId || null,
    role: normalizeSessionRole(options.role, options.accountType),
    profileImage: normalizeProfileImage(options.profileImage),
  };
  pokerSessions.set(session.token, session);
  return session;
}

function normalizeProfileImage(value) {
  const profileImage = String(value || "");
  if (!profileImage) return null;
  if (
    profileImage.length > 400_000 ||
    !/^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(profileImage)
  ) {
    throw createHttpError(400, "Profile photo must be a valid JPG, PNG, or WebP image.");
  }
  return profileImage;
}

function normalizePlayerName(value) {
  const playerName = String(value || "").trim().replace(/\s+/g, " ").slice(0, 24);
  if (playerName.length < 2) {
    throw createHttpError(400, "Display name must be at least 2 characters.");
  }
  return playerName;
}

function normalizeRoomName(value) {
  const roomName = String(value || "").trim().replace(/\s+/g, " ");
  if (roomName.length < 2 || roomName.length > 36) {
    throw createHttpError(400, "Room name must be between 2 and 36 characters.");
  }
  return roomName.toLowerCase();
}

function updateSessionsForPlayer(playerId, playerName, profileImage) {
  for (const session of pokerSessions.values()) {
    if (session.playerId === playerId) {
      session.playerName = playerName;
      session.profileImage = profileImage;
    }
  }
}

function updatePlayerIdentity(playerId, playerName, profileImage) {
  for (const table of pokerTables.values()) {
    const player = table.players.find((candidate) => candidate.id === playerId);
    if (player) {
      player.name = playerName;
      player.profileImage = profileImage;
    }
  }
}

function normalizeSessionRole(role, accountType) {
  if (accountType !== "account") {
    return "guest";
  }
  return ["host", "player", "admin"].includes(role) ? role : "player";
}

function getPokerSession(req, required = true) {
  const token = getBearerToken(req);
  const session = pokerSessions.get(token);

  if (!session && required) {
    throw createHttpError(401, "Start or restore a player session first.");
  }

  return session || null;
}

function getBearerToken(req) {
  const authorization = String(req.headers.authorization || "");
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
}

function requireHostSession(req, table) {
  const session = getPokerSession(req);
  if (table.hostPlayerId !== session.playerId) {
    throw createHttpError(403, "Only the table host can perform this action.");
  }
  return session;
}

function requireAdminSession(req) {
  const session = getPokerSession(req);
  if (session.accountType !== "account" || session.role !== "admin" || session.userId !== "admin") {
    throw createHttpError(403, "Only the reserved Admin account can manage users.");
  }
  return session;
}

function revokeSessionsForPlayers(userIds) {
  for (const [token, session] of pokerSessions) {
    if (userIds.has(session.playerId)) {
      spectatorTableIdsByPlayer.delete(session.playerId);
      pokerSessions.delete(token);
    }
  }
}

function serializeForSession(table, session) {
  const isSeated = table.players.some((player) => player.id === session.playerId);
  const isSpectator =
    !isSeated && spectatorTableIdsByPlayer.get(session.playerId)?.has(table.id);
  const availableSeats = table.players.filter(
    (player) => player.type === "bot" || player.type === "open",
  );
  const viewerMode = isSeated
    ? "player"
    : isSpectator && (session.role === "host" || session.role === "admin")
      ? "spectator"
      : isSpectator && availableSeats.length
        ? "seat-selection"
        : isSpectator
          ? "waiting"
          : "spectator";
  return serializePokerTable(table, {
    viewerPlayerId: isSpectator ? null : session.playerId,
    controllerPlayerId: session.playerId,
    viewerRole: session.role,
    spectatorView: isSpectator,
    viewerMode,
    publicView: isSpectator,
  });
}

function addSpectatorTable(playerId, tableId) {
  const tableIds = spectatorTableIdsByPlayer.get(playerId) || new Set();
  tableIds.add(tableId);
  spectatorTableIdsByPlayer.set(playerId, tableIds);
}

function removeSpectatorTable(playerId, tableId) {
  const tableIds = spectatorTableIdsByPlayer.get(playerId);
  if (!tableIds) return;
  tableIds.delete(tableId);
  if (!tableIds.size) {
    spectatorTableIdsByPlayer.delete(playerId);
  }
}

function makeRoomCode() {
  let code;
  do {
    code = Math.random().toString(36).slice(2, 8).toUpperCase();
  } while (tableIdsByRoomCode.has(code));
  return code;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(createHttpError(413, "Request body is too large."));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(createHttpError(400, "Request body must be valid JSON."));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

function serveStatic(req, res, url) {
  if (url.pathname === "/") {
    res.writeHead(302, { Location: `${APP_MOUNT}/` });
    res.end();
    return;
  }

  if (url.pathname === APP_MOUNT) {
    res.writeHead(302, { Location: `${APP_MOUNT}/` });
    res.end();
    return;
  }

  const relativePath = getStaticPath(url.pathname);
  if (!relativePath) {
    sendJson(res, 404, { error: "Not found." });
    return;
  }

  const resolvedPath = path.normalize(path.join(__dirname, relativePath));
  if (!isInsideRoot(resolvedPath, __dirname)) {
    sendJson(res, 403, { error: "Forbidden." });
    return;
  }

  fs.readFile(resolvedPath, (error, contents) => {
    if (error) {
      sendJson(res, 404, { error: "File not found." });
      return;
    }

    const extension = path.extname(resolvedPath);
    res.writeHead(200, {
      "Content-Type": contentTypes[extension] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(contents);
  });
}

function getStaticPath(pathname) {
  let relativePath = "";

  if (pathname === `${APP_MOUNT}/`) {
    return "index.html";
  }

  if (pathname.startsWith(`${APP_MOUNT}/`)) {
    relativePath = decodeURIComponent(pathname.slice(APP_MOUNT.length + 1)) || "index.html";
  } else if (!pathname.startsWith("/api/")) {
    relativePath = decodeURIComponent(pathname.slice(1)) || "index.html";
  }

  return publicFiles.has(relativePath) ? relativePath : null;
}

function isInsideRoot(filePath, rootPath) {
  const relative = path.relative(rootPath, filePath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function createHttpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  Promise.resolve()
    .then(() => {
      if (url.pathname.startsWith("/api/auth/")) {
        return handleAuthApi(req, res, url);
      }
      if (url.pathname.startsWith("/api/poker/")) {
        return handlePokerApi(req, res, url);
      }
      serveStatic(req, res, url);
      return null;
    })
    .catch((error) => {
      const status = error.status || 500;
      sendJson(res, status, {
        error: status === 500 ? "Internal server error." : error.message,
      });
      if (status === 500) {
        console.error(error);
      }
    });
});

async function startServer() {
  await userStore.ensureReservedAccounts();
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Poker server listening on http://127.0.0.1:${PORT}${APP_MOUNT}/`);
  });
}

startServer().catch((error) => {
  console.error("Unable to start Poker server.", error);
  process.exitCode = 1;
});
