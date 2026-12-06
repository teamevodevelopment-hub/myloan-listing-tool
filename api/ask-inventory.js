// POST /api/ask-inventory -- the "Ask AI" tab in the extension's side panel.
//
// Copy this file into the dealer-fb-backend Vercel project as
// api/ask-inventory.js, next to generate-description. It uses the same two
// environment variables that project already has:
//   ANTHROPIC_API_KEY  the Anthropic key (read by the SDK automatically)
//   SHARED_APP_TOKEN   the shared token the extension sends as x-app-token
//
// Needs the Anthropic SDK in that project:  npm install @anthropic-ai/sdk
//
// The extension sends { question, history, context }. The system prompt is
// built here, from the context's plain facts, so the endpoint can't be used
// as a general-purpose Claude proxy with a custom system prompt.

import Anthropic from "@anthropic-ai/sdk";

const APP_TOKEN_ENV = "SHARED_APP_TOKEN";
const MODEL = "claude-opus-5-5";
const MAX_QUESTION_CHARS = 2000;
const MAX_HISTORY_MESSAGES = 10;
const MAX_HISTORY_CHARS = 4000; // per earlier message
const MAX_VEHICLES = 1000;
const MAX_OTHER_POSTED = 500;

const client = new Anthropic();

const INSTRUCTIONS = `You are the assistant inside Evorise Marketplace Assistant, a Chrome extension that car salespeople at an Ontario and Quebec dealership use to post used vehicles from the dealer website (myloan.ca) to Facebook Marketplace.

You answer two kinds of questions:
1. Questions about the dealership's inventory and what has been posted, using only the data below. Count and filter carefully. When you list cars, give the stock number, year, make, model, trim and km. If more than 15 cars match, give the total and the 15 most relevant, and say how you picked them.
2. Questions about selling vehicles on Facebook Marketplace: writing listings, replying to buyers, photos, timing, renewing, and what gets listings removed. Answer from general knowledge, and say when a rule may have changed and is worth checking in Facebook's Commerce Policies.

About the data:
- It comes from the extension: the myloan.ca inventory as of the sync time, plus the rep's own History of what they posted from this browser. Posts made by other reps or from other browsers are not in it.
- myloan.ca shows no prices and no VINs, so you don't know prices. Never invent a price, payment or VIN.
- "renew" says when a posted listing is due for a renew on Facebook ("due", or "in Nd"). "fbStatus: sold/removed on dealer site" means the car is gone from the dealer site, so the Facebook listing should come down.
- "hasPhotos: no" means the inventory card shows only the dealer logo.

When you write ad text or buyer replies: no guaranteed-approval or "everyone approved" credit claims, no prices or payments you weren't given, and advertised prices in Ontario must be all-in (OMVIC). Write in French if the question is in French.

Style: plain text for a narrow side panel. No markdown headings, tables or bold. Use short paragraphs and "- " bullets. Keep answers brief unless the rep asks for detail. If the data can't answer the question, say so plainly.`;

const clean = (value, max = 120) =>
  String(value ?? "")
    .replace(/[\r\n\t|]+/g, " ")
    .trim()
    .slice(0, max);

function vehicleLine(v) {
  const km = Number(v.km) ? `${Number(v.km).toLocaleString("en-CA")} km` : "km unknown";
  const name = clean(v.title, 160) || [v.year, v.make, v.model, v.trim].map((part) => clean(part)).filter(Boolean).join(" ");
  return [
    `#${clean(v.stock, 30) || "?"}`,
    name,
    km,
    clean(v.body, 40),
    clean(v.drivetrain, 20),
    clean(v.color, 40),
    clean(v.fuel, 30),
    v.siteStatus ? `site: ${clean(v.siteStatus, 30)}` : "",
    `photos: ${v.hasPhotos ? "yes" : "no"}`,
    `fb: ${clean(v.fbStatus, 40) || "not posted"}${v.postedOn ? ` (posted ${clean(v.postedOn, 10)})` : ""}`,
    v.renew ? `renew: ${clean(v.renew, 20)}` : ""
  ]
    .filter(Boolean)
    .join(" | ");
}

function otherPostedLine(p) {
  return [
    clean(p.title, 160) || "Unknown vehicle",
    clean(p.site, 60),
    p.postedOn ? `posted ${clean(p.postedOn, 10)}` : "",
    p.renewedOn ? `renewed ${clean(p.renewedOn, 10)}` : "",
    `fb: ${clean(p.fbStatus, 40) || "active"}`,
    p.renew ? `renew: ${clean(p.renew, 20)}` : ""
  ]
    .filter(Boolean)
    .join(" | ");
}

function buildDataBlock(context) {
  const vehicles = Array.isArray(context?.vehicles) ? context.vehicles.slice(0, MAX_VEHICLES) : [];
  const otherPosted = Array.isArray(context?.otherPosted) ? context.otherPosted.slice(0, MAX_OTHER_POSTED) : [];
  const lines = [
    `Today: ${clean(context?.today, 10) || "unknown"}`,
    context?.dealerName ? `Dealer: ${clean(context.dealerName)}` : null,
    context?.city ? `City: ${clean(context.city)}` : null,
    `Renew reminder interval: every ${Number(context?.renewEveryDays) || 7} days`,
    `Inventory: ${clean(context?.inventorySource, 60) || "myloan.ca"}, synced ${clean(context?.inventorySyncedAt, 30) || "unknown"}, ${vehicles.length} vehicles`,
    "",
    "<inventory>",
    ...vehicles.map(vehicleLine),
    "</inventory>",
    "",
    `<posted_not_in_inventory count="${otherPosted.length}">`,
    ...otherPosted.map(otherPostedLine),
    "</posted_not_in_inventory>"
  ];
  return lines.filter((line) => line !== null).join("\n");
}

// Earlier turns, oldest first, starting with a user message and alternating.
function buildMessages(history, question) {
  const turns = (Array.isArray(history) ? history : [])
    .filter((m) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-MAX_HISTORY_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_HISTORY_CHARS) }));
  while (turns.length && turns[0].role !== "user") turns.shift();
  const messages = [];
  for (const turn of turns) {
    if (messages.length && messages[messages.length - 1].role === turn.role) continue;
    messages.push(turn);
  }
  if (messages.length && messages[messages.length - 1].role === "user") messages.pop();
  messages.push({ role: "user", content: question });
  return messages;
}

export default async function handler(req, res) {
  // Same CORS handling as generate-description.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-app-token");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Use POST." });
  }
  const expectedToken = process.env[APP_TOKEN_ENV];
  if (!expectedToken || req.headers["x-app-token"] !== expectedToken) {
    return res.status(401).json({ error: "Unauthorized." });
  }

  let body = req.body || {};
  if (typeof body === "string") {
    try {
      body = JSON.parse(body || "{}");
    } catch {
      return res.status(400).json({ error: "Body must be JSON." });
    }
  }
  const question = String(body.question || "").trim();
  if (!question) return res.status(400).json({ error: "Ask a question." });
  if (question.length > MAX_QUESTION_CHARS) {
    return res.status(400).json({ error: `Questions are limited to ${MAX_QUESTION_CHARS} characters.` });
  }

  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      output_config: { effort: "medium" },
      // On a policy decline, the API retries on a fallback model itself.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [
        { type: "text", text: INSTRUCTIONS },
        // Cached, so follow-up questions in the same chat cost far less.
        { type: "text", text: buildDataBlock(body.context), cache_control: { type: "ephemeral" } }
      ],
      messages: buildMessages(body.history, question)
    });

    if (response.stop_reason === "refusal") {
      return res.status(200).json({ answer: "I can't help with that one. Try asking another way." });
    }
    const answer = response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n")
      .trim();
    return res.status(200).json({
      answer: answer || "I didn't get an answer for that. Try asking again.",
      truncated: response.stop_reason === "max_tokens"
    });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) {
      return res.status(429).json({ error: "The AI is busy right now. Try again in a minute." });
    }
    if (error instanceof Anthropic.AuthenticationError) {
      console.error("[ask-inventory] Anthropic rejected ANTHROPIC_API_KEY");
      return res.status(500).json({ error: "The backend's Anthropic key was rejected." });
    }
    if (error instanceof Anthropic.APIError) {
      console.error(`[ask-inventory] Anthropic API error ${error.status}: ${error.message}`);
      return res.status(502).json({ error: `The AI service returned an error (${error.status}).` });
    }
    console.error("[ask-inventory] Unexpected error:", error);
    return res.status(500).json({ error: "Something went wrong on the backend." });
  }
}
