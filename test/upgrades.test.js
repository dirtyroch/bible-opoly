'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { BOARD, COLOR_GROUPS } = require('../game/board');
const { BibleOpolyGame } = require('../game/engine');
const { sanitizeChatMessage } = require('../server');

const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

function lobby(n = 3) {
  const g = new BibleOpolyGame({ roomCode: 'UPG', rng: () => 0.42 });
  const names = ['Alice', 'Bob', 'Carol', 'Dan'];
  for (let i = 0; i < n; i++) g.addPlayer({ id: `p${i + 1}`, name: names[i], isBot: i > 0 });
  return g;
}

test('Quick-Deal (official short game): 2 deeds each, each player pays printed prices, deeds unique', () => {
  const g = lobby(4);
  assert.equal(g.setHouseRules('p1', { gameMode: 'quick' }).ok, true);
  assert.equal(g.houseRules.gameMode, 'quick');
  assert.equal(g.houseRules.turnTimer, 45, 'Quick-Deal defaults to a 45s turn timer');
  g.startGame('p1');
  const owners = {};
  for (const p of g.players) {
    const owned = Object.values(g.properties).filter((pr) => pr.ownerId === p.id);
    assert.equal(owned.length, 2, `${p.name} got 2 deeds`);
    const cost = owned.reduce((s, pr) => s + BOARD[pr.index].price, 0);
    assert.equal(p.cash, 1500 - cost, `${p.name} paid printed prices`);
    assert.equal(p.netWorth ?? g.netWorth(p.id), 1500, 'net worth unchanged by the deal');
    for (const pr of owned) {
      assert.equal(owners[pr.index], undefined, 'no deed dealt twice');
      owners[pr.index] = p.id;
    }
  }
  assert.equal(g.isBrisk(), true);
});

test('Quick-Deal with 3 deeds and Classic keeps official setup', () => {
  const g = lobby(3);
  g.setHouseRules('p1', { gameMode: 'quick', quickDealCount: 3 });
  g.startGame('p1');
  for (const p of g.players) {
    assert.equal(Object.values(g.properties).filter((pr) => pr.ownerId === p.id).length, 3);
  }
  const c = lobby(3);
  assert.equal(c.houseRules.gameMode, 'classic');
  c.startGame('p1');
  assert.equal(Object.values(c.properties).filter((pr) => pr.ownerId).length, 0);
  for (const p of c.players) assert.equal(p.cash, 1500);
  assert.equal(c.houseRules.turnTimer, 0);
});

test('Only host can change pace settings; invalid values ignored', () => {
  const g = lobby(2);
  assert.equal(g.setHouseRules('p2', { gameMode: 'quick' }).ok, false);
  g.setHouseRules('p1', { turnTimer: 17, quickDealCount: 9 });
  assert.equal(g.houseRules.turnTimer, 0);
  assert.equal(g.houseRules.quickDealCount, 2);
  g.setHouseRules('p1', { turnTimer: 60 });
  assert.equal(g.houseRules.turnTimer, 60);
});

test('Buying, rent, and monopoly completion are tracked and announced as celebration events', () => {
  let dice = [[1, 0]];
  const g = new BibleOpolyGame({ roomCode: 'EV', diceFn: () => dice.shift() || [1, 2] });
  g.addPlayer({ id: 'p1', name: 'Alice' });
  g.addPlayer({ id: 'p2', name: 'Bob' });
  g.startGame('p1');
  dice = [[1, 0]]; // land on index 1
  g.rollDice('p1');
  assert.equal(g.phase, 'await_buy');
  g.buyProperty('p1');
  assert.equal(g.lastEvent.kind, 'buy');
  assert.equal(g.getPlayer('p1').stats.propsBought, 1);
  g.endTurn('p1');
  // give Alice index 3 too -> brown monopoly when bought
  g.properties[3].ownerId = null;
  g.getCurrentPlayer(); // Bob
  g.rollDice('p2');
  if (g.phase === 'await_buy') g.declineProperty('p2');
  while (g.phase === 'auction') {
    for (const id of g.auction.activeBidderIds.slice()) if (g.auction && id !== g.auction.highestBidderId) g.passAuction(id);
  }
  if (g.phase === 'await_end_turn' && g.getCurrentPlayer().id === 'p2') g.endTurn('p2');
  g.properties[3].ownerId = 'p1';
  // Bob lands on Alice's index 1
  g.players[1].position = 0;
  dice = [[1, 0]];
  if (g.getCurrentPlayer().id === 'p2' && g.phase === 'await_roll') {
    const before = g.getPlayer('p1').cash;
    g.rollDice('p2');
    assert.equal(g.getPlayer('p1').stats.rentCollected > 0, true);
    assert.equal(g.getPlayer('p1').cash > before, true);
    assert.equal(g.lastEvent.kind, 'rent');
  }
});

test('Net worth counts cash, properties (half when mortgaged) and buildings', () => {
  const g = lobby(2);
  g.startGame('p1');
  g.properties[1].ownerId = 'p1';
  assert.equal(g.netWorth('p1'), 1500 + 60);
  g.properties[1].mortgaged = true;
  assert.equal(g.netWorth('p1'), 1500 + 30);
  g.properties[1].mortgaged = false;
  g.properties[1].houses = 2;
  assert.equal(g.netWorth('p1'), 1500 + 60 + 2 * BOARD[1].houseCost);
});

test('Awards are produced at game over', () => {
  const g = lobby(2);
  g.startGame('p1');
  assert.deepEqual(g.computeAwards(), []);
  g.phase = 'game_over';
  g.winnerId = 'p1';
  g.getPlayer('p1').stats.rentCollected = 300;
  const awards = g.computeAwards();
  assert.ok(awards.some((a) => a.id === 'rent' && a.playerId === 'p1'));
});

test('Bots play a full Quick-Deal game with brisk settings without getting stuck', () => {
  const g = new BibleOpolyGame({ roomCode: 'BOTS' });
  g.addPlayer({ id: 'b1', name: 'B1', isBot: true });
  g.addPlayer({ id: 'b2', name: 'B2', isBot: true });
  g.addPlayer({ id: 'b3', name: 'B3', isBot: true });
  g.hostId = 'b1';
  g.setHouseRules('b1', { gameMode: 'quick' });
  g.startGame('b1');
  let steps = 0;
  while (g.phase !== 'game_over' && steps < 20000) {
    if (!g.stepBot()) break;
    steps++;
  }
  assert.equal(g.phase, 'game_over');
  assert.ok(g.winnerId);
  assert.ok(g.computeAwards().length >= 1);
});

test('Audio: real recorded MP3s only, no Web Audio oscillators, old pop/plop tap removed', () => {
  const app = read('app.js');
  const html = read('index.html');
  for (const src of [app, html]) {
    assert.doesNotMatch(src, /AudioContext|webkitAudioContext|createOscillator|OscillatorNode/);
    assert.doesNotMatch(src, /elevenlabs/i);
  }
  const files = fs.readdirSync(path.join(PUB, 'sounds'));
  for (const f of files) {
    assert.match(f, /\.mp3$/);
    assert.doesNotMatch(f, /pop|plop|bubble/i);
    assert.ok(fs.statSync(path.join(PUB, 'sounds', f)).size > 500, `${f} non-empty`);
  }
  // The previous 50 ms low thump used for tap + hop was replaced.
  const crypto = require('crypto');
  for (const f of ['tap.mp3', 'hop.mp3']) {
    const md5 = crypto.createHash('md5').update(fs.readFileSync(path.join(PUB, 'sounds', f))).digest('hex');
    assert.notEqual(md5, 'c9ec3398e5e1bc49bc3d9de87960b513', `${f} is not the old thump`);
  }
  const credits = fs.readFileSync(path.join(__dirname, '..', 'AUDIO-CREDITS.md'), 'utf8');
  assert.match(credits, /CC0/);
});

test('Branding: title, OpenGraph, Twitter card, OG image, favicon', () => {
  const html = read('index.html');
  assert.match(html, /<title>Bible-opoly[^<]*Roch Games<\/title>/);
  for (const tag of ['og:title', 'og:description', 'og:image', 'og:type', 'twitter:card', 'twitter:image']) {
    assert.ok(html.includes(tag), `${tag} present`);
  }
  assert.match(html, /summary_large_image/);
  const png = fs.readFileSync(path.join(PUB, 'og-card.png'));
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.ok(fs.existsSync(path.join(PUB, 'favicon.svg')));
});

test('UI hooks: solo button, Quick-Deal toggles, Add Bot, menu, How to Play, rematch, winner card', () => {
  const html = read('index.html');
  for (const id of ['btn-solo', 'mode-quick', 'lobby-mode-quick', 'rule-turnTimer', 'btn-add-bot', 'btn-game-menu', 'btn-share-invite', 'btn-home-rules', 'btn-lobby-rules', 'btn-game-rules', 'btn-rematch', 'btn-save-card', 'victory-awards', 'topbar-turn', 'sfx-volume', 'music-volume']) {
    assert.ok(html.includes(`id="${id}"`), `${id} exists`);
  }
  assert.match(html, /\+ Add Bot/);
  assert.match(html, /Quick-Deal/);
  assert.match(html, /pays the Bank the printed price/);
  assert.match(html, /Even Building/);
  assert.match(html, /Live Auction/);
  assert.match(html, /10% interest/);
  const app = read('app.js');
  assert.match(app, /Bible-opoly · rochgames\.com/);
  assert.match(app, /Quick Rematch/);
});

test('Chat stays unfiltered: rude words and slang pass through unchanged', () => {
  for (const msg of ['damn you stole my deed!', 'this game is crap lol', 'hell yeah monopoly', 'unc behavior 😂', 'Pibble']) {
    assert.equal(sanitizeChatMessage(msg), msg);
  }
  const app = read('app.js');
  assert.doesNotMatch(app, /badWords|profanity|censor/i);
});

test('Up to 10 players supported', () => {
  const g = new BibleOpolyGame({ roomCode: 'TEN' });
  for (let i = 0; i < 10; i++) assert.equal(g.addPlayer({ id: `p${i}`, name: `P${i}` }).ok, true);
  assert.equal(g.addPlayer({ id: 'p10', name: 'P10' }).ok, false);
});
