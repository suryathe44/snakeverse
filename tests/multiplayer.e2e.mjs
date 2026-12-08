import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

const BASE_URL = process.env.SERVER_URL || 'http://localhost:3001';

function waitForEvent(socket, event, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timeout waiting for event "${event}"`));
    }, timeoutMs);
    const onEvent = (data) => {
      clearTimeout(timer);
      resolve(data);
    };
    socket.once(event, onEvent);
  });
}

async function runTests() {
  console.log('1. Testing REST API health, seasonal events, profile, and server-side validation...');
  const health = await fetch(`${BASE_URL}/api/health`).then((r) => r.json());
  assert.equal(health.ok, true);
  assert.ok(health.rooms >= 3, 'Expected seeded public rooms');
  assert.ok(health.season && health.season.name, 'Expected active seasonal event metadata');

  const chData = await fetch(`${BASE_URL}/api/challenges`).then((r) => r.json());
  assert.ok(chData.seasonal && chData.seasonal.length >= 2, 'Expected seasonal limited-time challenges');

  const p1Id = `e2e-p1-${Date.now()}`;
  const p2Id = `e2e-p2-${Date.now()}`;
  const profile1 = await fetch(`${BASE_URL}/api/profile/${p1Id}?username=AlphaViper`).then((r) => r.json());
  assert.equal(profile1.username, 'AlphaViper');
  assert.equal(profile1.elo, 1000);

  // Server-side competitive validation rejects forged ranked POST and impossible scores
  const forgedRanked = await fetch(`${BASE_URL}/api/profile/${p1Id}/match-result`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'ranked',
      mapId: 'neon-cyber',
      score: 1000,
      length: 50,
      durationSec: 60,
      won: true,
    }),
  });
  assert.equal(forgedRanked.status, 403, 'Ranked mode submissions via REST must be rejected');

  const impossibleScore = await fetch(`${BASE_URL}/api/profile/${p1Id}/match-result`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'classic',
      mapId: 'neon-cyber',
      score: 50000,
      length: 50,
      durationSec: 2,
      won: true,
    }),
  });
  assert.equal(impossibleScore.status, 400, 'Impossible score-per-second rate must be rejected');

  const matchPost = await fetch(`${BASE_URL}/api/profile/${p1Id}/match-result`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'AlphaViper',
      mode: 'classic',
      mapId: 'neon-cyber',
      score: 540,
      length: 34,
      kills: 0,
      foodEaten: 30,
      durationSec: 45,
      won: true,
    }),
  }).then((r) => r.json());
  assert.ok(matchPost.summary.xpEarned > 0);
  assert.ok(matchPost.profile.achievements.includes('classic_500'));

  const lb = await fetch(`${BASE_URL}/api/leaderboard?mode=classic`).then((r) => r.json());
  assert.ok(lb.rows.some((r) => r.playerId === p1Id && r.score === 540), 'Score should persist to leaderboard');

  console.log('2. Testing real-time Socket.IO public Arena sync, Replay saving & playback fetch...');
  const s1 = io(BASE_URL, { transports: ['websocket'] });
  const s2 = io(BASE_URL, { transports: ['websocket'] });
  await Promise.all([waitForEvent(s1, 'connect'), waitForEvent(s2, 'connect')]);

  s1.emit('player:identify', { playerId: p1Id, username: 'AlphaViper' });
  s2.emit('player:identify', { playerId: p2Id, username: 'BetaCobra' });

  const joinP1 = waitForEvent(s1, 'room:joined');
  s1.emit('matchmaking:join', { playerId: p1Id, username: 'AlphaViper', mode: 'arena', allowBots: false });
  const joined1 = await joinP1;

  const joinP2 = waitForEvent(s2, 'room:joined');
  s2.emit('matchmaking:join', { playerId: p2Id, username: 'BetaCobra', mode: 'arena', allowBots: false });
  const joined2 = await joinP2;
  assert.equal(joined1.roomId, joined2.roomId, 'Both real players should matchmake into the same Arena room');

  s1.emit('player:input', { seq: 1, targetAngle: 0.4, boosting: true, timestamp: Date.now() });
  s2.emit('player:input', { seq: 1, targetAngle: -1.1, boosting: false, timestamp: Date.now() });

  // Wait ~700ms so at least 3 replay keyframes (5Hz) are recorded
  await new Promise((r) => setTimeout(r, 750));
  const replaySavedPromise = waitForEvent(s1, 'replay:saved');
  s1.emit('room:save_replay', { roomId: joined1.roomId });
  const savedInfo = await replaySavedPromise;
  assert.ok(savedInfo.replayId);

  const replayDoc = await fetch(`${BASE_URL}/api/replays/${savedInfo.replayId}`).then((r) => r.json());
  assert.ok(replayDoc.frames && replayDoc.frames.length >= 3, 'Replay should contain recorded keyframes');

  console.log('3. Testing Reconnection support...');
  s2.disconnect();
  await new Promise((r) => setTimeout(r, 300));
  const s2Reconnected = io(BASE_URL, { transports: ['websocket'] });
  await waitForEvent(s2Reconnected, 'connect');
  const rejoinedPromise = waitForEvent(s2Reconnected, 'room:joined');
  s2Reconnected.emit('player:identify', { playerId: p2Id, username: 'BetaCobra' });
  const rejoined = await rejoinedPromise;
  assert.equal(rejoined.reconnected, true, 'Player should automatically reconnect to active room');
  assert.equal(rejoined.roomId, joined1.roomId);

  console.log('4. Testing Practice Bots with Hard/Insane difficulty...');
  const pBotTest = `e2e-bot-${Date.now()}`;
  const sBot = io(BASE_URL, { transports: ['websocket'] });
  await waitForEvent(sBot, 'connect');
  const botRoomPromise = waitForEvent(sBot, 'room:joined');
  sBot.emit('matchmaking:join', {
    playerId: pBotTest,
    username: 'BotTester',
    mode: 'arena',
    allowBots: true,
    botDifficulty: 'insane',
  });
  const botRoom = await botRoomPromise;
  assert.ok(botRoom.snapshot.snakes.some((s) => s.isBot && s.botDifficulty === 'insane'), 'Expected insane difficulty practice bots');
  sBot.disconnect();

  console.log('5. Testing Friends Only Private Room creation, code joining, and host start...');
  const p3Id = `e2e-p3-${Date.now()}`;
  const s3 = io(BASE_URL, { transports: ['websocket'] });
  await waitForEvent(s3, 'connect');

  const createPromise = waitForEvent(s1, 'room:joined');
  s1.emit('room:create_private', {
    playerId: p1Id,
    username: 'AlphaViper',
    settings: { subMode: 'team', mapId: 'lava-world', arenaSize: 'small', maxPlayers: 10 },
  });
  const privRoom = await createPromise;
  assert.ok(privRoom.roomCode && privRoom.roomCode.length === 6, 'Private room must generate 6-char code');

  const friendJoinPromise = waitForEvent(s3, 'room:joined');
  s3.emit('room:join_by_code', { playerId: p3Id, username: 'FriendGamma', roomCode: privRoom.roomCode });
  const friendJoined = await friendJoinPromise;
  assert.equal(friendJoined.roomId, privRoom.roomId);

  const startedPromise = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Private room did not transition to playing')), 5000);
    s3.on('room:snapshot', (snap) => {
      if (snap.roomId === privRoom.roomId && snap.status === 'playing') {
        clearTimeout(t);
        resolve(snap);
      }
    });
  });
  s1.emit('room:start_private', { roomId: privRoom.roomId, playerId: p1Id });
  const playingSnap = await startedPromise;
  assert.equal(playingSnap.snakes.length, 2, 'Both friends should spawn into private Team match');

  console.log('6. Testing Ranked Matchmaking Queue (2 real players matched automatically)...');
  const rk1 = `e2e-rk1-${Date.now()}`;
  const rk2 = `e2e-rk2-${Date.now()}`;
  const sr1 = io(BASE_URL, { transports: ['websocket'] });
  const sr2 = io(BASE_URL, { transports: ['websocket'] });
  await Promise.all([waitForEvent(sr1, 'connect'), waitForEvent(sr2, 'connect')]);
  const rMatch1 = waitForEvent(sr1, 'ranked:match_ready', 8000);
  const rMatch2 = waitForEvent(sr2, 'ranked:match_ready', 8000);
  sr1.emit('ranked:join_queue', { playerId: rk1, username: 'RankedOne', mode: 'arena' });
  sr2.emit('ranked:join_queue', { playerId: rk2, username: 'RankedTwo', mode: 'arena' });
  const [rm1, rm2] = await Promise.all([rMatch1, rMatch2]);
  assert.equal(rm1.roomId, rm2.roomId, 'Both ranked players must be matched into the same Ranked room');
  sr1.disconnect();
  sr2.disconnect();

  console.log('7. Testing Global Tournament registration and match entry...');
  const tourRes = await fetch(`${BASE_URL}/api/tournaments`).then((r) => r.json());
  const activeTourney = tourRes.tournaments.find((t) => t.status === 'active');
  assert.ok(activeTourney, 'Expected at least 1 active global tournament');
  const regRes = await fetch(`${BASE_URL}/api/tournaments/${activeTourney.id}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId: p1Id, username: 'AlphaViper' }),
  }).then((r) => r.json());
  assert.ok(regRes.tournament.entries.some((e) => e.playerId === p1Id), 'Player should appear in tournament entries');

  console.log('8. Testing multi-player load (12 concurrent Socket.IO players in Battle Royale)...');
  const swarmSockets = [];
  for (let i = 0; i < 12; i++) {
    const sock = io(BASE_URL, { transports: ['websocket'] });
    await waitForEvent(sock, 'connect');
    const pid = `e2e-load-${i}-${Date.now()}`;
    const jp = waitForEvent(sock, 'room:joined');
    sock.emit('matchmaking:join', { playerId: pid, username: `Load_${i}`, mode: 'battle_royale' });
    await jp;
    sock.emit('player:input', { seq: 1, targetAngle: (i / 12) * Math.PI * 2, boosting: i % 2 === 0, timestamp: Date.now() });
    swarmSockets.push(sock);
  }
  const brSnap = await waitForEvent(swarmSockets[0], 'room:snapshot');
  assert.ok(brSnap.snakes.length >= 12, `Expected >=12 snakes in BR, got ${brSnap.snakes.length}`);
  assert.ok(brSnap.safeZone && brSnap.safeZone.currentRadius > 0, 'Battle Royale must broadcast shrinking safeZone');

  for (const sock of [s1, s2Reconnected, s3, ...swarmSockets]) {
    sock.disconnect();
  }

  console.log('ALL E2E & PRODUCTION UPGRADE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('E2E TEST FAILED:', err);
  process.exit(1);
});
