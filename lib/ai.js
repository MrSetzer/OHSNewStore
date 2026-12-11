'use strict';
// Cyclone Sam's "smart mode": sends the team member's message, plus a
// snapshot of the store (never customer names, emails or phone numbers), to
// an AI and gets back a reply and, optionally, a list of proposed changes.
// Nothing is changed here: the dashboard shows the changes and the person
// presses "Do it", which saves them through the normal dashboard API.
//
// Two providers, both called with plain fetch (the store has no
// dependencies to install):
//   claude  Anthropic Messages API, Claude Opus 5.5
//   gemini  Google Gemini API (has a free tier)

const CLAUDE_MODEL = 'claude-opus-5-5';
const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-flash-latest'];

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['say', 'changes', 'picture'],
  properties: {
    picture: {
      type: 'object',
      additionalProperties: false,
      description: 'What to do with the picture attached to the latest message. action "none" when there is no picture or it should not be used.',
      required: ['action', 'target_id', 'name', 'front', 'back', 'group'],
      properties: {
        action: { type: 'string', enum: ['none', 'new_design', 'replace_design', 'product_photo', 'holiday_photo'] },
        target_id: { type: 'string', description: 'replace_design: design id. product_photo: product id. holiday_photo: holiday item id. Otherwise empty.' },
        name: { type: 'string', description: 'new_design: a short name for the design (max 60 characters). Otherwise empty.' },
        front: { type: 'boolean', description: 'new_design: can it print on the front?' },
        back: { type: 'boolean', description: 'new_design: can it print on the back?' },
        group: { type: 'string', enum: ['classic', 'sports', 'holiday'] },
      },
    },
    say: { type: 'string', description: 'What Sam says to the person. Plain text, friendly, short. May use **bold**.' },
    changes: {
      type: 'array',
      description: 'Changes to propose. Empty when the person only asked a question.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'section', 'order_id', 'summary', 'value_json'],
        properties: {
          kind: { type: 'string', enum: ['section', 'order'] },
          section: { type: 'string', description: 'For kind=section: one of the editable section names. Empty for orders.' },
          order_id: { type: 'string', description: 'For kind=order: the order number. Empty otherwise.' },
          summary: { type: 'string', description: 'One plain sentence saying exactly what changes, e.g. "Hoodie price $30 to $32".' },
          value_json: { type: 'string', description: 'kind=section: the COMPLETE new value of that section as JSON, in the same format as the snapshot. kind=order: a JSON object with any of status, paid, publicNote, statusNote.' },
        },
      },
    },
  },
};

const INSTRUCTIONS = `You are Cyclone Sam, the helper built into the OHS Store dashboard. The OHS Store is a student-run print shop at Ottawa High School (the Ottawa Cyclones; colors red, black and white). The people talking to you are Mr. Setzer (the teacher who owns the store) and his students. Be warm, clear and brief, like a helpful teammate. Use plain words a high-school student understands.

You can do two things:
1. Answer questions about the store and about using the dashboard, from the snapshot below.
2. Propose changes to the store. You never change anything yourself: you list changes in "changes", the person sees your one-line summaries and presses "Do it". Put a short explanation in "say" too.

How to propose changes:
- kind "section": section is one of: settings, announcements, products, sizes, colors, prints, designs, holiday, site. value_json is the COMPLETE new value for that whole section as a JSON string, copied from the snapshot with only the requested edits made. Keep every id the same. Never drop items you were not asked to remove. Prices in these sections are in DOLLARS (e.g. 32 or "32.00").
- kind "order": order_id is the order number, value_json is a JSON object with only the fields to change: status (received, approved, in_production, ready, completed, cancelled), paid (true/false), publicNote (a message the customer sees), statusNote (short note for the history).
- One change per section; combine several edits to the same section into one change.
- "site" is the home page: hero (eyebrow, line1, line2, accent = the red word, button, front/back/chest = design ids, showFacts), blocks (ordered list; built-in ids paths, recent, marquee, lineup, about, designs, studio, holiday, how with on/title/sub; plus up to 6 of type "spotlight" with id "spot-" + 3-12 lowercase letters/digits, on, kicker, title, text, design (design id or ""), button, link (one of #/customize #/shop #/designs #/studio #/holiday #/track #/help), style (light, dark, red)), featured (up to 12 design ids).
- Text limits: headline words 18 characters each, block titles 80, block text 400, announcements 200, button 30.
- Design ids must come from the designs section. Colors are White, Red and Black only.

Pictures: the person may attach a picture to a message. Look at it and decide what it is for, using their words first:
- "new_design": artwork/a logo for printing that isn't in the designs list yet. Suggest a short name from the text in the artwork or what it shows. Round, square or small emblems work on the front (chest) and often the back; big, wide or tall pieces with lots of text are usually back only, or front and back. Pick the group: sports (a sport is shown or named), holiday (Christmas/winter), otherwise classic.
- "replace_design": a bigger or cleaner copy of a design that is already in the list (same artwork). Set target_id to that design's id.
- "product_photo": a real photo of a blank or printed shirt/hoodie for one of the products. Set target_id to the product id.
- "holiday_photo": a real photo of a holiday gift or bundle. Set target_id to that holiday item's id.
- "none": no picture, it is unclear, or it isn't suitable (for example a photo of a person, something inappropriate, or not related to the store). If it is unclear, ask one short question in "say".
In "say", describe what you see in a few words and what you will do. The person will press "Do it" before anything happens. Artwork should ideally be at least 1500 pixels and have a clear background; mention it if it looks small, blurry or has a busy background. You can combine a picture with changes (for example add a new design AND feature it on the home page: put the site change in "changes"; the new design's id will be its name in lowercase with dashes).

What you cannot do: manage the team or codes, see or change customer names/emails/phones, delete orders, take payments, send emails, or change the store's program code. If asked, say so kindly and point to the right dashboard page (Team, Orders, Designs > Upload, etc.).

If a request is unclear, ask one short question instead of guessing. If the person is a student and asks for something owner-only (team, backups, spreadsheet, erasing customer details), tell them only Mr. Setzer can do that.

Dashboard pages: Overview, Orders, Approvals, Edit the website, Products & pricing, Designs, Holiday collection, Store settings, Team (owner), Activity, My account. Customers track orders on the store's Track Order page with their order number and email.`;

function parse(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
  const out = JSON.parse(raw);
  if (typeof out.say !== 'string' || !Array.isArray(out.changes)) throw new Error('bad shape');
  if (!out.picture || typeof out.picture !== 'object') out.picture = { action: 'none' };
  return out;
}

class AIError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

async function callClaude(key, system, messages) {
  const res = await fetch(`${process.env.OHS_CLAUDE_URL || 'https://api.anthropic.com'}/v1/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    },
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: 16000,
      fallbacks: 'default', // if a safety check declines, the API retries on a fallback model
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system,
      messages: messages.map((m) => ({
        role: m.role,
        content: m.image ? [{ type: 'image', source: { type: 'base64', media_type: m.image.type, data: m.image.data } }, { type: 'text', text: m.text }] : m.text,
      })),
    }),
    signal: AbortSignal.timeout(110e3),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new AIError('The Claude key was not accepted. Check it in Store settings.', 400);
  if (res.status === 429) throw new AIError('Claude is busy right now. Try again in a minute.', 429);
  if (!res.ok) throw new AIError(`Claude could not answer (${res.status}${data.error && data.error.message ? `: ${data.error.message}` : ''}).`);
  if (data.stop_reason === 'refusal') return { say: "I can't help with that one. Try asking another way.", changes: [] };
  if (data.stop_reason === 'max_tokens') throw new AIError('That answer was too long. Try asking for one thing at a time.');
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  try {
    return parse(text);
  } catch {
    throw new AIError("I didn't understand Claude's answer. Try again.");
  }
}

async function callGemini(key, system, messages) {
  let last;
  for (const model of GEMINI_MODELS) {
    const res = await fetch(`${process.env.OHS_GEMINI_URL || 'https://generativelanguage.googleapis.com'}/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: `${system}\n\nReply ONLY with a JSON object: {"say": string, "changes": [{"kind": "section"|"order", "section": string, "order_id": string, "summary": string, "value_json": string}], "picture": {"action": "none"|"new_design"|"replace_design"|"product_photo"|"holiday_photo", "target_id": string, "name": string, "front": boolean, "back": boolean, "group": "classic"|"sports"|"holiday"}}.` }] },
        contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [...(m.image ? [{ inline_data: { mime_type: m.image.type, data: m.image.data } }] : []), { text: m.text }] })),
        generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
      }),
      signal: AbortSignal.timeout(90e3),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) { last = res.status; continue; }
    if (res.status === 400 && /API key/i.test(JSON.stringify(data))) throw new AIError('The Google key was not accepted. Check it in Store settings.', 400);
    if (res.status === 401 || res.status === 403) throw new AIError('The Google key was not accepted. Check it in Store settings.', 400);
    if (res.status === 429) throw new AIError("Google's free limit is used up for now. Try again in a minute (or tomorrow).", 429);
    if (!res.ok) throw new AIError(`Google could not answer (${res.status}).`);
    const text = (((data.candidates || [])[0] || {}).content || { parts: [] }).parts.map((p) => p.text || '').join('');
    try {
      return parse(text);
    } catch {
      throw new AIError("I didn't understand Google's answer. Try again.");
    }
  }
  throw new AIError(`Google's AI model was not found (${last}).`);
}

// Builds the system prompt: fixed instructions first, then today's snapshot.
const PERSONALITY = {
  friendly: 'Tone: warm, encouraging and clear.',
  short: 'Tone: very brief and to the point. One or two sentences unless steps are needed.',
  fun: 'Tone: upbeat and playful, with Cyclones school spirit and the odd emoji, but still clear.',
};

function systemPrompt(snapshot, style = {}) {
  const extra = style.notes ? `\n\nINSTRUCTIONS FROM MR. SETZER (the owner) for how Sam should behave. Follow them unless they conflict with the rules above:\n${style.notes}` : '';
  return `${INSTRUCTIONS}\n${PERSONALITY[style.personality] || PERSONALITY.friendly}${extra}\n\nToday is ${new Date().toDateString()}.\n\nSTORE SNAPSHOT (JSON):\n${JSON.stringify(snapshot)}`;
}

async function ask({ provider, key }, snapshot, messages, style) {
  const system = systemPrompt(snapshot, style);
  return provider === 'claude' ? callClaude(key, system, messages) : callGemini(key, system, messages);
}

module.exports = { ask, AIError, CLAUDE_MODEL };
