/** Missing metadata or an unavailable archive lookup must never authorize file deletion. */
export function hasConfirmedArchive(
  archive: { status: string; file_id?: string | null } | null,
  lookupError: unknown,
): boolean {
  return !lookupError && archive?.status === "sent" && Boolean(archive.file_id);
}
