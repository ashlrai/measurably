import { getApiUrl, getToken } from "./config.js";

export async function syncScore(scoreData) {
  const token = getToken();
  if (!token) throw new Error("Not logged in. Run: measurably login");

  const res = await fetch(`${getApiUrl()}/api/cli-sync`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(scoreData),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Sync failed (${res.status}): ${text}`);
  }

  return res.json();
}

export async function getStats() {
  const token = getToken();
  if (!token) throw new Error("Not logged in. Run: measurably login");

  const res = await fetch(`${getApiUrl()}/api/sessions?limit=7`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) throw new Error(`Failed to fetch stats (${res.status})`);
  return res.json();
}
