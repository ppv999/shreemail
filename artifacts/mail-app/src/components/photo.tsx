import { crops, type Name } from "@/lib/photos";
import { cn } from "@/lib/utils";

/**
 * One of the three dog photographs. Their backdrop is the colour of `.night`,
 * so on that colour a picture has no visible edge.
 */
export function Photo({
  name,
  tall,
  alt = "",
  first,
  className,
}: {
  name: Name;
  /** The screens that get the upright crop, if not the usual ones. */
  tall?: string;
  alt?: string;
  /** Load at once: it is what the visitor sees first. */
  first?: boolean;
  className?: string;
}) {
  const crop = crops(import.meta.env.BASE_URL, name);
  return (
    <picture className="absolute inset-0">
      <source media={tall ?? crop.tall.media} srcSet={crop.tall.srcSet} />
      <img
        srcSet={crop.wide.srcSet}
        sizes={crop.wide.sizes}
        src={crop.wide.src}
        alt={alt}
        fetchPriority={first ? "high" : undefined}
        loading={first ? undefined : "lazy"}
        decoding="async"
        className={cn("relative size-full object-cover", className)}
      />
    </picture>
  );
}
