import { cn } from "@/lib/utils";

const file = (name: string, width: number) =>
  `${import.meta.env.BASE_URL}images/shree-${name}-${width}.webp`;

/** The width of each upright crop, for phones and narrow panels. */
const TALL = { fetch: 800, hundreds: 700, asleep: 860 };

/**
 * One of the three dog photographs. Their backdrop is the colour of `.night`,
 * so on that colour a picture has no visible edge.
 */
export function Photo({
  name,
  // Wherever the `wide` styles do not apply.
  tall = "not (((min-width: 768px) and (min-aspect-ratio: 5/4)) or ((min-width: 600px) and (min-aspect-ratio: 3/2)))",
  alt = "",
  first,
  className,
}: {
  name: keyof typeof TALL;
  /** The screens that get the upright crop. */
  tall?: string;
  alt?: string;
  /** Load at once: it is what the visitor sees first. */
  first?: boolean;
  className?: string;
}) {
  return (
    <picture className="absolute inset-0">
      <source media={tall} srcSet={file(name + "-tall", TALL[name])} />
      <img
        srcSet={`${file(name, 1280)} 1280w, ${file(name, 2048)} 2048w`}
        sizes="100vw"
        src={file(name, 2048)}
        alt={alt}
        fetchPriority={first ? "high" : undefined}
        loading={first ? undefined : "lazy"}
        decoding="async"
        className={cn("relative size-full object-cover", className)}
      />
    </picture>
  );
}
