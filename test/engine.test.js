'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BOARD, COLOR_GROUPS, RAILROADS, UTILITIES } = require('../game/board');
const { PROPHECY_CARDS, MANNA_CARDS } = require('../game/cards');
const { BibleOpolyGame } = require('../game/engine');
const { sanitizeChatMessage } = require('../server');

function makeGame(diceSequence = [], houseRules = {}) {
  let idx = 0;
  const diceFn = () => {
    if (idx < diceSequence.length) return diceSequence[idx++];
    return [3, 4];
  };
  const game = new BibleOpolyGame({
    roomCode: 'TEST',
    diceFn,
    rng: () => 0.5,
    houseRules,
  });
  game.addPlayer({ id: 'p1', name: 'Alice', token: 'dove' });
  game.addPlayer({ id: 'p2', name: 'Bob', token: 'crown' });
  game.addPlayer({ id: 'p3', name: 'Carol', token: 'ark' });
  game.startGame('p1');
  return game;
}

test('Board has exact 40 spaces with chronological Biblical names and official US Monopoly values', () => {
  assert.equal(BOARD.length, 40);
  assert.equal(BOARD[0].name, 'Genesis');
  assert.equal(BOARD[1].name, 'Egypt');
  assert.equal(BOARD[1].price, 60);
  assert.deepEqual(BOARD[1].rent, [2, 10, 30, 90, 160, 250]);
  assert.equal(BOARD[3].name, 'The Wilderness');
  assert.deepEqual(BOARD[3].rent, [4, 20, 60, 180, 320, 450]);
  assert.equal(BOARD[16].name, 'Bethlehem');
  assert.equal(BOARD[18].name, 'Nazareth');
  assert.equal(BOARD[31].name, 'Colossae');
  assert.equal(BOARD[32].name, 'Rome');
  assert.equal(BOARD[37].name, 'Pearly Gates');
  assert.equal(BOARD[37].price, 350);
  assert.deepEqual(BOARD[37].rent, [35, 175, 500, 1100, 1300, 1500]);
  assert.equal(BOARD[39].name, 'Heaven');
  assert.equal(BOARD[39].price, 400);
  assert.deepEqual(BOARD[39].rent, [50, 200, 600, 1400, 1700, 2000]);
  assert.equal(PROPHECY_CARDS.length, 16);
  assert.equal(MANNA_CARDS.length, 16);
  assert.equal(RAILROADS.length, 4);
  assert.equal(UTILITIES.length, 2);
});

test('Buying property and declining property triggers live auction', () => {
  // Roll 1+2 = 3 (The Wilderness, $60)
  const g = makeGame([[1, 2], [2, 4]]);
  g.rollDice('p1');
  assert.equal(g.getPlayer('p1').position, 3);
  assert.equal(g.phase, 'await_buy');

  // Buy
  assert.equal(g.buyProperty('p1').ok, true);
  assert.equal(g.properties[3].ownerId, 'p1');
  assert.equal(g.getPlayer('p1').cash, 1440);
  assert.equal(g.phase, 'await_end_turn');
  g.endTurn('p1');

  // p2 rolls 2+4 = 6 (Mount Sinai, $100) and declines -> Auction
  g.rollDice('p2');
  assert.equal(g.getPlayer('p2').position, 6);
  assert.equal(g.phase, 'await_buy');
  g.declineProperty('p2');
  assert.equal(g.phase, 'auction');
  assert.equal(g.auction.spaceIndex, 6);

  // p3 bids $40, p1 bids $55, p2 passes, p3 passes -> p1 wins for $55
  assert.equal(g.placeBid('p3', 40).ok, true);
  assert.equal(g.placeBid('p1', 55).ok, true);
  assert.equal(g.passAuction('p2').ok, true);
  assert.equal(g.passAuction('p3').ok, true);
  assert.equal(g.phase, 'await_end_turn');
  assert.equal(g.properties[6].ownerId, 'p1');
  assert.equal(g.getPlayer('p1').cash, 1440 - 55);
});

test('Doubles grant extra roll and 3 consecutive doubles send player to Lion’s Den without GO', () => {
  const g = makeGame([[2, 2], [3, 3], [4, 4]]);
  // 1st double: 0 -> 4 (Tithe Offering, -$200)
  g.rollDice('p1');
  assert.equal(g.getPlayer('p1').position, 4);
  assert.equal(g.getPlayer('p1').cash, 1300);
  assert.equal(g.phase, 'await_roll'); // can roll again!

  // 2nd double: 4 -> 10 (Just Visiting)
  g.rollDice('p1');
  assert.equal(g.getPlayer('p1').position, 10);
  assert.equal(g.getPlayer('p1').inJail, false);
  assert.equal(g.phase, 'await_roll');

  // 3rd double -> Lion's Den!
  g.rollDice('p1');
  assert.equal(g.getPlayer('p1').position, 10);
  assert.equal(g.getPlayer('p1').inJail, true);
  assert.equal(g.phase, 'await_end_turn');
});

test('Lion’s Den (Jail) exit paths: fine, card, doubles (no extra roll), and 3rd failed roll', () => {
  // Path A: Pay $50 fine
  const g1 = makeGame([[3, 3], [2, 3]]);
  g1.getPlayer('p1').position = 10;
  g1.getPlayer('p1').inJail = true;
  assert.equal(g1.payJailFine('p1').ok, true);
  assert.equal(g1.getPlayer('p1').inJail, false);
  assert.equal(g1.getPlayer('p1').cash, 1450);
  g1.rollDice('p1'); // 3+3 = 6 -> Mount Sinai, doubles after paying fine DO grant extra roll
  g1.buyProperty('p1');
  assert.equal(g1.phase, 'await_roll');

  // Path B: Use GOOJF card
  const g2 = makeGame([[1, 2]]);
  g2.getPlayer('p1').position = 10;
  g2.getPlayer('p1').inJail = true;
  g2.getPlayer('p1').jailCards.push('chance');
  assert.equal(g2.useJailCard('p1').ok, true);
  assert.equal(g2.getPlayer('p1').inJail, false);
  assert.equal(g2.getPlayer('p1').jailCards.length, 0);

  // Path C: Roll doubles in Jail -> escapes, moves, NO extra roll
  const g3 = makeGame([[2, 2]]);
  g3.getPlayer('p1').position = 10;
  g3.getPlayer('p1').inJail = true;
  g3.rollDice('p1'); // 10 -> 14 (Babylon)
  assert.equal(g3.getPlayer('p1').inJail, false);
  assert.equal(g3.getPlayer('p1').position, 14);
  g3.buyProperty('p1');
  assert.equal(g3.phase, 'await_end_turn'); // NO extra roll!

  // Path D: 3 failed rolls forces $50 fine and moves
  const g4 = makeGame([[1, 2], [1, 3], [2, 3]]);
  g4.getPlayer('p1').position = 10;
  g4.getPlayer('p1').inJail = true;
  g4.rollDice('p1'); // fail 1
  assert.equal(g4.getPlayer('p1').inJail, true);
  assert.equal(g4.getPlayer('p1').jailTurns, 1);
  g4.phase = 'await_roll';
  g4.rollDice('p1'); // fail 2
  assert.equal(g4.getPlayer('p1').inJail, true);
  assert.equal(g4.getPlayer('p1').jailTurns, 2);
  g4.phase = 'await_roll';
  g4.rollDice('p1'); // fail 3 -> pays $50, moves 5 to space 15 (Elijah's Chariot)
  assert.equal(g4.getPlayer('p1').inJail, false);
  assert.equal(g4.getPlayer('p1').cash, 1450);
  assert.equal(g4.getPlayer('p1').position, 15);
});

test('Monopoly 2x rent, strict even building/selling, and 32-house / 12-hotel bank shortage', () => {
  const g = makeGame();
  // Give p1 brown monopoly (1: Egypt, 3: The Wilderness)
  g.properties[1].ownerId = 'p1';
  g.properties[3].ownerId = 'p1';
  assert.equal(g.calculateRent(1), 4); // 2 * 2 monopoly
  assert.equal(g.calculateRent(3), 8); // 4 * 2 monopoly

  // Even building: build 1 on Egypt, cannot build 2nd on Egypt before Wilderness has 1
  assert.equal(g.buildHouse('p1', 1).ok, true);
  assert.equal(g.bankHouses, 31);
  assert.equal(g.buildHouse('p1', 1).ok, false);
  assert.equal(g.buildHouse('p1', 3).ok, true);
  assert.equal(g.calculateRent(1), 10);
  assert.equal(g.calculateRent(3), 20);

  // Build up to Temple (Hotel) on both
  g.getPlayer('p1').cash = 5000;
  for (let lvl = 2; lvl <= 4; lvl++) {
    assert.equal(g.buildHouse('p1', 1).ok, true);
    assert.equal(g.buildHouse('p1', 3).ok, true);
  }
  assert.equal(g.bankHouses, 24);
  assert.equal(g.buildHouse('p1', 1).ok, true); // Temple on Egypt -> returns 4 houses
  assert.equal(g.properties[1].houses, 5);
  assert.equal(g.bankHotels, 11);
  assert.equal(g.bankHouses, 28);
  assert.equal(g.calculateRent(1), 250);

  // Housing shortage: set bankHouses = 0, verify cannot buy house, and selling hotel downgrades evenly
  assert.equal(g.buildHouse('p1', 3).ok, true); // Both are hotels now (5, 5), bankHouses=32, bankHotels=10
  g.bankHouses = 0;
  // Trying to build on another monopoly when bankHouses === 0 fails
  g.properties[37].ownerId = 'p1';
  g.properties[39].ownerId = 'p1';
  assert.equal(g.buildHouse('p1', 37).ok, false);

  // Selling hotel on Egypt when bankHouses === 0 downgrades both brown properties to 0 and returns 2 hotels
  const cashBefore = g.getPlayer('p1').cash;
  assert.equal(g.sellHouse('p1', 1).ok, true);
  assert.equal(g.properties[1].houses, 0);
  assert.equal(g.properties[3].houses, 0);
  assert.equal(g.bankHotels, 12);
  assert.equal(g.getPlayer('p1').cash, cashBefore + 10 * 25); // 10 levels * $25
});

test('Mortgaging, 10% unmortgage interest, and trading with mortgaged property', () => {
  const g = makeGame();
  g.properties[1].ownerId = 'p1';
  g.properties[3].ownerId = 'p1';
  g.buildHouse('p1', 1);
  // Cannot mortgage while group has houses
  assert.equal(g.mortgageProperty('p1', 3).ok, false);
  g.sellHouse('p1', 1);

  // Mortgage Egypt ($30)
  const c0 = g.getPlayer('p1').cash;
  assert.equal(g.mortgageProperty('p1', 1).ok, true);
  assert.equal(g.getPlayer('p1').cash, c0 + 30);
  assert.equal(g.calculateRent(1), 0); // mortgaged pays no rent

  // Unmortgage costs ceil(30 * 1.1) = $33
  assert.equal(g.unmortgageCost(1), 33);
  assert.equal(g.unmortgageProperty('p1', 1).ok, true);
  assert.equal(g.getPlayer('p1').cash, c0 - 3);

  // Mortgage again and trade to p2 -> p2 immediately pays 10% ($3) transfer fee
  g.mortgageProperty('p1', 1);
  const p2Before = g.getPlayer('p2').cash;
  const tradeRes = g.proposeTrade('p1', {
    toId: 'p2',
    offerProperties: [1],
    requestCash: 40,
  });
  assert.equal(tradeRes.ok, true);
  assert.equal(g.acceptTrade('p2', tradeRes.trade.id).ok, true);
  assert.equal(g.properties[1].ownerId, 'p2');
  assert.equal(g.getPlayer('p2').cash, p2Before - 40 - 3); // $40 + $3 (10% transfer fee)
  // Immediate unmortgage on same turn costs just principal ($30)
  assert.equal(g.unmortgageCost(1), 30);
});

test('Railroads (25/50/100/200 & 2x Chance) and Utilities (4x/10x & 10x Chance)', () => {
  const g = makeGame([[4, 5]]);
  g.properties[5].ownerId = 'p2';
  assert.equal(g.calculateRent(5), 25);
  assert.equal(g.calculateRent(5, 7, { railroadMultiplier: 2 }), 50);
  g.properties[15].ownerId = 'p2';
  assert.equal(g.calculateRent(5), 50);
  g.properties[25].ownerId = 'p2';
  assert.equal(g.calculateRent(5), 100);
  g.properties[35].ownerId = 'p2';
  assert.equal(g.calculateRent(5), 200);

  g.properties[12].ownerId = 'p2';
  assert.equal(g.calculateRent(12, 8), 32); // 4 * 8
  assert.equal(g.calculateRent(12, 8, { utilityMultiplier: 10 }), 80); // 10 * 8
  g.properties[28].ownerId = 'p2';
  assert.equal(g.calculateRent(12, 8), 80); // 10 * 8
});

test('Prophecy & Manna Chest cards: Go Back 3 Spaces from 36 lands on Manna Chest (33), Repairs, Pay Each Player', () => {
  const g = makeGame([[1, 1]]);
  // Place p1 at 34, roll 1+1 -> 36 (Prophecy), rig top card to ch_back3 and chest top card to cc_bank_error
  g.getPlayer('p1').position = 34;
  g.chanceDeck = ['ch_back3', ...g.chanceDeck.filter((id) => id !== 'ch_back3')];
  g.chestDeck = ['cc_bank_error', ...g.chestDeck.filter((id) => id !== 'cc_bank_error')];
  const before = g.getPlayer('p1').cash;
  g.rollDice('p1');
  assert.equal(g.getPlayer('p1').position, 33);
  assert.equal(g.getPlayer('p1').cash, before + 200);

  // Repairs card ($25/house, $100/hotel)
  g.properties[1].ownerId = 'p1';
  g.properties[3].ownerId = 'p1';
  g.properties[1].houses = 2;
  g.properties[3].houses = 5; // hotel
  g.chanceDeck = ['ch_repairs', ...g.chanceDeck.filter((id) => id !== 'ch_repairs')];
  const cRep = g.getPlayer('p1').cash;
  g._drawCard(g.getPlayer('p1'), 'chance');
  assert.equal(g.getPlayer('p1').cash, cRep - (2 * 25 + 100));

  // Pay each player $50
  g.chanceDeck = ['ch_chairman', ...g.chanceDeck.filter((id) => id !== 'ch_chairman')];
  const p1c = g.getPlayer('p1').cash;
  const p2c = g.getPlayer('p2').cash;
  const p3c = g.getPlayer('p3').cash;
  g._drawCard(g.getPlayer('p1'), 'chance');
  assert.equal(g.getPlayer('p1').cash, p1c - 100);
  assert.equal(g.getPlayer('p2').cash, p2c + 50);
  assert.equal(g.getPlayer('p3').cash, p3c + 50);
});

test('Debt resolution, bankruptcy to player, bankruptcy to bank with auction, and game over', () => {
  // Bankruptcy to player
  const g = makeGame([[1, 1]]);
  g.properties[37].ownerId = 'p2';
  g.properties[39].ownerId = 'p2';
  g.properties[39].houses = 5; // Heaven Temple rent = $2000!
  g.properties[1].ownerId = 'p1';
  g.getPlayer('p1').cash = 100;
  g.getPlayer('p1').position = 37;
  g.rollDice('p1'); // 37 + 2 = 39 (Heaven) -> owes $2000 to p2
  assert.equal(g.phase, 'debt');
  assert.equal(g.debt.amount, 2000);
  assert.equal(g.debt.creditorId, 'p2');

  const p2Before = g.getPlayer('p2').cash;
  assert.equal(g.declareBankruptcy('p1').ok, true);
  assert.equal(g.getPlayer('p1').bankrupt, true);
  assert.equal(g.properties[1].ownerId, 'p2');
  assert.equal(g.getPlayer('p2').cash, p2Before + 100);

  // Bankruptcy to Bank triggers auction for p2's property, and then p3 wins!
  const gBank = makeGame([[2, 2]]);
  gBank.properties[6].ownerId = 'p1';
  gBank.properties[6].mortgaged = true;
  gBank.getPlayer('p1').cash = 50;
  gBank.getPlayer('p1').position = 0;
  gBank.rollDice('p1'); // 0 -> 4 (Tithe Offering, $200) -> enters debt to Bank
  assert.equal(gBank.phase, 'debt');
  assert.equal(gBank.declareBankruptcy('p1').ok, true);
  assert.equal(gBank.phase, 'auction');
  assert.equal(gBank.auction.spaceIndex, 6);
  assert.equal(gBank.properties[6].mortgaged, false); // unmortgaged for auction!
  gBank.placeBid('p2', 80);
  gBank.passAuction('p3');
  assert.equal(gBank.properties[6].ownerId, 'p2');

  // Eliminate p3 -> p2 wins game_over!
  gBank.currentPlayerIndex = 2;
  gBank.phase = 'await_roll';
  gBank.declareBankruptcy('p3');
  assert.equal(gBank.phase, 'game_over');
  assert.equal(gBank.winnerId, 'p2');
});

test('All House Rules work when enabled', () => {
  // freeParkingJackpot + base500 + doubleGo + noAuctions + noRentInJail + snakeEyesBonus + fastStart + startingCash
  const g = makeGame(
    [
      [1, 1], // Snake Eyes (+$100), lands on 2 (Manna Chest)
      [1, 1], // p1 lands on 4 (Tithe Offering -$200 -> pot becomes 700)
    ],
    {
      freeParkingJackpot: true,
      freeParkingBase500: true,
      doubleGo: true,
      noAuctions: true,
      noRentInJail: true,
      snakeEyesBonus: true,
      fastStart: true,
      startingCash: 2000,
    }
  );

  // Starting cash $2000 + Fast Start (2 properties each = 6 total owned)
  assert.equal(g.getPlayer('p1').cash, 2000);
  assert.equal(g.freeParkingPot, 500);
  const ownedCount = Object.values(g.properties).filter((p) => p.ownerId !== null).length;
  assert.equal(ownedCount, 6);

  // Snake Eyes Bonus ($100) + Double GO ($400)
  g.getPlayer('p1').position = 38;
  g.rollDice('p1'); // 38 + 2 = 0 (Genesis!) -> +$100 snake eyes + $400 Double GO
  assert.equal(g.getPlayer('p1').position, 0);
  assert.equal(g.getPlayer('p1').cash, 2500);

  // Free Parking Jackpot
  g.getPlayer('p1').position = 16;
  g.freeParkingPot = 700;
  g.diceFn = () => [2, 2]; // 16 + 4 = 20 (Sabbath Rest)
  g.doublesCount = 0;
  g.phase = 'await_roll';
  g.rollDice('p1');
  assert.equal(g.getPlayer('p1').position, 20);
  assert.equal(g.getPlayer('p1').cash, 2500 + 700);
  assert.equal(g.freeParkingPot, 500); // resets to base 500

  // No Rent in Jail
  g.properties[39].ownerId = 'p2';
  g.getPlayer('p2').inJail = true;
  assert.equal(g.calculateRent(39), 0);

  // No Auctions
  g.properties[37].ownerId = null;
  g.phase = 'await_buy';
  g.pendingBuySpace = 37;
  g.declineProperty('p1');
  assert.notEqual(g.phase, 'auction');
  assert.equal(g.properties[37].ownerId, null);
});

test('Chat sanitizer masks phones, emails, and URLs without word filtering', () => {
  assert.equal(
    sanitizeChatMessage('Call 555-123-4567 or test@example.com or https://evil.com/x damn nice roll!'),
    'Call [phone hidden] or [email hidden] or [link hidden] damn nice roll!'
  );
});

test('Build and sell logs announce the exact Chapel count and Temples', () => {
  const g = new BibleOpolyGame('TEST1', {});
  g.addPlayer({ id: 'p1', name: 'Mike' });
  g.addPlayer({ id: 'p2', name: 'Leah' });
  g.startGame('p1');
  g.getPlayer('p1').cash = 5000;
  g.properties[1].ownerId = 'p1';
  g.properties[3].ownerId = 'p1';
  const last = () => g.log[g.log.length - 1].text;
  assert.equal(g.buildHouse('p1', 1).ok, true);
  assert.match(last(), /Mike built Chapel #1 on Egypt \(1 house\)/);
  assert.equal(g.buildHouse('p1', 3).ok, true);
  assert.equal(g.buildHouse('p1', 1).ok, true);
  assert.match(last(), /Mike built Chapel #2 on Egypt \(2 houses\)/);
  for (let i = 0; i < 2; i++) {
    assert.equal(g.buildHouse('p1', 3).ok, true);
    assert.equal(g.buildHouse('p1', 1).ok, true);
  }
  assert.match(last(), /Mike built Chapel #4 on Egypt \(4 houses\)/);
  assert.equal(g.buildHouse('p1', 3).ok, true);
  assert.equal(g.buildHouse('p1', 1).ok, true);
  assert.match(last(), /Mike built a Temple \(Hotel\) on Egypt/);
  assert.equal(g.sellHouse('p1', 1).ok, true);
  assert.match(last(), /Mike sold a Temple on Egypt \(now 4 houses\)/);
  assert.equal(g.sellHouse('p1', 3).ok, true);
  assert.equal(g.sellHouse('p1', 1).ok, true);
  assert.match(last(), /Mike sold a Chapel on Egypt \(now 3 houses\)/);
});
