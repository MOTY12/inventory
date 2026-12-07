export function apiRequestErrorMessage(
  status: number,
  retryAfter: string | null,
  apiMessage?: string,
): string {
  if (status === 429) {
    const seconds = Number(retryAfter);
    return Number.isInteger(seconds) && seconds > 0
      ? `Too many attempts. Please try again in ${seconds} seconds.`
      : "Too many attempts. Please try again shortly.";
  }
  return apiMessage ?? "The request could not be completed.";
}
