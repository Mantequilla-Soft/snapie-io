/** dhive's RPCError message for a Hive-side failure is often useless (a missing
 *  post reads " category=hivemind"); the real reason is in `jse_info`. */
export function describeRpcError(err: unknown): string {
  const e = err as { message?: string; jse_info?: { extension?: { assertion_expression?: string }; message?: string } } | null;
  const detail = e?.jse_info?.extension?.assertion_expression || e?.jse_info?.message;
  const msg = e?.message?.trim();
  if (detail && (!msg || msg.startsWith('category='))) return detail;
  return detail && msg ? `${msg} (${detail})` : msg || detail || String(err);
}
