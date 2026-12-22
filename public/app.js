(() => {
  'use strict';

  const socket = io();

  let META = null;
  let state = null;
  let myPlayerId = sessionStorage.getItem('bibleopoly_pid') || null;
  let myRoomCode = sessionStorage.getItem('bibleopoly_room') || null;
  let selectedToken = 'dove';
  let soundMuted = localStorage.getItem('bibleopoly_muted') === '1';
  let musicMuted = localStorage.getItem('bibleopoly_music_muted') === '1';
  let sfxVolume = Number(localStorage.getItem('bibleopoly_sfx_vol') ?? '0.45');
  let musicVolume = Number(localStorage.getItem('bibleopoly_music_vol') ?? '0.28');
  if (!Number.isFinite(sfxVolume)) sfxVolume = 0.45;
  if (!Number.isFinite(musicVolume)) musicVolume = 0.28;
  let homeMode = localStorage.getItem('bibleopoly_mode') === 'quick' ? 'quick' : 'classic';
  let lastEventSeq = 0;
  let eventBannerTimer = null;
  let timerTick = null;
  const AWARD_ICONS = { kingdom: '🏰', rent: '💰', trader: '🤝', den: '🦁', auction: '🔨' };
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

  // ---- Inline SVG icon set (Jerusalem Limestone & Olivewood) ----
  const SVG = {
    basket: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 14h20l-2.5 12h-15z" fill="#b8742a" stroke="#5a3410" stroke-width="1.4"/><path d="M9 14c0-6 14-6 14 0" fill="none" stroke="#5a3410" stroke-width="1.8"/><path d="M10 18h12M10.8 22h10.4" stroke="#f3d69a" stroke-width="1.2"/><ellipse cx="16" cy="13.5" rx="6" ry="1.8" fill="#fff7df"/></svg>',
    scroll: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M8 6h16v20H8z" fill="#f1d58a" stroke="#7a5512" stroke-width="1.3"/><rect x="5" y="4.5" width="22" height="4" rx="2" fill="#c89a3a" stroke="#7a5512" stroke-width="1.2"/><rect x="5" y="23.5" width="22" height="4" rx="2" fill="#c89a3a" stroke="#7a5512" stroke-width="1.2"/><path d="M11 12h10M11 16h10M11 20h7" stroke="#7a5512" stroke-width="1.3" stroke-linecap="round"/></svg>',
    wheat: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 29V8" stroke="#8a6414" stroke-width="1.8" stroke-linecap="round"/><g fill="#d6a12c" stroke="#8a6414" stroke-width=".8"><ellipse cx="16" cy="5" rx="2.4" ry="3.4"/><ellipse cx="11.5" cy="10" rx="2.2" ry="3.4" transform="rotate(-35 11.5 10)"/><ellipse cx="20.5" cy="10" rx="2.2" ry="3.4" transform="rotate(35 20.5 10)"/><ellipse cx="11.5" cy="16" rx="2.2" ry="3.4" transform="rotate(-35 11.5 16)"/><ellipse cx="20.5" cy="16" rx="2.2" ry="3.4" transform="rotate(35 20.5 16)"/></g></svg>',
    coins: '<svg viewBox="0 0 32 32" aria-hidden="true"><ellipse cx="16" cy="23" rx="10" ry="4" fill="#b9851d" stroke="#6d4a0a" stroke-width="1.2"/><ellipse cx="16" cy="19.5" rx="10" ry="4" fill="#e3b23c" stroke="#6d4a0a" stroke-width="1.2"/><ellipse cx="16" cy="16" rx="10" ry="4" fill="#f0c65a" stroke="#6d4a0a" stroke-width="1.2"/><ellipse cx="16" cy="12.5" rx="10" ry="4" fill="#f7d77d" stroke="#6d4a0a" stroke-width="1.2"/></svg>',
    ark: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 19h26l-4 8H7z" fill="#8a5528" stroke="#4a2a10" stroke-width="1.3"/><path d="M9 12h14v7H9z" fill="#b87a3e" stroke="#4a2a10" stroke-width="1.2"/><path d="M7 12l9-6 9 6z" fill="#d39a55" stroke="#4a2a10" stroke-width="1.2"/><path d="M2 28c3 2 5-1 8 0s5 2 8 0 5-1 8 0 4 0 4 0" stroke="#2f7f8a" stroke-width="1.6" fill="none"/></svg>',
    chariot: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3c3 4 5 6 3 11-1 2-4 2-5 0-1-3 1-6 2-11z" fill="#f0a12a" stroke="#a33b10" stroke-width="1"/><circle cx="10" cy="23" r="5" fill="none" stroke="#c9972e" stroke-width="2"/><circle cx="22" cy="23" r="5" fill="none" stroke="#c9972e" stroke-width="2"/><path d="M7 20h18l-2-7H10z" fill="#b5551f" stroke="#5a2a0c" stroke-width="1.2"/></svg>',
    road: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 29L13 4h6l7 25z" fill="#8c7a5c" stroke="#4d4028" stroke-width="1.2"/><path d="M16 7v4M16 14v4M16 21v5" stroke="#f4e7c4" stroke-width="1.8"/><circle cx="16" cy="5" r="3" fill="#fff4b8" opacity=".9"/></svg>',
    ladder: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M10 3v26M22 3v26" stroke="#8a5a24" stroke-width="2.4" stroke-linecap="round"/><path d="M10 8h12M10 13h12M10 18h12M10 23h12" stroke="#b8833c" stroke-width="2"/><path d="M24 3l2 2-2 2-2-2z" fill="#fff3b0"/></svg>',
    flame: '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="11" y="24" width="10" height="5" rx="1.5" fill="#8a6a3a" stroke="#4d3a18" stroke-width="1"/><path d="M16 3c4 6 7 8 6 14a6 6 0 0 1-12 0c0-3 2-5 3-7 1 2 2 2 2 0 0-2 0-4 1-7z" fill="#f28a1c" stroke="#a33b10" stroke-width="1.1"/><path d="M16 11c2 3 3 4 2.5 7a2.6 2.6 0 0 1-5 0c0-2 1.5-4 2.5-7z" fill="#ffe27a"/></svg>',
    well: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M7 15h18v12H7z" fill="#b9a27a" stroke="#5a4a2c" stroke-width="1.2"/><path d="M7 19h18M7 23h18M13 15v12M19 15v12" stroke="#7a6844" stroke-width=".8"/><path d="M5 14L16 5l11 9" fill="none" stroke="#7a4a22" stroke-width="2.2"/><path d="M16 13v5" stroke="#5a4a2c" stroke-width="1"/><path d="M16 20c-2 2-2 4 0 5 2-1 2-3 0-5z" fill="#2f8a92"/></svg>',
    sunrise: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="27" r="9" fill="#f6c343" stroke="#b8831d" stroke-width="1.2"/><path d="M24 8v6M9 27H4M44 27h-5M13 16l-3.5-3.5M35 16l3.5-3.5" stroke="#d69a1f" stroke-width="2.2" stroke-linecap="round"/><path d="M5 35h38M8 40h32" stroke="#8a6a2a" stroke-width="1.6" stroke-linecap="round"/></svg>',
    lion: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 4l4 5 6-2-1 6 6 2-4 5 3 6-6 1-1 6-6-3-6 3-1-6-6-1 3-6-4-5 6-2-1-6 6 2z" fill="#b8742a" stroke="#6e3f12" stroke-width="1.2"/><circle cx="24" cy="22" r="10" fill="#e3a94c" stroke="#6e3f12" stroke-width="1.1"/><circle cx="20.5" cy="20.5" r="1.4" fill="#2a1a08"/><circle cx="27.5" cy="20.5" r="1.4" fill="#2a1a08"/><path d="M22 25h4l-2 2z" fill="#6e3f12"/><path d="M24 27v1.5M21 29.5c2 1.5 4 1.5 6 0" stroke="#6e3f12" stroke-width="1" fill="none"/><rect x="12" y="37" width="3" height="7" fill="#5a5f6b"/><rect x="21" y="37" width="3" height="7" fill="#5a5f6b"/><rect x="30" y="37" width="3" height="7" fill="#5a5f6b"/></svg>',
    dove: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 26c6 2 11-1 14-6 2-4 6-6 9-5 2 .6 3 2 3 3l5 2-5 2c-1 6-6 11-13 11-6 0-10-3-13-7z" fill="#f4f7fb" stroke="#6b7f99" stroke-width="1.3"/><path d="M20 22c-3-6-1-11 4-14-1 6 1 9 4 11" fill="#f4f7fb" stroke="#6b7f99" stroke-width="1.2"/><circle cx="32" cy="17.5" r="1" fill="#1b2230"/><path d="M5 19c5 0 8 1 10 3" stroke="#6f9a3c" stroke-width="1.6" fill="none"/><ellipse cx="6" cy="17.5" rx="2.5" ry="1.3" fill="#7fae46" transform="rotate(-30 6 17.5)"/></svg>',
    scales: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 8v32M14 40h20" stroke="#7a5512" stroke-width="2.4" stroke-linecap="round"/><path d="M8 14h32" stroke="#b8892a" stroke-width="2.2" stroke-linecap="round"/><path d="M8 14l-5 11h10zM40 14l-5 11h10z" fill="#e3b84e" stroke="#7a5512" stroke-width="1.1"/><circle cx="24" cy="8" r="2.5" fill="#e3b84e" stroke="#7a5512"/></svg>',
    chapel: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1v3M6.8 2.2h2.4" stroke="#f6e7bd" stroke-width="1.1"/><path d="M4 8l4-4 4 4z" fill="#e8c98a" stroke="#5a3a12" stroke-width=".8"/><rect x="4.5" y="8" width="7" height="6.5" fill="#f3e3bd" stroke="#5a3a12" stroke-width=".8"/><path d="M7 14.5v-3a1 1 0 0 1 2 0v3" fill="#6b4420"/></svg>',
    temple: '<svg viewBox="0 0 22 16" aria-hidden="true"><path d="M2 6l9-4.5L20 6z" fill="#e8c98a" stroke="#5a1a12" stroke-width=".8"/><rect x="3" y="6" width="16" height="1.6" fill="#c4623a"/><g fill="#f6ecd2" stroke="#6b4420" stroke-width=".5"><rect x="4" y="7.6" width="2" height="6"/><rect x="8" y="7.6" width="2" height="6"/><rect x="12" y="7.6" width="2" height="6"/><rect x="16" y="7.6" width="2" height="6"/></g><rect x="2" y="13.4" width="18" height="1.8" fill="#b8843f" stroke="#5a3a12" stroke-width=".6"/></svg>',
    key: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12.5 12H21M18 12v3.5M15.5 12v2.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s-7-6.4-7-12a7 7 0 0 1 14 0c0 5.6-7 12-7 12z" fill="#c4623a" stroke="#7a3418" stroke-width="1.2"/><circle cx="12" cy="10" r="2.6" fill="#fbeecd"/></svg>',
    crown: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M6 36l-2-20 12 8 8-14 8 14 12-8-2 20z" fill="#e8c98a" stroke="#7a5512" stroke-width="1.6" stroke-linejoin="round"/><rect x="6" y="36" width="36" height="5" rx="2" fill="#c9a04a" stroke="#7a5512" stroke-width="1.4"/><circle cx="24" cy="9" r="2.4" fill="#1f6f78"/><circle cx="24" cy="28" r="3" fill="#c4623a"/></svg>',
    soundOn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>',
    musicOn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 20.5V9.5C5.5 5.2 9.5 3 14 3c2.6 0 4.5.9 4.5.9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M3.5 20.5h17" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M9 19.5V7.2M12.3 19.5V4.6M15.6 19.5V4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    musicOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 20.5V9.5C5.5 5.2 9.5 3 14 3c2.6 0 4.5.9 4.5.9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M3.5 20.5h17" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M9 19.5V7.2M12.3 19.5V4.6M15.6 19.5V4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M3 3l18 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    soundOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 9l6 6M22 9l-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  };

  const TOKEN_SVG = {
    dove: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13c3 1 6-.5 7.5-3 1-2 3-3 4.5-2.5l3 1.2-2.6 1.1c-.4 3-3 5.4-6.4 5.4-2.6 0-4.6-1.2-6-2.2z" fill="#fff"/><path d="M9.5 11c-1.5-3-.5-5.5 2-7-.4 3 .4 4.5 2 5.5" fill="#fff"/></svg>',
    crown: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18l-1-10 6 4 4-7 4 7 6-4-1 10z" fill="#fff"/><rect x="3" y="18.5" width="18" height="2.5" rx="1" fill="#fff"/></svg>',
    ark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 14h20l-3 6H5z" fill="#fff"/><path d="M7 9h10v5H7z" fill="#fff" opacity=".9"/><path d="M5 9l7-5 7 5z" fill="#fff"/></svg>',
    harp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V5c0-2 3-3 6-2 4 1 7 5 7 9v9" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M6 21h13" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M9.5 6.5V19M13 8.5V19M16.5 12V19" stroke="#fff" stroke-width="1.1"/></svg>',
    staff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 21V8c0-3-1.5-5-4-5S6 5 6.5 7.5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>',
    fish: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12c3-5 9-6.5 13-3l4-3v12l-4-3c-4 3.5-10 2-13-3z" fill="#fff"/><circle cx="8" cy="11" r="1" fill="#333"/></svg>',
    olive: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20C8 14 12 9 20 4" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/><g fill="#fff"><ellipse cx="8" cy="13" rx="3" ry="1.5" transform="rotate(-55 8 13)"/><ellipse cx="11" cy="15" rx="3" ry="1.5" transform="rotate(30 11 15)"/><ellipse cx="12" cy="9" rx="3" ry="1.5" transform="rotate(-55 12 9)"/><ellipse cx="15" cy="11" rx="3" ry="1.5" transform="rotate(30 15 11)"/><ellipse cx="16.5" cy="5.5" rx="3" ry="1.5" transform="rotate(-40 16.5 5.5)"/></g></svg>',
    scroll: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="12" height="16" rx="1" fill="#fff"/><rect x="4" y="2.5" width="16" height="3" rx="1.5" fill="#fff"/><rect x="4" y="18.5" width="16" height="3" rx="1.5" fill="#fff"/><path d="M9 10h6M9 13h6" stroke="#555" stroke-width="1.1"/></svg>',
    lamp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3c1.5 2.5 2.5 3.5 2 5.5" stroke="#ffe08a" stroke-width="1.6" fill="none" stroke-linecap="round"/><path d="M3 15c0-3 4-4.5 9-4.5s7 1 9 2.5c-1.5 3-5 4.5-9.5 4.5S3 17 3 15z" fill="#fff"/><path d="M6 19h10" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>',
    lion: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="#fff" stroke-width="2.4" stroke-dasharray="2.2 1.6"/><circle cx="12" cy="12.5" r="5.2" fill="#fff"/><circle cx="10.3" cy="11.8" r=".9" fill="#333"/><circle cx="13.7" cy="11.8" r=".9" fill="#333"/></svg>',
  };

  // ---- 3D sculpted tabletop pieces (inline SVG figurines on a beveled pedestal) ----
  let pieceUid = 0;
  const FIGURINE = {
    dove: '<path d="M9 27c4 1.5 8.5-1 10.5-4.5 1.2-2.4 3.6-3.6 5.6-3l3.4 1.3-3 1.3c-.4 3.6-3.6 6.4-7.7 6.4-3.2 0-6-1.3-8.8-1.5z"/><path d="M17 20.5c-2-3.8-.8-7 2.2-8.8-.5 3.8.5 5.6 2.6 6.9z"/><circle cx="23.6" cy="20.6" r=".8" fill="#3a2a18" stroke="none"/>',
    crown: '<path d="M8.5 27.5l-1.3-12 6.3 4.3L18 11l4.5 8.8 6.3-4.3-1.3 12z"/><rect x="8" y="27.8" width="20" height="3" rx="1.2"/><circle cx="7.2" cy="14.8" r="1.5"/><circle cx="18" cy="10.2" r="1.7"/><circle cx="28.8" cy="14.8" r="1.5"/>',
    ark: '<path d="M6 22.5h24l-3.6 7.5H9.6z"/><path d="M11.5 15.5h13V22h-13z"/><path d="M9.5 15.8L18 9.5l8.5 6.3z"/><path d="M5 31.5c2.6 1.6 4.6-.8 7.2 0s4.6 1.6 7.2 0 4.6-.8 7.2 0 4 0 4.4 0" fill="none" stroke="#2f7f8a" stroke-width="1.6"/>',
    harp: '<path d="M10 31V12.5C10 9.4 14 8 18 9.2c5 1.4 8.6 6.2 8.6 11.3V31" fill="none" stroke-width="3" stroke-linecap="round"/><path d="M9 31.2h19" fill="none" stroke-width="3" stroke-linecap="round"/><path d="M14 12.6V29M18.3 14.6V29M22.6 18.6V29" fill="none" stroke-width="1"/>',
    staff: '<path d="M20.5 31V15.5c0-4.2-2-6.8-5.4-6.8s-5.2 2.6-4.6 5.8" fill="none" stroke-width="3.2" stroke-linecap="round"/>',
    fish: '<path d="M6.5 21.5c3.8-6 11-7.8 15.8-3.6l4.7-3.6v14.4l-4.7-3.6c-4.8 4.2-12 2.4-15.8-3.6z"/><circle cx="12" cy="20.3" r="1.1" fill="#3a2a18" stroke="none"/><path d="M16 18.2c1.6 2 1.6 4.6 0 6.6" fill="none" stroke-width="1"/>',
    olive: '<path d="M8 31C12.5 24 17.5 17.5 27.5 11" fill="none" stroke-width="2.2" stroke-linecap="round"/><g><ellipse cx="12.5" cy="22.5" rx="3.6" ry="1.8" transform="rotate(-55 12.5 22.5)"/><ellipse cx="16.3" cy="25" rx="3.6" ry="1.8" transform="rotate(30 16.3 25)"/><ellipse cx="17.3" cy="17.5" rx="3.6" ry="1.8" transform="rotate(-55 17.3 17.5)"/><ellipse cx="21" cy="20" rx="3.6" ry="1.8" transform="rotate(30 21 20)"/><ellipse cx="23" cy="13" rx="3.6" ry="1.8" transform="rotate(-40 23 13)"/></g>',
    scroll: '<rect x="11" y="11" width="14" height="19" rx="1.2"/><rect x="8.5" y="9" width="19" height="3.6" rx="1.8"/><rect x="8.5" y="28.4" width="19" height="3.6" rx="1.8"/><path d="M14 17h8M14 20.5h8M14 24h5" fill="none" stroke="#6b4a1a" stroke-width="1.1"/>',
    lamp: '<path d="M21 8.5c1.6 2.6 2.6 3.8 2 6" fill="none" stroke="#ffb62e" stroke-width="2" stroke-linecap="round"/><path d="M6.5 23.5c0-3.6 4.8-5.4 10.8-5.4s8.4 1.2 10.7 3c-1.8 3.6-6 5.4-11.4 5.4S6.5 25.9 6.5 23.5z"/><path d="M25.5 19.5l4.5-1.8" fill="none" stroke-width="2.2" stroke-linecap="round"/><path d="M10 29.5h13" fill="none" stroke-width="2.2" stroke-linecap="round"/>',
    lion: '<circle cx="18" cy="20.5" r="10.2" fill="#c8862a"/><circle cx="18" cy="20.5" r="10.2" fill="none" stroke="#7a4a10" stroke-width="1.2" stroke-dasharray="2.4 1.8"/><circle cx="18" cy="21.3" r="6"/><circle cx="15.8" cy="20.3" r="1" fill="#3a2a18" stroke="none"/><circle cx="20.2" cy="20.3" r="1" fill="#3a2a18" stroke="none"/><path d="M18 22.4l-1.2 1.2h2.4z" fill="#3a2a18" stroke="none"/><path d="M16.4 24.8c1 .9 2.2.9 3.2 0" fill="none" stroke="#3a2a18" stroke-width=".8"/>',
  };

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const f = (c) => Math.max(0, Math.min(255, Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt)));
    return '#' + [f(r), f(g), f(b)].map((c) => c.toString(16).padStart(2, '0')).join('');
  }

  function pieceSvg(id, color) {
    const u = 'pc' + (++pieceUid);
    const c = /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#8a6a3e';
    const fig = FIGURINE[id] || FIGURINE.dove;
    return `<svg class="piece-svg" viewBox="3 7.6 30 38.4" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <defs>
        <linearGradient id="${u}m" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fffbe8"/><stop offset=".28" stop-color="#f3dc9c"/><stop offset=".55" stop-color="#c9a04e"/><stop offset=".8" stop-color="#f0d58a"/><stop offset="1" stop-color="#8a6520"/></linearGradient>
        <linearGradient id="${u}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(c, 0.35)}"/><stop offset=".5" stop-color="${c}"/><stop offset="1" stop-color="${shade(c, -0.45)}"/></linearGradient>
        <radialGradient id="${u}t" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="${shade(c, 0.55)}"/><stop offset=".6" stop-color="${c}"/><stop offset="1" stop-color="${shade(c, -0.3)}"/></radialGradient>
      </defs>
      <ellipse cx="18" cy="43.2" rx="14" ry="2.6" fill="rgba(30,15,0,.38)"/>
      <path d="M4.5 36.2v4.2c0 2.3 6 4.1 13.5 4.1s13.5-1.8 13.5-4.1v-4.2z" fill="url(#${u}b)" stroke="${shade(c, -0.55)}" stroke-width=".8"/>
      <ellipse cx="18" cy="36.2" rx="13.5" ry="4.1" fill="url(#${u}t)" stroke="#f6e7bd" stroke-width="1.1"/>
      <ellipse cx="18" cy="36" rx="9.6" ry="2.6" fill="none" stroke="rgba(255,248,220,.55)" stroke-width=".7"/>
      <path d="M8 39.2c2.6 1.4 6.2 2.1 10 2.1" fill="none" stroke="rgba(255,255,255,.35)" stroke-width=".9" stroke-linecap="round"/>
      <g fill="url(#${u}m)" stroke="#6e4e14" stroke-width="1.1" stroke-linejoin="round" stroke-linecap="round" style="filter:drop-shadow(0 1px 1px rgba(40,20,0,.45))">${fig}</g>
      <ellipse cx="13.5" cy="15" rx="2.2" ry="1.1" fill="#fff" opacity=".55" transform="rotate(-30 13.5 15)"/>
    </svg>`;
  }

  function pieceHtml(tokenId, cls = '') {
    const t = tokenInfo(tokenId);
    return `<span class="piece ${cls}" title="${esc(t.name)}">${pieceSvg(t.id, t.color)}</span>`;
  }

  function tokenSvg(id) {
    return TOKEN_SVG[id] || TOKEN_SVG.dove;
  }

  function centerArtSvg() {
    let left = '';
    let right = '';
    for (let k = 0; k < 5; k++) {
      const y = 440 - k * 40;
      left += '<ellipse cx="' + (34 + k * 4) + '" cy="' + (y - 8) + '" rx="14" ry="6" transform="rotate(-40 ' + (34 + k * 4) + ' ' + (y - 8) + ')"/><ellipse cx="' + (76 - k * 2) + '" cy="' + (y - 20) + '" rx="14" ry="6" transform="rotate(35 ' + (76 - k * 2) + ' ' + (y - 20) + ')"/>';
      right += '<ellipse cx="' + (466 - k * 4) + '" cy="' + (y - 8) + '" rx="14" ry="6" transform="rotate(40 ' + (466 - k * 4) + ' ' + (y - 8) + ')"/><ellipse cx="' + (424 + k * 2) + '" cy="' + (y - 20) + '" rx="14" ry="6" transform="rotate(-35 ' + (424 + k * 2) + ' ' + (y - 20) + ')"/>';
    }
    return '<svg class="center-art" viewBox="0 0 500 500" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs><linearGradient id="bo-arch" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#efe0c2"/><stop offset="1" stop-color="#d9c39a"/></linearGradient></defs>' +
      '<g opacity=".55">' +
      '<path d="M120 470 L120 250 Q120 120 250 120 Q380 120 380 250 L380 470" fill="none" stroke="#9a7b48" stroke-width="10"/>' +
      '<path d="M140 470 L140 252 Q140 140 250 140 Q360 140 360 252 L360 470" fill="url(#bo-arch)" stroke="#b3925c" stroke-width="2"/>' +
      '<path d="M160 470 L160 256 Q160 160 250 160 Q340 160 340 256 L340 470" fill="none" stroke="#b3925c" stroke-width="2" stroke-dasharray="10 6"/>' +
      '<g stroke="#b3925c" stroke-width="1.4" opacity=".7"><path d="M140 300 H170 M140 340 H170 M140 380 H170 M140 420 H170 M330 300 H360 M330 340 H360 M330 380 H360 M330 420 H360"/><path d="M190 150 L196 172 M230 140 L232 162 M270 140 L268 162 M310 150 L304 172"/></g>' +
      '</g>' +
      '<g stroke="#6f7f3a" stroke-width="2.5" fill="#8a9a48" opacity=".7">' +
      '<path d="M30 470 C60 400, 70 330, 60 260" fill="none"/><g>' + left + '</g>' +
      '<path d="M470 470 C440 400, 430 330, 440 260" fill="none"/><g>' + right + '</g>' +
      '</g>' +
      '<g transform="translate(250 470)" opacity=".5"><path d="M0 0 C-6 -60, 4 -110, 0 -160" stroke="#8a5a2c" stroke-width="8" fill="none"/><g fill="#6f8a3a"><path d="M0 -160 C-40 -180, -70 -170, -90 -150 C-60 -166, -30 -160, 0 -150Z"/><path d="M0 -160 C40 -180, 70 -170, 90 -150 C60 -166, 30 -160, 0 -150Z"/><path d="M0 -160 C-30 -200, -50 -206, -70 -196 C-44 -196, -20 -180, 0 -156Z"/><path d="M0 -160 C30 -200, 50 -206, 70 -196 C44 -196, 20 -180, 0 -156Z"/><path d="M0 -160 C-8 -200, -4 -214, 0 -222 C4 -214, 8 -200, 0 -160Z"/></g></g>' +
      '</svg>';
  }

  function playSound(name) {
    if (soundMuted) return;
    const list = SOUND_FILES[name];
    if (!list || !list.length) return;
    const src = list[Math.floor(Math.random() * list.length)];
    try {
      const a = new Audio(src);
      a.volume = Math.max(0, Math.min(1, sfxVolume));
      a.play().catch(() => {});
    } catch (_) {}
  }


  // ---- Background music: solo old Irish harp (looping, gentle level) ----
  const MUSIC_VOLUME_DEFAULT = 0.28;
  let MUSIC_VOLUME = musicVolume;
  let bgm = null;
  let bgmFade = null;
  let bgmUnlocked = false;

  function getBgm() {
    if (!bgm) {
      bgm = new Audio('/sounds/bgm-harp.mp3');
      bgm.loop = true;
      bgm.preload = 'auto';
      bgm.setAttribute('playsinline', '');
      bgm.setAttribute('webkit-playsinline', '');
      bgm.volume = 0;
    }
    return bgm;
  }

  function fadeBgm(target, ms, done) {
    const a = getBgm();
    if (bgmFade) clearInterval(bgmFade);
    const from = a.volume;
    const t0 = performance.now();
    bgmFade = setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      a.volume = Math.max(0, Math.min(1, from + (target - from) * k));
      if (k >= 1) {
        clearInterval(bgmFade);
        bgmFade = null;
        if (done) done();
      }
    }, 50);
  }

  function startMusic() {
    if (musicMuted) return;
    const a = getBgm();
    a.play().then(() => fadeBgm(MUSIC_VOLUME, 1500)).catch(() => {});
  }

  function stopMusic() {
    if (!bgm) return;
    fadeBgm(0, 600, () => { if (musicMuted && bgm) bgm.pause(); });
  }

  // Browsers block autoplay until the user interacts, so start on the first gesture.
  function unlockMusic() {
    if (bgmUnlocked) return;
    bgmUnlocked = true;
    ['pointerdown', 'touchstart', 'touchend', 'pointerup', 'keydown', 'click'].forEach((ev) => document.removeEventListener(ev, unlockMusic, true));
    startMusic();
  }

  function setupMusic() {
    ['pointerdown', 'touchstart', 'touchend', 'pointerup', 'keydown', 'click'].forEach((ev) => document.addEventListener(ev, unlockMusic, true));
    document.addEventListener('visibilitychange', () => {
      if (!bgm || !bgmUnlocked || musicMuted) return;
      if (document.hidden) bgm.pause();
      else resumeMusic();
    });
    // Mobile browsers may pause/suspend audio when switching apps without firing a clean resume.
    window.addEventListener('pageshow', () => resumeMusic());
    window.addEventListener('focus', () => resumeMusic());
    // If the browser refuses to resume without a fresh gesture, the next tap/key brings the harp back.
    ['pointerdown', 'touchstart', 'touchend', 'pointerup', 'keydown', 'click'].forEach((ev) => document.addEventListener(ev, () => {
      if (bgm && bgmUnlocked && !musicMuted && (bgm.paused || bgm.ended) && !document.hidden) resumeMusic();
    }, true));
  }

  function resumeMusic() {
    if (!bgmUnlocked || musicMuted || document.hidden) return;
    const a = getBgm();
    if (a.paused || a.ended) {
      a.play().then(() => { if (!musicMuted && a.volume < MUSIC_VOLUME) fadeBgm(MUSIC_VOLUME, 800); }).catch(() => {});
    } else if (!bgmFade && a.volume < MUSIC_VOLUME) {
      fadeBgm(MUSIC_VOLUME, 800);
    }
  }

  function updateMusicBtn() {
    const btn = $('btn-music-toggle');
    if (!btn) return;
    btn.innerHTML = musicMuted ? SVG.musicOff : SVG.musicOn;
    btn.title = musicMuted ? 'Turn music on' : 'Turn music off';
    btn.setAttribute('aria-pressed', musicMuted ? 'false' : 'true');
    btn.classList.toggle('is-off', musicMuted);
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
    if (!META) return { id: 'dove', color: '#0057FF', name: 'Dove' };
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

  function rulesPillText(hr) {
    const labels = activeHouseRuleLabels(hr);
    const mode = hr && hr.gameMode === 'quick' ? '⚡ Quick-Deal' : 'Official Rules';
    return labels.length ? `${mode} + ${labels.length} House Rule${labels.length > 1 ? 's' : ''}` : mode;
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
    updateMusicBtn();
    setupMusic();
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
        <span class="t-emoji piece-slot">${pieceSvg(t.id, t.color)}</span>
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
    if (btn) btn.innerHTML = soundMuted ? SVG.soundOff : SVG.soundOn;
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
        if (homeMode === 'quick') socket.emit('updateHouseRules', { gameMode: 'quick' });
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

    // Home pace selector
    const syncHomeMode = () => {
      document.querySelectorAll('[data-mode]').forEach((b) => {
        const on = b.dataset.mode === homeMode;
        b.classList.toggle('selected', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    };
    document.querySelectorAll('[data-mode]').forEach((b) => {
      b.addEventListener('click', () => {
        homeMode = b.dataset.mode === 'quick' ? 'quick' : 'classic';
        localStorage.setItem('bibleopoly_mode', homeMode);
        playSound('tap');
        syncHomeMode();
      });
    });
    syncHomeMode();

    const rememberRoom = (res) => {
      myPlayerId = res.playerId;
      myRoomCode = res.roomCode;
      sessionStorage.setItem('bibleopoly_pid', myPlayerId);
      sessionStorage.setItem('bibleopoly_room', myRoomCode);
      chatMessages = res.chat || [];
      lastEventSeq = res.state && res.state.lastEvent ? res.state.lastEvent.seq : 0;
      onStateUpdate(res.state);
    };

    // 1-tap solo vs bots
    $('btn-solo').addEventListener('click', () => {
      const name = $('input-name').value.trim() || 'Player';
      $('btn-solo').disabled = true;
      socket.emit('quickSolo', { name, token: selectedToken, playerId: myPlayerId, bots: 3, gameMode: homeMode }, (res) => {
        $('btn-solo').disabled = false;
        if (!res || !res.ok) return toast((res && res.error) || 'Could not start solo game');
        rememberRoom(res);
      });
    });

    // Lobby pace controls
    document.querySelectorAll('[data-lmode]').forEach((b) => {
      b.addEventListener('click', () => {
        if (!state || state.hostId !== myPlayerId) return toast('Only the host can change the game pace.');
        emitAction('updateHouseRules', { gameMode: b.dataset.lmode });
      });
    });
    $('rule-turnTimer').addEventListener('change', (e) => emitAction('updateHouseRules', { turnTimer: Number(e.target.value) }));
    $('rule-quickDealCount').addEventListener('change', (e) => emitAction('updateHouseRules', { quickDealCount: Number(e.target.value) }));
    $('rule-briskBots').addEventListener('change', (e) => emitAction('updateHouseRules', { briskBots: e.target.checked }));

    // Game menu drawer
    const menu = $('game-menu');
    $('btn-game-menu').addEventListener('click', (e) => {
      e.stopPropagation();
      const open = menu.classList.toggle('hidden') === false;
      $('btn-game-menu').setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.addEventListener('click', (e) => {
      if (!menu.classList.contains('hidden') && !menu.contains(e.target)) {
        menu.classList.add('hidden');
        $('btn-game-menu').setAttribute('aria-expanded', 'false');
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        menu.classList.add('hidden');
        $('modal-rules').classList.add('hidden');
      }
    });
    $('btn-menu-leave').addEventListener('click', () => {
      if (state && state.phase !== 'game_over' && !window.confirm('Leave this game?')) return;
      sessionStorage.removeItem('bibleopoly_room');
      window.location.href = window.location.origin + '/';
    });

    // Volume sliders
    const sfxSlider = $('sfx-volume');
    const musicSlider = $('music-volume');
    sfxSlider.value = String(Math.round(sfxVolume * 100));
    musicSlider.value = String(Math.round(musicVolume * 100));
    sfxSlider.addEventListener('input', (e) => {
      sfxVolume = Number(e.target.value) / 100;
      localStorage.setItem('bibleopoly_sfx_vol', String(sfxVolume));
      if (soundMuted && sfxVolume > 0) {
        soundMuted = false;
        localStorage.setItem('bibleopoly_muted', '0');
        updateSoundBtn();
      }
    });
    sfxSlider.addEventListener('change', () => playSound('buy'));
    musicSlider.addEventListener('input', (e) => {
      musicVolume = Number(e.target.value) / 100;
      MUSIC_VOLUME = musicVolume;
      localStorage.setItem('bibleopoly_music_vol', String(musicVolume));
      if (bgm && !bgmFade) bgm.volume = musicMuted ? 0 : MUSIC_VOLUME;
    });

    $('btn-save-card').addEventListener('click', saveWinnerCard);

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

    const copyInvite = async () => {
      if (!myRoomCode) return;
      const url = `${window.location.origin}/?room=${myRoomCode}`;
      const shareData = { title: 'Bible-opoly · Roch Games', text: `Join my Bible-opoly table! Room ${myRoomCode}`, url };
      if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
        try {
          await navigator.share(shareData);
          return;
        } catch (_) {}
      }
      try {
        await navigator.clipboard.writeText(url);
        toast(`Invite link copied: ${url}`);
      } catch (_) {
        window.prompt('Copy this invite link:', url);
      }
    };
    $('btn-share-invite').addEventListener('click', copyInvite);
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

    // Music toggle
    $('btn-music-toggle').addEventListener('click', () => {
      musicMuted = !musicMuted;
      localStorage.setItem('bibleopoly_music_muted', musicMuted ? '1' : '0');
      updateMusicBtn();
      bgmUnlocked = true;
      if (musicMuted) stopMusic();
      else startMusic();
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
    trackMovement(nextState);
    state = nextState;
    if (state.phase !== 'lobby') setTimeout(() => checkBuildLogs(state), 0);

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
      startQueuedMoves();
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
            <span class="token-avatar piece-slot">${pieceSvg(t.id, t.color)}</span>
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
        <span class="t-emoji piece-slot">${pieceSvg(t.id, t.color)}</span>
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
    statusEl.textContent = rulesPillText(hr);
    statusEl.className = `badge ${labels.length === 0 ? 'badge-official' : ''}`;
    $('lobby-house-count').textContent = labels.length ? `(${labels.length} on)` : '(none)';

    const quick = hr.gameMode === 'quick';
    document.querySelectorAll('[data-lmode]').forEach((b) => {
      const on = (b.dataset.lmode === 'quick') === quick;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.disabled = !isHost;
    });
    $('pace-desc').textContent = quick
      ? `Quick-Deal (official short game): ${hr.quickDealCount === 3 ? 3 : 2} Title Deeds are dealt to each player, who pays the Bank their printed prices. All other rules stay official.`
      : 'Classic: every property starts unowned, exactly like official Monopoly.';
    $('opt-quickDealCount').style.display = quick ? '' : 'none';
    $('rule-quickDealCount').value = String(hr.quickDealCount === 3 ? 3 : 2);
    $('rule-quickDealCount').disabled = !isHost;
    $('rule-turnTimer').value = String(hr.turnTimer || 0);
    $('rule-turnTimer').disabled = !isHost;
    $('rule-briskBots').checked = !!hr.briskBots || quick;
    $('rule-briskBots').disabled = !isHost || quick;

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


  // ---- Turn banner, top bar status, celebrations, awards ----
  function myTurnPrompt() {
    const me = getMe();
    if (!me || state.phase === 'game_over') return 'Game Over';
    if (state.phase === 'debt' && state.debt) {
      return state.debt.playerId === me.id ? `Raise $${state.debt.amount.toLocaleString()} — sell, mortgage, or trade` : 'Your Turn';
    }
    if (state.currentPlayerId !== me.id) return 'Your Turn';
    if (state.phase === 'await_roll') {
      if (me.inJail) return "Lion's Den — Roll for Doubles, pay $50, or use a card";
      return state.canRollAgain ? 'Doubles! Your turn — Roll Again' : 'Your turn — Roll Dice!';
    }
    if (state.phase === 'await_buy' && state.pendingBuySpace !== null) {
      const sp = META.board[state.pendingBuySpace];
      return `Buy ${sp.shortName || sp.name} for $${sp.price}, or decline${state.houseRules.noAuctions ? '' : ' → auction'}`;
    }
    if (state.phase === 'await_end_turn') return 'Build or trade, then End Turn →';
    return 'Your Turn';
  }

  function myTurnShort() {
    const me = getMe();
    if (!me) return 'Spectating';
    if (state.phase === 'debt' && state.debt && state.debt.playerId === me.id) return 'Settle debt';
    if (state.currentPlayerId !== me.id) return 'Your move?';
    if (state.phase === 'await_roll') return state.canRollAgain ? 'Roll again!' : 'Your turn: Roll!';
    if (state.phase === 'await_buy') return 'Buy or decline?';
    if (state.phase === 'await_end_turn') return 'End turn →';
    return 'Your turn';
  }

  function renderTopbarStatus() {
    const me = getMe();
    const current = getPlayer(state.currentPlayerId);
    const turnEl = $('topbar-turn');
    if (state.phase === 'game_over') {
      const w = getPlayer(state.winnerId);
      turnEl.textContent = w ? `${w.name} wins!` : 'Game Over';
      turnEl.classList.remove('mine');
    } else if (state.phase === 'auction') {
      turnEl.textContent = 'Live Auction';
      turnEl.classList.remove('mine');
    } else if (state.phase === 'debt' && state.debt) {
      const d = getPlayer(state.debt.playerId);
      const mine = me && d && d.id === me.id;
      turnEl.textContent = mine ? 'Settle your debt' : `${d ? d.name : 'Player'} is raising funds`;
      turnEl.classList.toggle('mine', !!mine);
    } else if (current) {
      const mine = me && current.id === me.id;
      const narrow = window.innerWidth <= 600;
      turnEl.textContent = mine ? (narrow ? myTurnShort() : myTurnPrompt()) : `${current.name}'s turn`;
      turnEl.classList.toggle('mine', !!mine);
    }
    if (me) {
      $('topbar-cash').textContent = `$${me.cash.toLocaleString()}`;
      $('topbar-net').textContent = `Net $${(me.netWorth ?? me.cash).toLocaleString()}`;
      $('topbar-worth').style.display = me.bankrupt ? 'none' : '';
    } else {
      $('topbar-worth').style.display = 'none';
    }
    updateTimerPill();
  }

  function updateTimerPill() {
    const pill = $('turn-timer-pill');
    if (timerTick) {
      clearInterval(timerTick);
      timerTick = null;
    }
    const clock = state && state.turnClock;
    if (!clock || state.phase === 'game_over') {
      pill.classList.add('hidden');
      return;
    }
    const draw = () => {
      const left = Math.max(0, Math.ceil((clock.endsAt - Date.now()) / 1000));
      $('turn-timer-val').textContent = String(left);
      pill.classList.remove('hidden');
      pill.classList.toggle('urgent', left <= 10);
    };
    draw();
    timerTick = setInterval(draw, 500);
  }

  function showEventBanner(html, kind) {
    const el = $('event-banner');
    el.innerHTML = html;
    el.className = `event-banner show kind-${kind}`;
    clearTimeout(eventBannerTimer);
    eventBannerTimer = setTimeout(() => {
      el.classList.remove('show');
      el.classList.add('hidden');
    }, kind === 'monopoly' ? 3600 : 2600);
  }

  function handleGameEvents() {
    const ev = state.lastEvent;
    if (!ev || ev.seq <= lastEventSeq) return;
    lastEventSeq = ev.seq;
    if (state.phase === 'lobby') return;
    if (ev.kind === 'monopoly') {
      showEventBanner(`<span class="eb-ico">👑</span><span><strong>MONOPOLY!</strong> ${esc(ev.playerName)} completed the ${esc(ev.groupName)} color set</span>`, 'monopoly');
    } else if (ev.kind === 'rent') {
      const big = ev.amount >= 200;
      showEventBanner(`<span class="eb-ico">${big ? '💸' : '🪙'}</span><span><strong>${esc(ev.playerName)}</strong> collected <strong>$${ev.amount.toLocaleString()}</strong> rent from ${esc(ev.payerName)}</span>`, big ? 'rent-big' : 'rent');
    } else if (ev.kind === 'buy') {
      showEventBanner(`<span class="eb-ico">📜</span><span><strong>${esc(ev.playerName)}</strong> ${ev.auction ? 'won' : 'bought'} <strong>${esc(ev.spaceName)}</strong> for $${ev.amount.toLocaleString()}</span>`, 'buy');
    } else if (ev.kind === 'deal') {
      const me = getMe();
      const dealt = me && state.dealtProperties ? state.dealtProperties[me.id] || [] : [];
      const names = dealt.map((i) => META.board[i].name).join(' & ');
      showEventBanner(`<span class="eb-ico">⚡</span><span><strong>Quick-Deal!</strong> ${names ? `You were dealt ${esc(names)}. ` : ''}Rent starts now!</span>`, 'deal');
    }
  }

  function renderVictoryExtras() {
    const awards = state.awards || [];
    $('victory-awards').innerHTML = awards.length
      ? `<h3 class="awards-title">Game Superlatives</h3>` +
        awards
          .map(
            (a) => `<div class="award-row"><span class="award-ico">${AWARD_ICONS[a.id] || '🏅'}</span><div><strong>${esc(a.title)}</strong><div class="award-who">${esc(a.playerName)}</div><div class="award-detail">${esc(a.detail)}</div></div></div>`
          )
          .join('')
      : '';
    const ranked = state.players.slice().sort((a, b) => (b.netWorth || 0) - (a.netWorth || 0));
    $('victory-standings').innerHTML =
      `<h3 class="awards-title">Final Standings</h3>` +
      ranked
        .map((p, i) => `<div class="standing-row ${p.id === state.winnerId ? 'winner' : ''}"><span>${i + 1}. ${esc(p.name)}${p.bankrupt ? ' (bankrupt)' : ''}</span><span>$${(p.netWorth || 0).toLocaleString()}</span></div>`)
        .join('');
  }

  function saveWinnerCard() {
    const winner = getPlayer(state.winnerId);
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 630;
    const x = c.getContext('2d');
    const bg = x.createLinearGradient(0, 0, 1200, 630);
    bg.addColorStop(0, '#5a3b1c');
    bg.addColorStop(1, '#2e1d0d');
    x.fillStyle = bg;
    x.fillRect(0, 0, 1200, 630);
    x.fillStyle = '#f3e6c8';
    x.fillRect(36, 36, 1128, 558);
    x.strokeStyle = '#c9a04a';
    x.lineWidth = 8;
    x.strokeRect(56, 56, 1088, 518);
    x.textAlign = 'center';
    x.fillStyle = '#8a3b1c';
    x.font = '800 64px Cinzel, Georgia, serif';
    x.fillText('BIBLE-OPOLY', 600, 140);
    x.fillStyle = '#3d6b70';
    x.font = '600 26px Georgia, serif';
    x.fillText('Genesis to Heaven · Official Monopoly Rules', 600, 180);
    x.fillStyle = '#4b3118';
    x.font = '800 58px Cinzel, Georgia, serif';
    x.fillText(`🏆 ${winner ? winner.name : 'Winner'} Wins!`, 600, 262);
    x.font = '500 26px Georgia, serif';
    x.fillStyle = '#5a4526';
    const mode = state.houseRules.gameMode === 'quick' ? 'Quick-Deal' : 'Classic';
    x.fillText(`${mode} game · ${state.players.length} players · ${state.turnNumber} turns${winner ? ` · net worth $${(winner.netWorth || 0).toLocaleString()}` : ''}`, 600, 304);
    const awards = (state.awards || []).slice(0, 4);
    x.textAlign = 'left';
    awards.forEach((a, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const ax = 120 + col * 500;
      const ay = 350 + row * 92;
      x.fillStyle = '#fff8e6';
      x.fillRect(ax, ay, 470, 78);
      x.strokeStyle = '#d8bd7a';
      x.lineWidth = 2;
      x.strokeRect(ax, ay, 470, 78);
      x.font = '34px serif';
      x.fillText(AWARD_ICONS[a.id] || '🏅', ax + 16, ay + 50);
      x.fillStyle = '#8a3b1c';
      x.font = '700 24px Georgia, serif';
      x.fillText(a.title, ax + 70, ay + 33);
      x.fillStyle = '#4b3118';
      x.font = '600 22px Georgia, serif';
      x.fillText(a.playerName.slice(0, 28), ax + 70, ay + 62);
    });
    x.textAlign = 'center';
    x.fillStyle = '#7a5512';
    x.font = '700 26px Georgia, serif';
    x.fillText('Bible-opoly · rochgames.com', 600, 556);
    c.toBlob((blob) => {
      if (!blob) return toast('Could not create the winner card.');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'bible-opoly-winner.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Winner Scorecard saved!');
    }, 'image/png');
  }

  // ---- Game Rendering ----
  function renderGame() {
    $('game-room-code').textContent = state.roomCode;
    $('bank-houses').textContent = state.bankHouses;
    $('bank-hotels').textContent = state.bankHotels;

    const hrLabels = activeHouseRuleLabels(state.houseRules);
    const rPill = $('btn-active-rules-pill');
    rPill.textContent = rulesPillText(state.houseRules);
    rPill.classList.toggle('house-active', hrLabels.length > 0);
    renderTopbarStatus();
    handleGameEvents();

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
        ? `${esc(tokenInfo(winner.token).name)} · Finished with $${winner.cash.toLocaleString()} after ${state.turnNumber} turns.`
        : '';
      $('btn-rematch').style.display = '';
      $('rematch-hint').textContent = 'Quick Rematch restarts with the same players and settings.';
      renderVictoryExtras();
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
    if (space.type === 'chest') return SVG.basket;
    if (space.type === 'chance') return SVG.scroll;
    if (space.type === 'tax') return space.index === 4 ? SVG.wheat : SVG.coins;
    if (space.type === 'railroad') {
      if (space.index === 5) return SVG.ark;
      if (space.index === 15) return SVG.chariot;
      if (space.index === 25) return SVG.road;
      return SVG.ladder;
    }
    if (space.type === 'utility') return space.index === 12 ? SVG.flame : SVG.well;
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
        html += `<button class="btn btn-primary btn-sm" data-act="rollDice">Roll for Doubles (${me.jailTurns + 1}/3)</button>`;
        if (me.cash >= 50) {
          html += `<button class="btn btn-gold btn-sm" data-act="payJailFine">Pay $50 Fine</button>`;
        }
        if (me.jailCardsCount > 0) {
          html += `<button class="btn btn-emerald btn-sm" data-act="useJailCard">Use Free Card</button>`;
        }
      } else {
        html += `<button class="btn btn-primary btn-sm" data-act="rollDice">${state.canRollAgain ? 'Roll Again (Doubles!)' : 'Roll Dice'}</button>`;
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
      return `<button class="btn btn-primary btn-sm" data-act="endTurn">End Turn →</button>`;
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

  // ---- Tile-by-tile piece movement ----
  const STEP_MS = 155;
  let displayPos = {};      // playerId -> space index currently shown on the board
  const movingIds = new Set();
  const moveQueues = {};    // playerId -> queued target positions
  const flyers = {};        // playerId -> overlay element
  let moveRoomKey = null;
  let lastBuildLogId = 0;
  let buildToastTimer = null;

  function planMove(player, from, to) {
    if (from === to) return { type: 'none', path: [] };
    if (player.inJail && to === 10) return { type: 'jail', path: [to] };
    const fwd = (to - from + 40) % 40;
    const back = (from - to + 40) % 40;
    const path = [];
    if (back < fwd && back <= 3) {
      for (let i = 1; i <= back; i++) path.push((from - i + 40) % 40);
      return { type: 'back', path };
    }
    for (let i = 1; i <= fwd; i++) path.push((from + i) % 40);
    return { type: 'fwd', path };
  }

  function trackMovement(next) {
    const key = next.roomCode + ':' + (next.turnNumber === undefined ? '' : '');
    if (next.phase === 'lobby' || moveRoomKey !== next.roomCode || !Object.keys(displayPos).length) {
      moveRoomKey = next.roomCode;
      displayPos = {};
      movingIds.clear();
      for (const k of Object.keys(moveQueues)) delete moveQueues[k];
      for (const p of next.players) displayPos[p.id] = p.position;
      const last = next.log[next.log.length - 1];
      lastBuildLogId = last ? last.id : 0;
      return;
    }
    for (const p of next.players) {
      if (displayPos[p.id] === undefined || p.bankrupt) {
        displayPos[p.id] = p.position;
        continue;
      }
      const q = moveQueues[p.id] || (moveQueues[p.id] = []);
      const lastTarget = q.length ? q[q.length - 1].to : displayPos[p.id];
      if (p.position !== lastTarget) q.push({ to: p.position, jail: p.inJail });
    }
  }

  function tileAnchor(index) {
    const board = $('board');
    const tile = board && board.querySelector(`[data-space="${index}"]`);
    if (!tile) return null;
    const br = board.getBoundingClientRect();
    const toks = tile.querySelector('.space-tokens');
    const r = (toks || tile).getBoundingClientRect();
    return {
      x: r.left - br.left - board.clientLeft + r.width / 2,
      y: r.top - br.top - board.clientTop + r.height / 2,
      size: toks ? null : Math.min(tile.clientWidth, tile.clientHeight),
    };
  }

  function placeFlyer(el, pt) {
    el.style.left = pt.x + 'px';
    el.style.top = pt.y + 'px';
  }

  function makeFlyer(player, from) {
    const board = $('board');
    const t = tokenInfo(player.token);
    const el = document.createElement('div');
    el.className = 'piece-flyer';
    el.innerHTML = `<span class="board-token piece-token active-turn" style="--pc:${t.color}">${pieceSvg(t.id, t.color)}</span>`;
    const ref = board.querySelector('.board-token.piece-token');
    const w = ref ? ref.getBoundingClientRect().width : 20;
    el.style.width = w * 1.25 + 'px';
    el.style.height = w * 1.6 + 'px';
    board.appendChild(el);
    const pt = tileAnchor(from);
    if (pt) placeFlyer(el, pt);
    flyers[player.id] = el;
    return el;
  }

  function hopTo(el, fromIdx, toIdx, dur, arc) {
    return new Promise((resolve) => {
      const a = tileAnchor(fromIdx);
      const b = tileAnchor(toIdx);
      if (!a || !b || !el.isConnected) return resolve();
      const lift = Math.max(8, (el.offsetHeight || 24) * (arc || 0.55));
      const frames = [];
      const N = 8;
      for (let i = 0; i <= N; i++) {
        const k = i / N;
        const x = a.x + (b.x - a.x) * k;
        const y = a.y + (b.y - a.y) * k - Math.sin(Math.PI * k) * lift;
        const sc = 1 + Math.sin(Math.PI * k) * 0.18;
        frames.push({ transform: `translate(-50%, -88%) translate(${x - a.x}px, ${y - a.y}px) scale(${sc})` });
      }
      placeFlyer(el, a);
      const anim = el.animate(frames, { duration: dur, easing: 'linear' });
      anim.onfinish = () => {
        placeFlyer(el, b);
        el.style.transform = 'translate(-50%, -88%)';
        resolve();
      };
      anim.oncancel = () => resolve();
    });
  }

  function slideTo(el, fromIdx, toIdx, dur) {
    return new Promise((resolve) => {
      const a = tileAnchor(fromIdx);
      const b = tileAnchor(toIdx);
      if (!a || !b) return resolve();
      const lift = Math.max(18, (el.offsetHeight || 24) * 1.2);
      placeFlyer(el, a);
      const anim = el.animate(
        [
          { transform: 'translate(-50%, -88%)', offset: 0 },
          { transform: `translate(-50%, -88%) translate(${(b.x - a.x) * 0.5}px, ${(b.y - a.y) * 0.5 - lift}px) scale(1.3) rotate(-8deg)`, offset: 0.5 },
          { transform: `translate(-50%, -88%) translate(${b.x - a.x}px, ${b.y - a.y}px)`, offset: 1 },
        ],
        { duration: dur, easing: 'ease-in-out' }
      );
      anim.onfinish = () => {
        placeFlyer(el, b);
        el.style.transform = 'translate(-50%, -88%)';
        resolve();
      };
      anim.oncancel = () => resolve();
    });
  }

  async function runQueue(playerId) {
    if (movingIds.has(playerId)) return;
    const q = moveQueues[playerId];
    if (!q || !q.length) return;
    movingIds.add(playerId);
    renderBoard();
    try {
      while (q.length) {
        const step = q.shift();
        const player = getPlayer(playerId);
        const from = displayPos[playerId];
        if (!player || from === undefined) break;
        const plan = planMove({ inJail: step.jail }, from, step.to);
        if (plan.type === 'none') continue;
        const el = makeFlyer(player, from);
        if (plan.type === 'jail') {
          playHopSound();
          await slideTo(el, from, step.to, 650);
          displayPos[playerId] = step.to;
        } else {
          let cur = from;
          const brisk = state && state.briskBots;
          const dur = plan.path.length > 12 ? (brisk ? 80 : 110) : brisk ? 105 : STEP_MS;
          for (const nxt of plan.path) {
            playHopSound();
            await hopTo(el, cur, nxt, dur, plan.path.length > 12 ? 0.4 : 0.55);
            cur = nxt;
            displayPos[playerId] = nxt;
          }
        }
        el.remove();
        delete flyers[playerId];
        // show landing bounce on the real piece
        renderBoard();
        const landed = $('board').querySelector(`[data-piece-player="${CSS.escape(playerId)}"]`);
        if (landed) landed.classList.add('just-landed');
      }
    } finally {
      movingIds.delete(playerId);
      const f = flyers[playerId];
      if (f) f.remove();
      delete flyers[playerId];
      renderBoard();
    }
  }

  function startQueuedMoves() {
    for (const id of Object.keys(moveQueues)) {
      if (moveQueues[id].length && !movingIds.has(id)) runQueue(id);
    }
  }

  function playHopSound() {
    if (soundMuted) return;
    try {
      const a = new Audio('/sounds/hop.mp3');
      a.volume = Math.max(0, Math.min(1, sfxVolume * 0.7));
      a.play().catch(() => {});
    } catch (_) {}
  }

  // Re-anchor flying pieces if the board is resized mid-hop
  window.addEventListener('resize', () => {
    for (const id of Object.keys(flyers)) {
      const pt = tileAnchor(displayPos[id]);
      if (pt) placeFlyer(flyers[id], pt);
    }
  });

  function showBuildToast(text) {
    const board = $('board');
    if (!board) return;
    let el = board.querySelector('.build-toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'build-toast';
      board.appendChild(el);
    }
    el.innerHTML = `<span class="mini-ico">${/Temple/.test(text) ? SVG.temple : SVG.chapel}</span><span>${esc(text)}</span>`;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(buildToastTimer);
    buildToastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  function checkBuildLogs(next) {
    const fresh = next.log.filter((l) => l.id > lastBuildLogId && l.type === 'build');
    const last = next.log[next.log.length - 1];
    if (last) lastBuildLogId = Math.max(lastBuildLogId, last.id);
    if (fresh.length) showBuildToast(fresh[fresh.length - 1].text);
  }

  function ownerInitials(owner) {
    const n = String(owner.name || '?').replace(/\s*\(.*?\)\s*/g, ' ').trim();
    const parts = n.split(/\s+/).filter(Boolean);
    if (parts.length >= 2 && !/bot/i.test(parts[1])) return (parts[0][0] + parts[1][0]).toUpperCase();
    return n.slice(0, 2).replace(/^./, (c) => c.toUpperCase());
  }

  function renderBoard() {
    const boardEl = $('board');
    const current = getPlayer(state.currentPlayerId);

    // Group active players by position
    const byPos = {};
    for (const p of state.players) {
      if (p.bankrupt) continue;
      const at = displayPos[p.id] !== undefined ? displayPos[p.id] : p.position;
      if (!byPos[at]) byPos[at] = [];
      byPos[at].push(p);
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
              return `<span class="board-token piece-token ${p.id === state.currentPlayerId ? 'active-turn' : ''} ${movingIds.has(p.id) ? 'is-moving' : ''}" data-piece-player="${esc(p.id)}" style="--pc:${t.color}" title="${esc(p.name)}${p.inJail ? " (In Lion's Den)" : ''}">${pieceSvg(t.id, t.color)}</span>`;
            })
            .join('')}</div>`
        : '';

      if (pos.edge === 'corner') {
        const cornerMeta = {
          0: { icon: SVG.sunrise, title: 'GENESIS', sub: 'Collect $200' },
          10: { icon: SVG.lion, title: "LION'S DEN", sub: 'Just Visiting' },
          20: { icon: SVG.dove, title: 'SABBATH REST', sub: state.houseRules.freeParkingJackpot ? `Pot: ${state.freeParkingPot}` : 'Free Parking' },
          30: { icon: SVG.scales, title: 'GO TO DEN', sub: "Lion's Den" },
        }[space.index];

        html += `
          <div class="space corner corner-${space.index} ${isCurrentLanding ? 'highlight-space' : ''}" style="grid-row:${pos.row};grid-column:${pos.col}" data-space="${space.index}">
            <div class="corner-emoji">${cornerMeta.icon}</div>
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
          bld = '<span class="temple-pip" title="Temple (Hotel)">' + SVG.temple + '</span>';
        } else if (prop && prop.houses > 0) {
          bld = '<span class="chapel-pips" title="' + prop.houses + ' Chapel' + (prop.houses > 1 ? 's' : '') + '">' +
            '<span class="chapel-pip">' + SVG.chapel + '</span>'.repeat(prop.houses) + '</span>';
        }
        bandHtml = `<div class="color-band" style="background:${space.color}">${bld}</div>`;
      }

      const icon = spaceIcon(space);
      const priceStr = space.price ? `$${space.price}` : space.amount ? `Pay $${space.amount}` : '';

      html += `
        <div class="space ${pos.edge} type-${space.type} ${prop && prop.mortgaged ? 'mortgaged' : ''} ${ownerTok ? 'owned' : ''} ${isCurrentLanding ? 'highlight-space' : ''}" style="grid-row:${pos.row};grid-column:${pos.col}${ownerTok ? `;--oc:${ownerTok.color}` : ''}" data-space="${space.index}">
          ${bandHtml}
          <div class="space-body">
            <div class="space-name${space.shortName.length >= 9 && !space.shortName.includes(' ') ? ' tight' : ''}">${esc(space.shortName)}</div>
            ${icon ? `<div class="space-icon">${icon}</div>` : ''}
            ${priceStr ? `<div class="space-price">${priceStr}</div>` : ''}
          </div>
          ${ownerTok ? `<span class="owner-banner" style="--oc:${ownerTok.color}" title="Owned by ${esc(owner.name)}"><span class="owner-banner-ico">${tokenSvg(owner.token)}</span><span class="owner-banner-name">${esc(ownerInitials(owner))}</span></span>` : ''}
          ${prop && prop.mortgaged ? '<span class="mort-stamp" aria-label="Mortgaged"><span>MORTGAGED</span></span>' : ''}
          ${tokensHtml}
        </div>`;
    }

    // Center of board
    const d1 = state.lastDice ? state.lastDice[0] : 6;
    const d2 = state.lastDice ? state.lastDice[1] : 1;
    const latestLog = state.log.length ? state.log[state.log.length - 1].text : 'Roll the dice to begin!';
    const turnText = current
      ? current.id === myPlayerId
        ? `<span class="turn-tok piece-slot">${pieceSvg(current.token, tokenInfo(current.token).color)}</span> <span class="turn-status-text">${esc(myTurnPrompt())}</span>`
        : `<span class="turn-tok piece-slot">${pieceSvg(current.token, tokenInfo(current.token).color)}</span> <span class="turn-status-text">${esc(current.name)}'s Turn</span>`
      : '';

    const cardBanner = state.lastCard
      ? `<div class="center-card-toast"><strong>${state.lastCard.deck === 'chance' ? '<span class="mini-ico">' + SVG.scroll + '</span> Prophecy' : '<span class="mini-ico">' + SVG.basket + '</span> Manna Chest'}: ${esc(state.lastCard.title)}</strong> — ${esc(state.lastCard.text)}</div>`
      : '';

    html += `
      <div class="board-center">
        ${centerArtSvg()}
        <div class="center-top-row">
          <div class="deck-pad manna">
            <div class="deck-icon">${SVG.basket}</div>
            <div class="deck-label">MANNA CHEST</div>
          </div>
          <div class="center-crest">
            <h1>BIBLE-OPOLY</h1>
            <div class="crest-sub">Genesis to Heaven</div>
            ${state.houseRules.freeParkingJackpot ? `<div class="pot-banner"><span class="mini-ico">${SVG.dove}</span> Sabbath Pot: $${state.freeParkingPot}</div>` : ''}
          </div>
          <div class="deck-pad prophecy">
            <div class="deck-icon">${SVG.scroll}</div>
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
            <span class="token-avatar piece-slot">${pieceSvg(t.id, t.color)}</span>
            <div class="player-meta">
              <div class="player-name">${esc(p.name)} ${p.id === myPlayerId ? '(You)' : ''}</div>
              <div class="player-loc"><span class="mini-ico pin">${SVG.pin}</span>${esc(loc)}</div>
              <div class="player-net">Net worth $${(p.netWorth ?? p.cash).toLocaleString()}</div>
              <div class="set-progress" title="Color sets: owned / total">${(p.colorSets || []).filter((cs) => cs.owned > 0).map((cs) => `<span class="set-pip ${cs.owned === cs.total ? 'complete' : ''}" style="--sc:${(META.board.find((b) => b.group === cs.group) || {}).color || '#888'}" title="${esc(cs.name)} ${cs.owned}/${cs.total}">${cs.owned}/${cs.total}</span>`).join('')}</div>
              <div class="player-tags">
                <span class="mini-tag">${propCount} prop${propCount === 1 ? '' : 's'}</span>
                ${p.jailCardsCount > 0 ? `<span class="mini-tag key">${SVG.key} ${p.jailCardsCount}</span>` : ''}
                ${p.inJail ? '<span class="mini-tag jail">In Den</span>' : ''}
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
            ${isMono ? '<span>MONOPOLY</span>' : ''}
          </div>
          ${items
            .map(({ space, prop }) => {
              const bldText =
                prop.houses === 5
                  ? '<span class="mini-ico">' + SVG.temple + '</span> Temple (Hotel)'
                  : prop.houses > 0
                  ? ('<span class="mini-ico">' + SVG.chapel + '</span>').repeat(prop.houses) + ` (${prop.houses})`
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
                      ? `<button class="btn btn-xs btn-emerald" data-build="${space.index}" title="Build ($${space.houseCost})">+<span class="mini-ico">${SVG.chapel}</span></button>`
                      : ''
                  }
                  ${
                    prop.houses > 0
                      ? `<button class="btn btn-xs btn-outline" data-sell="${space.index}" title="Sell (+$${Math.floor(space.houseCost / 2)})">−<span class="mini-ico">${SVG.chapel}</span></button>`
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
          <div><strong>${esc(from?.name)}</strong> → <strong>${esc(to?.name)}</strong></div>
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
        <span class="chat-author"><span class="chat-tok" style="background:${tokenInfo(m.token).color}">${tokenSvg(m.token)}</span>${esc(m.senderName)}:</span>
        <span>${esc(m.text)}</span>
      </div>`
      )
      .join('');
    $('lobby-chat-messages').innerHTML = html || '<p class="muted small">No messages yet.</p>';
    $('game-chat-messages').innerHTML = html || '<p class="muted small">No messages yet.</p>';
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
          ? '<span class="mini-ico">' + SVG.temple + '</span> Temple'
          : prop.houses > 0
          ? `${prop.houses} Chapel${prop.houses > 1 ? 's' : ''}`
          : prop.mortgaged
          ? 'Mortgaged'
          : 'Unimproved';
      ownerBar = `
        <div class="deed-owner-bar">
          <span>Owner: <strong>${owner ? `<span class="chat-tok" style="background:${tokenInfo(owner.token).color}">${tokenSvg(owner.token)}</span>${esc(owner.name)}` : 'Bank (Unowned)'}</strong></span>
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
        <div class="small">${leader ? `Leader: <strong><span class="chat-tok" style="background:${tokenInfo(leader.token).color}">${tokenSvg(leader.token)}</span>${esc(leader.name)}</strong>` : 'No bids yet — starting at $1'}</div>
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
      box.innerHTML = '<strong>Default Mode:</strong> Exact Official US Monopoly Rules. Choose Classic or ⚡ Quick-Deal on the home screen or in the lobby.';
      return;
    }
    const labels = activeHouseRuleLabels(state.houseRules);
    const hr = state.houseRules;
    const pace = hr.gameMode === 'quick'
      ? `<strong>⚡ Quick-Deal (official short game):</strong> ${hr.quickDealCount === 3 ? 3 : 2} Title Deeds dealt to each player, paid at printed price.`
      : '<strong>Classic setup:</strong> every property starts unowned.';
    const timer = hr.turnTimer ? ` Turn timer: ${hr.turnTimer}s.` : '';
    const house = labels.length
      ? ` <strong>House Rules:</strong> ${labels.map((l) => `<span class="mini-tag">${esc(l)}</span>`).join(' ')}`
      : ' No house rules — pure official Monopoly rules.';
    box.innerHTML = pace + timer + house;
  }

  init();
})();
