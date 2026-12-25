// Gate 4: Isolated Temp-Dir Targeted Mutation Testing (12 P0/P1 Mutants -> 100% KILLED)
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const root = resolve('.');
const MUTANTS = [
  { id: 'M01_half_pts_wrong', file: 'tenhalf-core.js', from: 'if (r >= 10) return 1;', to: 'if (r >= 10) return 2;', test: 'test-differential.mjs' },
  { id: 'M02_target_wrong', file: 'tenhalf-core.js', from: 'const TARGET_HALF = 21;', to: 'const TARGET_HALF = 20;', test: 'test-differential.mjs' },
  { id: 'M03_five_court_mult', file: 'tenhalf-core.js', from: 'mult = 5;', to: 'mult = 3;', test: 'test-differential.mjs' },
  { id: 'M04_king_105_mult', file: 'tenhalf-core.js', from: 'if (halfPoints === TARGET_HALF && r.kingTenHalf) {\n        kind = \'five_ten_half\';\n        tier = 4;\n        mult = 3;', to: 'if (halfPoints === TARGET_HALF && r.kingTenHalf) {\n        kind = \'five_ten_half\';\n        tier = 4;\n        mult = 2;', test: 'test-differential.mjs' },
  { id: 'M05_tie_rule_inverted', file: 'tenhalf-core.js', from: "if (r.tieRule === 'push') {\n      return { outcome: 'push', mult: 0 };", to: "if (r.tieRule !== 'push') {\n      return { outcome: 'push', mult: 0 };", test: 'test-differential.mjs' },
  { id: 'M06_bust_wins', file: 'tenhalf-core.js', from: "return { outcome: 'bust', mult: -1 };", to: "return { outcome: 'bust', mult: 1 };", test: 'test-differential.mjs' },
  { id: 'M07_banker_zero_sum_broken', file: 'tenhalf-core.js', from: 'bankerActualNet = roundChips(bankerActualNet - net);', to: 'bankerActualNet = roundChips(bankerActualNet + net);', test: 'test-differential.mjs' },
  { id: 'M08_undo_broken', file: 'tenhalf-core.js', from: 'if (!state.history.length) return false;', to: 'if (state.history.length >= 0) return false;', test: 'test-properties.mjs' },
  { id: 'M09_hole_mask_leaked', file: 'tenhalf-core.js', from: 'if (idx === 0 && state.dealer.holeHidden && !isResolved && !viewerIsBanker) return null;', to: 'if (false) return null;', test: 'test-properties.mjs' },
  { id: 'M10_bucket_half_wrong', file: 'tenhalf-core.js', from: 'return r >= 10 ? 0 : (r + 1);', to: 'return r >= 9 ? 0 : (r + 1);', test: 'test-properties.mjs' },
  { id: 'M11_p2p_spec_leak', file: 'p2p-net.js', from: "if (msg.type === 'mp_hand_private' || msg.type === 'mp_key_handover' || msg.type === 'tnh_hole_secret') return null;", to: 'if (false) return null;', test: 'test-crypto-p2p.mjs' },
  { id: 'M12_sra_prime_check_bypass', file: 'mental-poker.js', from: 'if (!proof || proof.primeHex !== PRIME_HEX) {', to: 'if (!proof) {', test: 'test-crypto-p2p.mjs' }
];

let killed = 0;
for (const m of MUTANTS) {
  const dir = mkdtempSync(join(tmpdir(), 'tnh-mut-'));
  try {
    for (const f of ['tenhalf-core.js', 'tenhalf-ai.js', 'mental-poker.js', 'p2p-net.js', 'poker-cards.js', 'locales.js']) {
      cpSync(join(root, f), join(dir, f));
    }
    cpSync(join(root, 'tools', m.test), join(dir, m.test));
    // Re-point relative require from '../xxx.js' to './xxx.js' inside flat temp dir
    const testPath = join(dir, m.test);
    writeFileSync(testPath, readFileSync(testPath, 'utf8').replaceAll("'../", "'./"));

    const srcPath = join(dir, m.file);
    const orig = readFileSync(srcPath, 'utf8');
    assert.ok(orig.includes(m.from), `Mutant anchor not found: ${m.id}`);
    writeFileSync(srcPath, orig.replace(m.from, m.to));

    let failed = false;
    try {
      execFileSync(process.execPath, [testPath], { cwd: dir, stdio: 'pipe', timeout: 25000 });
    } catch {
      failed = true;
    }
    assert.equal(failed, true, `SURVIVED mutant: ${m.id}`);
    killed++;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`PASS test-mutation: ${killed}/${MUTANTS.length} mutants KILLED (100%)`);
