import { memo, type Ref } from "react";
import {
  Archive,
  Check,
  Clock,
  Inbox,
  Star,
  StarOff,
  type LucideIcon,
} from "lucide-react";
import { Mark } from "./bits";

const looks = {
  done: [Check, "Done"],
  archive: [Archive, "Archive"],
  inbox: [Inbox, "Move to inbox"],
  later: [Clock, "Remind me"],
  star: [Star, "Star"],
  unstar: [StarOff, "Remove star"],
} satisfies Record<string, [LucideIcon, string]>;
export type Look = keyof typeof looks;

/**
 * What lies under the rows of a list. useSwipe puts a copy of one of these
 * where a finger moves a row away, so React never touches this again.
 */
export const Swipes = memo(function Swipes({
  ref,
}: {
  ref: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={ref} aria-hidden inert className="swipes">
      {(Object.keys(looks) as Look[]).map((look) => {
        const [Icon, word] = looks[look];
        return (
          <div key={look} data-look={look} hidden className="swipe">
            <Icon size={22} strokeWidth={1.9} />
            {word}
          </div>
        );
      })}
      <div className="pull">
        <Mark className="size-6" />
      </div>
    </div>
  );
});
