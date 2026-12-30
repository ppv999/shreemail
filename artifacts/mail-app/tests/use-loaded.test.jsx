import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { useLoaded } from "@/hooks/use-loaded";

test("code that does not load closes its piece, and is tried again when wanted again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const box = document.createElement("div");
  const root = createRoot(box);
  const load = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ word: "here" });
  const failed = vi.fn();
  function Piece({ wanted }) {
    return <p>{useLoaded(load, wanted, failed)?.word ?? "waiting"}</p>;
  }
  const draw = (wanted) =>
    act(async () => root.render(<Piece wanted={wanted} />));
  await draw(false);
  expect(load).not.toHaveBeenCalled();
  await draw(true);
  expect(failed).toHaveBeenCalledTimes(1);
  expect(box.textContent).toBe("waiting");
  await draw(false);
  await draw(true);
  expect(box.textContent).toBe("here");
  // Closed before it came: nobody is told.
  expect(failed).toHaveBeenCalledTimes(1);
  await draw(false);
  await draw(true);
  expect(load).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
});
