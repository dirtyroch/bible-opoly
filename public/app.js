(() => {
  'use strict';

  const socket = io();

  let META = null;
  let state = null;
  let myPlayerId = sessionStorage.getItem('bibleopoly_pid') || null;
  let myRoomCode = sessionStorage.getItem('bibleopoly_room') || null;
  let selectedToken = 'dove';
  let soundMuted = localStorage.getItem('bibleopoly_muted') === '1';
  let lastSoundSeq = 0;
  let openDeedIndex = null;
  let activeTab = 'players';
  let chatMessages = [];
  let unreadChat = 0;

  // Trade builder draft state
  let tradeDraft = {
    toId: '',
    offerCash: 0,
    requestCash: 0,
    offerProperties: new Set(),
    requestProperties: new Set(),
    offerJailCards: 0,
    requestJailCards: 0,
  };

  // Real CC0 audio clips (no synthesized Web Audio oscillators)
  const SOUND_FILES = {
    dice: ['/sounds/dice1.mp3', '/sounds/dice2.mp3', '/sounds/dice3.mp3'],
    buy: ['/sounds/buy.mp3'],
    build_chapel: ['/sounds/build_chapel.mp3'],
    build_temple: ['/sounds/build_temple.mp3'],
    card: ['/sounds/card.mp3'],
    jail: ['/sounds/jail.mp3'],
    turn: ['/sounds/turn.mp3'],
    start: ['/sounds/start.mp3'],
    victory: ['/sounds/victory.mp3'],
    jackpot: ['/sounds/jackpot.mp3'],
    trade_offer: ['/sounds/trade_offer.mp3'],
    trade_accept: ['/sounds/trade_accept.mp3'],
    trade_decline: ['/sounds/trade_decline.mp3'],
    tap: ['/sounds/tap.mp3'],
    gasp: ['/sounds/gasp.mp3'],
  };

  function playSound(name) {
    if (soundMuted) return;
    const list = SOUND_FILES[name];
    if (!list || !list.length) return;
    const src = list[Math.floor(Math.random() * list.length)];
    try {
      const a = new Audio(src);
      a.volume = 0.45;
      a.play().catch(() => {});
    } catch (_) {}
  }

  function $(id) {
    return document.getElementById(id);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg) {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  function tokenInfo(tokenId) {
    if (!META) return { emoji: '🕊️', color: '#2E6FA3', name: 'Dove' };
    return META.tokens.find((t) => t.id === tokenId) || META.tokens[0];
  }

  function getMe() {
    if (!state || !myPlayerId) return null;
    return state.players.find((p) => p.id === myPlayerId) || null;
  }

  function getPlayer(id) {
    if (!state) return null;
    return state.players.find((p) => p.id === id) || null;
  }

  function activeHouseRuleLabels(hr) {
    if (!hr) return [];
    const list = [];
    if (hr.startingCash && hr.startingCash !== 1500) list.push(`Starting Cash: $${hr.startingCash.toLocaleString()}`);
    if (hr.freeParkingJackpot) {
      list.push(hr.freeParkingBase500 ? 'Sabbath Rest Jackpot ($500 base)' : 'Sabbath Rest Jackpot');
    }
    if (hr.doubleGo) list.push('Double Genesis ($400 on GO)');
    if (hr.noAuctions) list.push('No Auctions');
    if (hr.noRentInJail) list.push("No Rent in Lion's Den");
    if (hr.snakeEyesBonus) list.push('Snake Eyes Bonus ($100)');
    if (hr.fastStart) list.push('Fast Start (2 Props)');
    return list;
  }

  function showView(viewId) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    $(viewId).classList.add('active');
  }

  // ---- Init ----
  async function init() {
    const res = await fetch('/api/meta');
    META = await res.json();

    renderHomeTokens();
    updateSoundBtn();
    bindStaticEvents();

    // Check ?room=XXXX query param
    const params = new URLSearchParams(window.location.search);
    const urlRoom = params.get('room');
    if (urlRoom) {
      $('input-room-code').value = urlRoom.toUpperCase();
    }

    // Attempt reconnect if stored in sessionStorage
    if (myRoomCode && myPlayerId) {
      socket.emit('joinRoom', { roomCode: myRoomCode, playerId: myPlayerId }, (resp) => {
        if (resp && resp.ok) {
          chatMessages = resp.chat || [];
          onStateUpdate(resp.state);
        } else {
          sessionStorage.removeItem('bibleopoly_room');
          myRoomCode = null;
        }
      });
    }
  }

  function renderHomeTokens() {
    const grid = $('home-token-grid');
    grid.innerHTML = META.tokens
      .map(
        (t) => `
      <button type="button" class="token-chip ${selectedToken === t.id ? 'selected' : ''}" data-token="${t.id}">
        <span class="t-emoji">${t.emoji}</span>
        <span class="t-name">${esc(t.name)}</span>
      </button>`
      )
      .join('');
    grid.querySelectorAll('.token-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedToken = btn.dataset.token;
        playSound('tap');
        renderHomeTokens();
      });
    });
  }

  function updateSoundBtn() {
    const btn = $('btn-sound-toggle');
    if (btn) btn.textContent = soundMuted ? '🔇' : '🔊';
  }

  function emitAction(event, payload = {}) {
    socket.emit(event, payload, (res) => {
      if (res && !res.ok && res.error) {
        toast(res.error);
      }
    });
  }

  function bindStaticEvents() {
    $('btn-create-room').addEventListener('click', () => {
      const name = $('input-name').value.trim() || 'Player';
      socket.emit('createRoom', { name, token: selectedToken, playerId: myPlayerId }, (res) => {
        if (!res.ok) return toast(res.error || 'Could not create room');
        myPlayerId = res.playerId;
        myRoomCode = res.roomCode;
        sessionStorage.setItem('bibleopoly_pid', myPlayerId);
        sessionStorage.setItem('bibleopoly_room', myRoomCode);
        chatMessages = res.chat || [];
        onStateUpdate(res.state);
      });
    });

    $('btn-join-room').addEventListener('click', () => {
      const name = $('input-name').value.trim() || 'Player';
      const code = $('input-room-code').value.trim().toUpperCase();
      if (!code) return toast('Enter a room code to join.');
      socket.emit('joinRoom', { roomCode: code, name, token: selectedToken, playerId: myPlayerId }, (res) => {
        if (!res.ok) return toast(res.error || 'Could not join room');
        myPlayerId = res.playerId;
        myRoomCode = res.roomCode;
        sessionStorage.setItem('bibleopoly_pid', myPlayerId);
        sessionStorage.setItem('bibleopoly_room', myRoomCode);
        chatMessages = res.chat || [];
        onStateUpdate(res.state);
      });
    });

    $('btn-add-bot').addEventListener('click', () => emitAction('addBot'));
    $('btn-start-game').addEventListener('click', () => emitAction('startGame'));
    $('btn-rematch').addEventListener('click', () => {
      $('modal-victory').classList.add('hidden');
      emitAction('rematch');
    });

    $('btn-leave-lobby').addEventListener('click', () => {
      emitAction('removePlayer', { targetId: myPlayerId });
      sessionStorage.removeItem('bibleopoly_room');
      myRoomCode = null;
      state = null;
      showView('view-home');
    });

    const copyInvite = () => {
      if (!myRoomCode) return;
      const url = `${window.location.origin}/?room=${myRoomCode}`;
      navigator.clipboard?.writeText(url).catch(() => {});
      toast(`Copied invite link for room ${myRoomCode}!`);
    };
    $('btn-copy-code-lobby').addEventListener('click', copyInvite);
    $('btn-copy-code-game').addEventListener('click', copyInvite);

    // House rules inputs
    const boolRules = [
      'freeParkingJackpot',
      'freeParkingBase500',
      'doubleGo',
      'noAuctions',
      'noRentInJail',
      'snakeEyesBonus',
      'fastStart',
    ];
    for (const key of boolRules) {
      $(`rule-${key}`).addEventListener('change', (e) => {
        emitAction('updateHouseRules', { [key]: e.target.checked });
      });
    }
    $('rule-startingCash').addEventListener('change', (e) => {
      emitAction('updateHouseRules', { startingCash: Number(e.target.value) });
    });

    // Sound toggle
    $('btn-sound-toggle').addEventListener('click', () => {
      soundMuted = !soundMuted;
      localStorage.setItem('bibleopoly_muted', soundMuted ? '1' : '0');
      updateSoundBtn();
    });

    // Rules modal triggers
    const openRules = () => {
      renderRulesModal();
      $('modal-rules').classList.remove('hidden');
    };
    $('btn-home-rules').addEventListener('click', openRules);
    $('btn-lobby-rules').addEventListener('click', openRules);
    $('btn-game-rules').addEventListener('click', openRules);
    $('btn-active-rules-pill').addEventListener('click', openRules);

    // Modal closers
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $(btn.dataset.close).classList.add('hidden');
        if (btn.dataset.close === 'modal-deed') openDeedIndex = null;
      });
    });
    document.querySelectorAll('.modal-backdrop').forEach((bg) => {
      bg.addEventListener('click', (e) => {
        if (e.target === bg && bg.id !== 'modal-auction') {
          bg.classList.add('hidden');
          if (bg.id === 'modal-deed') openDeedIndex = null;
        }
      });
    });

    // Tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
        $(`tab-${activeTab}`).classList.add('active');
        if (activeTab === 'chat') {
          unreadChat = 0;
          $('badge-chat').classList.add('hidden');
          scrollChatToBottom();
        }
      });
    });

    // Chat forms
    const bindChat = (formId, inputId) => {
      $(formId).addEventListener('submit', (e) => {
        e.preventDefault();
        const input = $(inputId);
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        emitAction('chat', { text });
      });
    };
    bindChat('lobby-chat-form', 'lobby-chat-input');
    bindChat('game-chat-form', 'game-chat-input');
  }

  // ---- Socket Events ----
  socket.on('state', (nextState) => {
    onStateUpdate(nextState);
  });

  socket.on('chatMessage', (entry) => {
    chatMessages.push(entry);
    if (chatMessages.length > 100) chatMessages = chatMessages.slice(-100);
    renderChat();
    if (state && state.phase !== 'lobby' && activeTab !== 'chat') {
      unreadChat += 1;
      $('badge-chat').classList.remove('hidden');
    }
  });

  function onStateUpdate(nextState) {
    state = nextState;

    if (state.lastSound && state.lastSound.seq > lastSoundSeq) {
      lastSoundSeq = state.lastSound.seq;
      playSound(state.lastSound.name);
    }

    if (state.phase === 'lobby') {
      showView('view-lobby');
      renderLobby();
    } else {
      showView('view-game');
      renderGame();
    }
  }

  // ---- Lobby Rendering ----
  function renderLobby() {
    $('lobby-room-code').textContent = state.roomCode;
    $('lobby-player-count').textContent = `${state.players.length}/10`;
    const isHost = state.hostId === myPlayerId;

    $('btn-add-bot').style.display = isHost && state.players.length < 10 ? '' : 'none';
    $('btn-start-game').style.display = isHost ? '' : 'none';
    $('btn-start-game').disabled = state.players.length < 2;
    $('lobby-start-hint').textContent = isHost
      ? state.players.length < 2
        ? 'Add an AI Bot or invite a friend to start (min 2 players).'
        : 'Ready! Click Start Bible-opoly when everyone has joined.'
      : 'Waiting for the host to start the game...';

    $('lobby-players').innerHTML = state.players
      .map((p) => {
        const t = tokenInfo(p.token);
        const canKick = isHost && p.id !== myPlayerId;
        return `
        <div class="lobby-player-item">
          <div class="lobby-player-left">
            <span class="token-avatar" style="background:${t.color}">${t.emoji}</span>
            <div>
              <strong>${esc(p.name)}</strong> ${p.id === myPlayerId ? '<span class="mini-tag">You</span>' : ''}
              ${p.id === state.hostId ? '<span class="mini-tag">Host</span>' : ''}
              ${p.isBot ? '<span class="mini-tag">AI Bot</span>' : ''}
            </div>
          </div>
          ${canKick ? `<button class="btn btn-xs btn-outline" data-kick="${p.id}">Remove</button>` : ''}
        </div>`;
      })
      .join('');

    $('lobby-players').querySelectorAll('[data-kick]').forEach((btn) => {
      btn.addEventListener('click', () => emitAction('removePlayer', { targetId: btn.dataset.kick }));
    });

    // Token switcher
    const me = getMe();
    const taken = new Set(state.players.filter((p) => p.id !== myPlayerId).map((p) => p.token));
    $('lobby-token-grid').innerHTML = META.tokens
      .map(
        (t) => `
      <button type="button" class="token-chip ${me && me.token === t.id ? 'selected' : ''}" data-ltoken="${t.id}" ${taken.has(t.id) ? 'disabled' : ''}>
        <span class="t-emoji">${t.emoji}</span>
        <span class="t-name">${esc(t.name)}</span>
      </button>`
      )
      .join('');
    $('lobby-token-grid').querySelectorAll('[data-ltoken]').forEach((btn) => {
      btn.addEventListener('click', () => emitAction('selectToken', { token: btn.dataset.ltoken }));
    });

    // House rules sync
    const hr = state.houseRules;
    const labels = activeHouseRuleLabels(hr);
    const statusEl = $('lobby-rules-status');
    statusEl.textContent = labels.length === 0 ? 'Official Rules' : `${labels.length} House Rule${labels.length > 1 ? 's' : ''}`;
    statusEl.className = `badge ${labels.length === 0 ? 'badge-official' : ''}`;

    $('rule-startingCash').value = String(hr.startingCash);
    $('rule-startingCash').disabled = !isHost;
    for (const key of ['freeParkingJackpot', 'freeParkingBase500', 'doubleGo', 'noAuctions', 'noRentInJail', 'snakeEyesBonus', 'fastStart']) {
      const el = $(`rule-${key}`);
      el.checked = !!hr[key];
      el.disabled = !isHost || (key === 'freeParkingBase500' && !hr.freeParkingJackpot);
    }
    $('row-freeParkingBase500').style.opacity = hr.freeParkingJackpot ? '1' : '0.5';

    renderChat();
  }

  // ---- Game Rendering ----
  function renderGame() {
    $('game-room-code').textContent = state.roomCode;
    $('bank-houses').textContent = state.bankHouses;
    $('bank-hotels').textContent = state.bankHotels;

    const hrLabels = activeHouseRuleLabels(state.houseRules);
    const rPill = $('btn-active-rules-pill');
    if (hrLabels.length === 0) {
      rPill.textContent = 'Official Rules';
      rPill.classList.remove('house-active');
    } else {
      rPill.textContent = `${hrLabels.length} House Rule${hrLabels.length > 1 ? 's' : ''}`;
      rPill.classList.add('house-active');
    }

    renderBoard();
    renderMobileActionBar();
    renderPlayersSidebar();
    renderMyPropsSidebar();
    renderTradeSidebar();
    renderLogSidebar();
    renderChat();

    // Pending trade badge for me
    const incomingTrades = state.pendingTrades.filter((t) => t.toId === myPlayerId);
    $('badge-trade').classList.toggle('hidden', incomingTrades.length === 0);

    // Auction modal
    if (state.phase === 'auction' && state.auction) {
      renderAuctionModal();
      $('modal-auction').classList.remove('hidden');
    } else {
      $('modal-auction').classList.add('hidden');
    }

    // Refresh deed modal if open
    if (openDeedIndex !== null && !$('modal-deed').classList.contains('hidden')) {
      renderDeedModal(openDeedIndex);
    }

    // Victory modal
    if (state.phase === 'game_over' && state.winnerId) {
      const winner = getPlayer(state.winnerId);
      $('victory-title').textContent = winner ? `${winner.name} Wins!` : 'Game Over!';
      $('victory-subtitle').textContent = winner
        ? `${tokenInfo(winner.token).emoji} Finished with $${winner.cash.toLocaleString()} after ${state.turnNumber} turns.`
        : '';
      $('btn-rematch').style.display = state.hostId === myPlayerId ? '' : 'none';
      $('modal-victory').classList.remove('hidden');
    } else {
      $('modal-victory').classList.add('hidden');
    }
  }

  function spaceGridPos(index) {
    if (index === 0) return { row: 11, col: 11, edge: 'corner' };
    if (index >= 1 && index <= 9) return { row: 11, col: 11 - index, edge: 'edge-bottom' };
    if (index === 10) return { row: 11, col: 1, edge: 'corner' };
    if (index >= 11 && index <= 19) return { row: 21 - index, col: 1, edge: 'edge-left' };
    if (index === 20) return { row: 1, col: 1, edge: 'corner' };
    if (index >= 21 && index <= 29) return { row: 1, col: index - 19, edge: 'edge-top' };
    if (index === 30) return { row: 1, col: 11, edge: 'corner' };
    return { row: index - 29, col: 11, edge: 'edge-right' };
  }

  function spaceIcon(space) {
    if (space.type === 'chest') return '🧺';
    if (space.type === 'chance') return '📜';
    if (space.type === 'tax') return space.index === 4 ? '🌾' : '🪙';
    if (space.type === 'railroad') {
      if (space.index === 5) return '⛵';
      if (space.index === 15) return '🔥';
      if (space.index === 25) return '🛤️';
      return '🪜';
    }
    if (space.type === 'utility') return space.index === 12 ? '🔥' : '💧';
    return '';
  }

  function renderDieHtml(val) {
    const map = {
      1: [4],
      2: [0, 8],
      3: [0, 4, 8],
      4: [0, 2, 6, 8],
      5: [0, 2, 4, 6, 8],
      6: [0, 2, 3, 5, 6, 8],
    };
    const on = new Set(map[val] || [4]);
    let pips = '';
    for (let i = 0; i < 9; i++) {
      pips += `<span class="pip ${on.has(i) ? '' : 'off'}"></span>`;
    }
    return `<div class="die">${pips}</div>`;
  }

  function buildPrimaryActionButtons() {
    const me = getMe();
    const current = getPlayer(state.currentPlayerId);
    const isMyTurn = me && current && me.id === current.id;

    // Debt state takes priority for the debtor
    if (state.phase === 'debt' && state.debt) {
      const debtor = getPlayer(state.debt.playerId);
      if (me && me.id === state.debt.playerId) {
        const canPay = me.cash >= state.debt.amount;
        return `
          <button class="btn btn-emerald btn-sm" data-act="payDebt" ${canPay ? '' : 'disabled'}>
            Pay $${state.debt.amount} Debt ${canPay ? '' : `(Need $${state.debt.amount - me.cash})`}
          </button>
          <button class="btn btn-danger btn-sm" data-act="declareBankruptcy">Declare Bankruptcy</button>
        `;
      }
      return `<span class="muted small">Waiting for ${esc(debtor?.name)} to settle $${state.debt.amount} debt...</span>`;
    }

    if (state.phase === 'auction') {
      return `<span class="muted small">Live Auction in progress...</span>`;
    }

    if (state.phase === 'game_over') {
      return `<span class="muted small">Game Over — ${esc(getPlayer(state.winnerId)?.name)} won!</span>`;
    }

    if (!isMyTurn) {
      return `<span class="muted small">${current ? `Waiting for ${esc(current.name)}...` : ''}</span>`;
    }

    if (state.phase === 'await_roll') {
      let html = '';
      if (me.inJail) {
        html += `<button class="btn btn-primary btn-sm" data-act="rollDice">🎲 Roll for Doubles (${me.jailTurns + 1}/3)</button>`;
        if (me.cash >= 50) {
          html += `<button class="btn btn-gold btn-sm" data-act="payJailFine">Pay $50 Fine</button>`;
        }
        if (me.jailCardsCount > 0) {
          html += `<button class="btn btn-emerald btn-sm" data-act="useJailCard">Use Free Card</button>`;
        }
      } else {
        html += `<button class="btn btn-primary btn-sm" data-act="rollDice">🎲 ${state.canRollAgain ? 'Roll Again (Doubles!)' : 'Roll Dice'}</button>`;
      }
      return html;
    }

    if (state.phase === 'await_buy' && state.pendingBuySpace !== null) {
      const sp = META.board[state.pendingBuySpace];
      const canAfford = me.cash >= sp.price;
      return `
        <button class="btn btn-emerald btn-sm" data-act="buyProperty" ${canAfford ? '' : 'disabled'}>
          Buy ${esc(sp.shortName)} ($${sp.price})
        </button>
        <button class="btn btn-gold btn-sm" data-act="declineProperty">
          ${state.houseRules.noAuctions ? 'Decline' : 'Decline → Auction'}
        </button>
      `;
    }

    if (state.phase === 'await_end_turn') {
      return `<button class="btn btn-primary btn-sm" data-act="endTurn">End Turn ➜</button>`;
    }

    return '';
  }

  function wireActionButtons(container) {
    container.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.act;
        if (act === 'declareBankruptcy') {
          if (!window.confirm('Declare bankruptcy and forfeit the game?')) return;
        }
        emitAction(act);
      });
    });
  }

  function renderBoard() {
    const boardEl = $('board');
    const current = getPlayer(state.currentPlayerId);

    // Group active players by position
    const byPos = {};
    for (const p of state.players) {
      if (p.bankrupt) continue;
      if (!byPos[p.position]) byPos[p.position] = [];
      byPos[p.position].push(p);
    }

    let html = '';

    for (const space of META.board) {
      const pos = spaceGridPos(space.index);
      const prop = state.properties[space.index];
      const owner = prop && prop.ownerId ? getPlayer(prop.ownerId) : null;
      const ownerTok = owner ? tokenInfo(owner.token) : null;
      const playersHere = byPos[space.index] || [];
      const isCurrentLanding = current && !current.bankrupt && current.position === space.index;

      const tokensHtml = playersHere.length
        ? `<div class="space-tokens">${playersHere
            .map((p) => {
              const t = tokenInfo(p.token);
              return `<span class="board-token ${p.id === state.currentPlayerId ? 'active-turn' : ''}" style="background:${t.color}" title="${esc(p.name)}${p.inJail ? " (In Lion's Den)" : ''}">${t.emoji}</span>`;
            })
            .join('')}</div>`
        : '';

      if (pos.edge === 'corner') {
        const cornerMeta = {
          0: { emoji: '🌅', title: 'GENESIS', sub: 'Collect $200' },
          10: { emoji: '🦁', title: "LION'S DEN", sub: 'Just Visiting' },
          20: { emoji: '🕊️', title: 'SABBATH REST', sub: state.houseRules.freeParkingJackpot ? `Pot: $${state.freeParkingPot}` : 'Free Parking' },
          30: { emoji: '⚖️', title: "GO TO DEN", sub: "Lion's Den" },
        }[space.index];

        html += `
          <div class="space corner ${isCurrentLanding ? 'highlight-space' : ''}" style="grid-row:${pos.row};grid-column:${pos.col}" data-space="${space.index}">
            <div class="corner-emoji">${cornerMeta.emoji}</div>
            <div class="corner-title">${cornerMeta.title}</div>
            <div class="corner-sub">${cornerMeta.sub}</div>
            ${tokensHtml}
          </div>`;
        continue;
      }

      // Non-corner space
      let bandHtml = '';
      if (space.type === 'property') {
        let bld = '';
        if (prop && prop.houses === 5) {
          bld = '<span class="hotel-pip" title="Temple (Hotel)"></span>';
        } else if (prop && prop.houses > 0) {
          bld = '<span class="house-pip" title="Chapel"></span>'.repeat(prop.houses);
        }
        bandHtml = `<div class="color-band" style="background:${space.color}">${bld}</div>`;
      }

      const icon = spaceIcon(space);
      const priceStr = space.price ? `$${space.price}` : space.amount ? `Pay $${space.amount}` : '';

      html += `
        <div class="space ${pos.edge} ${prop && prop.mortgaged ? 'mortgaged' : ''} ${isCurrentLanding ? 'highlight-space' : ''}" style="grid-row:${pos.row};grid-column:${pos.col}" data-space="${space.index}">
          ${bandHtml}
          <div class="space-body">
            <div class="space-name">${esc(space.shortName)}</div>
            ${icon ? `<div class="space-icon">${icon}</div>` : ''}
            ${priceStr ? `<div class="space-price">${priceStr}</div>` : ''}
          </div>
          ${ownerTok ? `<span class="owner-dot" style="background:${ownerTok.color}" title="Owned by ${esc(owner.name)}"></span>` : ''}
          ${prop && prop.mortgaged ? '<span class="mort-tag">M</span>' : ''}
          ${tokensHtml}
        </div>`;
    }

    // Center of board
    const d1 = state.lastDice ? state.lastDice[0] : 6;
    const d2 = state.lastDice ? state.lastDice[1] : 1;
    const latestLog = state.log.length ? state.log[state.log.length - 1].text : 'Roll the dice to begin!';
    const turnText = current
      ? current.id === myPlayerId
        ? `Your Turn · ${tokenInfo(current.token).emoji} ${esc(current.name)}`
        : `${tokenInfo(current.token).emoji} ${esc(current.name)}'s Turn`
      : '';

    const cardBanner = state.lastCard
      ? `<div class="center-card-toast"><strong>${state.lastCard.deck === 'chance' ? '📜 Prophecy' : '🧺 Manna Chest'}: ${esc(state.lastCard.title)}</strong> — ${esc(state.lastCard.text)}</div>`
      : '';

    html += `
      <div class="board-center">
        <div class="center-top-row">
          <div class="deck-pad manna">
            <div class="deck-icon">🧺</div>
            <div class="deck-label">MANNA CHEST</div>
          </div>
          <div class="center-crest">
            <h1>BIBLE-OPOLY</h1>
            <div class="crest-sub">Genesis to Heaven</div>
            ${state.houseRules.freeParkingJackpot ? `<div class="pot-banner">🕊️ Sabbath Pot: $${state.freeParkingPot}</div>` : ''}
          </div>
          <div class="deck-pad prophecy">
            <div class="deck-icon">📜</div>
            <div class="deck-label">PROPHECY</div>
          </div>
        </div>

        <div class="center-stage">
          <div class="turn-status-line">${turnText}</div>
          <div class="dice-row">
            ${renderDieHtml(d1)}
            ${renderDieHtml(d2)}
          </div>
          ${cardBanner}
          <div class="center-actions" id="center-actions">
            ${buildPrimaryActionButtons()}
          </div>
        </div>

        <div class="center-feed" title="${esc(latestLog)}">${esc(latestLog)}</div>
      </div>`;

    boardEl.innerHTML = html;

    // Click any space to open Title Deed modal
    boardEl.querySelectorAll('.space').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.space);
        openDeedIndex = idx;
        renderDeedModal(idx);
        $('modal-deed').classList.remove('hidden');
      });
    });

    const centerActions = $('center-actions');
    if (centerActions) wireActionButtons(centerActions);
  }

  function renderMobileActionBar() {
    const bar = $('mobile-action-bar');
    bar.innerHTML = buildPrimaryActionButtons();
    wireActionButtons(bar);
  }

  // ---- Sidebar Tabs ----
  function renderPlayersSidebar() {
    const container = $('game-players-list');
    container.innerHTML = state.players
      .map((p) => {
        const t = tokenInfo(p.token);
        const propCount = Object.values(state.properties).filter((pr) => pr.ownerId === p.id).length;
        const loc = META.board[p.position]?.name || 'Genesis';
        const isCurrent = p.id === state.currentPlayerId && !p.bankrupt;
        return `
        <div class="player-card ${isCurrent ? 'current' : ''} ${p.bankrupt ? 'bankrupt' : ''}">
          <div class="player-card-left">
            <span class="token-avatar" style="background:${t.color}">${t.emoji}</span>
            <div class="player-meta">
              <div class="player-name">${esc(p.name)} ${p.id === myPlayerId ? '(You)' : ''}</div>
              <div class="player-loc">📍 ${esc(loc)}</div>
              <div class="player-tags">
                <span class="mini-tag">${propCount} prop${propCount === 1 ? '' : 's'}</span>
                ${p.jailCardsCount > 0 ? `<span class="mini-tag">🗝️ ${p.jailCardsCount}</span>` : ''}
                ${p.inJail ? '<span class="mini-tag jail">🦁 In Den</span>' : ''}
                ${p.bankrupt ? '<span class="mini-tag jail">Bankrupt</span>' : ''}
              </div>
            </div>
          </div>
          <div class="player-cash">$${p.cash.toLocaleString()}</div>
        </div>`;
      })
      .join('');
  }

  function renderMyPropsSidebar() {
    const container = $('my-props-list');
    const me = getMe();
    if (!me) {
      container.innerHTML = '<p class="muted small">Spectating.</p>';
      return;
    }

    const owned = Object.values(state.properties).filter((pr) => pr.ownerId === me.id);
    if (owned.length === 0) {
      container.innerHTML = '<p class="muted small">You do not own any properties yet. Roll the dice to start acquiring Biblical lands!</p>';
      return;
    }

    // Group by space.group
    const groups = {};
    for (const pr of owned) {
      const sp = META.board[pr.index];
      if (!groups[sp.group]) groups[sp.group] = [];
      groups[sp.group].push({ space: sp, prop: pr });
    }

    let html = '';
    for (const [grp, items] of Object.entries(groups)) {
      const totalInGroup = META.colorGroups[grp] ? META.colorGroups[grp].length : grp === 'railroad' ? 4 : 2;
      const isMono = META.colorGroups[grp] && items.length === totalInGroup;
      const color = items[0].space.color || '#3A3A48';
      const groupTitle = META.groupNames[grp] || grp;

      html += `
        <div class="prop-group-card">
          <div class="prop-group-head" style="background:${color}">
            <span>${esc(groupTitle)} (${items.length}/${totalInGroup})</span>
            ${isMono ? '<span>★ MONOPOLY</span>' : ''}
          </div>
          ${items
            .map(({ space, prop }) => {
              const bldText =
                prop.houses === 5
                  ? '🏛️ Temple (Hotel)'
                  : prop.houses > 0
                  ? '⛪'.repeat(prop.houses) + ` (${prop.houses})`
                  : prop.mortgaged
                  ? 'Mortgaged'
                  : 'Unimproved';
              const unmortCost = prop.justReceivedMortgaged
                ? space.mortgage
                : Math.ceil(space.mortgage * 1.1);

              return `
              <div class="prop-row">
                <div class="prop-row-info" data-open-deed="${space.index}">
                  <div class="prop-row-name">${esc(space.name)}</div>
                  <div class="prop-row-sub">${bldText}</div>
                </div>
                <div class="prop-row-btns">
                  ${
                    isMono && !prop.mortgaged && prop.houses < 5
                      ? `<button class="btn btn-xs btn-emerald" data-build="${space.index}" title="Build ($${space.houseCost})">+⛪</button>`
                      : ''
                  }
                  ${
                    prop.houses > 0
                      ? `<button class="btn btn-xs btn-outline" data-sell="${space.index}" title="Sell (+$${Math.floor(space.houseCost / 2)})">-⛪</button>`
                      : ''
                  }
                  ${
                    prop.mortgaged
                      ? `<button class="btn btn-xs btn-gold" data-unmort="${space.index}">Unmort $${unmortCost}</button>`
                      : prop.houses === 0
                      ? `<button class="btn btn-xs btn-outline" data-mort="${space.index}">Mort +$${space.mortgage}</button>`
                      : ''
                  }
                </div>
              </div>`;
            })
            .join('')}
        </div>`;
    }

    container.innerHTML = html;

    container.querySelectorAll('[data-open-deed]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.openDeed);
        openDeedIndex = idx;
        renderDeedModal(idx);
        $('modal-deed').classList.remove('hidden');
      });
    });
    container.querySelectorAll('[data-build]').forEach((b) =>
      b.addEventListener('click', () => emitAction('buildHouse', { spaceIndex: Number(b.dataset.build) }))
    );
    container.querySelectorAll('[data-sell]').forEach((b) =>
      b.addEventListener('click', () => emitAction('sellHouse', { spaceIndex: Number(b.dataset.sell) }))
    );
    container.querySelectorAll('[data-mort]').forEach((b) =>
      b.addEventListener('click', () => emitAction('mortgageProperty', { spaceIndex: Number(b.dataset.mort) }))
    );
    container.querySelectorAll('[data-unmort]').forEach((b) =>
      b.addEventListener('click', () => emitAction('unmortgageProperty', { spaceIndex: Number(b.dataset.unmort) }))
    );
  }

  function renderTradeSidebar() {
    const me = getMe();
    const pendingBox = $('pending-trades-box');
    const builderBox = $('trade-builder-box');

    // Pending trades
    const relevant = state.pendingTrades.filter((t) => t.fromId === myPlayerId || t.toId === myPlayerId);
    pendingBox.innerHTML = relevant
      .map((t) => {
        const from = getPlayer(t.fromId);
        const to = getPlayer(t.toId);
        const isIncoming = t.toId === myPlayerId;
        const offerList = [
          t.offerCash ? `$${t.offerCash}` : null,
          ...t.offerProperties.map((i) => META.board[i].name),
          t.offerJailCards ? `${t.offerJailCards}× Free Card` : null,
        ]
          .filter(Boolean)
          .join(', ') || 'Nothing';
        const reqList = [
          t.requestCash ? `$${t.requestCash}` : null,
          ...t.requestProperties.map((i) => META.board[i].name),
          t.requestJailCards ? `${t.requestJailCards}× Free Card` : null,
        ]
          .filter(Boolean)
          .join(', ') || 'Nothing';

        return `
        <div class="trade-card">
          <div><strong>${esc(from?.name)}</strong> ➜ <strong>${esc(to?.name)}</strong></div>
          <div class="small">Offers: ${esc(offerList)}</div>
          <div class="small">Requests: ${esc(reqList)}</div>
          <div style="display:flex;gap:6px;margin-top:8px;">
            ${isIncoming ? `<button class="btn btn-xs btn-emerald" data-accept-trade="${t.id}">Accept</button>` : ''}
            <button class="btn btn-xs btn-danger" data-decline-trade="${t.id}">${isIncoming ? 'Decline' : 'Cancel'}</button>
          </div>
        </div>`;
      })
      .join('');

    pendingBox.querySelectorAll('[data-accept-trade]').forEach((b) =>
      b.addEventListener('click', () => emitAction('acceptTrade', { tradeId: b.dataset.acceptTrade }))
    );
    pendingBox.querySelectorAll('[data-decline-trade]').forEach((b) =>
      b.addEventListener('click', () => emitAction('declineTrade', { tradeId: b.dataset.declineTrade }))
    );

    if (!me || me.bankrupt) {
      builderBox.innerHTML = '<p class="muted small">Trading unavailable.</p>';
      return;
    }

    const partners = state.players.filter((p) => p.id !== me.id && !p.bankrupt);
    if (partners.length === 0) {
      builderBox.innerHTML = '<p class="muted small">No active trade partners.</p>';
      return;
    }
    if (!partners.some((p) => p.id === tradeDraft.toId)) {
      tradeDraft.toId = partners[0].id;
      tradeDraft.requestProperties.clear();
    }
    const partner = getPlayer(tradeDraft.toId);

    const myProps = Object.values(state.properties).filter((pr) => pr.ownerId === me.id && pr.houses === 0);
    const theirProps = Object.values(state.properties).filter((pr) => pr.ownerId === partner.id && pr.houses === 0);

    builderBox.innerHTML = `
      <div class="small-label">Propose a Trade</div>
      <select id="trade-partner-select" style="margin-bottom:8px;">
        ${partners.map((p) => `<option value="${p.id}" ${p.id === partner.id ? 'selected' : ''}>${esc(p.name)} ($${p.cash})</option>`).join('')}
      </select>

      <div class="small"><strong>You Offer:</strong></div>
      <input type="number" id="trade-offer-cash" min="0" max="${me.cash}" value="${tradeDraft.offerCash}" placeholder="Cash ($)" style="margin:4px 0 6px;padding:6px 8px;font-size:0.84rem;" />
      <div class="trade-prop-list">
        ${
          myProps.length
            ? myProps
                .map((pr) => {
                  const sp = META.board[pr.index];
                  const picked = tradeDraft.offerProperties.has(pr.index);
                  return `<button type="button" class="trade-prop-pill ${picked ? 'picked' : ''}" data-offer-prop="${pr.index}"><span class="swatch" style="background:${sp.color}"></span>${esc(sp.shortName)}</button>`;
                })
                .join('')
            : '<span class="muted small">No unimproved properties</span>'
        }
      </div>

      <div class="small"><strong>You Request from ${esc(partner.name)}:</strong></div>
      <input type="number" id="trade-req-cash" min="0" max="${partner.cash}" value="${tradeDraft.requestCash}" placeholder="Cash ($)" style="margin:4px 0 6px;padding:6px 8px;font-size:0.84rem;" />
      <div class="trade-prop-list">
        ${
          theirProps.length
            ? theirProps
                .map((pr) => {
                  const sp = META.board[pr.index];
                  const picked = tradeDraft.requestProperties.has(pr.index);
                  return `<button type="button" class="trade-prop-pill ${picked ? 'picked' : ''}" data-req-prop="${pr.index}"><span class="swatch" style="background:${sp.color}"></span>${esc(sp.shortName)}</button>`;
                })
                .join('')
            : '<span class="muted small">No unimproved properties</span>'
        }
      </div>

      <button type="button" id="btn-send-trade" class="btn btn-primary btn-sm btn-block">Send Trade Offer</button>
    `;

    $('trade-partner-select').addEventListener('change', (e) => {
      tradeDraft.toId = e.target.value;
      tradeDraft.requestProperties.clear();
      renderTradeSidebar();
    });
    $('trade-offer-cash').addEventListener('input', (e) => {
      tradeDraft.offerCash = Math.max(0, Number(e.target.value) || 0);
    });
    $('trade-req-cash').addEventListener('input', (e) => {
      tradeDraft.requestCash = Math.max(0, Number(e.target.value) || 0);
    });
    builderBox.querySelectorAll('[data-offer-prop]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = Number(b.dataset.offerProp);
        if (tradeDraft.offerProperties.has(idx)) tradeDraft.offerProperties.delete(idx);
        else tradeDraft.offerProperties.add(idx);
        renderTradeSidebar();
      });
    });
    builderBox.querySelectorAll('[data-req-prop]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = Number(b.dataset.reqProp);
        if (tradeDraft.requestProperties.has(idx)) tradeDraft.requestProperties.delete(idx);
        else tradeDraft.requestProperties.add(idx);
        renderTradeSidebar();
      });
    });
    $('btn-send-trade').addEventListener('click', () => {
      emitAction('proposeTrade', {
        toId: tradeDraft.toId,
        offerCash: tradeDraft.offerCash,
        requestCash: tradeDraft.requestCash,
        offerProperties: Array.from(tradeDraft.offerProperties),
        requestProperties: Array.from(tradeDraft.requestProperties),
        offerJailCards: tradeDraft.offerJailCards,
        requestJailCards: tradeDraft.requestJailCards,
      });
      tradeDraft.offerCash = 0;
      tradeDraft.requestCash = 0;
      tradeDraft.offerProperties.clear();
      tradeDraft.requestProperties.clear();
    });
  }

  function renderLogSidebar() {
    const el = $('game-log-list');
    el.innerHTML = state.log
      .slice()
      .reverse()
      .map((entry) => `<div class="log-entry ${esc(entry.type)}">${esc(entry.text)}</div>`)
      .join('');
  }

  function renderChat() {
    const html = chatMessages
      .map(
        (m) => `
      <div class="chat-msg">
        <span class="chat-author">${tokenInfo(m.token).emoji} ${esc(m.senderName)}:</span>
        <span>${esc(m.text)}</span>
      </div>`
      )
      .join('');
    $('lobby-chat-messages').innerHTML = html || '<p class="muted small">No messages yet.</p>';
    $('game-chat-messages').innerHTML = html || '<p class="muted small">Chat is open &amp; unfiltered (links/phones/emails masked).</p>';
    scrollChatToBottom();
  }

  function scrollChatToBottom() {
    const l = $('lobby-chat-messages');
    const g = $('game-chat-messages');
    if (l) l.scrollTop = l.scrollHeight;
    if (g) g.scrollTop = g.scrollHeight;
  }

  // ---- Modals ----
  function renderDeedModal(spaceIndex) {
    const space = META.board[spaceIndex];
    const prop = state.properties[spaceIndex];
    const owner = prop && prop.ownerId ? getPlayer(prop.ownerId) : null;
    const isMine = owner && owner.id === myPlayerId;
    const color = space.color || '#1E3256';

    let bodyHtml = '';
    if (space.type === 'property') {
      bodyHtml = `
        <table class="deed-table">
          <tr><td>List Price</td><td>$${space.price}</td></tr>
          <tr><td>Base Rent</td><td>$${space.rent[0]}</td></tr>
          <tr><td>With Full Color Set (2×)</td><td>$${space.rent[0] * 2}</td></tr>
          <tr><td>With 1 Chapel (House)</td><td>$${space.rent[1]}</td></tr>
          <tr><td>With 2 Chapels</td><td>$${space.rent[2]}</td></tr>
          <tr><td>With 3 Chapels</td><td>$${space.rent[3]}</td></tr>
          <tr><td>With 4 Chapels</td><td>$${space.rent[4]}</td></tr>
          <tr><td>With Temple (Hotel)</td><td>$${space.rent[5]}</td></tr>
          <tr><td>Chapel / Temple Cost</td><td>$${space.houseCost} each</td></tr>
          <tr><td>Mortgage Value</td><td>$${space.mortgage}</td></tr>
        </table>`;
    } else if (space.type === 'railroad') {
      bodyHtml = `
        <table class="deed-table">
          <tr><td>List Price</td><td>$${space.price}</td></tr>
          <tr><td>1 Sacred Journey Owned</td><td>$25</td></tr>
          <tr><td>2 Sacred Journeys Owned</td><td>$50</td></tr>
          <tr><td>3 Sacred Journeys Owned</td><td>$100</td></tr>
          <tr><td>4 Sacred Journeys Owned</td><td>$200</td></tr>
          <tr><td>Mortgage Value</td><td>$${space.mortgage}</td></tr>
        </table>`;
    } else if (space.type === 'utility') {
      bodyHtml = `
        <table class="deed-table">
          <tr><td>List Price</td><td>$${space.price}</td></tr>
          <tr><td>1 Living Sign Owned</td><td>4× Dice Roll</td></tr>
          <tr><td>Both Living Signs Owned</td><td>10× Dice Roll</td></tr>
          <tr><td>Mortgage Value</td><td>$${space.mortgage}</td></tr>
        </table>`;
    } else {
      bodyHtml = `<p style="text-align:center;font-size:0.95rem;margin:10px 0 14px;">${esc(space.subtitle || '')}</p>`;
    }

    let ownerBar = '';
    let actionsHtml = '';
    if (prop) {
      const bld =
        prop.houses === 5
          ? '🏛️ Temple'
          : prop.houses > 0
          ? `${prop.houses} Chapel${prop.houses > 1 ? 's' : ''}`
          : prop.mortgaged
          ? 'Mortgaged'
          : 'Unimproved';
      ownerBar = `
        <div class="deed-owner-bar">
          <span>Owner: <strong>${owner ? `${tokenInfo(owner.token).emoji} ${esc(owner.name)}` : 'Bank (Unowned)'}</strong></span>
          <span>${owner ? bld : ''}</span>
        </div>`;

      if (isMine) {
        const unmortCost = prop.justReceivedMortgaged ? space.mortgage : Math.ceil(space.mortgage * 1.1);
        actionsHtml = `
          <div class="deed-actions">
            ${space.type === 'property' && !prop.mortgaged && prop.houses < 5 ? `<button class="btn btn-emerald btn-sm" id="deed-build">+ Build ($${space.houseCost})</button>` : ''}
            ${space.type === 'property' && prop.houses > 0 ? `<button class="btn btn-outline btn-sm" id="deed-sell">- Sell (+$${Math.floor(space.houseCost / 2)})</button>` : ''}
            ${
              prop.mortgaged
                ? `<button class="btn btn-gold btn-sm" id="deed-unmort">Unmortgage ($${unmortCost})</button>`
                : prop.houses === 0
                ? `<button class="btn btn-outline btn-sm" id="deed-mort">Mortgage (+$${space.mortgage})</button>`
                : ''
            }
          </div>`;
      }
    }

    $('deed-content').innerHTML = `
      <div class="deed-header" style="background:${color}">
        <div class="deed-kicker">${esc(space.group ? META.groupNames[space.group] || space.type : 'Sacred Space')}</div>
        <h2>${esc(space.name)}</h2>
        ${space.verse ? `<div class="deed-verse">${esc(space.verse)}</div>` : ''}
      </div>
      ${bodyHtml}
      ${ownerBar}
      ${actionsHtml}
    `;

    $('deed-build')?.addEventListener('click', () => emitAction('buildHouse', { spaceIndex }));
    $('deed-sell')?.addEventListener('click', () => emitAction('sellHouse', { spaceIndex }));
    $('deed-mort')?.addEventListener('click', () => emitAction('mortgageProperty', { spaceIndex }));
    $('deed-unmort')?.addEventListener('click', () => emitAction('unmortgageProperty', { spaceIndex }));
  }

  function renderAuctionModal() {
    const a = state.auction;
    const space = META.board[a.spaceIndex];
    const leader = a.highestBidderId ? getPlayer(a.highestBidderId) : null;
    const me = getMe();
    const isActive = me && a.activeBidderIds.includes(me.id);
    const isLeader = me && a.highestBidderId === me.id;
    const minBid = Math.max(1, a.highestBid + 1);

    $('auction-content').innerHTML = `
      <div class="deed-header" style="background:${space.color || '#1E3256'}">
        <div class="deed-kicker">LIVE AUCTION · LIST PRICE $${space.price}</div>
        <h2>${esc(space.name)}</h2>
      </div>
      <div class="auction-bid-box">
        <div class="small muted">CURRENT HIGHEST BID</div>
        <div class="auction-price">$${a.highestBid}</div>
        <div class="small">${leader ? `Leader: <strong>${tokenInfo(leader.token).emoji} ${esc(leader.name)}</strong>` : 'No bids yet — starting at $1'}</div>
      </div>
      <div class="small muted center-text" style="margin-bottom:8px;">
        Active Bidders: ${a.activeBidderIds.map((id) => esc(getPlayer(id)?.name)).join(', ')}
      </div>
      ${
        isActive
          ? isLeader
            ? '<p class="center-text"><strong>You hold the highest bid!</strong> Waiting for other players to bid or pass...</p>'
            : `
              <div class="auction-quick-bids">
                <button class="btn btn-emerald btn-sm" data-bid="${minBid}" ${me.cash < minBid ? 'disabled' : ''}>Bid $${minBid}</button>
                <button class="btn btn-emerald btn-sm" data-bid="${a.highestBid + 10}" ${me.cash < a.highestBid + 10 ? 'disabled' : ''}>+$10 ($${a.highestBid + 10})</button>
                <button class="btn btn-emerald btn-sm" data-bid="${a.highestBid + 25}" ${me.cash < a.highestBid + 25 ? 'disabled' : ''}>+$25 ($${a.highestBid + 25})</button>
                <button class="btn btn-emerald btn-sm" data-bid="${a.highestBid + 50}" ${me.cash < a.highestBid + 50 ? 'disabled' : ''}>+$50 ($${a.highestBid + 50})</button>
              </div>
              <div class="auction-custom-row">
                <input type="number" id="auction-custom-input" min="${minBid}" max="${me.cash}" value="${minBid}" />
                <button class="btn btn-primary btn-sm" id="btn-custom-bid">Bid</button>
                <button class="btn btn-danger btn-sm" id="btn-pass-auction">Pass</button>
              </div>`
          : '<p class="center-text muted small">You have passed or cannot bid in this auction.</p>'
      }
    `;

    $('auction-content').querySelectorAll('[data-bid]').forEach((b) => {
      b.addEventListener('click', () => emitAction('placeBid', { amount: Number(b.dataset.bid) }));
    });
    $('btn-custom-bid')?.addEventListener('click', () => {
      const val = Number($('auction-custom-input').value);
      emitAction('placeBid', { amount: val });
    });
    $('btn-pass-auction')?.addEventListener('click', () => emitAction('passAuction'));
  }

  function renderRulesModal() {
    const box = $('rules-dynamic-house');
    if (!state) {
      box.innerHTML = '<strong>Default Mode:</strong> Exact Official US Monopoly Rules (toggle optional House Rules when you create a room).';
      return;
    }
    const labels = activeHouseRuleLabels(state.houseRules);
    if (labels.length === 0) {
      box.innerHTML = '<strong>✅ Official Rules Active in This Room:</strong> No house rules enabled — pure official Monopoly rules.';
    } else {
      box.innerHTML = `<strong>✨ Active House Rules in This Room:</strong> ${labels.map((l) => `<span class="mini-tag">${esc(l)}</span>`).join(' ')}`;
    }
  }

  init();
})();
