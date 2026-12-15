const DAY_MS = 24 * 60 * 60 * 1000;

export function selectExpired(entries, { days, now = new Date() }) {
  const cutoff = now.getTime() - days * DAY_MS;
  return entries.filter((entry) => {
    const stamp = entry.lastModified instanceof Date ? entry.lastModified.getTime() : NaN;
    return Number.isFinite(stamp) && stamp < cutoff;
  });
}

export async function applyRetention({ storage, days, protectedKey, now = new Date(), log = console }) {
  const entries = await storage.list();
  const expired = selectExpired(entries, { days, now }).filter((entry) => entry.key !== protectedKey);

  for (const entry of expired) {
    await storage.remove(entry.key);
    log.info(`removed ${entry.key}`);
  }

  return { checked: entries.length, deleted: expired.map((entry) => entry.key) };
}
