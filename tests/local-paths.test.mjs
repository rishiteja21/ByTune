import assert from "node:assert/strict";
import { test } from "node:test";
import { folderCollections, folderHolds, isUnderPath } from "../.test-build/local-paths.mjs";

test("a child folder is under its root at any depth", () => {
  assert.equal(isUnderPath("D:\\Music\\English\\Pop", "D:\\Music"), true);
  assert.equal(isUnderPath("D:\\Music\\English", "D:\\Music"), true);
});

test("the root itself counts as under (a folder entry covers its own path)", () => {
  assert.equal(isUnderPath("D:\\Music", "D:\\Music"), true);
});

test("siblings and unrelated drives are not under", () => {
  assert.equal(isUnderPath("D:\\Music\\English", "D:\\Music\\Hindi"), false);
  assert.equal(isUnderPath("E:\\Music\\English", "D:\\Music"), false);
  assert.equal(isUnderPath("D:\\MusicX\\a.mp3", "D:\\Music"), false);
});

test("prefix sharing must not pass without a separator", () => {
  assert.equal(isUnderPath("D:\\Music2\\a.mp3", "D:\\Music"), false);
});

test("matching is case-insensitive (Windows paths, same as track-id hashing)", () => {
  assert.equal(isUnderPath("d:\\music\\english\\song.mp3", "D:\\MUSIC"), true);
});

test("posix separators work", () => {
  assert.equal(isUnderPath("/home/user/Music/english/song.mp3", "/home/user/Music"), true);
  assert.equal(isUnderPath("/home/user/MusicX/song.mp3", "/home/user/Music"), false);
});

test("mixed separators (forward-slash root stored by an old version)", () => {
  assert.equal(isUnderPath("D:\\Music\\english\\song.mp3", "D:/Music"), true);
});

test("empty inputs are never under anything", () => {
  assert.equal(isUnderPath("", "D:\\Music"), false);
  assert.equal(isUnderPath("D:\\Music", ""), false);
  assert.equal(isUnderPath(undefined, "D:\\Music"), false);
  assert.equal(isUnderPath("D:\\Music", undefined), false);
});

test("a folder holds what's inside it, except subfolders removed from it", () => {
  const music = { path: "D:\\Music", skip: ["D:\\Music\\Other"] };
  assert.equal(folderHolds(music, "D:\\Music\\English\\a.mp3"), true);
  assert.equal(folderHolds(music, "D:\\Music\\loose.mp3"), true);
  assert.equal(folderHolds(music, "D:\\Music\\Other\\b.mp3"), false);
  assert.equal(folderHolds(music, "d:\\music\\other\\deeper\\c.mp3"), false, "case-insensitive, at any depth");
  assert.equal(folderHolds(music, "D:\\Music\\OtherStuff\\d.mp3"), true, "a sibling sharing the name's start is not removed");
  assert.equal(folderHolds({ path: "D:\\Music" }, "D:\\Music\\Other\\b.mp3"), true);
});

const file = (p) => ({ path: p });
const names = (collections) => collections.map((c) => [c.folder.path, c.files.map((f) => f.path)]);

test("a picked parent whose music is all in its subfolders is not a collection; each subfolder is", () => {
  const folders = [{ path: "D:\\Music" }, { path: "D:\\Music\\English" }, { path: "D:\\Music\\Hindi" }];
  const files = [file("D:\\Music\\English\\a.mp3"), file("D:\\Music\\Hindi\\b.mp3"), file("D:\\Music\\English\\Live\\c.mp3")];
  assert.deepEqual(names(folderCollections(folders, files)), [
    ["D:\\Music\\English", ["D:\\Music\\English\\a.mp3", "D:\\Music\\English\\Live\\c.mp3"]],
    ["D:\\Music\\Hindi", ["D:\\Music\\Hindi\\b.mp3"]],
  ]);
});

test("songs loose in the parent (or in a subfolder added since) show in the parent, and only those", () => {
  const folders = [{ path: "D:\\Music" }, { path: "D:\\Music\\English" }];
  const files = [file("D:\\Music\\English\\a.mp3"), file("D:\\Music\\loose.mp3"), file("D:\\Music\\Korean\\k.mp3")];
  assert.deepEqual(names(folderCollections(folders, files)), [
    ["D:\\Music", ["D:\\Music\\loose.mp3", "D:\\Music\\Korean\\k.mp3"]],
    ["D:\\Music\\English", ["D:\\Music\\English\\a.mp3"]],
  ]);
});

test("a folder with nothing inside it and no folders imported inside still shows (empty, or a drive that's away)", () => {
  assert.deepEqual(names(folderCollections([{ path: "E:\\Empty" }], [])), [["E:\\Empty", []]]);
});

test("a subfolder removed from its parent shows nowhere, even if its songs are still in the index", () => {
  const folders = [{ path: "D:\\Music", skip: ["D:\\Music\\Other"] }, { path: "D:\\Music\\English" }];
  const files = [file("D:\\Music\\English\\a.mp3"), file("D:\\Music\\Other\\o.mp3")];
  assert.deepEqual(names(folderCollections(folders, files)), [["D:\\Music\\English", ["D:\\Music\\English\\a.mp3"]]]);
});
