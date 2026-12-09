/**
 * The header of a playlist page that isn't one of the listener's own (a YouTube playlist, a
 * Spotify or imported one): the cover full-bleed, its title, credit and metadata lines over it,
 * and the page's buttons below.
 */
import type { ReactNode } from "react";
import { ListMusic } from "lucide-react";
import { FitText } from "./FitText";
import { PAGE_TITLE_SIZE, titleStep } from "../lib/format";
import { upgradeArtwork } from "../lib/artwork";
import { DitherGlow } from "./DitherGlow";
import { rgbOf, SURFACE, type Rgb } from "../lib/ditherGlow";

/** A round button and the Play pill, as the header draws them. */
export const HERO_ROUND =
  "w-11 h-11 grid place-items-center rounded-full bg-black/45 border border-white/10 text-white backdrop-blur-sm hover:bg-black/60 transition-all active:scale-[0.98] disabled:opacity-40";
export const HERO_PILL =
  "inline-flex items-center gap-2 h-11 px-6 rounded-full bg-black/45 border border-white/10 text-[14.5px] font-semibold text-white backdrop-blur-sm hover:bg-black/60 transition-all active:scale-[0.98] disabled:opacity-40";

/** The empty tile's grey (the ink at 4% over the panel), under a page with no cover. */
const EMPTY_TILE: Rgb = [22.7, 22.7, 24.6];

/**
 * The page's colour ("r g b") over its hero's cover, thickening down the hero to the colour itself at
 * its foot, where the page takes over: [y, alpha] stops. Then, under the hero, that colour carrying on
 * and fading into the panel behind the page's content (index.css .page-fade). Drawn by DitherGlow: the
 * shade see-through over the cover, whose own detail scatters the blend (solid over the empty tile when
 * there's no cover); the fade solid, the panel's colour mixed in. As CSS gradients both stepped a shade
 * at a time.
 */
export function PageShade({ color, stops, bare }: { color: string; stops: ReadonlyArray<readonly [number, number]>; bare?: boolean }) {
  const rgb = rgbOf(color);
  return (
    <>
      <DitherGlow
        className="absolute inset-0"
        spec={{ blur: 0, base: bare ? EMPTY_TILE : undefined, under: [{ kind: "linear", angle: 180, stops: stops.map(([at, alpha]) => ({ at, color: rgb, alpha })) }] }}
      />
      <DitherGlow
        className="page-fade"
        spec={{
          blur: 0,
          base: SURFACE,
          under: [
            {
              kind: "linear",
              angle: 180,
              stops: [
                { at: 0, color: rgb, alpha: 1 },
                { at: 0.45, color: rgb, alpha: 0.55 },
                { at: 1, color: rgb, alpha: 0 },
              ],
            },
          ],
        }}
      />
    </>
  );
}

/** How the playlist and album heroes thicken their colour down the cover. */
export const HERO_SHADE = [
  [0, 0.2],
  [0.5, 0.45],
  [0.8, 0.9],
  [1, 1],
] as const;

export function PlaylistHero({
  thumb,
  shade,
  title,
  credit,
  meta,
  children,
}: {
  thumb?: string;
  /** the page's colour ("r g b"), over the cover */
  shade: string;
  title: string;
  credit?: string;
  meta?: string;
  children: ReactNode;
}) {
  return (
    <div className="relative -mx-10 overflow-hidden">
      <div className="absolute inset-0">
        {thumb ? (
          <img src={upgradeArtwork(thumb, 1200)} alt="" className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full bg-ink-hi/[0.04] grid place-items-center">
            <ListMusic className="w-12 h-12 text-ink-hi/30" />
          </div>
        )}
        <PageShade color={shade} stops={HERO_SHADE} bare={!thumb} />
      </div>

      <div className="relative flex flex-col items-center text-center px-8 pt-[244px] pb-5">
        <h1
          className={`font-display ${PAGE_TITLE_SIZE[titleStep(title)]} leading-[1.2] font-extrabold tracking-[-0.03em] text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.55)] break-words max-w-3xl`}
        >
          {title}
        </h1>
        {credit && (
          <div className="text-[15px] font-medium text-accent mt-2 drop-shadow-[0_1px_6px_rgba(0,0,0,0.5)] min-w-0 max-w-full">
            <FitText text={credit} />
          </div>
        )}
        {meta && (
          <div className="text-[12px] font-semibold uppercase tracking-[0.14em] text-white/70 mt-1.5 drop-shadow-[0_1px_6px_rgba(0,0,0,0.5)]">
            {meta}
          </div>
        )}
        <div className="flex items-center justify-center gap-2.5 mt-4">{children}</div>
      </div>
    </div>
  );
}
