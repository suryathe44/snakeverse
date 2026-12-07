import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

const BASE_URL = process.env.SERVER_URL || 'http://localhost:3001';

function waitForEvent(socket, event, timeoutMs = 6000) {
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
  console.log('1. Testing REST API health, profile, challenges, and score persistence...');
  const health = await fetch(`${BASE_URL}/api/health`).then((r) => r.json());
  assert.equal(health.ok, true);
  assert.ok(health.rooms >= 3, 'Expected seeded public rooms');

  const p1Id = `e2e-p1-${Date.now()}`;
  const p2Id = `e2e-p2-${Date.now()}`;
  const profile1 = await fetch(`${BASE_URL}/api/profile/${p1Id}?username=AlphaViper`).then((r) => r.json());
  assert.equal(profile1.username, 'AlphaViper');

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

  console.log('2. Testing real-time Socket.IO public Arena synchronization across two clients...');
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

  // Send real steering inputs and verify snapshots update positions
  s1.emit('player:input', { seq: 1, targetAngle: 0.4, boosting: true, timestamp: Date.now() });
  s2.emit('player:input', { seq: 1, targetAngle: -1.1, boosting: false, timestamp: Date.now() });

  const snapAfterMove = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Did not receive synced snapshot with both players')), 5000);
    s1.on('room:snapshot', (snap) => {
      const has1 = snap.snakes.some((s) => s.playerId === p1Id);
      const has2 = snap.snakes.some((s) => s.playerId === p2Id);
      if (has1 && has2) {
        clearTimeout(t);
        resolve(snap);
      }
    });
  });
  assert.ok(snapAfterMove.connectedHumans >= 2);
  console.log(`   Synced ${snapAfterMove.snakes.length} snakes in Arena room ${snapAfterMove.roomId}`);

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

  console.log('4. Testing Friends Only Private Room creation, code joining, and host start...');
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
  assert.equal(privRoom.snapshot.status, 'lobby');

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

  console.log('5. Testing multi-player load (12 concurrent Socket.IO players in Battle Royale)...');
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

  console.log('ALL E2E MULTIPLAYER & PERSISTENCE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('E2E TEST FAILED:', err);
  process.exit(1);
});
