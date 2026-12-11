// node mobile/src/editor/project.check.mjs — the editor's timeline arithmetic, asserted.
import assert from "node:assert/strict";
import * as P from "./project.js";

const v = (id, ms, w = 1920, h = 1080) => ({ id, uri: `content://v/${id}`, name: `${id}.mp4`, duration: ms, width: w, height: h });
let p = P.newProject([v(1, 10_000), v(2, 6_000)], "t");
assert.equal(P.total(p), 16);
assert.equal(P.at(p, 12).i, 1);
assert.equal(P.at(p, 12).local, 2);

// Split at 4 s: three clips, same length, the cut on the source.
p = P.split(p, 4);
assert.deepEqual(p.clips.map((c) => [c.in, c.out]), [[0, 4], [4, 10], [0, 6]]);
assert.equal(P.split(p, 4.05), null, "no sliver under MIN_CLIP");

// Speed shortens the clip on the timeline; the spec carries it in ms.
p = P.patchClip(p, p.clips[1].id, { speed: 2 });
assert.equal(P.total(p), 4 + 3 + 6);
assert.equal(P.onlyCuts(p), false);

// Same-size plain cuts may be copied; a different size may not.
const cuts = P.newProject([v(1, 10_000), v(2, 6_000)], "c");
assert.equal(P.onlyCuts(cuts), true);
assert.equal(P.onlyCuts(P.newProject([v(1, 10_000), v(2, 6_000, 1080, 1920)], "c")), false);
assert.equal(P.toSpec(cuts, { lossless: true }).copy, true);

// A transition is a dip centred on the cut, on the output timeline.
const tr = P.patchClip(cuts, cuts.clips[1].id, { trans: "black" });
assert.deepEqual(P.toSpec(tr, {}).transitions, [{ at: 10_000, dur: P.TRANSITION * 1000, color: "black" }]);

// Discord's 10 MB over 20 s: under the limit, with the limit passed on for the native retry.
const lim = P.sizeLimit(P.newProject([v(1, 20_000)], "d"), 10);
assert.ok(lim.bitrate * 20 / 8 < 10_000_000 && lim.maxBytes === 10_000_000);

// A blurred clip is not a plain cut, and the spec carries the blur.
const bl = P.patchClip(cuts, cuts.clips[0].id, { blur: 0.5 });
assert.equal(P.onlyCuts(bl), false);
assert.equal(P.toSpec(bl, {}).clips[0].blur, 0.5);

// Detached sound: the clip goes quiet, a music track plays the same span from the same place.
let d = P.detachAudio(cuts, cuts.clips[1].id);
assert.equal(d.clips[1].volume, 0);
assert.deepEqual([d.audio[0].start, d.audio[0].in, d.audio[0].out], [10, 0, 6]);
assert.equal(P.detachAudio(P.patchClip(cuts, cuts.clips[1].id, { speed: 2 }), cuts.clips[1].id), null, "not when sped up");

// A photo clip is 3 s; a sticker is a layer with its own kind, rotation and opacity.
const ph = P.addClips(cuts, [{ uri: "content://i/1", name: "a.jpg", w: 800, h: 600 }], 16, (x) => P.photoClip(x, x.w, x.h));
assert.equal(P.total(ph), 19);
assert.equal(ph.clips[2].kind, "image");
const st = P.addText(cuts, 2, "🔥", { kind: "sticker", rot: 30 });
assert.deepEqual([st.texts[0].kind, st.texts[0].rot, st.texts[0].opacity], ["sticker", 30, 1]);

// Keyframes: a straight line between two keys, held past them; edits at T land on a key there.
let k = P.addText(cuts, 0, "hi");
const kid = k._new;
k = P.toggleKey(k, kid, 1);                                   // key at 1 s with the layer as it is
k = P.setLayer(k, kid, 3, { x: 0.9, size: 0.12 });            // a second key, made at 3 s
assert.equal(k.texts[0].keys.length, 2);
assert.ok(Math.abs(P.layerAt(k.texts[0], 2).x - 0.7) < 1e-9);  // halfway from 0.5 to 0.9
assert.equal(P.layerAt(k.texts[0], 0).x, 0.5);
assert.equal(P.layerAt(k.texts[0], 9).x, 0.9);
const ks = P.toSpec(k, {}).texts[0];
assert.deepEqual([ks.size, ks.keys[0].scale, ks.keys[1].scale, ks.keys[1].t], [0.12, 0.5, 1, 3000]);
// Cut at 2 s: the second piece moves on from the same place.
const sp = P.splitItem(k, "text", kid, 2);
assert.equal(sp.texts.length, 2);
assert.ok(Math.abs(P.layerAt(sp.texts[1], 2.5).x - P.layerAt(k.texts[0], 2.5).x) < 1e-9);
// The last key gone: the layer stays where it was.
const a1 = P.addText(cuts, 0, "a");
const one = P.toggleKey(a1, a1._new, 0);
assert.equal(P.toggleKey(P.setLayer(one, one.texts[0].id, 0, { y: 0.2 }), one.texts[0].id, 0).texts[0].y, 0.2);

// A sound cut in two plays the same span.
const au = P.addAudio(cuts, "music", { uri: "content://a/1", durationMs: 20_000 }, 0);
const as = P.splitItem(au, "audio", au._new, 4).audio;
assert.deepEqual(as.map((a) => [a.start, a.in, a.out]), [[0, 0, 4], [4, 4, 16]]);

// Videos over the picture: old drafts upgrade, at most MAX_PIPS, cut at T, in the spec in order.
const old = { ...cuts, pip: { uri: "content://v/9", src: 8, start: 1, in: 0, out: 5, x: 0.7, y: 0.2, size: 0.3, volume: 0 } };
delete old.pips;
assert.equal(P.upgrade(old).pips.length, 1);
assert.equal(P.upgrade(old).pip, undefined);
assert.deepEqual(P.upgrade(cuts), cuts);
let pp = cuts;
for (let i = 0; i < P.MAX_PIPS; i++) pp = P.addPip(pp, { uri: `content://v/${i}`, duration: 8_000 }, i);
assert.equal(P.addPip(pp, { uri: "content://v/x", duration: 8_000 }, 0), null);
const ps = P.splitItem(pp, "pip", pp.pips[0].id, 2);
assert.deepEqual(ps.pips.slice(0, 2).map((x) => [x.start, x.in, x.out]), [[0, 0, 2], [2, 2, 8]]);
assert.equal(P.onlyCuts(pp), false);
assert.deepEqual(P.toSpec(pp, {}).pips.map((x) => x.uri), ["content://v/0", "content://v/1", "content://v/2"]);

console.log("project.js ok");
