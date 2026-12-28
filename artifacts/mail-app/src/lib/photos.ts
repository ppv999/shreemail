// The three dog photographs in public/images. vite.config.ts reads this too:
// the home page asks for its first picture before any script has run.

/** The width of each upright crop, for phones and narrow panels. */
export const TALL = { fetch: 800, hundreds: 700, asleep: 860 };
export type Name = keyof typeof TALL;

/** The same rule as the `wide` styles in index.css. */
const WIDE =
  "((min-width: 768px) and (min-aspect-ratio: 5/4)) or ((min-width: 600px) and (min-aspect-ratio: 3/2))";

/** Both crops of a picture, and the screens each is for. */
export function crops(base: string, name: Name) {
  const file = (crop: string, width: number) =>
    `${base}images/shree-${crop}-${width}.webp`;
  return {
    tall: {
      media: `not (${WIDE})`,
      srcSet: file(name + "-tall", TALL[name]),
    },
    wide: {
      media: WIDE,
      srcSet: `${file(name, 1280)} 1280w, ${file(name, 2048)} 2048w`,
      sizes: "100vw",
      src: file(name, 2048),
    },
  };
}
