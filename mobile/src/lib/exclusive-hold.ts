// Mirrors the website's src/lib/exclusive-hold.ts exactly -- a report under
// an active exclusive license is pulled from every public listing (feed,
// detail page) on vozit.net while the hold lasts, so a buyer who paid a
// premium for "exclusive" isn't undercut by the same footage still playing
// free in the app. Must stay in sync with the web version or the app would
// leak footage the website itself is deliberately hiding.
export function excludeExclusiveHoldFilter(): string {
  return `exclusive_hold_until.is.null,exclusive_hold_until.lte.${new Date().toISOString()}`;
}

export function isExclusivelyHeld(exclusiveHoldUntil: string | null | undefined): boolean {
  return !!exclusiveHoldUntil && new Date(exclusiveHoldUntil) > new Date();
}
