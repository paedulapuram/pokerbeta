"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const {
  createPokerTable,
  performNextPokerBotAction,
  performPokerAction,
  serializePokerTable,
  startNextPokerHand,
} = require("./src/pokerEngine");

const PORT = Number(process.env.PORT || 3000);
const APP_MOUNT = "/poker";
const pokerTables = new Map();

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

async function handlePokerApi(req, res, url) {
  if (url.pathname === "/api/poker/tables") {
    if (req.method === "GET") {
      sendJson(
        res,
        200,
        [...pokerTables.values()].map((table) => serializePokerTable(table)),
      );
      return;
    }

    if (req.method === "POST") {
      const body = await readJson(req);
      const table = createPokerTable(body);
      pokerTables.set(table.id, table);
      sendJson(res, 201, serializePokerTable(table));
      return;
    }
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
    sendJson(res, 200, serializePokerTable(table));
    return;
  }

  if (req.method === "POST" && action === "actions") {
    const body = await readJson(req);
    performPokerAction(table, body);
    sendJson(res, 200, serializePokerTable(table));
    return;
  }

  if (req.method === "POST" && action === "bot-turn") {
    performNextPokerBotAction(table);
    sendJson(res, 200, serializePokerTable(table));
    return;
  }

  if (req.method === "POST" && action === "new-hand") {
    startNextPokerHand(table);
    sendJson(res, 200, serializePokerTable(table));
    return;
  }

  sendJson(res, 404, { error: "Poker API route not found." });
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
  if (pathname === `${APP_MOUNT}/`) {
    return "index.html";
  }

  if (pathname.startsWith(`${APP_MOUNT}/`)) {
    return decodeURIComponent(pathname.slice(APP_MOUNT.length + 1)) || "index.html";
  }

  if (!pathname.startsWith("/api/")) {
    return decodeURIComponent(pathname.slice(1)) || "index.html";
  }

  return null;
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

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Poker server listening on http://127.0.0.1:${PORT}${APP_MOUNT}/`);
});
