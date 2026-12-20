/** Loads JSON from the app's API. Offline copies are switched off for now (see src/lib/offline). */
export async function loadJson(url: string): Promise<any> {
  const response = await fetch(url);
  const data = await response.json().catch(() => ({ success: false, error: "The server did not answer. Please try again." }));
  if (!response.ok || data?.success === false) throw new Error(data?.error || "Unable to load records. Please try again.");
  return data;
}
