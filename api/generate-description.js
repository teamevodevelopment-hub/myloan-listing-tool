// Vercel serverless function. Holds the real Anthropic API key as a
// server-side environment variable -- it never ships inside the Chrome
// extension. The extension calls this endpoint instead of calling
// Anthropic directly.
//
// Required environment variables (set in the Vercel dashboard, never in
// this file):
//   ANTHROPIC_API_KEY  -- your real Anthropic key
//   SHARED_APP_TOKEN    -- any random string you invent. The extension
//                          sends this in a header so random people who
//                          find this URL can't use it to burn your
//                          Anthropic credits. It's a much lower-stakes
//                          secret than the Anthropic key itself -- if it
//                          leaks, worst case is someone can generate
//                          descriptions through your backend, not access
//                          your Anthropic account directly.

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-app-token");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const appToken = req.headers["x-app-token"];
  if (!process.env.SHARED_APP_TOKEN || appToken !== process.env.SHARED_APP_TOKEN) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const vehicle = req.body?.vehicle;
  if (!vehicle) {
    return res.status(400).json({ error: "Missing vehicle data" });
  }

  const featureList = (vehicle.features || []).join(", ");

  const prompt = `You are writing two short paragraphs for a car dealership Facebook Marketplace listing.

Vehicle: ${vehicle.year} ${vehicle.make} ${vehicle.model} ${vehicle.trim}
Features: ${featureList}

Write:
1. A short, upbeat English paragraph (2-3 sentences) summarizing these features for a buyer.
2. The same paragraph translated naturally into French (not a literal word-for-word translation, but consistent in meaning with the English one).

Respond ONLY with JSON in this exact shape, no other text:
{"en": "...", "fr": "..."}`;

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01"
        // No "anthropic-dangerous-direct-browser-access" header needed here --
        // this request comes from a Node server, not a browser.
      },
      body: JSON.stringify({
        model: "claude-sonnet-5",
        max_tokens: 500,
        messages: [{ role: "user", content: prompt }]
      })
    });

    if (!response.ok) {
      const detail = await response.text();
      return res
        .status(response.status)
        .json({ error: `Anthropic API error: ${response.status}`, detail });
    }

    const data = await response.json();
    const textBlock = data.content.find((block) => block.type === "text");
    const cleaned = (textBlock?.text || "").replace(/```json|```/g, "").trim();
    const summaries = JSON.parse(cleaned);

    return res.status(200).json({ summaries });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
