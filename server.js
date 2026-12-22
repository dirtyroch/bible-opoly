'use strict';

const http = require('http');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const { BibleOpolyGame } = require('./game/engine');
const { BOARD, COLOR_GROUPS, GROUP_NAMES, TOKENS, DEFAULT_HOUSE_RULES } = require('./game/board');

const BOT_NAMES = [
  'David (Bot)',
  'Esther (Bot)',
  'Moses (Bot)',
  'Ruth (Bot)',
  'Paul (Bot)',
  'Miriam (Bot)',
  'Daniel (Bot)',
  'Deborah (Bot)',
  'Solomon (Bot)',
];

// Unfiltered chat — only masks phone numbers, emails, and links
function sanitizeChatMessage(raw) {
  let msg = String(raw || '').trim().slice(0, 260);
  if (!msg) return '';
  // Mask emails
  msg = msg.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[email hidden]');
  // Mask URLs / domains
  msg = msg.replace(/https?:\/\/\S+/gi, '[link hidden]');
  msg = msg.replace(/\b(?:www\.)?[a-zA-Z0-9-]+\.(?:com|net|org|io|co|gov|edu|gg|me|tv|app|dev|xyz)(?:\/\S*)?\b/gi, '[link hidden]');
  // Mask phone numbers (7+ digits with optional separators)
  msg = msg.replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b/g, (m) => {
    const digits = m.replace(/\D/g, '');
    return digits.length >= 7 ? '[phone hidden]' : m;
  });
  return msg;
}

function generateRoomCode(existing) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!existing.has(code)) return code;
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

function createAppServer() {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: '*' },
  });

  const rooms = new Map(); // code -> { game, chat: [], lastActive, botTimer }

  app.use(express.static(path.join(__dirname, 'public')));

  app.get('/healthz', (req, res) => {
    res.json({
      ok: true,
      name: 'Bible-opoly',
      rooms: rooms.size,
    });
  });

  app.get('/api/meta', (req, res) => {
    res.json({
      board: BOARD,
      colorGroups: COLOR_GROUPS,
      groupNames: GROUP_NAMES,
      tokens: TOKENS,
      defaultHouseRules: DEFAULT_HOUSE_RULES,
    });
  });

  function broadcastRoom(code) {
    const room = rooms.get(code);
    if (!room) return;
    room.lastActive = Date.now();
    refreshTurnClock(code);
    io.to(code).emit('state', { ...room.game.getPublicState(), turnClock: room.turnClock || null });
    scheduleBotStep(code);
    scheduleAwayStep(code);
  }

  // ---- Optional turn timer (host setting; Quick-Deal defaults to 45 s) ----
  // Only ever takes the "neutral" official action for the player on the clock:
  // roll the dice, decline an unowned property (which starts the official auction),
  // end the turn, or pass in an auction. It never buys, builds, trades, or declares bankruptcy.
  function turnClockKey(g) {
    if (g.phase === 'lobby' || g.phase === 'game_over') return null;
    if (g.phase === 'auction' && g.auction) return `auction:${g.auction.spaceIndex}:${g.turnNumber}`;
    if (g.phase === 'debt') return null; // debt needs a real decision; never auto-resolved
    const cur = g.getCurrentPlayer();
    if (!cur || cur.isBot) return null;
    if (!['await_roll', 'await_buy', 'await_end_turn'].includes(g.phase)) return null;
    return `${g.turnNumber}:${g.currentPlayerIndex}:${g.phase}:${g.doublesCount}:${cur.inJail ? 1 : 0}:${g.canRollAgain ? 1 : 0}`;
  }

  function refreshTurnClock(code) {
    const room = rooms.get(code);
    if (!room) return;
    const g = room.game;
    const secs = Number(g.houseRules.turnTimer) || 0;
    const key = secs > 0 ? turnClockKey(g) : null;
    if (!key) {
      room.turnClock = null;
      if (room.turnTimerHandle) {
        clearTimeout(room.turnTimerHandle);
        room.turnTimerHandle = null;
      }
      return;
    }
    if (room.turnClock && room.turnClock.key === key) return;
    room.turnClock = { key, endsAt: Date.now() + secs * 1000, seconds: secs };
    if (room.turnTimerHandle) clearTimeout(room.turnTimerHandle);
    room.turnTimerHandle = setTimeout(() => {
      room.turnTimerHandle = null;
      const r = rooms.get(code);
      if (!r || !r.turnClock || r.turnClock.key !== key) return;
      if (turnClockKey(r.game) !== key) return;
      if (applyTimerAction(r.game)) {
        r.turnClock = null;
        broadcastRoom(code);
      }
    }, secs * 1000 + 50);
    if (room.turnTimerHandle.unref) room.turnTimerHandle.unref();
  }

  function applyTimerAction(g) {
    if (g.phase === 'auction' && g.auction) {
      let acted = false;
      for (const id of g.auction.activeBidderIds.slice()) {
        if (!g.auction || g.phase !== 'auction') break;
        if (id === g.auction.highestBidderId) continue;
        const p = g.getPlayer(id);
        if (p && !p.isBot && g.auction && g.auction.activeBidderIds.includes(id)) {
          if (g.passAuction(id).ok) acted = true;
        }
      }
      if (acted) g._addLog('Auto-play: bidders who did not respond passed.', 'auction');
      return acted;
    }
    const cur = g.getCurrentPlayer();
    if (!cur || cur.isBot) return false;
    const phase = g.phase;
    let res = { ok: false };
    if (phase === 'await_roll') res = g.rollDice(cur.id);
    else if (phase === 'await_buy') res = g.declineProperty(cur.id);
    else if (phase === 'await_end_turn') res = g.endTurn(cur.id);
    if (res.ok) {
      const what = phase === 'await_roll' ? 'rolled the dice' : phase === 'await_buy' ? 'declined the property' : 'ended the turn';
      g._addLog(`Auto-play for ${cur.name}: ${what}.`, 'system');
    }
    return !!res.ok;
  }

  // Players who disconnect mid-game shouldn't freeze the table: after a short grace
  // period their pending decision takes the same neutral action as the turn timer.
  function scheduleAwayStep(code) {
    const room = rooms.get(code);
    if (!room) return;
    if (room.awayTimer) {
      clearTimeout(room.awayTimer);
      room.awayTimer = null;
    }
    const g = room.game;
    if (g.phase === 'lobby' || g.phase === 'game_over') return;
    const humans = g.players.filter((p) => !p.isBot);
    if (!humans.length || humans.every((p) => !p.connected)) return; // nobody watching
    let away = false;
    if (g.phase === 'auction' && g.auction) {
      away = g.auction.activeBidderIds.some((id) => {
        const p = g.getPlayer(id);
        return id !== g.auction.highestBidderId && p && !p.isBot && !p.connected;
      });
    } else if (['await_roll', 'await_buy', 'await_end_turn'].includes(g.phase)) {
      const cur = g.getCurrentPlayer();
      away = !!(cur && !cur.isBot && !cur.connected);
    }
    if (!away) return;
    room.awayTimer = setTimeout(() => {
      room.awayTimer = null;
      const r = rooms.get(code);
      if (!r) return;
      if (applyTimerAction(r.game)) broadcastRoom(code);
    }, 20000);
    if (room.awayTimer.unref) room.awayTimer.unref();
  }

  // Human-friendly bot pacing: bots pause like people, and wait for the
  // clients' tile-by-tile hop animation before acting after a move.
  function botStepDelay(room) {
    const g = room.game;
    const prev = room.botSeenPos || {};
    let moved = 0;
    let jailed = false;
    for (const p of g.players) {
      if (prev[p.id] !== undefined && prev[p.id] !== p.position) {
        const fwd = (p.position - prev[p.id] + 40) % 40;
        const back = (prev[p.id] - p.position + 40) % 40;
        const steps = back < fwd && back <= 3 ? back : fwd;
        if (steps > moved) moved = steps;
        if (p.inJail && p.position === 10) jailed = true;
      }
    }
    room.botSeenPos = Object.fromEntries(g.players.map((p) => [p.id, p.position]));
    const between = (a, b) => Math.round(a + Math.random() * (b - a));
    if (g.isBrisk()) {
      // Brisk pacing (Quick-Deal mode or "Brisk Bots"): bots act in ~0.6–0.9 s, and only
      // wait for the (faster) hop animation after a move.
      if (moved > 0) return Math.min(1400, Math.max(650, moved * 95 + 380));
      return between(600, 900);
    }
    if (moved > 0) {
      if (jailed) return 1900;
      return Math.max(1500, moved * 180 + 700);
    }
    const cur = g.getCurrentPlayer();
    if (cur && cur.isBot && g.phase === 'await_roll') return between(1200, 1500);
    return between(1100, 1400);
  }

  function scheduleBotStep(code) {
    const room = rooms.get(code);
    if (!room) return;
    if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }
    const g = room.game;
    if (g.phase === 'lobby' || g.phase === 'game_over') return;

    const needsBot =
      g.pendingTrades.some((t) => {
        const to = g.getPlayer(t.toId);
        return to && to.isBot && !to.bankrupt;
      }) ||
      (g.phase === 'debt' && g.debt && g.getPlayer(g.debt.playerId)?.isBot) ||
      (g.phase === 'auction' &&
        g.auction &&
        g.auction.activeBidderIds.some(
          (id) => id !== g.auction.highestBidderId && g.getPlayer(id)?.isBot
        )) ||
      (g.getCurrentPlayer()?.isBot &&
        ['await_roll', 'await_buy', 'await_end_turn'].includes(g.phase));

    if (!needsBot) return;

    room.botTimer = setTimeout(() => {
      room.botTimer = null;
      const currentRoom = rooms.get(code);
      if (!currentRoom) return;
      const acted = currentRoom.game.stepBot();
      if (acted) {
        broadcastRoom(code);
      }
    }, botStepDelay(room));
  }

  // Cleanup idle rooms every 10 minutes
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      const anyConnected = room.game.players.some((p) => !p.isBot && p.connected);
      if (!anyConnected && now - room.lastActive > 30 * 60 * 1000) {
        if (room.botTimer) clearTimeout(room.botTimer);
        rooms.delete(code);
      }
    }
  }, 10 * 60 * 1000);
  cleanupInterval.unref();

  io.on('connection', (socket) => {
    socket.data = { roomCode: null, playerId: null };

    function getContext() {
      const { roomCode, playerId } = socket.data;
      if (!roomCode || !playerId) return null;
      const room = rooms.get(roomCode);
      if (!room) return null;
      return { room, game: room.game, roomCode, playerId };
    }

    socket.on('createRoom', ({ name, token, playerId }, cb = () => {}) => {
      const code = generateRoomCode(rooms);
      const game = new BibleOpolyGame({ roomCode: code });
      const pid = playerId || `p_${Math.random().toString(36).slice(2, 10)}`;
      const res = game.addPlayer({ id: pid, name, token, isBot: false, socketId: socket.id });
      if (!res.ok) return cb(res);

      rooms.set(code, { game, chat: [], lastActive: Date.now(), botTimer: null });
      socket.join(code);
      socket.data = { roomCode: code, playerId: pid };

      cb({ ok: true, roomCode: code, playerId: pid, state: game.getPublicState(), chat: [] });
      broadcastRoom(code);
    });

    // 1-tap solo: create a table, seat AI bots, apply the chosen pace, and start.
    socket.on('quickSolo', ({ name, token, playerId, bots, gameMode }, cb = () => {}) => {
      const code = generateRoomCode(rooms);
      const game = new BibleOpolyGame({ roomCode: code });
      const pid = playerId || `p_${Math.random().toString(36).slice(2, 10)}`;
      const res = game.addPlayer({ id: pid, name, token, isBot: false, socketId: socket.id });
      if (!res.ok) return cb(res);
      rooms.set(code, { game, chat: [], lastActive: Date.now(), botTimer: null });
      socket.join(code);
      socket.data = { roomCode: code, playerId: pid };
      const botCount = Math.max(1, Math.min(9, Number(bots) || 3));
      for (let i = 0; i < botCount; i++) {
        const usedNames = new Set(game.players.map((p) => p.name));
        const botName = BOT_NAMES.find((n) => !usedNames.has(n)) || `Bot ${game.players.length + 1}`;
        game.addPlayer({ id: `bot_${Math.random().toString(36).slice(2, 8)}`, name: botName, isBot: true });
      }
      game.setHouseRules(pid, { gameMode: gameMode === 'quick' ? 'quick' : 'classic' });
      const started = game.startGame(pid);
      cb({ ok: started.ok, error: started.error, roomCode: code, playerId: pid, state: game.getPublicState(), chat: [] });
      broadcastRoom(code);
    });

    socket.on('joinRoom', ({ roomCode, name, token, playerId }, cb = () => {}) => {
      const code = String(roomCode || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) return cb({ ok: false, error: `Room "${code}" not found.` });

      const pid = playerId || `p_${Math.random().toString(36).slice(2, 10)}`;
      const existing = room.game.getPlayer(pid);
      if (existing) {
        existing.socketId = socket.id;
        existing.connected = true;
        socket.join(code);
        socket.data = { roomCode: code, playerId: pid };
        cb({ ok: true, roomCode: code, playerId: pid, state: room.game.getPublicState(), chat: room.chat });
        broadcastRoom(code);
        return;
      }

      const res = room.game.addPlayer({ id: pid, name, token, isBot: false, socketId: socket.id });
      if (!res.ok) return cb(res);

      socket.join(code);
      socket.data = { roomCode: code, playerId: pid };
      cb({ ok: true, roomCode: code, playerId: pid, state: room.game.getPublicState(), chat: room.chat });
      broadcastRoom(code);
    });

    socket.on('selectToken', ({ token }, cb = () => {}) => {
      const ctx = getContext();
      if (!ctx) return cb({ ok: false, error: 'Not in a room.' });
      const res = ctx.game.updatePlayerToken(ctx.playerId, token);
      cb(res);
      if (res.ok) broadcastRoom(ctx.roomCode);
    });

    socket.on('addBot', (_, cb = () => {}) => {
      const ctx = getContext();
      if (!ctx) return cb({ ok: false, error: 'Not in a room.' });
      if (ctx.game.hostId !== ctx.playerId) return cb({ ok: false, error: 'Only host can add bots.' });
      const usedNames = new Set(ctx.game.players.map((p) => p.name));
      const botName = BOT_NAMES.find((n) => !usedNames.has(n)) || `Bot ${ctx.game.players.length + 1}`;
      const botId = `bot_${Math.random().toString(36).slice(2, 8)}`;
      const res = ctx.game.addPlayer({ id: botId, name: botName, isBot: true });
      cb(res);
      if (res.ok) broadcastRoom(ctx.roomCode);
    });

    socket.on('removePlayer', ({ targetId }, cb = () => {}) => {
      const ctx = getContext();
      if (!ctx) return cb({ ok: false, error: 'Not in a room.' });
      if (ctx.game.hostId !== ctx.playerId && targetId !== ctx.playerId) {
        return cb({ ok: false, error: 'Only host can remove other players.' });
      }
      const res = ctx.game.removePlayer(targetId);
      cb(res);
      if (res.ok) broadcastRoom(ctx.roomCode);
    });

    socket.on('updateHouseRules', (patch, cb = () => {}) => {
      const ctx = getContext();
      if (!ctx) return cb({ ok: false, error: 'Not in a room.' });
      const res = ctx.game.setHouseRules(ctx.playerId, patch || {});
      cb(res);
      if (res.ok) broadcastRoom(ctx.roomCode);
    });

    socket.on('startGame', (_, cb = () => {}) => {
      const ctx = getContext();
      if (!ctx) return cb({ ok: false, error: 'Not in a room.' });
      const res = ctx.game.startGame(ctx.playerId);
      cb(res);
      if (res.ok) broadcastRoom(ctx.roomCode);
    });

    socket.on('rematch', (_, cb = () => {}) => {
      const ctx = getContext();
      if (!ctx) return cb({ ok: false, error: 'Not in a room.' });
      if (ctx.game.phase !== 'game_over') return cb({ ok: false, error: 'Game is not over.' });
      // Quick Rematch: any seated player can start it (1 click, same table & settings).
      if (ctx.room.rematchStarting) return cb({ ok: true });
      ctx.room.rematchStarting = true;
      setTimeout(() => { ctx.room.rematchStarting = false; }, 1500);
      ctx.game.phase = 'lobby';
      const res = ctx.game.startGame(ctx.playerId);
      cb(res);
      if (res.ok) broadcastRoom(ctx.roomCode);
    });

    // Gameplay actions
    const actions = {
      rollDice: (g, pid) => g.rollDice(pid),
      payJailFine: (g, pid) => g.payJailFine(pid),
      useJailCard: (g, pid) => g.useJailCard(pid),
      buyProperty: (g, pid) => g.buyProperty(pid),
      declineProperty: (g, pid) => g.declineProperty(pid),
      placeBid: (g, pid, data) => g.placeBid(pid, data?.amount),
      passAuction: (g, pid) => g.passAuction(pid),
      buildHouse: (g, pid, data) => g.buildHouse(pid, data?.spaceIndex),
      sellHouse: (g, pid, data) => g.sellHouse(pid, data?.spaceIndex),
      mortgageProperty: (g, pid, data) => g.mortgageProperty(pid, data?.spaceIndex),
      unmortgageProperty: (g, pid, data) => g.unmortgageProperty(pid, data?.spaceIndex),
      proposeTrade: (g, pid, data) => g.proposeTrade(pid, data || {}),
      acceptTrade: (g, pid, data) => g.acceptTrade(pid, data?.tradeId),
      declineTrade: (g, pid, data) => g.declineTrade(pid, data?.tradeId),
      payDebt: (g, pid) => g.payDebt(pid),
      declareBankruptcy: (g, pid) => g.declareBankruptcy(pid),
      endTurn: (g, pid) => g.endTurn(pid),
    };

    for (const [event, fn] of Object.entries(actions)) {
      socket.on(event, (data, cb = () => {}) => {
        const ctx = getContext();
        if (!ctx) return cb({ ok: false, error: 'Not in a room.' });
        const res = fn(ctx.game, ctx.playerId, data);
        cb(res);
        if (res.ok) broadcastRoom(ctx.roomCode);
      });
    }

    socket.on('chat', ({ text }, cb = () => {}) => {
      const ctx = getContext();
      if (!ctx) return cb({ ok: false, error: 'Not in a room.' });
      const clean = sanitizeChatMessage(text);
      if (!clean) return cb({ ok: false, error: 'Empty message.' });
      const sender = ctx.game.getPlayer(ctx.playerId);
      const entry = {
        id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        senderId: ctx.playerId,
        senderName: sender ? sender.name : 'Player',
        token: sender ? sender.token : 'dove',
        text: clean,
        at: Date.now(),
      };
      ctx.room.chat.push(entry);
      if (ctx.room.chat.length > 100) ctx.room.chat = ctx.room.chat.slice(-100);
      io.to(ctx.roomCode).emit('chatMessage', entry);
      cb({ ok: true });
    });

    socket.on('disconnect', () => {
      const ctx = getContext();
      if (!ctx) return;
      const p = ctx.game.getPlayer(ctx.playerId);
      if (p) {
        p.connected = false;
        broadcastRoom(ctx.roomCode);
      }
    });
  });

  return { app, server, io, rooms, sanitizeChatMessage };
}

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  const { server } = createAppServer();
  server.listen(PORT, () => {
    console.log(`Bible-opoly listening on http://localhost:${PORT}`);
  });
}

module.exports = { createAppServer, sanitizeChatMessage };
