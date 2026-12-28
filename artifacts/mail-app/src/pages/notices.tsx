import { useEffect, type MouseEvent } from "react";
import { useLocation } from "wouter";
import policy from "./notices.html?raw";

const base = import.meta.env.BASE_URL;
const page = { __html: policy.replaceAll("%BASE_URL%", base) };

/**
 * The privacy policy inside the app. The build also writes the same text as a
 * page of its own, for whoever opens its address, with or without scripts.
 */
export default function Notices() {
  const [, go] = useLocation();
  useEffect(() => {
    document.title = "Privacy policy and terms · ShreeMail";
  }, []);
  /** Stays in the app, so nothing unsent is lost on the way. */
  function follow(e: MouseEvent) {
    const link = (e.target as Element).closest("a");
    if (!link || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    // Another place on this page is the browser's to find.
    if (link.hash && link.pathname === location.pathname) return;
    if (link.origin !== location.origin || /\.\w+$/.test(link.pathname)) return;
    e.preventDefault();
    go(link.pathname.slice(base.length - 1));
  }
  return (
    <div className="contents" onClick={follow} dangerouslySetInnerHTML={page} />
  );
}
