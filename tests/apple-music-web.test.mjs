/**
 * Reading Apple Music's pages (electron/apple-music-web.ts): shared playlist links, the playlist
 * page, the catalog's next page, and the web player's script and token.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AppleMusicFormatError, applePlaylistLink, parseLibraryPlaylists, parsePlaylistPage, parseStorefront, parseTracksPage, webPlayerScriptUrl,
  webPlayerToken,
} from "../.test-build/apple-music-web.mjs";

const fixture = (name) => readFileSync(new URL(`./fixtures/apple-music/${name}`, import.meta.url), "utf8");

test("the storefront and id come out of a shared playlist link, and nothing else", () => {
  const apple = "pl.f4d106fed2bd41149aaacabb233eb5eb";
  const mine = "pl.u-xlyNJ23upBeE6Z";
  for (const [link, storefront, id] of [
    [`https://music.apple.com/us/playlist/todays-hits/${apple}`, "us", apple],
    [`https://music.apple.com/mx/playlist/banshee-on-the-moors/${mine}`, "mx", mine],
    [`  https://music.apple.com/IN/playlist/x/${mine}?l=en-GB&ls  `, "in", mine],
    [`https://music.apple.com/gb/playlist/${apple}`, "gb", apple],
    [`https://embed.music.apple.com/us/playlist/todays-hits/${apple}`, "us", apple],
    [`https://music.apple.com/playlist/todays-hits/${apple}`, "us", apple],
  ]) assert.deepEqual(applePlaylistLink(link), { storefront, id }, link);
  for (const bad of [
    "https://music.apple.com/library/playlist/p.V7VYlqXFvJXN3B",
    "https://music.apple.com/us/album/bby-wow/6796864741",
    `https://music.apple.com.evil.example/us/playlist/x/${apple}`,
    `https://evil.example/music.apple.com/us/playlist/x/${apple}`,
    `javascript:alert(1)//music.apple.com/us/playlist/x/${apple}`,
    `https://music.apple.com/us/playlist/x/pl.../../x`,
    "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M",
    "Artist - Title",
    "",
  ]) assert.equal(applePlaylistLink(bad), null, bad);
});

test("the playlist page gives the name, curator, cover, songs and where the rest are", () => {
  const p = parsePlaylistPage(fixture("playlist-page.html"));
  assert.equal(p.name, "10 Years of Apple Music: Top Songs");
  assert.equal(p.owner, "Apple Music");
  // Apple's own playlist covers keep their crop code ("cc"); a song's template gets "bb".
  assert.match(p.thumb, /^https:\/\/is1-ssl\.mzstatic\.com\/image\/thumb\/.+\/600x600cc\.jpg$/);
  assert.equal(p.total, 3);
  assert.deepEqual(
    p.songs.map(({ thumb, ...s }) => s),
    [
      { title: "Shape of You", artist: "Ed Sheeran", album: "÷ (Deluxe)", duration: 234 },
      { title: "God's Plan", artist: "Drake", album: "Scorpion", duration: 199, explicit: true },
      { title: "Sunflower (Spider-Man: Into the Spider-Verse)", artist: "Post Malone, Swae Lee", album: "Spider-Man: Into the Spider-Verse (Soundtrack From & Inspired by the Motion Picture)", duration: 158 },
    ]
  );
  for (const s of p.songs) assert.match(s.thumb, /\/300x300bb\.jpg$/);
  assert.equal(p.next, "/v1/catalog/us/playlists/pl.c125e4b2998a4015abbe6b9ae90d5479/tracks?l=en-US&offset=300");
});

/** The fixture page with its embedded data changed. */
function pageWith(change) {
  const page = fixture("playlist-page.html");
  const re = /(<script type="application\/json" id="serialized-server-data">)([\s\S]*?)(<\/script>)/;
  const data = JSON.parse(re.exec(page)[2]);
  change(data.data[0].data);
  return page.replace(re, (_m, open, _json, close) => open + JSON.stringify(data) + close);
}

test("a short playlist has no next page, an empty one no songs, and an unknown page is a format error", () => {
  assert.equal(parsePlaylistPage(pageWith((d) => delete d.nextIntent)).next, null);
  const empty = parsePlaylistPage(pageWith((d) => (d.sections = d.sections.filter((s) => s.itemKind !== "trackLockup"))));
  assert.deepEqual([empty.name, empty.songs, empty.total], ["10 Years of Apple Music: Top Songs", [], 0]);
  assert.throws(() => parsePlaylistPage("<html>Not Found</html>"), AppleMusicFormatError);
  assert.throws(() => parsePlaylistPage('<script type="application/json" id="serialized-server-data">{nope</script>'), AppleMusicFormatError);
  assert.throws(() => parsePlaylistPage('<script type="application/json" id="serialized-server-data">{"data":[{"data":{"sections":[]}}]}</script>'), AppleMusicFormatError);
});

test("the catalog's next page gives its songs and the path after it", () => {
  const page = parseTracksPage(JSON.parse(fixture("catalog-tracks.json")));
  assert.deepEqual(
    page.songs.map(({ thumb, ...s }) => s),
    [
      { title: "Sweet Child O' Mine", artist: "Guns N' Roses", album: "Appetite For Destruction (Super Deluxe)", duration: 356 },
      { title: "Cover Me Up", artist: "Morgan Wallen", album: "Dangerous: The Double Album (Bonus)", duration: 294 },
      { title: "deja vu", artist: "Olivia Rodrigo", album: "SOUR", duration: 216, explicit: true },
    ]
  );
  for (const s of page.songs) assert.match(s.thumb, /^https:\/\/is1-ssl\.mzstatic\.com\/.+\/300x300bb\.jpg$/);
  assert.equal(page.next, "/v1/catalog/us/playlists/pl.c125e4b2998a4015abbe6b9ae90d5479/tracks?l=en-US&offset=400");
  assert.deepEqual(parseTracksPage({ data: [] }), { songs: [], next: null });
  assert.throws(() => parseTracksPage({ errors: [{ status: "401" }] }), AppleMusicFormatError);
});

test("the web player's script is found on the page, and its own token among the others in it", () => {
  assert.match(webPlayerScriptUrl(fixture("playlist-page.html")), /^https:\/\/music\.apple\.com\/assets\/index~[\w-]+\.js$/);
  assert.equal(webPlayerScriptUrl("<html></html>"), null);
  const jwt = (claims) =>
    [{ typ: "JWT", alg: "ES256", kid: "X" }, claims].map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".") + ".c2ln";
  const web = jwt({ iss: "AMPWebPlay", iat: 1796164378, exp: 1802242378, root_https_origin: ["apple.com"] });
  const script = `const Do="2646.9.0",x="${jwt({ iss: "5IKPP2IECQ", exp: 1 })}",$a="${web}",y="${jwt({ iss: "M62YD85FTQ" })}";`;
  assert.deepEqual(webPlayerToken(script), { token: web, expiresAt: 1802242378000 });
  assert.equal(webPlayerToken(`const a="${jwt({ iss: "someone else" })}",b="eyJnot.a.token"`), null);
});

// Hand-written in the shapes Apple's documented library endpoints answer with: they need a signed-in
// account to capture, so these aren't live captures (like the Spotify library fixtures).
test("a connected account's library playlists: playlists only, with covers sized, and the next page", () => {
  const page = parseLibraryPlaylists({
    next: "/v1/me/library/playlists?offset=100",
    data: [
      { id: "p.V7VYlqXFvJXN3B", type: "library-playlists", attributes: { name: "Road trip", artwork: { url: "https://is1-ssl.mzstatic.com/image/thumb/x/{w}x{h}bb.jpg" } } },
      { id: "p.AbCdEfGh123", type: "library-playlists", attributes: { name: "No cover yet" } },
      { id: "p.Folder1", type: "library-playlist-folders", attributes: { name: "A folder" } },
      { id: "../../x", type: "library-playlists", attributes: { name: "Odd id" } },
      { id: "p.NoName", type: "library-playlists", attributes: {} },
    ],
  });
  assert.deepEqual(page, {
    next: "/v1/me/library/playlists?offset=100",
    playlists: [
      { id: "p.V7VYlqXFvJXN3B", name: "Road trip", thumb: "https://is1-ssl.mzstatic.com/image/thumb/x/300x300bb.jpg" },
      { id: "p.AbCdEfGh123", name: "No cover yet" },
    ],
  });
  assert.deepEqual(parseLibraryPlaylists({ data: [] }), { playlists: [], next: null });
  assert.throws(() => parseLibraryPlaylists({ errors: [] }), AppleMusicFormatError);
  // A library playlist's songs ("library-songs") read like the catalog's.
  const songs = parseTracksPage({ data: [{ id: "i.x", type: "library-songs", attributes: { name: "Yellow", artistName: "Coldplay", albumName: "Parachutes", durationInMillis: 266773 } }] });
  assert.deepEqual(songs, { songs: [{ title: "Yellow", artist: "Coldplay", album: "Parachutes", duration: 267 }], next: null });
});

test("the account's storefront is a two-letter code, or a format error", () => {
  assert.equal(parseStorefront({ data: [{ id: "in", type: "storefronts", attributes: { name: "India" } }] }), "in");
  for (const bad of [{ data: [] }, { data: [{ id: "INDIA" }] }, {}, null]) assert.throws(() => parseStorefront(bad), AppleMusicFormatError);
});
