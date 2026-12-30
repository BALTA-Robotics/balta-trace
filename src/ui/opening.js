// The team's opening (index.html "splash", opening.css): covers the app while it starts.
const LOGO_SEEN_MS = 2020; // from the start of the opening until the last letter stands still
const PULLED_ASIDE_MS = 1850; // the line fills and fades, the logo stands alone for a moment, the page is pulled aside

/** The app is ready: ends the opening once the logo has been seen whole. A click or a key ends it at once (the key still does its work); with less motion the still logo goes after a moment. */
export function endOpening() {
  const el = document.getElementById('splash');
  if (!el) return;
  const end = () => { el.remove(); removeEventListener('keydown', end, true); };
  el.addEventListener('click', end);
  addEventListener('keydown', end, true);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setTimeout(end, 700); return; }
  const out = () => { el.classList.add('out'); setTimeout(end, PULLED_ASIDE_MS); };
  const letter = el.querySelector('.splash-word svg')?.getAnimations()[0];
  if (!letter) { out(); return; }
  // the window is first painted a moment after this script has run: count from when the opening really started
  letter.ready.then(() => setTimeout(out, Math.max(0, LOGO_SEEN_MS - Number(letter.currentTime ?? 0))), end);
  setTimeout(end, 9000); // whatever happens, the app must not stay covered
}
