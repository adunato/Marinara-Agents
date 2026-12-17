/** Speaker sprites require AI removal from an Engine with cleanup revision 2 or later. */
export function spriteCleanupEngine(cleanupRevision: number | undefined): "backgroundremover" {
  if (cleanupRevision === undefined || cleanupRevision < 2) throw new Error("AI background remover is unavailable");
  return "backgroundremover";
}
