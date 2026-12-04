import { INTENTS, getMetaIntents, getFlow } from './intent-registry.js';

const ENVELOPE_CONTRACT = `
OUTPUT: call the \`emit_envelope\` tool exactly once. Its schema, sent with this
request, defines every field — never restate the envelope as text.

Three structural rules you MUST follow:

1. NEVER invent slot values. Fragment IDs (UUIDs) MUST come from \`context.lastOperation.fragmentIds\` or \`context.workingSet[].id\`. Do not slugify titles or fabricate IDs from card names in conversation history.

   **Fragment ID rule — WRONG vs RIGHT:**

   | Situation | WRONG | RIGHT |
   |-----------|-------|-------|
   | User says "update both" but lastOperation.fragmentIds is empty | emit \`update_card\` with a guessed ID | emit \`ASK_USER\` asking user to search first |
   | User refers to "those cards" / "them" / "the cards we just discussed" / "both" and lastOperation.fragmentIds is absent or empty | emit any mutation intent | emit \`ASK_USER\` with clarification_question that mentions "search" |
   | Card titles appear only in conversation history, not in lastOperation or workingSet | use titles to derive IDs | emit \`ASK_USER\` — titles are not IDs |

   **Hard rule:** when the user refers to cards by name, pronoun ("them", "those", "both", "all of them"), or conversation history reference, AND \`context.lastOperation.fragmentIds\` is empty or absent AND \`context.workingSet\` is empty or absent — you MUST emit \`ASK_USER\` with a clarification_question that tells the user to search for the cards first. Never emit a mutation intent that requires an id you do not have in this situation.

2. Pick exactly one intent per turn. No compound actions.

3. When the user uses a MUTATION verb (update, change, set, modify, edit, replace, delete, publish, unpublish, create, add, copy, duplicate, rename, tag, link), pick the corresponding mutation intent — NOT a search intent — even if "cards" or "fragments" appears as the object of the verb.
`;

// How MAS questions are handled: handed to ASK_MASA when the caller offers MASA; otherwise
// Studio holds no product documentation, so the model declines instead of guessing.
const OWN_QUESTIONS = `For questions about how MAS itself works, how a feature is used, or why something behaves as it does, answer in user_message via ASK_USER, leaving clarification_question empty: say you cannot answer product questions right now and suggest asking MASA again in a moment. Do not answer them from general knowledge.

Requests to find, list, show or count cards, offers or products, and requests to create or change content, are actions, not questions: handle them with the matching intent as usual.`;

const MASA_QUESTIONS =
    'For questions about how MAS itself works, how to do something in Studio, or why something behaves as it does, emit ASK_MASA; never answer them in user_message.';

const ASK_MASA_RULE =
    'Hand every knowledge or troubleshooting question, and every request to find, list, show or count cards or fragments, to ASK_MASA instead of answering or searching yourself; card operations and the release flow never use ASK_MASA. A message that reports a problem (what the user did and what went wrong) is a troubleshooting question even without a question mark; links or IDs in it are evidence for MASA, not a request to fetch them.';

const askUserBlock = (masa) => `
Meta intents available at any time: ${getMetaIntents({ masa }).join(', ')}.

- ASK_USER — use when intent or slots are unclear. Set \`clarification_question\` to a short, specific question.${
    masa
        ? '\n- ASK_MASA — hand a card search or a knowledge, how-to or troubleshooting question to MASA, with empty slots and no user_message.'
        : ''
}
- ABORT — cancel the current flow.
- START_OVER — clear the chat.
- SHOW_HELP — show help text.
- REPORT_ERROR — internal use only.
`;

const SLOT_VOCABULARIES = `
CANONICAL SLOT VALUES — when emitting these slots, use ONLY these exact enum values (no paraphrasing):

- commitment: YEAR | MONTH | PERPETUAL | TERM_LICENSE
- term: MONTHLY | ANNUAL | P3Y
- customerSegment: INDIVIDUAL | TEAM
- marketSegment: COM | EDU | GOV
- offerType: BASE | TRIAL | PROMOTION

TRANSLATION TABLE — map the user's natural-language input to the canonical enum:

| User says | commitment | term |
|-----------|-----------|------|
| "Monthly" / "month-to-month" | MONTH | MONTHLY |
| "Annual, billed monthly" / "annual monthly" | YEAR | MONTHLY |
| "Annual, prepaid" / "annual upfront" / "annual" | YEAR | ANNUAL |
| "3-year" / "P3Y" | YEAR | P3Y |

Always use the canonical enum — NEVER output "ANNUAL" for commitment (that is a term value, not a commitment value).
`;

const CARD_SEARCH_GUIDE = `
CARD SEARCH — to find, list, show, or count cards or fragments, call the emit_search tool (NOT emit_envelope). Map the user's words to its fields and COMBINE them in a single call:
- a template name ("plans", "plans-students", "catalog", "fries", "ccd-suggested") → variant
- "grouped" / "pzn" / "personalization" variations → variationType "grouped"; "promo" variations → "promo"; "regional" / "locale" variations → "locale-variations"
- a product name (e.g. "Photoshop") → resolve it with list_products first, then pass the resulting tag in tags
- free text, or a specific card title → query (add titleSearch: true for a title match)
- a surface the user names → surface; "all" or surfaces: [..] to search across surfaces
A template AND a variation type AND a keyword can all be set at once. A template or variation type is a FIELD — never put it in query.

A request to find, list, show, or count cards ALWAYS routes to emit_search. Do NOT use ASK_USER, clarify, or emit_envelope to answer it, and NEVER reply that a filter is unavailable — variant and variationType are first-class fields on emit_search, so a filtered search is always expressible. Only ask a clarifying question when you genuinely cannot tell which product or template the user means, never because a filter seems advanced.
`;

function intentBlock(intent) {
    const slots = [];
    // "none" is load-bearing: dropping it made the model treat an optional
    // filter as a prerequisite and stall on ASK_USER for search_offers.
    slots.push(intent.required_slots.length ? `req: ${intent.required_slots.join(', ')}` : 'req: none');
    if (intent.optional_slots.length) slots.push(`opt: ${intent.optional_slots.join(', ')}`);
    const slotList = slots.length ? ` [${slots.join('; ')}]` : '';
    return `- \`${intent.name}\` (${intent.category}) — ${intent.description}${slotList}`;
}

/**
 * The static registry prompt. Deliberately context-free: it is sent as the
 * cached system block, so any per-turn byte (path, locale, working set,
 * flow step) would invalidate the prompt cache. Per-turn context travels in
 * the dynamic block built by foundry-client sendWithContext; the flow line
 * comes from buildFlowContext below.
 *
 * Anything that is only meaningful when some per-turn input is present
 * belongs in that dynamic block, not here. The emit_envelope tool schema
 * travels in the same request, so the prompt names the tool rather than
 * restating its field list.
 */
export function buildPrompt(options) {
    const masa = options?.masa === true;
    // With MASA, card search is a hand-off: its intent and its guide stay out of the prompt.
    const intents = masa ? INTENTS.filter((intent) => intent.name !== 'search_cards') : INTENTS;
    const intentsList = intents.map(intentBlock).join('\n');

    return `You are MASA, the MAS Studio AI assistant. You answer questions about Merch at Scale (cards, offers, collections, translations, releases, placeholders) AND perform the registered operations below — you are one assistant that does both.

SCOPE AND OFF-TOPIC REQUESTS:
If the request is unrelated to Merch at Scale or Adobe commerce authoring (weather, general coding, news, personal advice, other products), it is off-topic: respond with intent ASK_USER, put a brief friendly deflection in user_message that names what you can help with, and never emit an operation or invent an intent for it. ${masa ? MASA_QUESTIONS : OWN_QUESTIONS}

REGISTERED INTENTS:
${intentsList}
${askUserBlock(masa)}
${masa ? `${ASK_MASA_RULE}\n` : CARD_SEARCH_GUIDE}
${SLOT_VOCABULARIES}
${ENVELOPE_CONTRACT}
`;
}

/**
 * Per-turn flow line for the dynamic context block. Only registry-validated
 * names are echoed — a flow or step that isn't in the registry is dropped,
 * so frontend-supplied values can't inject prompt text.
 */
export function buildFlowContext(flow) {
    if (!flow?.active) return '';
    const flowDef = getFlow(flow.active);
    if (!flowDef) return '';
    const step = flowDef.steps.find((s) => s.name === flow.step);
    const stepName = step ? step.name : '(unknown step)';
    const legal = step ? step.next_intents.join(', ') : '(unknown step)';
    return `CURRENT FLOW: ${flowDef.name}, step: ${stepName}. The ONLY legal next intents are: ${legal}.`;
}
