# On a phone

ShreeMail adapts by input, not by device name. Where the primary pointer is a finger (`pointer: coarse`), keyboard hints stay hidden, touch targets grow to at least 44 px, and rows move with the finger. Pressing a non-typing key on a tablet keyboard brings keyboard hints back (`src/lib/touch.ts`).

## One action to each side

| Screen      | Swipe left                             | Swipe right        | Pull down |
| ----------- | -------------------------------------- | ------------------ | --------- |
| Gmail       | Archive (or Move to inbox in Archived) | Star / Remove star | Refresh   |
| Trial inbox | Done (or Move to inbox)                | Remind me          | Refresh   |
| Demo        | Done                                   | Star / Remove star | —         |

Each direction has **exactly one action**. There is no second threshold for a longer swipe, no half-swipe drawer of hidden buttons, and no pause-and-tap step. Just as a computer uses one key per decision, a phone uses one clean motion — you never overshoot into Trash when you meant Archive, and anything that leaves the list offers an **Undo** notice at the bottom.

### How swipes stay smooth

`src/hooks/use-swipe.ts` listens directly to touch events (`touchstart`, `touchmove`, `touchend`, `touchcancel`) and writes `translate3d` straight to the row element on the compositor. React is only called once a swipe commits.

- **Scroll and system Back come first.** The finger must move 9 px before the row decides whether it owns the gesture; vertical moves (`|dy| > |dx| × 0.8`) stay with native scrolling. Gestures starting within 24 px of either screen edge are ignored so the phone's own Back swipe keeps working. Pinching (a second finger) or a zoomed viewport (`visualViewport.scale > 1.01`) cancels the swipe.
- **Arming and flicking.** Dragging past 34% of the list width (capped at 132 px) arms the action (and vibrates lightly on Android). Letting go while armed commits unless the finger reversed sharply (`speed <= -0.3 px/ms`); a quick flick (`speed > 0.4 px/ms` and `far > 40 px`) commits even before the arm mark.
- **Closing the gap.** When a swiped row leaves the list, a non-interactive ghost finishes flying off while the rows below slide up smoothly on the next layout pass.
- **Pull to refresh.** Pulling down at `scrollTop <= 0` reveals the ShreeMail mark with exponential resistance (`92 × (1 - e^(-y/110))`), arms past 64 px, and refreshes the list on release.
- **One-time hint.** `SwipeHint` appears once on touch devices and stores `shreemail.swipes` in `localStorage` as soon as you complete a swipe or tap **OK**.

## Bottom sheets and thumb bar

- **Sheets (`src/components/mail/overlays.tsx`).** Below 768 px, `Window` slides up from the bottom (`max-h-[88%]`) instead of centering a modal. `src/lib/touch.ts` watches `visualViewport` and updates `--seen` when the on-screen keyboard opens so sheets and composers stay visible above it. On touch devices, `Window` avoids auto-focusing search fields on open so the keyboard does not cover choices.
- **Settings sheet (`src/components/mail/settings.tsx`).** On phones, Settings opens as a bottom sheet listing the sections alongside their current state. Tapping a section opens its controls with a Back button at the top.
- **Thumb bar (`src/components/mail/thumb.tsx`).** Open messages place primary actions in a 60 px `ThumbBar` along the bottom edge, and the list places a floating 56 px **Compose** button at bottom-right.
- **Custom Trays (`src/gmail/trays-bar.tsx`).** When trays are displayed in Gmail, they appear as a single horizontally scrollable row above the list (`Inbox` first) with 44 px targets that works down to 320 px and keeps the active tray scrolled into view. Touching and scrolling the tray row is separate from message swipes below it. Long-pressing a tray opens **Edit tray** in Settings.

## Back layers

On coarse-pointer devices, `useBack` (`src/lib/back.ts`) turns each open layer into one `history.pushState({ layer }, "")` step at the same URL, ordered from bottom to top:

`folder` → `tray` → `search` → `selection` → `message` → `writing` → `window` → `detail`

Pressing the phone's Back button or swiping from the screen edge fires `popstate` and closes only the topmost layer — for example, Settings detail → Settings section list → closed, open message → tray list → Inbox. If a layer refuses to close (such as an unsaved draft asking to save or discard), its step is restored. Computers keep normal browser Back behavior.
