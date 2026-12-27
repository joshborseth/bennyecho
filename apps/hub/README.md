# Benny's hub

Benny's brain. It listens to what the Echo hears, does what was asked, and sends back sentences with his voice. It also serves the touch panels, and keeps his timers, his memory and every secret. The Echo holds one token and nothing else.

For now he runs **without Claude**, on plain rules: [what he understands](#what-he-understands) is a fixed list. All the code for Claude is still here and tested, and switches on by itself with a key.

The messages between the two are in [`packages/protocol`](../../packages/protocol/src/index.ts), and the rules for the whole project in [`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md).

## Run it

```sh
bun install                  # once, at the root of the repo
cp .env.example .env         # then fill in BENNY_DEVICES and the services
chmod 600 .env
bun run chat                 # talk to him in the terminal, without an Echo
bun run start                # the real thing, for the Echo
```

`bun run chat` runs its own hub with its own memories and timers, but with the **real** services from `.env`: ask for the lights there and the lights change. `bun run chat ws://host:5210` talks to a running hub, as a device called `chat`.

For the server there is an example in [`systemd`](systemd/benny-hub.service.example). `GET /health` says whether the hub runs, and whether Claude is on.

### Switching on the services

Each one is off until its address is in `.env`.

| Service | What it needs |
| --- | --- |
| Voice | `apps/voice` running on the same machine. Without it he answers in writing. |
| Music | `JOSHIFY_MCP_URL`, and Joshify's agent token in its file |
| Lights | `LIGHTS_SOCKET_URL`, Zigbee2MQTT's WebSocket |
| Agents | `T3_MCP_URL`, then `bun run t3-login` |
| Queue, seeking, and music on the Echo | `JOSHIFY_SESSION_URL`, `/session` on the same port of Joshify. In Joshify's list of devices the hub then shows up as Benny. |
| Weather | `BENNY_HOME_LOCATION`, as latitude and longitude. It comes from [Open-Meteo](https://open-meteo.com), which needs no account. It is sent the place rounded to about ten kilometres. |

`t3-login` prints a link. Open it, and choose **Supervised** or higher: with **Read only** he can tell you about agents but not start or answer any. The level is also the most that agents he starts may do by themselves. The sign-in lasts 30 days, then he says he needs a new one.

## What he understands

Everything here also works typed, and with “Benny”, “hey Benny”, “please” or “can you” around it. The same words always do the same thing. Names are looked up in the real lights and in Joshify.

| About | He understands |
| --- | --- |
| Playing | “play Harvest Moon”, “play Harvest Moon by Neil Young”, “play Radiohead”, “play the album Rumours”, “play the song Creep”, “play something by Radiohead”, “play my cooking playlist”, “play my liked songs”, “shuffle Radiohead”, “play some jazz”, “play Christmas music”, “play some music”, “play Creep on the TV” |
| Music | “pause”, “stop the music”, “resume”, “next song”, “skip this one”, “previous song”, “what's playing?”, “who sings this?”, “what's next?”, “turn it up”, “turn the music down a bit”, “volume to 30 percent”, “play it on the TV” |
| Lights | “turn on the lights”, “lights off”, “everything off”, “turn off the kitchen”, “turn on the light in the bedroom”, “turn off the kitchen and the bedroom”, “turn off everything except the bedroom”, “dim the lights”, “brighten the kitchen a little”, “kitchen to 40 percent”, “bedroom at half”, “make the bedroom blue”, “lights warm white”, “set the living room to sunset”, “turn on rainbow”, “are the lights on?”, “how bright is the kitchen?”, “it's too dark in here” |
| Timers | “set a timer for five minutes”, “set a pasta timer for ten minutes”, “20 minute timer”, “remind me in half an hour to call the dentist”, “how long is left?”, “how long is left on the pasta timer?”, “add a minute”, “add five minutes to the pasta timer”, “pause the pasta timer”, “resume the pasta timer”, “cancel the pasta timer”, “stop all timers”, “what time is it?”, “what day is it?” |
| Agents | “what are my agents doing?”, “does anything need me?”, “are my agents done?”, “what's the login agent doing?” |
| Weather | “what's the weather?”, “how cold is it outside?”, “is it going to rain?”, “do I need an umbrella?” |
| Small talk | “hello”, “good morning”, “good night”, “thank you”, “who are you?”, “good boy”, “meow”, “how are you?”, “I love you”, “I'm home”, “what can you do?” |
| Two at once | “pause the music and turn off the lights”, “turn the kitchen off and the bedroom on”, “turn off the music and the lights”, “turn on the bedroom and make it blue”, “good night, turn off the lights” |
| Slips of the ear | “turn of the lights”, “paws the music”, “tim the lights”, “set a time or for five minutes”, “what are my ages doing”, “lights to 40 per cent” |

What he does when it isn't clear:

- Several things fit: he asks one short question, “Which one: Bedroom Left or Bedroom Right?”, and takes the answer for the next 25 seconds. A new command goes first, and “never mind” drops it.
- “Turn it off” fits the lights and the music, so he asks which.
- Nothing fits by name: he says so. For music he asks about the closest, “Do you mean Creep by Radiohead?”.
- One half of a sentence makes no sense: he does neither half.
- “In ten minutes” works for timers only, and a time of day, like “at ten”, for nothing yet. He says so for lights and music.
- Starting an agent, or telling one something, needs real understanding, so he doesn't do it by voice. Answering and stopping one works on the screen.
- A service is off or not answering: he says that in one sentence.

“Play” and a name goes to his own playlist of that name first, then the artist, then the song that Joshify puts first, then an album.

The rules are in [`src/commands`](src/commands), one file for each topic: it reads words into a command, and runs it on the same functions the screen uses.

## The touch panels

`panel.open` gets the whole state of one panel (`music`, `lights`, `timers`, `agents` or `weather`), and gets it again after each change until `panel.close`. Each thing done by hand is one `tap`, answered by a `tap.done` that says it worked or why not. Nothing tapped is read as words. The messages are in [`packages/protocol`](../../packages/protocol/src/index.ts), the hub's side in [`panels.ts`](src/panels.ts).

- A service that isn't set up says `not-connected`, one that is down `unreachable`, and T3 Code without a sign-in `signed-out`, each with a sentence to show.
- Sliders may send as often as they like. At most one step in 400 ms goes on, and always the last one.
- Answering or stopping an agent goes through [the same question](#asking-first) as before: he reads it out, and nothing happens without a yes.
- Music plays on the Echo once the page says `player.ready`. The hub then tells it what to play, and gives it the song under `audioPath`. If the page is gone for 15 seconds, the music pauses.

## What happens when Josh says something

Without Claude, step 2 is the rules above. With a key it is this:

1. The Echo sends sound between `listen.start` and `listen.end`. The voice service turns it into words.
2. Claude gets the words, with a note from the hub in front: the time, timers, memories, and what happened since. The fixed part, who Benny is and what he can do, is the same in every request, so Claude reads it from its cache.
3. As Claude writes, each finished sentence goes to the voice service at once, and to the Echo in order. He starts talking on the first one.
4. `interrupt`, or talking over him, stops all of it at any point. Claude is told how much Josh heard.

A conversation belongs to a device and not to a connection, so a dropped Wi-Fi doesn't lose it. After 15 minutes of quiet the next words start a new one, with a short recap.

If Claude should answer and can't, timers and the time still work with the rules above.

## Asking first

Starting an agent, writing to one, answering its question, stopping one and deleting a memory all go through one place, [`gate.ts`](src/gate.ts). Music, lights and timers don't.

- Claude and the screen can only **propose**. The gate freezes the action and writes the question itself, with every word that will be used.
- A yes comes from the button for that question, or from Josh's words. The words must be a yes and nothing else ([`yesno.ts`](src/yesno.ts)). "Okay", "yes, but…", a mumble, silence, a late answer and a lost connection are all a no.
- A yes makes one **ticket**, for that one action, good once. The code that talks to T3 Code or deletes a memory takes a ticket and nothing else, so a path around the question has nothing to run with.
- A message with a link, code, emoji or hidden characters is refused. The voice would skip those parts, and he would say yes to something he never heard.
- If T3 Code doesn't answer after a yes, it is not sent again. Benny says he isn't sure it arrived.
- He can't approve what an agent asks permission for. T3 Code only takes that from Josh, in T3 Code.

Text from song titles, agents and other services reaches Claude inside a wrapper it can't close, and never reaches the gate as an answer. Once such text is in a conversation, saving a memory needs a yes too, because a memory comes back in every later conversation.

What it doesn't do: it doesn't know whose voice it hears. Anyone in the room can say yes.

## Tests

```sh
bun run typecheck
bun test
```

Nothing real is touched. The tests run the whole hub over real sockets against stand-ins in [`test/fakes`](test/fakes): Claude behind the real SDK, Joshify and T3 Code behind the official MCP server, Zigbee2MQTT, the voice service, and a screen that checks the order of what it gets.

- [`commands.test.ts`](test/commands.test.ts): how he runs now, without Claude. Every example in the table above is said to him
- [`panels.test.ts`](test/panels.test.ts): every panel and every tap, and music on the Echo
- [`conversation.test.ts`](test/conversation.test.ts): scripted conversations with Claude, start to finish
- [`attacks.test.ts`](test/attacks.test.ts): attempts to get past the gate, with a Claude that believes everything it reads
- [`link.test.ts`](test/link.test.ts): the door, and coming back after a break
- [`latency.test.ts`](test/latency.test.ts): time to the first word; it prints the numbers

The fake Claude refuses what the real one would, such as an edited history or a tool call without its answer.

## Good to know

- **Logs** are lines of JSON with times and outcomes. They never hold what Josh said or what a service answered. `turn.speaking` has the time to the first word, `claude.answered` how much came from the cache.
- **Declined requests** are retried by the API on another Claude model by itself (`fallbacks: "default"` in [`brain.ts`](src/brain.ts)).
- **Data**: one SQLite file in `BENNY_DATA_DIR`, readable only by this user.
