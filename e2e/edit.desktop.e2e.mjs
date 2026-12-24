// The pack editor in the real desktop app (npm run build:app first), on the hidden desktop with a temp library: a card's
// context menu opens Edit pack; a title, a bean added and a new video of another length linked (its bean says no match
// and the alignment finds no shot to go by); Esc with unsaved changes asks, and a second Esc dismisses the prompt without
// discarding; the player's keys do nothing in the editor; a file opened from Explorer meanwhile asks too; Save replaces
// the pack in one rename, with no backup copy and no temp file left; the page's own reader takes the new pack; the card
// shows the title; closing the window with unsaved changes asks before it closes. Before that: tags, an artist and
// characters saved into the pack, shown on its card and found by the filters, and written to a fake Stash scene that is
// the same video only once Also update Stash is ticked, with only the fields that change. The file
// dialogs are answered by PAWPLAYER_TEST_PICK_* (lib.rs edit_pick). Last, Make a pack from a loose webm: the editor
// offers the re-encode, makes an AV1 MP4 (software libsvtav1, forced by PAWPLAYER_ENCODER so the test never uses the
// GPU), and Save puts that in the pack with the bean moved onto it; the webm is left as it was and the temp is deleted.
// That run's index is under the real %LOCALAPPDATA% and its encode folder is a hidden folder directly in the profile, as
// the real app's is (encode.rs folder). The same re-encode runs first with its encode folder under AppData too, where the
// page could read no file while files came as WebView2 handles. Nothing outside e2e/.out is written but those two
// folders, deleted after.
// Run: node e2e/edit.desktop.e2e.mjs
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { start, launchAgain, DIR } from './shell.mjs';
import { buildFixture, buildAlignFixtures } from './fixture.mjs';
import { readPack, matchReport } from '../src/lib/load.js';
import { execFileSync } from 'node:child_process';
import { probeMp4 } from '../src/lib/mp4.js';
import { writeBean, parse } from '../src/vendor/paw.js';
import { DOC } from './fixture.mjs';
import { startFakeStash, stashPanel, connectStash, pickFilter } from './fakestash.mjs';

const fx = buildFixture(), vids = buildAlignFixtures();
const lib = join(DIR, 'edit-library'), data = join(DIR, 'edit-data');
for (const d of [lib, data]) rmSync(d, { recursive: true, force: true });
mkdirSync(lib, { recursive: true });
mkdirSync(data);
copyFileSync(fx.paths['clip.paw'], join(lib, 'clip.paw'));
writeFileSync(join(data, 'index.json'), JSON.stringify({ folders: [lib] }));
const pack = join(lib, 'clip.paw'), before = readFileSync(pack);

// a fake Stash (never his) with one scene that is the pack's video: the same size and length
const stashScene = { id: '1', title: 'Fixture clip', tags: ['Paw', 'Old tag'], performers: ['Fixture Fox'], interactive: false, files: [{ basename: 'clip.mp4', duration: 4.004, frame_rate: 29.97, size: fx.video.length }] };
const fake = await startFakeStash({ scenes: [stashScene], known: { tag: ['Solo'], performer: ['Wolf'] } });
const a = await start([], { width: 1280, height: 900 }, data, { PAWPLAYER_TEST_PICK_SCRIPTS: fx.paths['clip.wrong.bean'], PAWPLAYER_TEST_PICK_VIDEO: vids.cut });
const P = a.page;
try {
  const card = '[data-testid=grid] [data-key="paw:clip.paw:2026-12-14T12:00:00.000Z"]';
  await P.waitForSelector(card);
  await stashPanel(P);
  await connectStash(P, fake.url);
  await P.click('[data-testid=stash-conn]');
  assert.equal(await P.isChecked('[data-testid=stash-writeback]'), false, 'write-back is off by default');
  await P.keyboard.press('Escape');
  await P.click('[data-testid=stash-close]');
  await P.waitForSelector(`[data-testid=grid] [data-key="stash:${fake.url}/1"]`);

  // tags, artist and characters: chips by Enter and comma, saved into paw.json; the card shows the artist and the tags, and
  // the filters find the pack. The pack is the Stash scene's video, so Also update Stash is offered, unticked: nothing is
  // sent to Stash
  await P.click(card, { button: 'right' });
  await P.click('[data-testid=menu-edit]');
  await P.waitForSelector('[data-testid=edit-to-stash]');
  assert.equal(await P.isChecked('[data-testid=edit-to-stash]'), false);
  await P.fill('[data-testid=edit-tags-in]', 'Animated');
  await P.press('[data-testid=edit-tags-in]', 'Enter');
  await P.fill('[data-testid=edit-tags-in]', 'Fan made,');
  await P.fill('[data-testid=edit-artist-in]', 'Fixture Studio');
  await P.fill('[data-testid=edit-characters-in]', 'Fixture Fox');
  await P.press('[data-testid=edit-characters-in]', 'Enter');
  await P.click('[data-testid=edit-save]');
  await P.waitForFunction(() => /^Saved clip\.paw\.\s*$/.test(document.querySelector('[data-testid=edit-note]')?.textContent ?? ''), null, { timeout: 60000 });
  assert.deepEqual(fake.mutations, [], 'unticked, nothing is sent to Stash');
  let m = (await readPack(new Blob([readFileSync(pack)]))).manifest;
  assert.deepEqual([m.version, m.tags, m.artist, m.characters], ['2.1', ['Animated', 'Fan made'], 'Fixture Studio', ['Fixture Fox']]);
  await P.click('[data-testid=edit-close]');
  await P.waitForFunction((s) => /^Fixture Studio · /.test(document.querySelector(`${s} [data-testid=card-facts]`)?.textContent ?? ''), card, { timeout: 15000 });
  assert.equal(await P.textContent(`${card} [data-testid=card-tags]`), 'AnimatedFan made');
  await pickFilter(P, 'lib-tag', 'Animated');
  await P.waitForFunction(() => document.querySelectorAll('[data-testid=grid] [data-testid=card]').length === 1);
  assert.equal(await P.locator(card).count(), 1, 'the tag filter finds the pack');
  await P.click('[data-testid=lib-tag-on] button');
  // the pack's character and the Stash scene's performer are one filter
  await pickFilter(P, 'lib-character', 'Fixture Fox');
  await P.waitForFunction(() => document.querySelectorAll('[data-testid=grid] [data-testid=card]').length === 2);
  await pickFilter(P, 'lib-character', '');
  await pickFilter(P, 'lib-artist', 'Fixture Studio');
  await P.waitForFunction(() => document.querySelectorAll('[data-testid=grid] [data-testid=card]').length === 1);
  await pickFilter(P, 'lib-artist', '');

  // ticked: only the edits made in this session go to Stash, onto the scene as it is. Solo added and Fixture Fox's chip
  // removed are listed and sent; the pack's own tags, artist and characters from before are not, and the scene's Old tag,
  // which the pack never had, stays
  await P.click(card, { button: 'right' });
  await P.click('[data-testid=menu-edit]');
  await P.waitForSelector('[data-testid=edit-to-stash]');
  await P.check('[data-testid=edit-to-stash]');
  await P.waitForSelector('[data-testid=edit-stash-diff]');
  assert.match(await P.textContent('[data-testid=edit-stash-diff]'), /Stash already has these/, 'no edit yet, nothing to send');
  await P.fill('[data-testid=edit-tags-in]', 'Solo');
  await P.press('[data-testid=edit-tags-in]', 'Enter');
  await P.click('[data-testid=edit-characters] button[aria-label="Remove Fixture Fox"]');
  await P.waitForFunction(() => /Performers removed: Fixture Fox/.test(document.querySelector('[data-testid=edit-stash-diff]')?.textContent ?? ''));
  assert.deepEqual(await P.locator('[data-testid=edit-stash-diff] li').allTextContents(), ['Tags added: Solo', 'Performers removed: Fixture Fox'], 'no studio: the artist was not changed here');
  assert.deepEqual(fake.mutations, []);
  await P.click('[data-testid=edit-save]');
  await P.waitForFunction(() => /^Saved clip\.paw\. Stash updated\.\s*$/.test(document.querySelector('[data-testid=edit-note]')?.textContent ?? ''), null, { timeout: 60000 });
  assert.equal(fake.mutations.length, 1);
  const up = fake.mutations[0];
  assert.equal(up.op, 'sceneUpdate');
  assert.deepEqual(Object.keys(up.input), ['id', 'tag_ids', 'performer_ids'], 'only the fields edited; no studio_id');
  assert.deepEqual([stashScene.tags, stashScene.performers, stashScene.studio], [['Paw', 'Old tag', 'Solo'], [], undefined]);
  await P.click('[data-testid=edit-close]');
  await P.waitForSelector('[data-testid=library]');

  await P.click(card, { button: 'right' });
  await P.click('[data-testid=menu-edit]');
  await P.waitForSelector('[data-testid=edit-title]');
  assert.equal(await P.isVisible('[data-testid=edit-dirty]'), false);
  await P.fill('[data-testid=edit-title]', 'Fixture night');
  assert.ok(await P.isVisible('[data-testid=edit-dirty]'), 'unsaved changes are marked');
  // Esc with unsaved changes asks; a second Esc dismisses the prompt and keeps them; Stay keeps them
  await P.evaluate(() => document.activeElement.blur());
  await P.keyboard.press('Escape');
  await P.waitForSelector('[data-testid=edit-ask]');
  await P.keyboard.press('Escape');
  await P.waitForSelector('[data-testid=edit-ask]', { state: 'detached' });
  assert.ok(await P.isVisible('[data-testid=edit-dirty]'), 'the second Esc discarded nothing');
  assert.equal(await P.inputValue('[data-testid=edit-title]'), 'Fixture night');
  // the player's and library's keys do nothing here: I would toggle the side panel, / the Stash list
  for (const k of ['i', '/', 'd']) await P.keyboard.press(k);
  assert.ok(await P.isVisible('[data-testid=edit]') && !(await P.isVisible('[data-testid=stash-q]')), 'no key left the editor');
  // a file opened from Explorer while there are unsaved changes waits for an answer
  assert.equal(await launchAgain([fx.paths['clip.mp4']], data), 0);
  await P.waitForSelector('[data-testid=edit-ask]');
  await P.click('[data-testid=edit-stay]');
  assert.ok(await P.isVisible('[data-testid=edit-title]'), 'Stay kept the editor open');
  // a bean added
  await P.click('[data-testid=edit-add]');
  await P.waitForSelector('[data-testid=edit-bean][data-name="clip.wrong.bean"]');
  // a new video 22.5 s long in place of the 4 s one: the beans made for the old one do not match it, and say why
  await P.click('[data-testid=edit-link]');
  await P.waitForSelector('[data-testid=edit-align]', { timeout: 60000 });
  assert.equal(await P.getAttribute('[data-testid=edit-bean][data-name="clip.bean"]', 'data-match'), 'null');
  assert.match(await P.textContent('[data-testid=edit-bean][data-name="clip.bean"] [data-testid=edit-match]'), /the bean is 4004 ms long and the video 2252[23] ms/);
  assert.equal(await P.getAttribute('[data-testid=edit-apply]', 'aria-pressed'), 'false', 'a one-shot clip gives no offset to move the scripts by');
  assert.match(await P.textContent('[data-testid=edit-verdict]'), /no cut to compare by|Another video/);
  await P.screenshot({ path: join(DIR, 'edit.png') });
  await P.click('[data-testid=edit-save]');
  await P.waitForFunction(() => /^Saved clip\.paw\./.test(document.querySelector('[data-testid=edit-note]')?.textContent ?? ''), null, { timeout: 60000 });
  assert.equal(await P.isVisible('[data-testid=edit-dirty]'), false, 'saved: nothing unsaved');
  // one rename put the new pack in place: no backup, no temp file
  assert.deepEqual(readdirSync(lib), ['clip.paw']);
  const saved = readFileSync(pack);
  assert.notDeepEqual(saved, before);
  const r = await readPack(new Blob([saved]));
  assert.equal(r.manifest.title, 'Fixture night');
  assert.deepEqual(r.manifest.tags, ['Animated', 'Fan made', 'Solo'], 'the tags are kept through an edit');
  assert.equal(r.manifest.created, '2026-12-14T12:00:00.000Z');
  assert.deepEqual(r.files.map((f) => f.name), ['clip.mp4', 'clip.bean', 'clip.nohash.bean', 'clip.wrong.bean', 'clip.funscript', 'clip.roll.funscript']);
  assert.ok(r.files.every((f) => f.state === 'checked'));
  assert.equal(r.files[0].size, statSync(vids.cut).size, 'the linked video, byte for byte');
  assert.ok(Math.abs(r.manifest.video.durationMs - 22522) <= 1, `the length is the new video's: ${r.manifest.video.durationMs}`);
  // back in the library the card has the title
  await P.click('[data-testid=edit-close]');
  await P.waitForFunction((s) => document.querySelector(`${s} .t`)?.textContent === 'Fixture night', card, { timeout: 15000 });
  assert.deepEqual(a.errors, []);
  // closing the window with unsaved changes asks; Close without saving closes it
  await P.click(card, { button: 'right' });
  await P.click('[data-testid=menu-edit]');
  await P.fill('[data-testid=edit-title]', 'Not kept');
  await P.evaluate(() => document.activeElement.blur());
  assert.equal(await a.close(), null, 'the window stayed open');
  assert.equal(await P.textContent('[data-testid=edit-discard]'), 'Close without saving');
  const closed = P.waitForEvent('close', { timeout: 10000 });
  await P.click('[data-testid=edit-discard]');
  await closed;
  assert.equal((await readPack(new Blob([readFileSync(pack)]))).manifest.title, 'Fixture night', 'nothing was written');
  console.log('edit desktop e2e ok; screenshot in', join(DIR, 'edit.png'));
} finally { await a.stop(); await fake.close(); }

// ---- Make a pack from a webm: re-encoded to an AV1 MP4, which the pack carries and the bean matches ----
{
  // the index under the real %LOCALAPPDATA%, and the MP4s where the real app puts them: a hidden folder in the profile
  const lib2 = join(DIR, 'encode-library'), data2 = join(process.env.LOCALAPPDATA, 'Temp', `pawplayer-e2e-${process.pid}`);
  const encTop = join(process.env.USERPROFILE, `PawPlayer-e2e-${process.pid}`), encs = join(encTop, 'encodes');
  for (const d of [lib2, data2, encTop]) rmSync(d, { recursive: true, force: true });
  mkdirSync(lib2, { recursive: true });
  mkdirSync(data2);
  const webm = join(lib2, 'scene.webm');
  // 120 frames at 30000/1001 fps with opus audio, so the MP4 copies the audio as it is
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30000/1001', '-f', 'lavfi', '-i', 'sine=f=440:r=48000', '-frames:v', '120', '-t', '4.004', '-c:v', 'libvpx-vp9', '-b:v', '150k', '-c:a', 'libopus', webm]);
  const webmBytes = readFileSync(webm);
  writeFileSync(join(lib2, 'scene.bean'), writeBean({ label: 'webm', fingerprint: { durationMs: 4004, fps: [30000, 1001], frames: 120 }, documents: [{ apply: 'replace', paw: parse(JSON.stringify(DOC)) }] }));
  writeFileSync(join(lib2, 'scene.funscript'), readFileSync(fx.paths['clip.funscript']));
  writeFileSync(join(data2, 'index.json'), JSON.stringify({ folders: [lib2] }));
  const card = '[data-testid=grid] [data-testid=card]';
  // an encode folder under AppData: the page reads the MP4 there like any other file
  {
    const there = join(data2, 'encodes');
    const c = await start([], { width: 1280, height: 900 }, data2, { PAWPLAYER_ENCODER: 'libsvtav1', PAWPLAYER_ENCODES: there });
    try {
      await c.page.waitForSelector(card);
      await c.page.click(card, { button: 'right' });
      await c.page.click('[data-testid=menu-edit]');
      await c.page.click('[data-testid=edit-encode]', { timeout: 30000 });
      await c.page.waitForFunction(() => /was re-encoded to scene\.mp4|failed/.test(document.querySelector('[data-testid=edit-note]')?.textContent ?? ''), null, { timeout: 120000 });
      assert.match(await c.page.textContent('[data-testid=edit-note]'), /was re-encoded to scene\.mp4/);
      await c.page.waitForSelector('[data-same=true]', { timeout: 60000 });
      console.log('an MP4 in an encode folder under AppData is read');
    } finally { await c.stop(); }
  }
  // PAWPLAYER_ENCODER: the software AV1 encoder, picked with no test encodes, so no test touches his GPU
  const b = await start([], { width: 1280, height: 900 }, data2, { PAWPLAYER_ENCODER: 'libsvtav1', PAWPLAYER_ENCODES: encs });
  const Q = b.page;
  try {
    await Q.waitForSelector(card);
    await Q.click(card, { button: 'right' });
    await Q.click('[data-testid=menu-edit]');
    await Q.waitForSelector('[data-testid=edit-encode]', { timeout: 30000 });
    assert.equal(await Q.textContent('[data-testid=edit-encode]'), 'Re-encode to MP4 (AV1)');
    assert.match(await Q.getAttribute('[data-testid=edit-encode]', 'title'), /with libsvtav1, in software on the CPU,.*scene\.webm is not changed/);
    const t0 = Date.now();
    await Q.click('[data-testid=edit-encode]');
    await Q.waitForFunction(() => /was re-encoded to scene\.mp4 with libsvtav1/.test(document.querySelector('[data-testid=edit-note]')?.textContent ?? ''), null, { timeout: 120000 });
    console.log(`webm re-encoded in ${Date.now() - t0} ms (4 s 320x180, libsvtav1), facts and alignment included`);
    await Q.waitForSelector('[data-same=true]', { timeout: 60000 });
    assert.equal(await Q.getAttribute('[data-testid=edit-apply]', 'aria-pressed'), 'true', 'the scripts go onto the MP4 one to one');
    assert.equal(await Q.inputValue('[data-testid=edit-offset]'), '0');
    assert.match(await Q.textContent('[data-testid=edit-video]'), /29\.97/, 'the MP4 has a frame rate');
    assert.equal(await Q.getAttribute('[data-testid=edit-bean][data-name="scene.bean"]', 'data-match'), 'coarse', 'the bean matches the MP4 by length and frame rate before Save');
    assert.equal(readdirSync(encs).length, 1, 'the MP4 is in the encode folder, not beside the webm');
    const flags = execFileSync('attrib', [encTop]).toString();
    assert.ok(flags.slice(0, flags.indexOf(encTop)).includes('H'), `the encode folder's top is hidden: ${flags}`);
    await Q.click('[data-testid=edit-save]');
    await Q.waitForFunction(() => /^Saved scene\.paw\./.test(document.querySelector('[data-testid=edit-note]')?.textContent ?? ''), null, { timeout: 60000 });
    assert.deepEqual(readdirSync(lib2).sort(), ['scene.bean', 'scene.funscript', 'scene.paw', 'scene.webm']);
    assert.deepEqual(readFileSync(webm), webmBytes, 'his webm is left as it was');
    assert.deepEqual(readdirSync(encs), [], 'the temp MP4 is deleted after the save');
    const r = await readPack(new Blob([readFileSync(join(lib2, 'scene.paw'))]));
    assert.deepEqual(r.files.map((f) => f.name), ['scene.mp4', 'scene.bean', 'scene.funscript']);
    const mp4 = r.entries.get('scene.mp4'), bytes = Buffer.from(await mp4.arrayBuffer());
    assert.ok(bytes.includes('av01') && bytes.includes('Opus'), 'AV1 video, the opus audio copied');
    const probe = await probeMp4(mp4);
    assert.deepEqual([probe.fps, probe.frames], [[30000, 1001], 120]);
    const bean = JSON.parse(await r.entries.get('scene.bean').text());
    const v = r.files[0];
    assert.equal(matchReport(bean, { durationMs: r.manifest.video.durationMs, fps: probe.fps, frames: probe.frames, size: v.size, sha256: v.sha256 }).match, 'exact', 'the bean has the MP4\'s fingerprint');
    // the saved pack opens with the bean matching, and the MP4 plays in the page
    await Q.waitForFunction(() => document.querySelector('[data-testid=edit-bean][data-name="scene.bean"]')?.dataset.match === 'exact', null, { timeout: 30000 });
    assert.equal(await Q.isVisible('[data-testid=edit-encode-offer]'), false);
    await Q.click('[data-testid=edit-close]');
    const packCard = '[data-testid=grid] [data-key^="paw:scene.paw"]';
    await Q.waitForSelector(packCard, { timeout: 15000 });
    await Q.click(packCard);
    await Q.waitForFunction(() => { const v = document.querySelector('video'); return v && v.readyState >= 2 && v.videoWidth === 320; }, null, { timeout: 30000 });
    assert.deepEqual(b.errors, []);
    console.log('edit desktop e2e: webm re-encode ok');
  } finally { await b.stop(); for (const d of [data2, encTop]) rmSync(d, { recursive: true, force: true }); }
}
