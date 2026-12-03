/** Missing metadata or an unavailable archive lookup must never authorize file deletion. */
export function hasConfirmedArchive(
  archive: { status: string } | null,
  lookupError: unknown,
): boolean {
  return !lookupError && archive?.status === "sent";
}
