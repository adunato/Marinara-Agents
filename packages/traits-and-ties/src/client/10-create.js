// Creating a game's values: one AI request after the world exists, checked by the rules module.
const REQUEST_TEXT_MAX = 7_800;

TT.instructions = `You design the character values for a role-playing game. You get a finished world and its characters. Invent attributes, skills, relationship values and events that fit THIS world and these people, not a generic fantasy set: a school romance, a heist and a horror story need different ones.

Reply with one JSON object and nothing else:
{
  "attributes": [{ "name": "", "description": "" }],
  "relationships": [{ "name": "", "description": "", "neutral": 0 }],
  "skills": [{ "name": "", "description": "", "attribute": "", "opposedBy": "", "helps": "", "hinders": "", "success": { "relationship": "", "change": 1 }, "failure": { "relationship": "", "change": -1 } }],
  "events": [{ "name": "", "description": "", "relationship": "", "change": 1 }],
  "people": [{ "name": "", "attributes": { "<attribute>": 5 }, "feelings": [{ "towards": "", "values": { "<relationship>": 0 } }] }]
}

Rules:
- attributes: 4 to 6. Numbers from 1 to 10, where 5 is an average person in this world. Include what matters socially as well as physically or mentally.
- relationships: 3 to 5 kinds of feeling one person has for another, each from 0 to 10, such as a warm one, a tense one and one special to this story. neutral is the value for someone they have just met.
- skills: 8 to 14 things people in this story will attempt. attribute is the one the attempt uses. opposedBy is the attribute of the other person that resists it, or null when nobody resists. helps is the relationship that makes it easier when high, hinders the one that makes it harder when high; use null when none fits. success and failure say how the other person's feelings change after the attempt, by 1 or 2 up or down, or null for no change. Cover social, practical and risky attempts.
- events: 6 to 10 important things that can happen between people without a check, such as a promise broken or a life saved, each changing one relationship by 1 or 2 up or down.
- people: every character listed, with exactly the same names, and all attributes. Base the numbers on who they are: give clear strengths and weaknesses, not all 5s. feelings: for each character except the player, one entry towards the player and one towards each other character except the player, from what the story says about them now.
- Names are 1 to 3 words. Descriptions are one short sentence. In skills and events, use attribute and relationship names exactly as you listed them.
- Write names and descriptions in the language of the world description.`;

const cardData = (row) => {
  const data = typeof row?.data === "string" ? JSON.parse(row.data) : row?.data;
  return data && typeof data === "object" ? data : {};
};
const describe = (source) =>
  ["description", "personality", "backstory", "appearance", "scenario"]
    .map((key) => (typeof source?.[key] === "string" ? source[key].trim() : ""))
    .filter(Boolean)
    .join("\n");

/** Shares what room there is evenly: short texts keep theirs whole and leave the rest to the long ones. */
TT.shorten = (texts, room) => {
  let left = Math.max(0, room);
  const result = texts.slice();
  const order = texts.map((_, index) => index).sort((a, b) => texts[a].length - texts[b].length);
  order.forEach((index, done) => {
    const share = Math.floor(left / (order.length - done));
    if (result[index].length > share) result[index] = `${result[index].slice(0, Math.max(0, share - 1))}…`;
    left -= Math.min(left, result[index].length);
  });
  return result;
};

/** The game's own people, the player first, with what their cards say. */
TT.loadCast = async (chat, meta) => {
  const setup = meta.gameSetupConfig ?? {};
  const personaId = chat.personaId || setup.personaId;
  const persona = personaId ? await TT.request(`/characters/personas/${encodeURIComponent(personaId)}`) : null;
  const ids = Array.isArray(meta.gamePartyCharacterIds)
    ? meta.gamePartyCharacterIds
    : typeof chat.characterIds === "string"
      ? JSON.parse(chat.characterIds)
      : (chat.characterIds ?? []);
  const party = await Promise.all(
    ids
      .filter((id) => typeof id === "string" && !id.startsWith("npc:"))
      .map(async (id) => cardData(await TT.request(`/characters/${encodeURIComponent(id)}`))),
  );
  const cards = Array.isArray(meta.gameCharacterCards) ? meta.gameCharacterCards : [];
  const cast = [{ name: persona?.name || "Player", player: true, about: describe(persona) }];
  for (const card of party) {
    if (card.name && !cast.some((person) => nameKey(person.name) === nameKey(card.name)))
      cast.push({ name: card.name, player: false, about: describe(card) });
  }
  return cast.map((person) => {
    const card = cards.find((item) => nameKey(item?.name) === nameKey(person.name)) ?? {};
    const inGame = [
      card.shortDescription,
      card.class,
      ...["abilities", "strengths", "weaknesses"].map((key) =>
        Array.isArray(card[key]) && card[key].length ? `${key}: ${card[key].join(", ")}` : "",
      ),
    ];
    return {
      ...person,
      about: [...inGame.filter((part) => typeof part === "string" && part), person.about].join("\n"),
    };
  });
};

TT.buildRequest = (meta, cast) => {
  const setup = meta.gameSetupConfig ?? {};
  const facts = [
    ["Genre", setup.genre],
    ["Setting", setup.setting],
    ["Tone", setup.tone],
    ["What the player wants", setup.playerGoals],
    ["World", meta.gameWorldOverview],
  ].filter(([, value]) => typeof value === "string" && value.trim());
  const npcs = (Array.isArray(meta.gameNpcs) ? meta.gameNpcs : []).map((npc) => npc?.name).filter(Boolean);
  const heads = cast.map((person) => `## ${person.name}${person.player ? " (the player)" : ""}\n`);
  const fixed = [
    ...facts.map(([label]) => `${label}: \n`),
    "\nCHARACTERS\n",
    ...heads.map((head) => `${head}\n`),
    npcs.length ? `\nOther people in this world, for flavour only: ${npcs.slice(0, 20).join(", ").slice(0, 600)}` : "",
  ];
  const room = REQUEST_TEXT_MAX - fixed.join("").length;
  const texts = TT.shorten([...facts.map(([, value]) => value.trim()), ...cast.map((person) => person.about)], room);
  return [
    ...facts.map(([label], index) => `${label}: ${texts[index]}`),
    "\nCHARACTERS",
    ...heads.map((head, index) => `${head}${texts[facts.length + index]}`),
    fixed.at(-1),
  ].join("\n");
};

/** Asks for the values. A reply that breaks the rules is asked for once more, saying what was wrong. */
TT.createWorld = async (chatId, meta, cast) => {
  const userContent = TT.buildRequest(meta, cast);
  let problems = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const instructions = problems.length
      ? `${TT.instructions}\n\nYour last reply had these mistakes. Reply again with the whole corrected object:\n${problems
          .slice(0, 20)
          .map((problem) => `- ${problem}`)
          .join("\n")}`
      : TT.instructions;
    const reply = await TT.request(`/game/${encodeURIComponent(chatId)}/experience-generation`, {
      method: "POST",
      body: JSON.stringify({ instructions, userContent, schemaName: "traits_and_ties", maxTokens: 8192 }),
    });
    const made = readWorld(reply?.data, cast);
    if (made.problems.length === 0) return { world: made.world, people: made.people };
    problems = made.problems;
  }
  throw new Error(`The AI's reply could not be used. ${problems.slice(0, 3).join(" ")}`);
};

/** The text lists the numbers replace, or null when a card has none left. */
TT.withoutTextAbilities = (cards) => {
  if (!Array.isArray(cards)) return null;
  const lists = ["abilities", "strengths", "weaknesses"];
  const has = (card) => lists.some((key) => Array.isArray(card?.[key]) && card[key].length > 0);
  return cards.some(has)
    ? cards.map((card) => (has(card) ? { ...card, abilities: [], strengths: [], weaknesses: [] } : card))
    : null;
};

/** Why a game cannot use this add-on right now, in words for the player, or null. */
TT.canUseTools = (connection) => !TT.PROVIDERS_WITHOUT_TOOLS.includes(connection.provider);
TT.inRandomPool = (connection) => String(connection.useForRandom) === "true";
/** The connections a game that is blocked by its own could use instead. */
TT.usableConnections = async () =>
  (await TT.request("/connections"))
    .filter((item) => TT.canUseTools(item) && !TT.NOT_FOR_TEXT.includes(item.provider))
    .map(({ id, name }) => ({ id, name }));

TT.findObstacle = async (chat, meta) => {
  if (meta.gameRuleset) {
    return "This game uses a ruleset, which has its own checks and character sheets. Traits and Ties does not work with rulesets. Create the game again without one.";
  }
  // A separate connection for the Game Master's tools asks for the checks instead of the narrator's own.
  if (typeof meta.gameGmToolConnectionId === "string" && meta.gameGmToolConnectionId) return null;
  const connections = await TT.request("/connections");
  if (chat.connectionId === "random") {
    const without = connections.filter((item) => TT.inRandomPool(item) && !TT.canUseTools(item));
    return without.length
      ? `This game picks a connection at random, and ${without.map((item) => `"${item.name}"`).join(", ")} cannot use tools, so the Game Master could not always ask for checks. Choose one connection for this game.`
      : null;
  }
  const used = chat.connectionId && connections.find((connection) => connection.id === chat.connectionId);
  if (used && !TT.canUseTools(used)) {
    return `The connection "${used.name}" cannot use tools, so the Game Master could not ask for checks. Choose another connection for this game.`;
  }
  return null;
};
