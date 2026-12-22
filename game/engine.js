'use strict';

const {
  BOARD,
  COLOR_GROUPS,
  RAILROADS,
  UTILITIES,
  PURCHASABLE_TYPES,
  TOKENS,
  DEFAULT_HOUSE_RULES,
  GROUP_NAMES,
} = require('./board');
const { PROPHECY_CARDS, MANNA_CARDS } = require('./cards');

function shuffle(arr, rng = Math.random) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

class BibleOpolyGame {
  constructor(options = {}) {
    this.roomCode = options.roomCode || 'BIBLE';
    this.rng = options.rng || Math.random;
    this.diceFn =
      options.diceFn ||
      (() => [
        Math.floor(this.rng() * 6) + 1,
        Math.floor(this.rng() * 6) + 1,
      ]);

    this.houseRules = { ...DEFAULT_HOUSE_RULES, ...(options.houseRules || {}) };
    this.phase = 'lobby';
    this.players = [];
    this.hostId = null;
    this.currentPlayerIndex = 0;
    this.turnNumber = 0;
    this.doublesCount = 0;
    this.canRollAgain = false;
    this.lastDice = null;
    this.lastCard = null;
    this.lastSound = null;

    this.bankHouses = 32;
    this.bankHotels = 12;
    this.freeParkingPot = 0;

    this.properties = {};
    for (const space of BOARD) {
      if (PURCHASABLE_TYPES.has(space.type)) {
        this.properties[space.index] = {
          index: space.index,
          ownerId: null,
          houses: 0, // 0..4 = Chapels, 5 = Temple (Hotel)
          mortgaged: false,
          justReceivedMortgaged: false,
        };
      }
    }

    this.chanceDeck = [];
    this.chestDeck = [];

    this.pendingBuySpace = null;
    this.auction = null;
    this.bankruptcyAuctionQueue = [];
    this.debt = null;
    this.pendingCharges = [];
    this.pendingMoveAfterDebt = null;
    this.pendingTrades = [];
    this.tradeSeq = 1;
    this.winnerId = null;
    this.log = [];
    this.eventSeq = 0;
    this.lastEvent = null;
    this.dealtProperties = {};
  }

  _freshStats() {
    return {
      rentCollected: 0,
      biggestRent: 0,
      rentsCollected: 0,
      propsBought: 0,
      trades: 0,
      jailVisits: 0,
      jailEscapes: 0,
      buildingsBuilt: 0,
      auctionsWon: 0,
    };
  }

  _stat(playerId, key, amount = 1) {
    const p = this.getPlayer(playerId);
    if (!p) return;
    if (!p.stats) p.stats = this._freshStats();
    p.stats[key] = (p.stats[key] || 0) + amount;
  }

  // Celebration events for clients (rent paid, property bought, monopoly completed).
  _emitEvent(kind, data = {}) {
    this.eventSeq += 1;
    this.lastEvent = { seq: this.eventSeq, kind, ...data };
  }

  _monopolySnapshot() {
    const snap = {};
    for (const p of this.players) {
      snap[p.id] = Object.keys(COLOR_GROUPS).filter((g) => this.hasMonopoly(p.id, g));
    }
    return snap;
  }

  _checkNewMonopolies(before) {
    if (!before) return;
    for (const p of this.players) {
      if (p.bankrupt) continue;
      for (const g of Object.keys(COLOR_GROUPS)) {
        if (this.hasMonopoly(p.id, g) && !(before[p.id] || []).includes(g)) {
          this._addLog(`🎉 ${p.name} completed the ${GROUP_NAMES[g] || g} color set — a Monopoly!`, 'property');
          this._emitEvent('monopoly', { playerId: p.id, playerName: p.name, group: g, groupName: GROUP_NAMES[g] || g });
          this._emitSound('jackpot');
        }
      }
    }
  }

  _addLog(text, type = 'info') {
    this.log.push({
      id: this.log.length + 1,
      text,
      type,
      at: Date.now(),
    });
    if (this.log.length > 120) {
      this.log = this.log.slice(-120);
    }
  }

  _emitSound(name) {
    this.lastSound = { name, seq: (this.lastSound ? this.lastSound.seq : 0) + 1 };
  }

  getPlayer(playerId) {
    return this.players.find((p) => p.id === playerId) || null;
  }

  getCurrentPlayer() {
    return this.players[this.currentPlayerIndex] || null;
  }

  getSolventPlayers() {
    return this.players.filter((p) => !p.bankrupt);
  }

  addPlayer({ id, name, token, isBot = false, socketId = null }) {
    if (this.phase !== 'lobby') {
      return { ok: false, error: 'Game has already started.' };
    }
    if (this.players.length >= 10) {
      return { ok: false, error: 'Room is full (max 10 players).' };
    }
    const existing = this.getPlayer(id);
    if (existing) {
      existing.socketId = socketId;
      existing.connected = true;
      return { ok: true, player: existing };
    }

    const usedTokens = new Set(this.players.map((p) => p.token));
    let chosenToken = token;
    if (!chosenToken || !TOKENS.some((t) => t.id === chosenToken) || usedTokens.has(chosenToken)) {
      const free = TOKENS.find((t) => !usedTokens.has(t.id));
      chosenToken = free ? free.id : TOKENS[0].id;
    }

    const cleanName = String(name || 'Player').trim().slice(0, 20) || 'Player';
    const player = {
      id,
      name: cleanName,
      token: chosenToken,
      isBot: !!isBot,
      socketId,
      connected: true,
      cash: this.houseRules.startingCash,
      position: 0,
      inJail: false,
      jailTurns: 0,
      jailCards: [], // array of 'chance' | 'chest'
      bankrupt: false,
      stats: this._freshStats(),
    };

    this.players.push(player);
    if (!this.hostId && !isBot) {
      this.hostId = player.id;
    } else if (!this.hostId) {
      this.hostId = player.id;
    }
    this._addLog(`${player.name} joined the table.`, 'system');
    return { ok: true, player };
  }

  removePlayer(playerId) {
    if (this.phase !== 'lobby') {
      return { ok: false, error: 'Cannot remove players after game start.' };
    }
    const idx = this.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return { ok: false, error: 'Player not found.' };
    const [removed] = this.players.splice(idx, 1);
    if (this.hostId === playerId) {
      const nextHuman = this.players.find((p) => !p.isBot) || this.players[0] || null;
      this.hostId = nextHuman ? nextHuman.id : null;
    }
    this._addLog(`${removed.name} left the lobby.`, 'system');
    return { ok: true };
  }

  updatePlayerToken(playerId, tokenId) {
    if (this.phase !== 'lobby') {
      return { ok: false, error: 'Cannot change token after game start.' };
    }
    const player = this.getPlayer(playerId);
    if (!player) return { ok: false, error: 'Player not found.' };
    if (!TOKENS.some((t) => t.id === tokenId)) {
      return { ok: false, error: 'Invalid token.' };
    }
    if (this.players.some((p) => p.id !== playerId && p.token === tokenId)) {
      return { ok: false, error: 'That token is already taken.' };
    }
    player.token = tokenId;
    return { ok: true };
  }

  setHouseRules(playerId, patch) {
    if (this.phase !== 'lobby') {
      return { ok: false, error: 'House rules can only be changed in the lobby.' };
    }
    if (playerId !== this.hostId) {
      return { ok: false, error: 'Only the host can change house rules.' };
    }
    const allowedCash = [1500, 2000, 2500];
    const next = { ...this.houseRules };
    const boolKeys = [
      'freeParkingJackpot',
      'freeParkingBase500',
      'doubleGo',
      'noAuctions',
      'noRentInJail',
      'snakeEyesBonus',
      'fastStart',
      'briskBots',
    ];
    for (const k of boolKeys) {
      if (typeof patch[k] === 'boolean') next[k] = patch[k];
    }
    if (!next.freeParkingJackpot) {
      next.freeParkingBase500 = false;
    }
    if (patch.startingCash !== undefined) {
      const val = Number(patch.startingCash);
      if (allowedCash.includes(val)) next.startingCash = val;
    }
    // Game pace: 'classic' (exact official setup) or 'quick' (official Quick-Deal short game:
    // each player is dealt 2 Title Deeds and pays the Bank their printed prices).
    if (patch.gameMode === 'classic' || patch.gameMode === 'quick') {
      next.gameMode = patch.gameMode;
      if (patch.gameMode === 'quick' && patch.turnTimer === undefined && !next.turnTimer) next.turnTimer = 45;
      if (patch.gameMode === 'classic' && patch.turnTimer === undefined) next.turnTimer = 0;
    }
    if (patch.turnTimer !== undefined) {
      const t = Number(patch.turnTimer);
      if ([0, 30, 45, 60, 90].includes(t)) next.turnTimer = t;
    }
    if (patch.quickDealCount !== undefined) {
      const c = Number(patch.quickDealCount);
      if ([2, 3].includes(c)) next.quickDealCount = c;
    }
    this.houseRules = next;
    for (const p of this.players) {
      p.cash = next.startingCash;
    }
    return { ok: true, houseRules: this.houseRules };
  }

  startGame(playerId) {
    if (this.phase !== 'lobby') {
      return { ok: false, error: 'Game already started.' };
    }
    if (playerId && playerId !== this.hostId) {
      return { ok: false, error: 'Only the host can start the game.' };
    }
    if (this.players.length < 2) {
      return { ok: false, error: 'Need at least 2 players to start.' };
    }

    this.bankHouses = 32;
    this.bankHotels = 12;
    this.freeParkingPot =
      this.houseRules.freeParkingJackpot && this.houseRules.freeParkingBase500 ? 500 : 0;

    for (const p of this.players) {
      p.cash = this.houseRules.startingCash;
      p.position = 0;
      p.inJail = false;
      p.jailTurns = 0;
      p.jailCards = [];
      p.bankrupt = false;
      p.stats = this._freshStats();
    }
    this.dealtProperties = {};
    this.lastEvent = null;

    for (const key of Object.keys(this.properties)) {
      this.properties[key].ownerId = null;
      this.properties[key].houses = 0;
      this.properties[key].mortgaged = false;
      this.properties[key].justReceivedMortgaged = false;
    }

    this.chanceDeck = shuffle(PROPHECY_CARDS.map((c) => c.id), this.rng);
    this.chestDeck = shuffle(MANNA_CARDS.map((c) => c.id), this.rng);

    if (this.houseRules.gameMode === 'quick') {
      // Official Monopoly "Quick Game" / short-game setup: the Banker shuffles the Title Deed
      // cards and deals two (or three) to each player; each player immediately pays the Bank
      // the price printed on the deeds received. All other rules stay official.
      const count = this.houseRules.quickDealCount === 3 ? 3 : 2;
      const deck = shuffle(Object.keys(this.properties).map(Number), this.rng);
      for (const p of this.players) {
        const dealt = [];
        let cost = 0;
        for (let i = 0; i < count && deck.length > 0; i++) {
          const idx = deck.pop();
          this.properties[idx].ownerId = p.id;
          dealt.push(idx);
          cost += BOARD[idx].price;
        }
        p.cash -= cost;
        this.dealtProperties[p.id] = dealt;
        this._addLog(
          `Quick-Deal: ${p.name} was dealt ${dealt.map((i) => BOARD[i].name).join(' & ')} and paid $${cost} to the Bank.`,
          'system'
        );
      }
      this._emitEvent('deal', {});
    } else if (this.houseRules.fastStart) {
      const allProps = shuffle(Object.keys(this.properties).map(Number), this.rng);
      for (const p of this.players) {
        const dealt = [];
        for (let i = 0; i < 2 && allProps.length > 0; i++) {
          const idx = allProps.pop();
          this.properties[idx].ownerId = p.id;
          dealt.push(BOARD[idx].name);
        }
        if (dealt.length > 0) {
          this._addLog(`Fast Start: ${p.name} received ${dealt.join(' & ')}.`, 'system');
        }
      }
    }

    this.currentPlayerIndex = 0;
    this.turnNumber = 1;
    this.doublesCount = 0;
    this.canRollAgain = false;
    this.phase = 'await_roll';
    this.lastDice = null;
    this.lastCard = null;
    this.winnerId = null;

    this._addLog(
      `Game started! ${this.getCurrentPlayer().name} goes first.`,
      'turn'
    );
    this._emitSound('start');
    return { ok: true };
  }

  // ---- Ownership & Rent Helpers ----

  hasMonopoly(playerId, group) {
    const indices = COLOR_GROUPS[group];
    if (!indices) return false;
    return indices.every((idx) => this.properties[idx].ownerId === playerId);
  }

  groupHasMortgaged(group) {
    const indices = COLOR_GROUPS[group];
    if (!indices) return false;
    return indices.some((idx) => this.properties[idx].mortgaged);
  }

  groupHasHouses(group) {
    const indices = COLOR_GROUPS[group];
    if (!indices) return false;
    return indices.some((idx) => this.properties[idx].houses > 0);
  }

  countOwnedInList(playerId, indices) {
    return indices.filter((idx) => this.properties[idx].ownerId === playerId).length;
  }

  calculateRent(spaceIndex, diceTotal = 7, opts = {}) {
    const space = BOARD[spaceIndex];
    const prop = this.properties[spaceIndex];
    if (!prop || !prop.ownerId || prop.mortgaged) return 0;

    const owner = this.getPlayer(prop.ownerId);
    if (!owner || owner.bankrupt) return 0;
    if (this.houseRules.noRentInJail && owner.inJail) return 0;

    if (space.type === 'property') {
      if (prop.houses === 0) {
        const base = space.rent[0];
        return this.hasMonopoly(owner.id, space.group) ? base * 2 : base;
      }
      return space.rent[prop.houses];
    }

    if (space.type === 'railroad') {
      const count = this.countOwnedInList(owner.id, RAILROADS);
      const base = 25 * Math.pow(2, Math.max(0, count - 1)); // 25, 50, 100, 200
      return opts.railroadMultiplier ? base * opts.railroadMultiplier : base;
    }

    if (space.type === 'utility') {
      if (opts.utilityMultiplier) {
        return diceTotal * opts.utilityMultiplier;
      }
      const count = this.countOwnedInList(owner.id, UTILITIES);
      const mult = count >= 2 ? 10 : 4;
      return diceTotal * mult;
    }

    return 0;
  }

  // ---- Turn Actions ----

  payJailFine(playerId) {
    const player = this.getCurrentPlayer();
    if (!player || player.id !== playerId) {
      return { ok: false, error: 'Not your turn.' };
    }
    if (this.phase !== 'await_roll') {
      return { ok: false, error: 'Can only pay bail before rolling.' };
    }
    if (!player.inJail) {
      return { ok: false, error: "You are not in the Lion's Den." };
    }
    if (player.cash < 50) {
      return { ok: false, error: 'You need $50 to pay the fine.' };
    }
    player.cash -= 50;
    if (this.houseRules.freeParkingJackpot) {
      this.freeParkingPot += 50;
    }
    player.inJail = false;
    player.jailTurns = 0;
    this._stat(player.id, 'jailEscapes');
    this._addLog(`${player.name} paid $50 to leave the Lion's Den.`, 'jail');
    this._emitSound('buy');
    return { ok: true };
  }

  useJailCard(playerId) {
    const player = this.getCurrentPlayer();
    if (!player || player.id !== playerId) {
      return { ok: false, error: 'Not your turn.' };
    }
    if (this.phase !== 'await_roll') {
      return { ok: false, error: 'Can only use a card before rolling.' };
    }
    if (!player.inJail) {
      return { ok: false, error: "You are not in the Lion's Den." };
    }
    if (player.jailCards.length === 0) {
      return { ok: false, error: "You have no Get Out of the Lion's Den Free card." };
    }
    const deck = player.jailCards.shift();
    if (deck === 'chance') {
      this.chanceDeck.push('ch_goojf');
    } else {
      this.chestDeck.push('cc_goojf');
    }
    player.inJail = false;
    player.jailTurns = 0;
    this._stat(player.id, 'jailEscapes');
    this._addLog(`${player.name} used a Get Out of the Lion's Den Free card!`, 'jail');
    this._emitSound('card');
    return { ok: true };
  }

  rollDice(playerId) {
    const player = this.getCurrentPlayer();
    if (!player || player.id !== playerId) {
      return { ok: false, error: 'Not your turn.' };
    }
    if (this.phase !== 'await_roll') {
      return { ok: false, error: 'Cannot roll dice right now.' };
    }

    const [d1, d2] = this.diceFn();
    const total = d1 + d2;
    const isDoubles = d1 === d2;
    this.lastDice = [d1, d2];
    this.lastCard = null;
    this._emitSound('dice');

    // House rule: Snake Eyes Bonus ($100 on 1+1)
    if (this.houseRules.snakeEyesBonus && d1 === 1 && d2 === 1) {
      player.cash += 100;
      this._addLog(`Snake Eyes! ${player.name} rolled 1+1 and collected $100 bonus!`, 'bonus');
    }

    // In Lion's Den (Jail)
    if (player.inJail) {
      if (isDoubles) {
        player.inJail = false;
        player.jailTurns = 0;
        this.doublesCount = 0;
        this.canRollAgain = false; // Official rule: no extra roll after doubles out of Jail
        this._stat(player.id, 'jailEscapes');
        this._addLog(
          `${player.name} rolled doubles (${d1}+${d2}) and escaped the Lion's Den!`,
          'jail'
        );
        this._movePlayerBy(player, total);
        this._resolveSpace(player, { diceTotal: total });
        return { ok: true, dice: [d1, d2] };
      }

      player.jailTurns += 1;
      if (player.jailTurns < 3) {
        this._addLog(
          `${player.name} rolled ${d1}+${d2} (attempt ${player.jailTurns}/3) and remains in the Lion's Den.`,
          'jail'
        );
        this.canRollAgain = false;
        this.phase = 'await_end_turn';
        return { ok: true, dice: [d1, d2] };
      }

      // 3rd failed roll: MUST pay $50 fine and move total
      player.inJail = false;
      this._stat(player.id, 'jailEscapes');
      player.jailTurns = 0;
      this.canRollAgain = false;
      this._addLog(
        `${player.name} rolled ${d1}+${d2} on turn 3 in the Lion's Den and must pay the $50 fine.`,
        'jail'
      );
      if (player.cash >= 50) {
        player.cash -= 50;
        if (this.houseRules.freeParkingJackpot) {
          this.freeParkingPot += 50;
        }
        this._movePlayerBy(player, total);
        this._resolveSpace(player, { diceTotal: total });
      } else {
        this.pendingMoveAfterDebt = { playerId: player.id, steps: total };
        this._enterDebt(player, 50, 'bank', "Lion's Den 3rd-turn fine", true);
      }
      return { ok: true, dice: [d1, d2] };
    }

    // Normal roll
    if (isDoubles) {
      this.doublesCount += 1;
      if (this.doublesCount >= 3) {
        this._sendToJail(player, `Rolled three consecutive doubles (${d1}+${d2})`);
        this.canRollAgain = false;
        this.doublesCount = 0;
        this.phase = 'await_end_turn';
        return { ok: true, dice: [d1, d2] };
      }
      this.canRollAgain = true;
      this._addLog(`${player.name} rolled doubles (${d1}+${d2} = ${total})!`, 'roll');
    } else {
      this.doublesCount = 0;
      this.canRollAgain = false;
      this._addLog(`${player.name} rolled ${d1}+${d2} = ${total}.`, 'roll');
    }

    this._movePlayerBy(player, total);
    this._resolveSpace(player, { diceTotal: total });
    return { ok: true, dice: [d1, d2] };
  }

  _movePlayerBy(player, steps) {
    const oldPos = player.position;
    let newPos = (oldPos + steps) % 40;
    if (newPos < 0) newPos += 40;

    if (steps > 0 && oldPos + steps >= 40) {
      const landedOnGo = newPos === 0;
      const salary = landedOnGo && this.houseRules.doubleGo ? 400 : 200;
      player.cash += salary;
      this._addLog(
        landedOnGo && this.houseRules.doubleGo
          ? `${player.name} landed on Genesis (GO) and collected $${salary} (Double GO)!`
          : `${player.name} passed Genesis (GO) and collected $${salary}.`,
        'bonus'
      );
    }
    player.position = newPos;
  }

  _movePlayerTo(player, targetIndex, collectGo = true) {
    const oldPos = player.position;
    if (collectGo && targetIndex <= oldPos) {
      const landedOnGo = targetIndex === 0;
      const salary = landedOnGo && this.houseRules.doubleGo ? 400 : 200;
      player.cash += salary;
      this._addLog(
        landedOnGo && this.houseRules.doubleGo
          ? `${player.name} reached Genesis (GO) and collected $${salary} (Double GO)!`
          : `${player.name} passed Genesis (GO) and collected $${salary}.`,
        'bonus'
      );
    }
    player.position = targetIndex;
  }

  _sendToJail(player, reason) {
    player.position = 10;
    player.inJail = true;
    player.jailTurns = 0;
    this._stat(player.id, 'jailVisits');
    this.doublesCount = 0;
    this.canRollAgain = false;
    this._addLog(`${player.name} was sent to the Lion's Den! (${reason})`, 'jail');
    this._emitSound('jail');
  }

  _resolveSpace(player, opts = {}) {
    const space = BOARD[player.position];
    const diceTotal = opts.diceTotal || (this.lastDice ? this.lastDice[0] + this.lastDice[1] : 7);

    if (space.type === 'go') {
      this._finishStep();
      return;
    }

    if (space.type === 'jail') {
      this._addLog(`${player.name} is just visiting the Lion's Den.`, 'info');
      this._finishStep();
      return;
    }

    if (space.type === 'free_parking') {
      if (this.houseRules.freeParkingJackpot && this.freeParkingPot > 0) {
        const won = this.freeParkingPot;
        player.cash += won;
        this.freeParkingPot = this.houseRules.freeParkingBase500 ? 500 : 0;
        this._addLog(`${player.name} landed on Sabbath Rest and collected the $${won} Jackpot!`, 'bonus');
        this._emitSound('jackpot');
      } else {
        this._addLog(`${player.name} rests on Sabbath Rest.`, 'info');
      }
      this._finishStep();
      return;
    }

    if (space.type === 'go_to_jail') {
      this._sendToJail(player, "Landed on Go to Lion's Den");
      this.phase = 'await_end_turn';
      return;
    }

    if (space.type === 'tax') {
      this._addLog(`${player.name} landed on ${space.name} (Pay $${space.amount}).`, 'tax');
      this._chargePlayer(player, space.amount, 'bank', space.name, true);
      return;
    }

    if (space.type === 'chance') {
      this._drawCard(player, 'chance');
      return;
    }

    if (space.type === 'chest') {
      this._drawCard(player, 'chest');
      return;
    }

    if (PURCHASABLE_TYPES.has(space.type)) {
      const prop = this.properties[space.index];
      if (!prop.ownerId) {
        this.pendingBuySpace = space.index;
        this.phase = 'await_buy';
        this._addLog(
          `${player.name} landed on unowned ${space.name} ($${space.price}).`,
          'property'
        );
        return;
      }

      if (prop.ownerId === player.id) {
        this._addLog(`${player.name} landed on their own property, ${space.name}.`, 'info');
        this._finishStep();
        return;
      }

      const owner = this.getPlayer(prop.ownerId);
      if (prop.mortgaged) {
        this._addLog(`${space.name} is mortgaged — no rent owed.`, 'info');
        this._finishStep();
        return;
      }
      if (this.houseRules.noRentInJail && owner.inJail) {
        this._addLog(
          `${owner.name} is in the Lion's Den — no rent collected on ${space.name}.`,
          'info'
        );
        this._finishStep();
        return;
      }

      let effectiveDice = diceTotal;
      if (space.type === 'utility' && opts.utilityMultiplier === 10) {
        const [u1, u2] = this.diceFn();
        effectiveDice = u1 + u2;
        this.lastDice = [u1, u2];
        this._addLog(
          `${player.name} rolled ${u1}+${u2} = ${effectiveDice} for ${space.name} (10× = $${effectiveDice * 10}).`,
          'rent'
        );
      }

      const rent = this.calculateRent(space.index, effectiveDice, opts);
      this._addLog(
        `${player.name} owes $${rent} rent to ${owner.name} for ${space.name}.`,
        'rent'
      );
      this._chargePlayer(player, rent, owner.id, `Rent for ${space.name}`, false);
    }
  }

  _drawCard(player, deckType) {
    const deck = deckType === 'chance' ? this.chanceDeck : this.chestDeck;
    const catalog = deckType === 'chance' ? PROPHECY_CARDS : MANNA_CARDS;
    const cardId = deck.shift();
    const card = catalog.find((c) => c.id === cardId);
    if (!card) {
      this._finishStep();
      return;
    }

    this.lastCard = { ...card, drawnBy: player.name };
    this._emitSound('card');
    this._addLog(
      `${player.name} drew ${deckType === 'chance' ? 'Prophecy' : 'Manna Chest'}: "${card.title}" — ${card.text}`,
      'card'
    );

    if (card.action === 'goojf') {
      player.jailCards.push(deckType);
      this._finishStep();
      return;
    }

    // All non-GOOJF cards immediately return to the bottom of their deck
    deck.push(cardId);

    if (card.action === 'collect') {
      player.cash += card.amount;
      this._finishStep();
      return;
    }

    if (card.action === 'pay') {
      this._chargePlayer(player, card.amount, 'bank', card.title, true);
      return;
    }

    if (card.action === 'go_to_jail') {
      this._sendToJail(player, card.title);
      this.phase = 'await_end_turn';
      return;
    }

    if (card.action === 'move_to') {
      this._movePlayerTo(player, card.target, card.collectGo);
      this._resolveSpace(player);
      return;
    }

    if (card.action === 'move_relative') {
      this._movePlayerBy(player, card.steps);
      this._resolveSpace(player);
      return;
    }

    if (card.action === 'nearest_railroad') {
      const pos = player.position;
      let target = RAILROADS.find((r) => r > pos);
      if (target === undefined) target = RAILROADS[0];
      this._movePlayerTo(player, target, true);
      this._resolveSpace(player, { railroadMultiplier: 2 });
      return;
    }

    if (card.action === 'nearest_utility') {
      const pos = player.position;
      let target = UTILITIES.find((u) => u > pos);
      if (target === undefined) target = UTILITIES[0];
      this._movePlayerTo(player, target, true);
      this._resolveSpace(player, { utilityMultiplier: 10 });
      return;
    }

    if (card.action === 'repairs') {
      let houses = 0;
      let hotels = 0;
      for (const prop of Object.values(this.properties)) {
        if (prop.ownerId === player.id) {
          if (prop.houses === 5) hotels += 1;
          else houses += prop.houses;
        }
      }
      const total = houses * card.houseCost + hotels * card.hotelCost;
      if (total > 0) {
        this._addLog(
          `${player.name} pays $${total} for repairs (${houses} Chapels, ${hotels} Temples).`,
          'tax'
        );
        this._chargePlayer(player, total, 'bank', card.title, true);
      } else {
        this._addLog(`${player.name} has no buildings to repair ($0).`, 'info');
        this._finishStep();
      }
      return;
    }

    if (card.action === 'pay_each_player') {
      const others = this.getSolventPlayers().filter((p) => p.id !== player.id);
      if (others.length === 0) {
        this._finishStep();
        return;
      }
      for (const other of others) {
        this.pendingCharges.push({
          payerId: player.id,
          creditorId: other.id,
          amount: card.amount,
          reason: card.title,
          addToPot: false,
        });
      }
      this._processPendingCharges();
      return;
    }

    if (card.action === 'collect_from_each_player') {
      const others = this.getSolventPlayers().filter((p) => p.id !== player.id);
      if (others.length === 0) {
        this._finishStep();
        return;
      }
      for (const other of others) {
        this.pendingCharges.push({
          payerId: other.id,
          creditorId: player.id,
          amount: card.amount,
          reason: card.title,
          addToPot: false,
        });
      }
      this._processPendingCharges();
      return;
    }

    this._finishStep();
  }

  _recordRent(payerId, creditorId, amount, reason) {
    if (creditorId === 'bank' || !/^Rent/.test(String(reason || ''))) return;
    this._stat(creditorId, 'rentCollected', amount);
    this._stat(creditorId, 'rentsCollected');
    const c = this.getPlayer(creditorId);
    if (c && c.stats && amount > c.stats.biggestRent) c.stats.biggestRent = amount;
    const payer = this.getPlayer(payerId);
    this._emitEvent('rent', {
      playerId: creditorId,
      playerName: c ? c.name : '',
      payerId,
      payerName: payer ? payer.name : '',
      amount,
    });
  }

  _processPendingCharges() {
    while (this.pendingCharges.length > 0) {
      const charge = this.pendingCharges.shift();
      const payer = this.getPlayer(charge.payerId);
      if (!payer || payer.bankrupt) continue;
      if (payer.cash >= charge.amount) {
        payer.cash -= charge.amount;
        this._recordRent(payer.id, charge.creditorId, charge.amount, charge.reason);
        if (charge.creditorId === 'bank') {
          if (charge.addToPot && this.houseRules.freeParkingJackpot) {
            this.freeParkingPot += charge.amount;
          }
        } else {
          const creditor = this.getPlayer(charge.creditorId);
          if (creditor && !creditor.bankrupt) creditor.cash += charge.amount;
        }
      } else {
        this._enterDebt(payer, charge.amount, charge.creditorId, charge.reason, charge.addToPot);
        return;
      }
    }
    this._finishStep();
  }

  _chargePlayer(player, amount, creditorId, reason, addToPot = false) {
    if (amount <= 0) {
      this._finishStep();
      return;
    }
    if (player.cash >= amount) {
      player.cash -= amount;
      this._recordRent(player.id, creditorId, amount, reason);
      if (creditorId === 'bank') {
        if (addToPot && this.houseRules.freeParkingJackpot) {
          this.freeParkingPot += amount;
        }
      } else {
        const creditor = this.getPlayer(creditorId);
        if (creditor && !creditor.bankrupt) {
          creditor.cash += amount;
        }
      }
      this._emitSound('buy');
      this._finishStep();
    } else {
      this._enterDebt(player, amount, creditorId, reason, addToPot);
    }
  }

  _enterDebt(player, amount, creditorId, reason, addToPot = false) {
    this.debt = {
      playerId: player.id,
      amount,
      creditorId,
      reason,
      addToPot,
    };
    this.phase = 'debt';
    this._emitSound('gasp');
    this._addLog(
      `${player.name} owes $${amount} (${reason}) and must raise funds or declare bankruptcy.`,
      'debt'
    );
  }

  _finishStep() {
    if (this._checkGameOver()) return;

    if (this.pendingCharges.length > 0) {
      this._processPendingCharges();
      return;
    }

    const current = this.getCurrentPlayer();
    if (!current || current.bankrupt) {
      this._advanceToNextPlayer();
      return;
    }

    if (this.canRollAgain && !current.inJail) {
      this.phase = 'await_roll';
      this._addLog(`${current.name} rolled doubles — roll again!`, 'turn');
    } else {
      this.phase = 'await_end_turn';
    }
  }

  // ---- Buying & Auctions ----

  buyProperty(playerId) {
    const player = this.getCurrentPlayer();
    if (!player || player.id !== playerId) {
      return { ok: false, error: 'Not your turn.' };
    }
    if (this.phase !== 'await_buy' || this.pendingBuySpace === null) {
      return { ok: false, error: 'No property available to buy.' };
    }
    const space = BOARD[this.pendingBuySpace];
    const prop = this.properties[space.index];
    if (player.cash < space.price) {
      return { ok: false, error: 'Not enough cash to buy this property.' };
    }

    player.cash -= space.price;
    const monoBefore = this._monopolySnapshot();
    prop.ownerId = player.id;
    this.pendingBuySpace = null;
    this._stat(player.id, 'propsBought');
    this._emitEvent('buy', { playerId: player.id, playerName: player.name, spaceIndex: space.index, spaceName: space.name, amount: space.price });
    this._addLog(`${player.name} bought ${space.name} for $${space.price}.`, 'property');
    this._checkNewMonopolies(monoBefore);
    this._emitSound('buy');
    this._finishStep();
    return { ok: true };
  }

  declineProperty(playerId) {
    const player = this.getCurrentPlayer();
    if (!player || player.id !== playerId) {
      return { ok: false, error: 'Not your turn.' };
    }
    if (this.phase !== 'await_buy' || this.pendingBuySpace === null) {
      return { ok: false, error: 'No property to decline.' };
    }
    const spaceIndex = this.pendingBuySpace;
    this.pendingBuySpace = null;

    if (this.houseRules.noAuctions) {
      this._addLog(
        `${player.name} declined ${BOARD[spaceIndex].name} (No Auctions rule — remains unowned).`,
        'property'
      );
      this._finishStep();
      return { ok: true };
    }

    this._addLog(
      `${player.name} declined ${BOARD[spaceIndex].name} — Auction begins!`,
      'auction'
    );
    this._startAuction(spaceIndex, 'decline');
    return { ok: true };
  }

  _startAuction(spaceIndex, origin = 'decline') {
    const bidders = this.getSolventPlayers()
      .filter((p) => p.cash >= 1)
      .map((p) => p.id);

    if (bidders.length === 0) {
      this._addLog(`No one can bid on ${BOARD[spaceIndex].name} — remains unowned.`, 'auction');
      this._afterAuctionComplete(origin);
      return;
    }

    this.auction = {
      spaceIndex,
      origin,
      highestBid: 0,
      highestBidderId: null,
      activeBidderIds: bidders,
      passedIds: [],
    };
    this.phase = 'auction';
    this._emitSound('turn');
  }

  placeBid(playerId, amount) {
    if (this.phase !== 'auction' || !this.auction) {
      return { ok: false, error: 'No auction in progress.' };
    }
    const a = this.auction;
    if (!a.activeBidderIds.includes(playerId)) {
      return { ok: false, error: 'You are not an active bidder in this auction.' };
    }
    const player = this.getPlayer(playerId);
    const bid = Math.floor(Number(amount));
    const minBid = Math.max(1, a.highestBid + 1);
    if (!Number.isFinite(bid) || bid < minBid) {
      return { ok: false, error: `Bid must be at least $${minBid}.` };
    }
    if (bid > player.cash) {
      return { ok: false, error: 'You cannot bid more cash than you have.' };
    }

    a.highestBid = bid;
    a.highestBidderId = playerId;
    this._addLog(`${player.name} bid $${bid} for ${BOARD[a.spaceIndex].name}.`, 'auction');
    this._emitSound('tap');

    // Auto-pass players who can no longer afford to outbid
    const stillActive = [];
    for (const id of a.activeBidderIds) {
      const p = this.getPlayer(id);
      if (id === playerId || (p && !p.bankrupt && p.cash > a.highestBid)) {
        stillActive.push(id);
      } else {
        a.passedIds.push(id);
      }
    }
    a.activeBidderIds = stillActive;

    this._checkAuctionResolution();
    return { ok: true };
  }

  passAuction(playerId) {
    if (this.phase !== 'auction' || !this.auction) {
      return { ok: false, error: 'No auction in progress.' };
    }
    const a = this.auction;
    if (!a.activeBidderIds.includes(playerId)) {
      return { ok: false, error: 'You have already passed.' };
    }
    if (a.highestBidderId === playerId && a.activeBidderIds.length > 1) {
      return { ok: false, error: 'You are the current highest bidder.' };
    }
    a.activeBidderIds = a.activeBidderIds.filter((id) => id !== playerId);
    a.passedIds.push(playerId);
    const p = this.getPlayer(playerId);
    this._addLog(`${p.name} passed on ${BOARD[a.spaceIndex].name}.`, 'auction');

    this._checkAuctionResolution();
    return { ok: true };
  }

  _checkAuctionResolution() {
    const a = this.auction;
    if (!a) return;

    const doneWithWinner =
      a.highestBidderId !== null &&
      a.activeBidderIds.length === 1 &&
      a.activeBidderIds[0] === a.highestBidderId;

    const doneNoWinner = a.activeBidderIds.length === 0;

    if (!doneWithWinner && !doneNoWinner) return;

    const { spaceIndex, origin, highestBid, highestBidderId } = a;
    this.auction = null;

    if (highestBidderId) {
      const winner = this.getPlayer(highestBidderId);
      winner.cash -= highestBid;
      const monoBeforeAuction = this._monopolySnapshot();
      this.properties[spaceIndex].ownerId = winner.id;
      this._stat(winner.id, 'propsBought');
      this._stat(winner.id, 'auctionsWon');
      this._emitEvent('buy', { playerId: winner.id, playerName: winner.name, spaceIndex, spaceName: BOARD[spaceIndex].name, amount: highestBid, auction: true });
      this._addLog(
        `Sold! ${winner.name} won ${BOARD[spaceIndex].name} at auction for $${highestBid}!`,
        'auction'
      );
      this._emitSound('buy');
      this._checkNewMonopolies(monoBeforeAuction);
    } else {
      this._addLog(`No bids — ${BOARD[spaceIndex].name} remains unowned.`, 'auction');
    }

    this._afterAuctionComplete(origin);
  }

  _afterAuctionComplete(origin) {
    if (this.bankruptcyAuctionQueue.length > 0) {
      const nextSpace = this.bankruptcyAuctionQueue.shift();
      this._addLog(`Bankruptcy Auction: ${BOARD[nextSpace].name} is up for bid!`, 'auction');
      this._startAuction(nextSpace, origin);
      return;
    }

    if (origin === 'bankruptcy') {
      const current = this.getCurrentPlayer();
      if (!current || current.bankrupt) {
        this._advanceToNextPlayer();
      } else {
        this._finishStep();
      }
    } else {
      this._finishStep();
    }
  }

  // ---- Building, Selling, Mortgaging ----

  canBuildHouse(playerId, spaceIndex) {
    if (this.phase === 'lobby' || this.phase === 'game_over') {
      return { ok: false, error: 'Game is not active.' };
    }
    const player = this.getPlayer(playerId);
    if (!player || player.bankrupt) return { ok: false, error: 'Invalid player.' };
    const space = BOARD[spaceIndex];
    const prop = this.properties[spaceIndex];
    if (!space || space.type !== 'property' || !prop) {
      return { ok: false, error: 'You can only build on color properties.' };
    }
    if (prop.ownerId !== playerId) return { ok: false, error: 'You do not own this property.' };
    if (!this.hasMonopoly(playerId, space.group)) {
      return { ok: false, error: 'You must own all properties in this color group first.' };
    }
    if (this.groupHasMortgaged(space.group)) {
      return { ok: false, error: 'Cannot build while any property in this color group is mortgaged.' };
    }
    if (prop.houses >= 5) {
      return { ok: false, error: 'Already has a Temple (Hotel).' };
    }
    const groupProps = COLOR_GROUPS[space.group].map((i) => this.properties[i]);
    const minH = Math.min(...groupProps.map((p) => p.houses));
    if (prop.houses > minH) {
      return { ok: false, error: 'Must build evenly across the color group.' };
    }
    if (prop.houses < 4 && this.bankHouses < 1) {
      return { ok: false, error: 'Housing shortage! No Chapels (Houses) left in the Bank.' };
    }
    if (prop.houses === 4 && this.bankHotels < 1) {
      return { ok: false, error: 'No Temples (Hotels) left in the Bank.' };
    }
    if (player.cash < space.houseCost) {
      return { ok: false, error: `Need $${space.houseCost} to build.` };
    }
    return { ok: true };
  }

  buildHouse(playerId, spaceIndex) {
    const check = this.canBuildHouse(playerId, spaceIndex);
    if (!check.ok) return check;
    const player = this.getPlayer(playerId);
    const space = BOARD[spaceIndex];
    const prop = this.properties[spaceIndex];

    player.cash -= space.houseCost;
    if (prop.houses === 4) {
      prop.houses = 5;
      this.bankHotels -= 1;
      this.bankHouses += 4;
      this._stat(player.id, 'buildingsBuilt');
      this._addLog(`${player.name} built a Temple (Hotel) on ${space.name} for $${space.houseCost}!`, 'build');
      this._emitSound('build_temple');
    } else {
      prop.houses += 1;
      this.bankHouses -= 1;
      this._stat(player.id, 'buildingsBuilt');
      this._addLog(
        `${player.name} built Chapel #${prop.houses} on ${space.name} (${prop.houses} house${prop.houses === 1 ? '' : 's'}) for $${space.houseCost}.`,
        'build'
      );
      this._emitSound('build_chapel');
    }
    return { ok: true };
  }

  canSellHouse(playerId, spaceIndex) {
    if (this.phase === 'lobby' || this.phase === 'game_over') {
      return { ok: false, error: 'Game is not active.' };
    }
    const player = this.getPlayer(playerId);
    if (!player || player.bankrupt) return { ok: false, error: 'Invalid player.' };
    const space = BOARD[spaceIndex];
    const prop = this.properties[spaceIndex];
    if (!space || space.type !== 'property' || !prop) {
      return { ok: false, error: 'Invalid property.' };
    }
    if (prop.ownerId !== playerId) return { ok: false, error: 'You do not own this property.' };
    if (prop.houses <= 0) return { ok: false, error: 'No buildings to sell here.' };

    const groupProps = COLOR_GROUPS[space.group].map((i) => this.properties[i]);
    const maxH = Math.max(...groupProps.map((p) => p.houses));
    if (prop.houses < maxH) {
      return { ok: false, error: 'Must sell buildings evenly across the color group.' };
    }
    return { ok: true };
  }

  sellHouse(playerId, spaceIndex) {
    const check = this.canSellHouse(playerId, spaceIndex);
    if (!check.ok) return check;
    const player = this.getPlayer(playerId);
    const space = BOARD[spaceIndex];
    const prop = this.properties[spaceIndex];
    const refundPerLevel = Math.floor(space.houseCost / 2);

    if (prop.houses === 5) {
      if (this.bankHouses >= 4) {
        prop.houses = 4;
        this.bankHotels += 1;
        this.bankHouses -= 4;
        player.cash += refundPerLevel;
        this._addLog(
          `${player.name} sold a Temple on ${space.name} (now 4 houses) for $${refundPerLevel}.`,
          'build'
        );
      } else {
        // Official housing shortage downgrade: convert all hotels in group down evenly using available bank houses
        const groupIndices = COLOR_GROUPS[space.group];
        const groupProps = groupIndices.map((i) => this.properties[i]);
        let hotelsReturned = 0;
        let currentHouseTokens = 0;
        let oldLevels = 0;
        for (const gp of groupProps) {
          oldLevels += gp.houses;
          if (gp.houses === 5) hotelsReturned += 1;
          else currentHouseTokens += gp.houses;
        }
        const totalHousesPool = currentHouseTokens + this.bankHouses;
        const targetPerProp = Math.min(4, Math.floor(totalHousesPool / groupProps.length));
        const usedHouses = targetPerProp * groupProps.length;
        const newBankHouses = totalHousesPool - usedHouses;
        const levelsSold = oldLevels - usedHouses;

        for (const gp of groupProps) {
          gp.houses = targetPerProp;
        }
        this.bankHotels += hotelsReturned;
        this.bankHouses = newBankHouses;
        const refund = levelsSold * refundPerLevel;
        player.cash += refund;
        this._addLog(
          `Housing shortage downgrade: ${player.name} sold ${levelsSold} building levels across ${space.group} for $${refund}.`,
          'build'
        );
      }
    } else {
      prop.houses -= 1;
      this.bankHouses += 1;
      player.cash += refundPerLevel;
      this._addLog(
        `${player.name} sold a Chapel on ${space.name} (now ${prop.houses} house${prop.houses === 1 ? '' : 's'}) for $${refundPerLevel}.`,
        'build'
      );
    }
    this._emitSound('tap');
    return { ok: true };
  }

  mortgageProperty(playerId, spaceIndex) {
    if (this.phase === 'lobby' || this.phase === 'game_over') {
      return { ok: false, error: 'Game is not active.' };
    }
    const player = this.getPlayer(playerId);
    const space = BOARD[spaceIndex];
    const prop = this.properties[spaceIndex];
    if (!player || player.bankrupt || !space || !prop) {
      return { ok: false, error: 'Invalid property.' };
    }
    if (prop.ownerId !== playerId) return { ok: false, error: 'You do not own this property.' };
    if (prop.mortgaged) return { ok: false, error: 'Already mortgaged.' };
    if (space.type === 'property' && this.groupHasHouses(space.group)) {
      return { ok: false, error: 'Sell all Chapels/Temples in this color group before mortgaging.' };
    }
    prop.mortgaged = true;
    prop.justReceivedMortgaged = false;
    player.cash += space.mortgage;
    this._addLog(`${player.name} mortgaged ${space.name} for $${space.mortgage}.`, 'mortgage');
    this._emitSound('tap');
    return { ok: true };
  }

  unmortgageCost(spaceIndex) {
    const space = BOARD[spaceIndex];
    const prop = this.properties[spaceIndex];
    if (!space || !prop) return 0;
    if (prop.justReceivedMortgaged) return space.mortgage;
    return Math.ceil(space.mortgage * 1.1);
  }

  unmortgageProperty(playerId, spaceIndex) {
    if (this.phase === 'lobby' || this.phase === 'game_over') {
      return { ok: false, error: 'Game is not active.' };
    }
    const player = this.getPlayer(playerId);
    const space = BOARD[spaceIndex];
    const prop = this.properties[spaceIndex];
    if (!player || player.bankrupt || !space || !prop) {
      return { ok: false, error: 'Invalid property.' };
    }
    if (prop.ownerId !== playerId) return { ok: false, error: 'You do not own this property.' };
    if (!prop.mortgaged) return { ok: false, error: 'Property is not mortgaged.' };
    const cost = this.unmortgageCost(spaceIndex);
    if (player.cash < cost) {
      return { ok: false, error: `Need $${cost} to unmortgage ${space.name}.` };
    }
    player.cash -= cost;
    prop.mortgaged = false;
    prop.justReceivedMortgaged = false;
    this._addLog(`${player.name} unmortgaged ${space.name} for $${cost}.`, 'mortgage');
    this._emitSound('buy');
    return { ok: true };
  }

  // ---- Trading ----

  proposeTrade(fromId, payload) {
    if (this.phase === 'lobby' || this.phase === 'game_over') {
      return { ok: false, error: 'Game is not active.' };
    }
    const from = this.getPlayer(fromId);
    const to = this.getPlayer(payload.toId);
    if (!from || !to || from.bankrupt || to.bankrupt || from.id === to.id) {
      return { ok: false, error: 'Invalid trade partner.' };
    }

    const offerCash = Math.max(0, Math.floor(Number(payload.offerCash || 0)));
    const requestCash = Math.max(0, Math.floor(Number(payload.requestCash || 0)));
    const offerProps = Array.from(new Set((payload.offerProperties || []).map(Number)));
    const requestProps = Array.from(new Set((payload.requestProperties || []).map(Number)));
    const offerJailCards = Math.max(0, Math.floor(Number(payload.offerJailCards || 0)));
    const requestJailCards = Math.max(0, Math.floor(Number(payload.requestJailCards || 0)));

    if (
      offerCash === 0 &&
      requestCash === 0 &&
      offerProps.length === 0 &&
      requestProps.length === 0 &&
      offerJailCards === 0 &&
      requestJailCards === 0
    ) {
      return { ok: false, error: 'Trade must include at least one item.' };
    }

    const validation = this._validateTradeTerms(from, to, {
      offerCash,
      requestCash,
      offerProps,
      requestProps,
      offerJailCards,
      requestJailCards,
    });
    if (!validation.ok) return validation;

    const trade = {
      id: `t${this.tradeSeq++}`,
      fromId: from.id,
      toId: to.id,
      offerCash,
      requestCash,
      offerProperties: offerProps,
      requestProperties: requestProps,
      offerJailCards,
      requestJailCards,
      createdAt: Date.now(),
    };

    this.pendingTrades.push(trade);
    this._addLog(`${from.name} proposed a trade to ${to.name}.`, 'trade');
    this._emitSound('trade_offer');
    return { ok: true, trade };
  }

  _validateTradeTerms(from, to, terms) {
    if (terms.offerCash > from.cash) return { ok: false, error: 'You do not have enough cash.' };
    if (terms.requestCash > to.cash) return { ok: false, error: `${to.name} does not have enough cash.` };
    if (terms.offerJailCards > from.jailCards.length) {
      return { ok: false, error: "You don't have enough Get Out of the Lion's Den Free cards." };
    }
    if (terms.requestJailCards > to.jailCards.length) {
      return { ok: false, error: `${to.name} doesn't have enough Get Out of the Lion's Den Free cards.` };
    }
    for (const idx of terms.offerProps) {
      const prop = this.properties[idx];
      const space = BOARD[idx];
      if (!prop || prop.ownerId !== from.id) {
        return { ok: false, error: `You do not own ${space ? space.name : idx}.` };
      }
      if (space.type === 'property' && this.groupHasHouses(space.group)) {
        return { ok: false, error: `Cannot trade ${space.name} while its color group has buildings.` };
      }
    }
    for (const idx of terms.requestProps) {
      const prop = this.properties[idx];
      const space = BOARD[idx];
      if (!prop || prop.ownerId !== to.id) {
        return { ok: false, error: `${to.name} does not own ${space ? space.name : idx}.` };
      }
      if (space.type === 'property' && this.groupHasHouses(space.group)) {
        return { ok: false, error: `Cannot trade ${space.name} while its color group has buildings.` };
      }
    }
    return { ok: true };
  }

  acceptTrade(playerId, tradeId) {
    const idx = this.pendingTrades.findIndex((t) => t.id === tradeId);
    if (idx === -1) return { ok: false, error: 'Trade not found.' };
    const trade = this.pendingTrades[idx];
    if (trade.toId !== playerId) return { ok: false, error: 'Only the recipient can accept this trade.' };

    const from = this.getPlayer(trade.fromId);
    const to = this.getPlayer(trade.toId);
    if (!from || !to || from.bankrupt || to.bankrupt) {
      this.pendingTrades.splice(idx, 1);
      return { ok: false, error: 'Trade is no longer valid.' };
    }

    const check = this._validateTradeTerms(from, to, {
      offerCash: trade.offerCash,
      requestCash: trade.requestCash,
      offerProps: trade.offerProperties,
      requestProps: trade.requestProperties,
      offerJailCards: trade.offerJailCards,
      requestJailCards: trade.requestJailCards,
    });
    if (!check.ok) {
      this.pendingTrades.splice(idx, 1);
      return check;
    }

    // Check 10% mortgage transfer interest for both recipients
    let fromMortgageFee = 0;
    for (const pIdx of trade.requestProperties) {
      if (this.properties[pIdx].mortgaged) {
        fromMortgageFee += Math.ceil(BOARD[pIdx].mortgage * 0.1);
      }
    }
    let toMortgageFee = 0;
    for (const pIdx of trade.offerProperties) {
      if (this.properties[pIdx].mortgaged) {
        toMortgageFee += Math.ceil(BOARD[pIdx].mortgage * 0.1);
      }
    }
    if (from.cash - trade.offerCash + trade.requestCash < fromMortgageFee) {
      return {
        ok: false,
        error: `${from.name} needs $${fromMortgageFee} to cover the 10% mortgaged property transfer fee.`,
      };
    }
    if (to.cash - trade.requestCash + trade.offerCash < toMortgageFee) {
      return {
        ok: false,
        error: `${to.name} needs $${toMortgageFee} to cover the 10% mortgaged property transfer fee.`,
      };
    }

    this.pendingTrades.splice(idx, 1);

    // Execute transfers
    from.cash = from.cash - trade.offerCash + trade.requestCash - fromMortgageFee;
    to.cash = to.cash - trade.requestCash + trade.offerCash - toMortgageFee;
    if (this.houseRules.freeParkingJackpot) {
      this.freeParkingPot += fromMortgageFee + toMortgageFee;
    }

    const monoBeforeTrade = this._monopolySnapshot();
    for (const pIdx of trade.offerProperties) {
      this.properties[pIdx].ownerId = to.id;
      if (this.properties[pIdx].mortgaged) {
        this.properties[pIdx].justReceivedMortgaged = true;
      }
    }
    for (const pIdx of trade.requestProperties) {
      this.properties[pIdx].ownerId = from.id;
      if (this.properties[pIdx].mortgaged) {
        this.properties[pIdx].justReceivedMortgaged = true;
      }
    }
    for (let i = 0; i < trade.offerJailCards; i++) {
      to.jailCards.push(from.jailCards.shift());
    }
    for (let i = 0; i < trade.requestJailCards; i++) {
      from.jailCards.push(to.jailCards.shift());
    }

    this._stat(from.id, 'trades');
    this._stat(to.id, 'trades');
    this._addLog(`${to.name} accepted the trade with ${from.name}!`, 'trade');
    this._checkNewMonopolies(monoBeforeTrade);
    this._emitSound('trade_accept');
    return { ok: true };
  }

  declineTrade(playerId, tradeId) {
    const idx = this.pendingTrades.findIndex((t) => t.id === tradeId);
    if (idx === -1) return { ok: false, error: 'Trade not found.' };
    const trade = this.pendingTrades[idx];
    if (trade.toId !== playerId && trade.fromId !== playerId) {
      return { ok: false, error: 'Not authorized for this trade.' };
    }
    this.pendingTrades.splice(idx, 1);
    const actor = this.getPlayer(playerId);
    this._addLog(
      `${actor.name} ${trade.fromId === playerId ? 'canceled' : 'declined'} the trade.`,
      'trade'
    );
    this._emitSound('trade_decline');
    return { ok: true };
  }

  // ---- Debt & Bankruptcy ----

  payDebt(playerId) {
    if (this.phase !== 'debt' || !this.debt) {
      return { ok: false, error: 'No debt to settle.' };
    }
    if (this.debt.playerId !== playerId) {
      return { ok: false, error: 'Not your debt.' };
    }
    const player = this.getPlayer(playerId);
    if (player.cash < this.debt.amount) {
      return { ok: false, error: `Still need $${this.debt.amount - player.cash} more to pay.` };
    }

    const { amount, creditorId, reason, addToPot } = this.debt;
    this.debt = null;
    player.cash -= amount;
    this._recordRent(player.id, creditorId, amount, reason);
    if (creditorId === 'bank') {
      if (addToPot && this.houseRules.freeParkingJackpot) {
        this.freeParkingPot += amount;
      }
    } else {
      const creditor = this.getPlayer(creditorId);
      if (creditor && !creditor.bankrupt) creditor.cash += amount;
    }

    this._addLog(`${player.name} settled their $${amount} debt (${reason}).`, 'buy');
    this._emitSound('buy');

    if (this.pendingMoveAfterDebt && this.pendingMoveAfterDebt.playerId === player.id) {
      const { steps } = this.pendingMoveAfterDebt;
      this.pendingMoveAfterDebt = null;
      this._movePlayerBy(player, steps);
      this._resolveSpace(player, { diceTotal: steps });
      return { ok: true };
    }

    this._finishStep();
    return { ok: true };
  }

  declareBankruptcy(playerId) {
    const player = this.getPlayer(playerId);
    if (!player || player.bankrupt) {
      return { ok: false, error: 'Player already bankrupt.' };
    }

    let creditorId = 'bank';
    if (this.phase === 'debt' && this.debt && this.debt.playerId === playerId) {
      creditorId = this.debt.creditorId;
      this.debt = null;
      this.pendingMoveAfterDebt = null;
    } else {
      const current = this.getCurrentPlayer();
      if (!current || current.id !== playerId) {
        return { ok: false, error: 'Can only resign on your own turn or when in debt.' };
      }
    }

    // Cancel any pending trades involving this player
    this.pendingTrades = this.pendingTrades.filter(
      (t) => t.fromId !== playerId && t.toId !== playerId
    );

    player.bankrupt = true;
    this._emitSound('gasp');

    const ownedIndices = Object.values(this.properties)
      .filter((p) => p.ownerId === playerId)
      .map((p) => p.index);

    if (creditorId !== 'bank') {
      const creditor = this.getPlayer(creditorId);
      // Sell all buildings back to Bank at 50%, proceeds go to creditor
      let liquidation = 0;
      for (const idx of ownedIndices) {
        const prop = this.properties[idx];
        const space = BOARD[idx];
        if (prop.houses > 0) {
          if (prop.houses === 5) {
            this.bankHotels += 1;
            liquidation += 5 * Math.floor(space.houseCost / 2);
          } else {
            this.bankHouses += prop.houses;
            liquidation += prop.houses * Math.floor(space.houseCost / 2);
          }
          prop.houses = 0;
        }
      }

      const cashTransferred = Math.max(0, player.cash) + liquidation;
      player.cash = 0;
      creditor.cash += cashTransferred;

      let mortgageInterestOwed = 0;
      for (const idx of ownedIndices) {
        const prop = this.properties[idx];
        prop.ownerId = creditor.id;
        if (prop.mortgaged) {
          prop.justReceivedMortgaged = true;
          mortgageInterestOwed += Math.ceil(BOARD[idx].mortgage * 0.1);
        }
      }
      while (player.jailCards.length > 0) {
        creditor.jailCards.push(player.jailCards.shift());
      }

      this._addLog(
        `${player.name} declared bankruptcy to ${creditor.name}! ($${cashTransferred} & ${ownedIndices.length} properties transferred.)`,
        'bankrupt'
      );

      if (this._checkGameOver()) return { ok: true };

      if (mortgageInterestOwed > 0) {
        if (creditor.cash >= mortgageInterestOwed) {
          creditor.cash -= mortgageInterestOwed;
          if (this.houseRules.freeParkingJackpot) {
            this.freeParkingPot += mortgageInterestOwed;
          }
          this._addLog(
            `${creditor.name} paid $${mortgageInterestOwed} (10% interest) on inherited mortgaged properties.`,
            'mortgage'
          );
        } else {
          this._enterDebt(
            creditor,
            mortgageInterestOwed,
            'bank',
            '10% interest on inherited mortgaged properties',
            true
          );
          return { ok: true };
        }
      }

      const current = this.getCurrentPlayer();
      if (!current || current.bankrupt) {
        this._advanceToNextPlayer();
      } else {
        this._finishStep();
      }
      return { ok: true };
    }

    // Bankruptcy to Bank: return buildings, GOOJF cards, unmortgage properties and auction them!
    player.cash = 0;
    while (player.jailCards.length > 0) {
      const deck = player.jailCards.shift();
      if (deck === 'chance') this.chanceDeck.push('ch_goojf');
      else this.chestDeck.push('cc_goojf');
    }

    for (const idx of ownedIndices) {
      const prop = this.properties[idx];
      if (prop.houses === 5) this.bankHotels += 1;
      else if (prop.houses > 0) this.bankHouses += prop.houses;
      prop.houses = 0;
      prop.ownerId = null;
      prop.mortgaged = false;
      prop.justReceivedMortgaged = false;
    }

    this._addLog(
      `${player.name} declared bankruptcy to the Bank! (${ownedIndices.length} properties returned.)`,
      'bankrupt'
    );

    if (this._checkGameOver()) return { ok: true };

    if (ownedIndices.length > 0 && !this.houseRules.noAuctions) {
      this.bankruptcyAuctionQueue.push(...ownedIndices);
      const first = this.bankruptcyAuctionQueue.shift();
      this._addLog(`Bankruptcy Auction: ${BOARD[first].name} is up for bid!`, 'auction');
      this._startAuction(first, 'bankruptcy');
      return { ok: true };
    }

    const current = this.getCurrentPlayer();
    if (!current || current.bankrupt) {
      this._advanceToNextPlayer();
    } else {
      this._finishStep();
    }
    return { ok: true };
  }

  _checkGameOver() {
    const solvent = this.getSolventPlayers();
    if (solvent.length <= 1) {
      this.phase = 'game_over';
      this.winnerId = solvent[0] ? solvent[0].id : null;
      if (solvent[0]) {
        this._addLog(`🏆 ${solvent[0].name} wins Bible-opoly!`, 'victory');
        this._emitSound('victory');
      }
      return true;
    }
    return false;
  }

  endTurn(playerId) {
    const player = this.getCurrentPlayer();
    if (!player || player.id !== playerId) {
      return { ok: false, error: 'Not your turn.' };
    }
    if (this.phase !== 'await_end_turn') {
      return { ok: false, error: 'Cannot end turn right now.' };
    }
    this._advanceToNextPlayer();
    return { ok: true };
  }

  _advanceToNextPlayer() {
    if (this._checkGameOver()) return;

    // Clear justReceivedMortgaged flags at turn boundary
    for (const prop of Object.values(this.properties)) {
      prop.justReceivedMortgaged = false;
    }

    const n = this.players.length;
    let next = (this.currentPlayerIndex + 1) % n;
    for (let i = 0; i < n; i++) {
      if (!this.players[next].bankrupt) break;
      next = (next + 1) % n;
    }
    this.currentPlayerIndex = next;
    this.turnNumber += 1;
    this.doublesCount = 0;
    this.canRollAgain = false;
    this.phase = 'await_roll';
    this._emitSound('turn');
    this._addLog(`It is now ${this.players[next].name}'s turn.`, 'turn');
  }

  // ---- Smart AI Bot Decision Step ----

  stepBot() {
    if (this.phase === 'lobby' || this.phase === 'game_over') return false;

    // 1. Bot responding to an incoming trade offer
    for (const trade of this.pendingTrades.slice()) {
      const target = this.getPlayer(trade.toId);
      if (target && target.isBot && !target.bankrupt) {
        const offeredVal =
          trade.offerCash +
          trade.offerJailCards * 45 +
          trade.offerProperties.reduce((s, i) => s + BOARD[i].price, 0);
        const requestedVal =
          trade.requestCash +
          trade.requestJailCards * 50 +
          trade.requestProperties.reduce((s, i) => s + BOARD[i].price, 0);
        if (offeredVal >= requestedVal * 1.05) {
          const res = this.acceptTrade(target.id, trade.id);
          if (!res.ok) this.declineTrade(target.id, trade.id);
        } else {
          this.declineTrade(target.id, trade.id);
        }
        return true;
      }
    }

    // 2. Bot in debt
    if (this.phase === 'debt' && this.debt) {
      const debtor = this.getPlayer(this.debt.playerId);
      if (debtor && debtor.isBot) {
        if (debtor.cash >= this.debt.amount) {
          this.payDebt(debtor.id);
          return true;
        }
        // Try selling a house first
        const sellable = Object.values(this.properties).find(
          (p) => p.ownerId === debtor.id && p.houses > 0 && this.canSellHouse(debtor.id, p.index).ok
        );
        if (sellable) {
          this.sellHouse(debtor.id, sellable.index);
          return true;
        }
        // Try mortgaging a property
        const mortgageable = Object.values(this.properties).find(
          (p) =>
            p.ownerId === debtor.id &&
            !p.mortgaged &&
            (BOARD[p.index].type !== 'property' || !this.groupHasHouses(BOARD[p.index].group))
        );
        if (mortgageable) {
          this.mortgageProperty(debtor.id, mortgageable.index);
          return true;
        }
        // Cannot raise funds -> declare bankruptcy
        this.declareBankruptcy(debtor.id);
        return true;
      }
      return false;
    }

    // 3. Bot in auction
    if (this.phase === 'auction' && this.auction) {
      const a = this.auction;
      const space = BOARD[a.spaceIndex];
      for (const id of a.activeBidderIds) {
        const bot = this.getPlayer(id);
        if (!bot || !bot.isBot) continue;
        if (a.highestBidderId === bot.id) continue;

        // Estimate value: higher if it completes a monopoly
        let maxWilling = Math.floor(space.price * 0.9);
        if (space.type === 'property') {
          const grp = COLOR_GROUPS[space.group];
          const owned = grp.filter((i) => this.properties[i].ownerId === bot.id).length;
          if (owned === grp.length - 1) maxWilling = Math.floor(space.price * 1.25);
        }
        const reserve = Math.min(150, Math.floor(bot.cash * 0.25));
        const ceiling = Math.min(maxWilling, bot.cash - reserve);
        const nextBid = Math.max(1, a.highestBid + Math.min(15, Math.max(5, Math.floor(space.price * 0.05))));

        if (a.highestBid + 1 <= ceiling) {
          const bid = Math.min(ceiling, Math.max(a.highestBid + 1, nextBid));
          this.placeBid(bot.id, bid);
        } else {
          this.passAuction(bot.id);
        }
        return true;
      }
      return false;
    }

    // 4. Current player is a bot
    const current = this.getCurrentPlayer();
    if (!current || !current.isBot || current.bankrupt) return false;

    if (this.phase === 'await_roll') {
      if (current.inJail) {
        if (current.jailCards.length > 0) {
          this.useJailCard(current.id);
          return true;
        }
        // Pay $50 early-game when plenty of unowned properties remain
        const unownedCount = Object.values(this.properties).filter((p) => !p.ownerId).length;
        if (unownedCount > 8 && current.cash >= 200) {
          this.payJailFine(current.id);
          return true;
        }
      }
      this.rollDice(current.id);
      return true;
    }

    if (this.phase === 'await_buy' && this.pendingBuySpace !== null) {
      const space = BOARD[this.pendingBuySpace];
      if (current.cash >= space.price + 60 || (current.cash >= space.price && space.price <= 200)) {
        this.buyProperty(current.id);
      } else {
        this.declineProperty(current.id);
      }
      return true;
    }

    if (this.phase === 'await_end_turn') {
      // Unmortgage if flush
      const mort = Object.values(this.properties).find(
        (p) => p.ownerId === current.id && p.mortgaged && current.cash >= this.unmortgageCost(p.index) + 250
      );
      if (mort) {
        this.unmortgageProperty(current.id, mort.index);
        return true;
      }
      // Build houses evenly if owning a monopoly and having surplus cash
      for (const prop of Object.values(this.properties)) {
        if (prop.ownerId === current.id && this.canBuildHouse(current.id, prop.index).ok) {
          const cost = BOARD[prop.index].houseCost;
          if (current.cash >= cost + 220) {
            this.buildHouse(current.id, prop.index);
            return true;
          }
        }
      }
      this.endTurn(current.id);
      return true;
    }

    return false;
  }

  netWorth(playerId) {
    const p = this.getPlayer(playerId);
    if (!p || p.bankrupt) return 0;
    let total = p.cash;
    for (const prop of Object.values(this.properties)) {
      if (prop.ownerId !== playerId) continue;
      const sp = BOARD[prop.index];
      total += prop.mortgaged ? Math.floor(sp.price / 2) : sp.price;
      if (prop.houses > 0 && sp.houseCost) {
        // A Temple counts as the 4 Chapels plus the Temple upgrade (5 x cost).
        total += prop.houses * sp.houseCost;
      }
    }
    return total;
  }

  colorSetProgress(playerId) {
    return Object.keys(COLOR_GROUPS).map((g) => {
      const idx = COLOR_GROUPS[g];
      return {
        group: g,
        name: GROUP_NAMES[g] || g,
        owned: idx.filter((i) => this.properties[i].ownerId === playerId).length,
        total: idx.length,
      };
    });
  }

  computeAwards() {
    if (this.phase !== 'game_over') return [];
    const awards = [];
    const pool = this.players;
    const pick = (scoreFn) => {
      let best = null;
      let bestScore = 0;
      for (const p of pool) {
        const v = scoreFn(p);
        if (v > bestScore) {
          bestScore = v;
          best = p;
        }
      }
      return best ? { player: best, value: bestScore } : null;
    };
    const st = (p) => p.stats || this._freshStats();
    const propsOf = (p) => Object.values(this.properties).filter((pr) => pr.ownerId === p.id).length;
    const setsOf = (p) => Object.keys(COLOR_GROUPS).filter((g) => this.hasMonopoly(p.id, g)).length;
    const buildingsOf = (p) =>
      Object.values(this.properties)
        .filter((pr) => pr.ownerId === p.id)
        .reduce((s, pr) => s + pr.houses, 0);

    const kb = pick((p) => setsOf(p) * 100 + buildingsOf(p) * 10 + propsOf(p));
    if (kb) {
      awards.push({
        id: 'kingdom',
        title: 'Kingdom Builder',
        playerId: kb.player.id,
        playerName: kb.player.name,
        detail: `${setsOf(kb.player)} color set${setsOf(kb.player) === 1 ? '' : 's'} · ${buildingsOf(kb.player)} building${buildingsOf(kb.player) === 1 ? '' : 's'} · ${propsOf(kb.player)} properties`,
      });
    }
    const rc = pick((p) => st(p).rentCollected);
    if (rc) {
      awards.push({
        id: 'rent',
        title: 'Biggest Rent Collector',
        playerId: rc.player.id,
        playerName: rc.player.name,
        detail: `$${rc.value.toLocaleString('en-US')} rent collected · biggest single rent $${st(rc.player).biggestRent.toLocaleString('en-US')}`,
      });
    }
    const mt = pick((p) => st(p).trades);
    if (mt) {
      awards.push({
        id: 'trader',
        title: 'Master Trader',
        playerId: mt.player.id,
        playerName: mt.player.name,
        detail: `${mt.value} trade${mt.value === 1 ? '' : 's'} completed`,
      });
    }
    const ld = pick((p) => st(p).jailEscapes * 10 + st(p).jailVisits);
    if (ld) {
      awards.push({
        id: 'den',
        title: "Lion's Den Survivor",
        playerId: ld.player.id,
        playerName: ld.player.name,
        detail: `${st(ld.player).jailVisits} visit${st(ld.player).jailVisits === 1 ? '' : 's'} · ${st(ld.player).jailEscapes} escape${st(ld.player).jailEscapes === 1 ? '' : 's'}`,
      });
    }
    const ah = pick((p) => st(p).auctionsWon);
    if (ah) {
      awards.push({
        id: 'auction',
        title: 'Auction Hawk',
        playerId: ah.player.id,
        playerName: ah.player.name,
        detail: `${ah.value} auction${ah.value === 1 ? '' : 's'} won`,
      });
    }
    return awards;
  }

  isBrisk() {
    return this.houseRules.gameMode === 'quick' || !!this.houseRules.briskBots;
  }

  getPublicState() {
    return {
      roomCode: this.roomCode,
      phase: this.phase,
      hostId: this.hostId,
      houseRules: { ...this.houseRules },
      currentPlayerIndex: this.currentPlayerIndex,
      currentPlayerId: this.getCurrentPlayer() ? this.getCurrentPlayer().id : null,
      turnNumber: this.turnNumber,
      doublesCount: this.doublesCount,
      canRollAgain: this.canRollAgain,
      lastDice: this.lastDice,
      lastCard: this.lastCard,
      lastSound: this.lastSound,
      lastEvent: this.lastEvent,
      awards: this.computeAwards(),
      dealtProperties: this.dealtProperties,
      briskBots: this.isBrisk(),
      bankHouses: this.bankHouses,
      bankHotels: this.bankHotels,
      freeParkingPot: this.freeParkingPot,
      pendingBuySpace: this.pendingBuySpace,
      auction: this.auction ? { ...this.auction } : null,
      debt: this.debt ? { ...this.debt } : null,
      pendingTrades: this.pendingTrades.map((t) => ({ ...t })),
      winnerId: this.winnerId,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        token: p.token,
        isBot: p.isBot,
        connected: p.connected,
        cash: p.cash,
        position: p.position,
        inJail: p.inJail,
        jailTurns: p.jailTurns,
        jailCardsCount: p.jailCards.length,
        bankrupt: p.bankrupt,
        netWorth: this.netWorth(p.id),
        stats: { ...(p.stats || this._freshStats()) },
        colorSets: this.colorSetProgress(p.id),
      })),
      properties: Object.fromEntries(
        Object.entries(this.properties).map(([k, v]) => [k, { ...v }])
      ),
      log: this.log.slice(-45),
    };
  }
}

module.exports = { BibleOpolyGame };
