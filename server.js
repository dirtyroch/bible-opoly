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
    io.to(code).emit('state', room.game.getPublicState());
    scheduleBotStep(code);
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
      if (ctx.game.hostId !== ctx.playerId) return cb({ ok: false, error: 'Only host can start rematch.' });
      if (ctx.game.phase !== 'game_over') return cb({ ok: false, error: 'Game is not over.' });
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
