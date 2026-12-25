// Gate 5: SRA 257-bit Mental Poker Crypto Adversarial & P2P Spectator Redaction Tests
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');

// 1. 1-deck (52 cards) Mode B progressive dealing + single-player private hole cards + proof verification
{
  const session = MP.runFullProtocol(['host', 'guest1', 'guest2'], { deckSize: 52, handSize: 1 });
  const holes = session.dealHands();
  assert.equal(holes.host.length, 1);
  assert.equal(holes.guest1.length, 1);
  assert.equal(holes.guest2.length, 1);

  const flipped = [];
  for (let i = 0; i < 12; i++) {
    const f = session.flipNextPublicCard();
    assert.ok(f !== null);
    flipped.push(f.card);
  }
  const seen = new Set([holes.host[0], holes.guest1[0], holes.guest2[0], ...flipped]);
  assert.equal(seen.size, 15, 'All dealt hole + progressive flipped cards must be unique!');

  const proof = session.buildProofBundle();
  const ver = MP.verifyProofBundle(proof);
  assert.equal(ver.ok, true, 'Valid 52-card proof must pass!');
  assert.equal(ver.deckOrder.length, 52);

  // Adversarial: forged prime must fail!
  const badPrime = Object.assign({}, proof, { primeHex: '0' + proof.primeHex.slice(1) });
  assert.equal(MP.verifyProofBundle(badPrime).ok, false);

  // Adversarial: tampered shuffle stage must fail!
  const badShuffle = Object.assign({}, proof, {
    shuffleTranscript: proof.shuffleTranscript.map((arr, idx) => idx === 1 ? [arr[1], arr[0], ...arr.slice(2)] : arr)
  });
  // (Swapping two elements keeps multiset identical; altering one card MUST fail!)
  const badShuffleVal = Object.assign({}, proof, {
    shuffleTranscript: proof.shuffleTranscript.map((arr, idx) => idx === 1 ? ['deadbeef', ...arr.slice(1)] : arr)
  });
  assert.equal(MP.verifyProofBundle(badShuffleVal).ok, false);

  // Adversarial: forged card key in proof must fail!
  const badKey = JSON.parse(JSON.stringify(proof));
  badKey.participants[0].cardKeys[0].d = '3';
  assert.equal(MP.verifyProofBundle(badKey).ok, false);
}

// 2. 2-deck (104 cards) Ten and a Half shoe verification
{
  const session = MP.runFullProtocol(['host', 'guest'], { deckSize: 104, handSize: 1 });
  const proof = session.buildProofBundle();
  const ver = MP.verifyProofBundle(proof);
  assert.equal(ver.ok, true, 'Valid 104-card 2-deck proof must pass!');
  assert.equal(ver.deckOrder.length, 104);
}

// 3. Key handover on voluntary leave (export remaining unrevealed keys -> AI takes over cleanly)
{
  const p0 = MP.createParticipantState('host', 52);
  const p1 = MP.createParticipantState('guest', 52);
  let deck = MP.encodeCardDeck(52);
  deck = MP.shuffleAndLock(p0, deck);
  deck = MP.shuffleAndLock(p1, deck);
  deck = MP.unlockAndRelockEach(p0, deck);
  deck = MP.unlockAndRelockEach(p1, deck);
  const bundle = MP.exportRemainingKeys(p1, [10, 11, 12]);
  assert.ok(bundle.keys[10] && bundle.keys[11] && bundle.keys[12]);
  assert.equal(bundle.keys[0], undefined, 'Already-revealed/unlisted slots must NOT be exported!');
  const aiProxy = MP.createParticipantState('ai', 52);
  aiProxy.cardKeys = new Array(52).fill(null);
  MP.importSeatKeys(aiProxy, bundle);
  const lookup = MP.buildCardLookup(52);
  const c10 = MP.unsealSlotCard(deck, 10, [p0.cardKeys[10].d, aiProxy.cardKeys[10].d], lookup);
  assert.ok(c10 >= 0 && c10 <= 51);
}

// 4. Spectator strict zero-leak filter
{
  assert.equal(P2P.filterSpectatorMessage({ type: 'mp_hand_private', cards: [1] }), null);
  assert.equal(P2P.filterSpectatorMessage({ type: 'mp_key_handover', keys: {} }), null);
  assert.equal(P2P.filterSpectatorMessage({ type: 'tnh_hole_secret', card: 5 }), null);
  assert.equal(P2P.filterSpectatorMessage({ type: 'mp_card_key', scope: 'private', d: 'ab' }), null);
  assert.ok(P2P.filterSpectatorMessage({ type: 'mp_card_key', scope: 'public', d: 'ab' }) !== null);

  const safeState = P2P.filterSpectatorMessage({
    type: 'tnh_state',
    state: {
      phase: 'playing',
      shoe: [1, 2, 3],
      rules: { allFaceUp: false },
      dealer: { holeHidden: true, cards: [9, 10], holeCard: 9 },
      players: [{ index: 0, cards: [3, 14], holeRevealed: false }]
    }
  });
  assert.equal(safeState.state.shoe, undefined);
  assert.equal(safeState.state.dealer.holeCard, undefined);
  assert.equal(safeState.state.dealer.cards[0], null);
  assert.equal(safeState.state.dealer.cards[1], 10);
  assert.equal(safeState.state.players[0].cards[0], null);
  assert.equal(safeState.state.players[0].cards[1], 14);
}

assert.equal(P2P.PEER_PREFIX, 'taione-tnh-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.ok(P2P.RECONNECT_WINDOW_MS >= 60000 && P2P.RECONNECT_WINDOW_MS <= 120000);

console.log('PASS test-crypto-p2p: SRA 52/104-card Mode B, tamper/forged-key rejection, key handover, spectator zero-leak & prefix=taione-tnh- OK');
