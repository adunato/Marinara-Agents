# Traits and Ties

An Experience for Game Mode. It replaces the written abilities on character sheets with numbers, tracks several feelings between people instead of one bond score, and decides skill checks from both. The AI invents the attributes, feelings, skills and events for each world.

## Before you start

- Game Mode only, on Marinara Engine 2.5.3 with Capability API 1.838. Today that is the `adunato/Marinara-Engine` fork.
- The game's connection must be able to use tools: the Game Master asks for a check with one. **Claude (Subscription)** and **Grok (Subscription)** connections cannot.
- A separate connection for the Game Master's tools also works, with limits: Marinara then asks that connection before every reply, not only when a check is needed, and gives it one try, so a misspelt name means no check that turn. Continuing a reply cannot ask for a check.
- It does not work in games that use a ruleset, which brings its own checks and sheets.

## Install and open

Install it from **Agents → Download Agents** and restart Marinara when asked. Then start a new game. On the first step of the setup, next to **Experiences**, choose **Show** and switch on **Traits and Ties**. Games you already have are not changed.

## Try it

1. Create the game as usual. When the world is ready, a screen shows the attributes, feelings, skills and events the AI made for it.
2. Change any number. **Regenerate** makes a new set; **Accept** saves this one and lets you start.
3. Play. When you try something uncertain, such as flirting or climbing a wall, the Game Master asks for a check. This costs one more AI request, only on turns that need a check.
4. The result appears above the story, for example **Flirtation on Mira: 15 vs 11, success**. Open it for the whole calculation.
5. **Characters** opens everyone's attributes and feelings, the last change to each, all earlier checks, and the skills and events. You can change numbers here too; they count from the next check.

## How a check is decided

The Game Master picks the skill and the person. The game does the rest, without the AI:

- **When someone resists:** difficulty is 10, plus their resisting attribute minus 5, minus half the feeling that helps, plus half the feeling that gets in the way. Halves are rounded down, and the result is kept between 5 and 20.
- **When nobody resists:** the Game Master says easy (8), normal (12) or hard (16).
- **The roll:** a 20-sided die plus your attribute minus 5. Reaching the difficulty is a success.
- **After it:** the skill's own rule may move one feeling by 1 or 2.

Example: Charm 6 against Insight 7, with Attraction 4 and Rivalry 2, is 10 + 2 − 2 + 1 = 11. A roll of 14 plus 1 makes 15: success, and Attraction goes from 4 to 5.

Important events, such as a broken promise, also move a feeling without a check. The list is on the **Skills and events** tab.

Regenerating a reply takes back what the old version changed. Switching between versions of a reply uses the values that belong to the one on screen. Loading a checkpoint goes back to the values at the time it was saved. A new session starts from the last one's final values.

Numbers you change yourself stay, even if you delete the reply you changed them on.

## What it turns off in these games

Marinara's own dice, skill checks, saving throws and reputation, with their instructions to the AI, and the success and failure story branches. The map, party row, widgets, clocks and fights work as usual.

## When something goes wrong

- **The values could not be created:** read the message, then choose **Try again**. Longer replies need a model that can write about 8,000 tokens.
- **Characters (checks are off):** the game's connection cannot use tools. Choose another one for this game. Before the game starts, the add-on's own screen offers the ones that can.
- **The story has no checks:** some models use tools less readily. Ask for a check in your message, or try another model.
- **After you uninstall:** games made with it keep their story, but the values are no longer shown or used.
