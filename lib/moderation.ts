import config from './config.ts';

/**
 * Check card text against the OpenAI Moderation API.
 * Returns true if the text is flagged as inappropriate.
 * Silently returns false (never blocks) if the API key is not configured or the request fails.
 */
export async function checkContentModeration(text: string | null | undefined): Promise<boolean> {
  if (!config.moderationApiKey || !text || !text.trim()) return false;
  try {
    const response = await fetch('https://api.openai.com/v1/moderations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.moderationApiKey}`
      },
      body: JSON.stringify({ input: text.trim() }),
      // Bounded: this runs while the request holds one of the few render slots.
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return false;
    const data = (await response.json()) as { results?: { flagged?: boolean }[] };
    return !!(data.results && data.results[0] && data.results[0].flagged);
  } catch {
    return false;
  }
}
