# Traits and Ties

An Experience for Game Mode. It replaces the written abilities on character sheets with numbers for everyone's personality, and the single bond score with three things each character feels about you. Dice checks use one of each. The AI chooses them for your world, in everyday words such as Charm, Courage, Trust and Jealousy.

## Before you start

- Game Mode only, on Marinara Engine 2.5.3 with Capability API 1.838. Today that is the `adunato/Marinara-Engine` fork.
- The game's connection must be able to use tools: the Game Master asks for a check with one. **Claude (Subscription)** and **Grok (Subscription)** connections cannot.
- A separate connection for the Game Master's tools also works, with limits: Marinara then asks that connection before every reply, not only when a check is needed, and gives it one try, so a misspelt name means no check that turn. Continuing a reply cannot ask for a check.
- It does not work in games that use a ruleset, which brings its own checks and sheets.

## Install and open

Install it from **Agents → Download Agents** and restart Marinara when asked. Then start a new game. The **New Game** window opens. In the middle of its first page, under **Game Mode**, is a box called **Experiences**: click **Show** on its right, then turn on the **Traits and Ties** switch. Games you already have are not changed.

## Try it

1. Create the game as usual. When the world is ready, a screen shows everyone's attributes and how each character feels about you.
2. Change any number. **Regenerate** makes a new set; **Accept** saves this one and lets you start.
3. Play. When you try something uncertain, such as flirting or climbing a wall, the Game Master asks for a check. This costs one more AI request, only on turns that need a check.
4. The result appears above the story, for example **Charm and Attraction with Mira: 10 vs 10, success**. Open it for the whole calculation.
5. **Characters** opens everyone's numbers and all earlier checks. You can change numbers here too; they count from the next check.

## How a check is decided

The Game Master picks the attribute and the relationship that matter most. The game does the rest, without the AI:

- **Difficulty** is 12, minus half of how much that character feels it for you. For a bad feeling, such as Jealousy, half is added instead. Halves are rounded down. When it is not about anyone, the difficulty is 12.
- **The roll** is a 20-sided die plus your attribute minus 5. Reaching the difficulty is a success.
- **After it**, that relationship gets better by 1 on a success and worse by 1 on a failure.

Example: Charm 6, and Mira's Attraction to you is 4. The difficulty is 12 − 2 = 10. A roll of 9 plus 1 makes 10: success, and her Attraction goes from 4 to 5.

Relationships only change through checks, or when you change them yourself.

Regenerating a reply takes back what the old version changed. Switching between versions of a reply uses the values that belong to the one on screen. Loading a checkpoint goes back to the values at the time it was saved. A new session starts from the last one's final values.

Numbers you change yourself stay, even if you delete the reply you changed them on.

## What it turns off in these games

Marinara's own dice, skill checks, saving throws and reputation, with their instructions to the AI, and the success and failure story branches. The map, party row, widgets, clocks and fights work as usual.

## When something goes wrong

- **The values could not be created:** read the message, then choose **Try again**. Longer replies need a model that can write about 8,000 tokens.
- **Characters (checks are off):** the game's connection cannot use tools. Choose another one for this game. Before the game starts, the add-on's own screen offers the ones that can.
- **The story has no checks:** some models use tools less readily. Ask for a check in your message, or try another model.
- **After you uninstall:** games made with it keep their story, but the values are no longer shown or used.
