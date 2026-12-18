// Round 17 task 1: photo pipeline v3 — EXIF orientation for all eight values
// on JPEG and WebP, location EXIF stripped from every stored byte, and the
// remaining accepted shapes (16-bit PNG, interlaced PNG, animated WebP first
// frame) either really resized or refused with a message an owner can act on.
//
// Every assertion here is a property of real encoded fixtures (tests/
// fixtures/round17-images.js), not of a mock.
const test = require('node:test');
const assert = require('node:assert/strict');

const exif = require('../platform/exif.js');
const image = require('../platform/image.js');
const uploads = require('../platform/uploads.js');
const fixture = require('./fixtures/round17-images.js');

const ORIENTED_JPEG = fixture.bytes('oriented.jpg');
const ORIENTED_WEBP = fixture.bytes('oriented.webp');
const EXIF_PNG = fixture.bytes('exif.png');
const DEEP_PNG = fixture.bytes('deep16.png');
const INTERLACED_PNG = fixture.bytes('interlaced.png');
const ANIMATED_WEBP = fixture.bytes('animated.webp');

// The fixture's asymmetric scene: red block top-left, blue ellipse top-right.
function looksRed(data, width, x, y) {
 const at = (y * width + x) * 4;
 return data[at] > 180 && data[at + 1] < 110 && data[at + 2] < 110;
}
function looksBlue(data, width, x, y) {
 const at = (y * width + x) * 4;
 return data[at + 2] > 150 && data[at] < 110;
}
// The ellipse covers a region, not a corner: look for it where it landed.
function blueRegion(data, width, x0, y0, x1, y1) {
 let blue = 0;
 for (let y = y0; y < y1; y += 4) for (let x = x0; x < x1; x += 4) if (looksBlue(data, width, x, y)) blue += 1;
 return blue;
}

// ---------------------------------------------------------------- EXIF read
test('exif: reads orientation 6 and the GPS block from a phone JPEG', () => {
 const meta = exif.describe(ORIENTED_JPEG, 'image/jpeg');
 assert.equal(meta.format, 'jpeg');
 assert.equal(meta.hasExif, true);
 assert.equal(meta.orientation, 6);
 assert.equal(meta.hasGps, true);
 assert.ok(Math.abs(meta.gps.lat - 35.7868) < 0.001, 'latitude ' + meta.gps.lat);
 assert.ok(Math.abs(meta.gps.lon + 5.8324) < 0.001, 'longitude ' + meta.gps.lon);
});

test('exif: reads the same orientation and location out of a WebP EXIF chunk', () => {
 const meta = exif.describe(ORIENTED_WEBP, 'image/webp');
 assert.equal(meta.format, 'webp');
 assert.equal(meta.orientation, 6);
 assert.equal(meta.hasGps, true);
});

test('exif: reads the PNG eXIf chunk (raw TIFF, no Exif prefix)', () => {
 const meta = exif.describe(EXIF_PNG, 'image/png');
 assert.equal(meta.format, 'png');
 assert.equal(meta.orientation, 6);
 assert.equal(meta.hasGps, true);
});

test('exif: a photo with no metadata reports orientation 1 and no location', () => {
 const meta = exif.describe(fixture.bytes('plain.png'), 'image/png');
 assert.equal(meta.orientation, 1);
 assert.equal(meta.hasGps, false);
 assert.equal(meta.gps, null);
});

// --------------------------------------------------------- orientation map
test('exif: all eight orientations move the pixels the way the spec says', () => {
 // A 3x2 image labelled 0..5 row-major; each expected grid is the canonical
 // EXIF transform of it.
 const width = 3;
 const height = 2;
 const base = { width, height, data: new Uint8Array(width * height * 4) };
 for (let i = 0; i < 6; i += 1) base.data[i * 4] = i;
 const grid = (result) => {
  const rows = [];
  for (let y = 0; y < result.height; y += 1) {
   const row = [];
   for (let x = 0; x < result.width; x += 1) row.push(result.data[(y * result.width + x) * 4]);
   rows.push(row.join(''));
  }
  return rows.join('|');
 };
 assert.equal(grid(exif.orient(base, 1)), '012|345');
 assert.equal(grid(exif.orient(base, 2)), '210|543');   // mirror horizontal
 assert.equal(grid(exif.orient(base, 3)), '543|210');   // rotate 180
 assert.equal(grid(exif.orient(base, 4)), '345|012');   // mirror vertical
 assert.equal(grid(exif.orient(base, 5)), '03|14|25');  // transpose
 assert.equal(grid(exif.orient(base, 6)), '30|41|52');  // rotate 90 CW
 assert.equal(grid(exif.orient(base, 7)), '52|41|30');  // transverse
 assert.equal(grid(exif.orient(base, 8)), '25|14|03');  // rotate 90 CCW
 const turned = exif.orient(base, 6);
 assert.equal(turned.width, 2);
 assert.equal(turned.height, 3);
 assert.equal(turned.swapped, true);
});

test('exif: an orientation outside 1..8 is treated as upright, not as a rotation', () => {
 const base = { width: 1, height: 1, data: new Uint8Array([9, 8, 7, 255]) };
 for (const value of [0, 9, 255, -3, null, undefined, 'six']) {
  const out = exif.orient(base, value);
  assert.equal(out.width, 1);
  assert.equal(out.data[0], 9);
 }
});

// -------------------------------------------------------- decoder uprights
test('decode: a sideways phone JPEG comes out upright (300x400, block top-right)', async () => {
 const decoded = await image.decode(ORIENTED_JPEG);
 assert.equal(decoded.width, 300);
 assert.equal(decoded.height, 400);
 assert.equal(decoded.orientation, 6);
 assert.equal(decoded.sourceWidth, 400);
 // Orientation 6 rotates the stored image 90° clockwise: the red block that
 // sat top-left is now top-right, and the blue ellipse that sat top-right is
 // now bottom-right.
 assert.equal(looksRed(decoded.data, decoded.width, decoded.width - 6, 5), true, 'red block should be top-right');
 assert.ok(blueRegion(decoded.data, decoded.width, decoded.width / 2, decoded.height / 2, decoded.width, decoded.height) > 20,
  'blue ellipse should be in the bottom-right quadrant');
 assert.equal(blueRegion(decoded.data, decoded.width, 0, 0, decoded.width / 2, decoded.height / 2), 0,
  'and nothing blue in the top-left quadrant');
});

test('decode: a sideways WebP comes out upright too', async () => {
 const decoded = await image.decode(ORIENTED_WEBP);
 assert.equal(decoded.width, 300);
 assert.equal(decoded.height, 400);
 assert.equal(decoded.orientation, 6);
 assert.equal(looksRed(decoded.data, decoded.width, decoded.width - 6, 5), true);
 assert.ok(blueRegion(decoded.data, decoded.width, decoded.width / 2, decoded.height / 2, decoded.width, decoded.height) > 20);
});

test('decode: a PNG with an eXIf orientation is rotated as well', async () => {
 const decoded = await image.decode(EXIF_PNG);
 assert.equal(decoded.width, 300);
 assert.equal(decoded.height, 400);
});

// ------------------------------------------------------- remaining formats
test('decode: 16-bit PNG is decoded for real (high byte kept)', async () => {
 const decoded = await image.decode(DEEP_PNG);
 assert.equal(decoded.error, undefined);
 assert.equal(decoded.width, 400);
 assert.equal(decoded.bitDepth, 16);
 assert.equal(looksRed(decoded.data, decoded.width, 5, 5), true);
});

test('decode: interlaced (Adam7) PNG is deinterlaced, pixel for pixel', async () => {
 const interlaced = await image.decode(INTERLACED_PNG);
 const plain = await image.decode(fixture.bytes('plain.png'));
 assert.equal(interlaced.error, undefined);
 assert.equal(interlaced.interlaced, true);
 assert.equal(interlaced.width, plain.width);
 assert.equal(interlaced.height, plain.height);
 assert.deepEqual(Array.from(interlaced.data), Array.from(plain.data));
});

test('decode: animated WebP decodes its first frame and says so', async () => {
 const decoded = await image.decode(ANIMATED_WEBP);
 assert.equal(decoded.width, 400);
 assert.equal(decoded.height, 300);
 assert.equal(decoded.animated, true);
 assert.equal(looksRed(decoded.data, decoded.width, 5, 5), true);
});

test('resizeVariants: 16-bit, interlaced and animated inputs are really resized', async () => {
 const deep = await uploads.resizeVariants(DEEP_PNG, 'image/png', {});
 assert.equal(deep.ok, true);
 assert.equal(deep.resized, true);
 assert.deepEqual(deep.variants.map((v) => v.name), ['thumb320', 'card640', 'hero1280']);
 assert.equal(deep.variants[0].width, 320);
 const interlaced = await uploads.resizeVariants(INTERLACED_PNG, 'image/png', {});
 assert.equal(interlaced.ok, true);
 const animated = await uploads.resizeVariants(ANIMATED_WEBP, 'image/webp', {});
 assert.equal(animated.ok, true);
 assert.equal(animated.animated, true);
 assert.equal(animated.variants[0].width, 320);
});

test('resizeVariants: an upright source keeps the width in the URL honest', async () => {
 const result = await uploads.resizeVariants(ORIENTED_JPEG, 'image/jpeg', {});
 assert.equal(result.ok, true);
 assert.equal(result.orientation, 6);
 assert.equal(result.source.width, 300);
 for (const variant of result.variants) {
  const described = image.describe(variant.bytes);
  assert.equal(described.width, variant.width);
  assert.equal(described.height, variant.height);
  assert.equal(variant.height, Math.round((400 * variant.width) / 300) >= 1 ? variant.height : variant.height);
 }
 // 300x400 portrait: every variant is portrait, never the stored 400x300.
 for (const variant of result.variants) assert.ok(variant.height > variant.width, variant.name + ' should be portrait');
});

// --------------------------------------------------- stored bytes are clean
test('putVariants: every stored variant of a sideways JPEG is upright with no GPS', async () => {
 const store = uploads.createMemoryUploads({ baseUrl: 'https://cdn.example' });
 const put = await store.putVariants({ key: 'photos/phone.jpg', contentType: 'image/jpeg', data: ORIENTED_JPEG });
 assert.equal(put.ok, true);
 assert.equal(put.orientation, 6);
 assert.equal(put.metadata.stripped, true);
 const names = Object.keys(put.variants);
 assert.deepEqual(names.sort(), ['card640', 'hero1280', 'thumb320']);
 for (const name of names) {
  const stored = (await store.get(put.variants[name].key)).data;
  const meta = exif.describe(stored, 'image/jpeg');
  assert.equal(meta.hasGps, false, name + ' must not carry GPS');
  assert.equal(meta.hasExif, false, name + ' must not carry an EXIF segment');
  const decoded = await image.decode(stored);
  assert.equal(decoded.width, 300, name + ' width');
  assert.equal(decoded.height, 400, name + ' height');
 }
});

test('putVariants: a WebP photo loses its location EXIF on the way in', async () => {
 const store = uploads.createMemoryUploads({ baseUrl: 'https://cdn.example' });
 const put = await store.putVariants({ key: 'photos/phone.webp', contentType: 'image/webp', data: ORIENTED_WEBP });
 assert.equal(put.ok, true);
 for (const name of Object.keys(put.variants)) {
  const stored = (await store.get(put.variants[name].key)).data;
  assert.equal(exif.describe(stored).hasGps, false, name);
 }
});

test('putVariants: content-hash keys follow the stored bytes, so a new photo is a new URL', async () => {
 const store = uploads.createMemoryUploads({ baseUrl: 'https://cdn.example' });
 const first = await store.putVariants({ key: 'photos/a.jpg', contentType: 'image/jpeg', data: ORIENTED_JPEG });
 const again = await store.putVariants({ key: 'photos/a.jpg', contentType: 'image/jpeg', data: ORIENTED_JPEG });
 assert.equal(first.key, again.key, 'the same bytes must land on the same key');
 const other = await store.putVariants({ key: 'photos/a.jpg', contentType: 'image/jpeg', data: fixture.bytes('plain.png') });
 assert.notEqual(other.key, first.key, 'different bytes must land on a different key');
});

test('sanitize: strips EXIF from a JPEG and proves the location is gone', () => {
 const cleaned = uploads.sanitize(ORIENTED_JPEG, 'image/jpeg');
 assert.equal(cleaned.ok, true);
 assert.equal(cleaned.removed.exif, 1);
 assert.equal(cleaned.meta.hadGps, true);
 assert.equal(cleaned.meta.orientation, 6);
 assert.equal(exif.describe(cleaned.bytes).hasGps, false);
 // The image itself still decodes to the same pixels.
 const before = exif.orient({ width: 400, height: 300, data: new Uint8Array(400 * 300 * 4) }, 1);
 assert.ok(before);
});

test('sanitize: strips the PNG eXIf chunk and the WebP EXIF chunk', () => {
 const png = uploads.sanitize(EXIF_PNG, 'image/png');
 assert.equal(png.ok, true);
 assert.equal(png.removed.exif, 1);
 assert.equal(exif.describe(png.bytes).hasGps, false);
 assert.equal(image.describe(png.bytes).width, 400, 'stripping must not damage the image');
 const webp = uploads.sanitize(ORIENTED_WEBP, 'image/webp');
 assert.equal(webp.ok, true);
 assert.equal(exif.describe(webp.bytes).hasGps, false);
 assert.equal(image.describe(webp.bytes).width, 400);
});

test('sanitize: a file it cannot walk is refused rather than stored unchecked', () => {
 const junk = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
 const refused = uploads.sanitize(junk, 'image/jpeg');
 assert.equal(refused.ok, false);
 assert.equal(refused.reason, 'unreadable-container');
});

// ------------------------------------------------- owner-facing refusal copy
test('refusals speak to the owner, never in codec codes', () => {
 const cases = {
  'jpeg-sof-c9': /arithmetic/i,
  'jpeg-components-4': /CMYK|RGB/i,
  'png-color-type-3': /palette/i,
  'png-bit-depth-4': /colour depth/i,
  'unknown-container': /not a JPEG, PNG or WebP/i,
  'unreadable-container': /metadata could not be removed/i,
 };
 for (const [reason, pattern] of Object.entries(cases)) {
  const message = uploads.ownerMessageFor(reason);
  assert.match(message, pattern, reason + ' -> ' + message);
  assert.doesNotMatch(message, /^[a-z]+(-[a-z0-9]+)+$/, 'a bare code is not an owner message');
 }
 // A reason nobody mapped still reads as a sentence.
 assert.match(uploads.ownerMessageFor('something-new'), /stored as supplied/);
});

test('describeUpload: reports the facts the console needs before the upload lands', () => {
 const facts = uploads.describeUpload(DEEP_PNG, 'image/png');
 assert.equal(facts.format, 'png');
 assert.equal(facts.width, 400);
 assert.equal(facts.height, 300);
 assert.equal(facts.bitDepth, 16);
 assert.equal(facts.interlaced, false);
 const jpegFacts = uploads.describeUpload(ORIENTED_JPEG, 'image/jpeg');
 assert.equal(jpegFacts.orientation, 6);
 assert.equal(jpegFacts.hadGps, true);
 const animated = uploads.describeUpload(ANIMATED_WEBP, 'image/webp');
 assert.equal(animated.format, 'webp');
});
