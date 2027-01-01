# Handcut

**A record you play with your hands, in the air.**

[![A toy DJ engraved into the groove of a record, one glowing hand holding the record and the other on the fader](docs/hands.jpg)](https://hand-cut.vercel.app)

### [Play it: hand-cut.vercel.app](https://hand-cut.vercel.app)

Everything on the screen is one line. It is the groove of a record, running from the edge to the label, and it is also you:
the line gets thicker where your camera picture is brighter. The wiggle in it is the sound that is really at that spot.

Close a hand in the air and you are holding the record. Push and pull, and it scratches. Pull back, and the sound goes
backwards and so does your picture, because you are in the groove.

It runs in the browser. There is nothing to install, and the camera picture never leaves your device: the hand tracker, the
sounds and the font are all part of the page, and the page is not allowed to talk to any other server.

## How to play

| With your hands           |                                                  |
| ------------------------- | ------------------------------------------------ |
| Close a hand              | Hold the record. Move to scratch.                |
| Open it                   | The motor takes over again.                      |
| Close the other hand      | Cut the sound. Open it to let the sound through. |
| Pinch with the other hand | Lift to thin the sound out, lower to muffle it.  |

| With mouse, touch and keys |                                                              |
| -------------------------- | ------------------------------------------------------------ |
| Drag                       | Hold and scratch. A second finger cuts the sound.            |
| `←` `→`                    | Nudge the record                                             |
| `Space`                    | Cut the sound while held                                     |
| `1` to `7`                 | Pick a sound: aah, oye, fresh, handcut, stab, drums, strings |
| `B` `M` `C` `F`            | Beat, motor, record a clip, full screen                      |
| `P`                        | Show how fast every part runs on your computer               |

Or drop in a song of your own. It gets its own groove, as many turns as it is long.

## How close it follows

A webcam is a bad instrument: it is late, it blurs, and it sees thirty moments a second. These numbers come from a film of
someone whose every movement is known, blurred and grainy like a cheap webcam, shown to the real hand tracker and played
through the real deck, with 45 ms from light to tracked hand and 20 ms from the deck to the ear.

|                                    |                                |
| ---------------------------------- | ------------------------------ |
| A scratch at 1.7 strokes a second  | 8 ms behind the hand, 3.2° off |
| A slow one at 0.8                  | 11 ms behind, 2.0° off         |
| The other hand closes              | the sound is cut 80 ms later   |
| False grabs and slips in that film | 0                              |

They are checked on every change by [`tests/unit/real.test.ts`](tests/unit/real.test.ts). They are not measured on people
yet.

## How it works

```mermaid
flowchart LR
  camera["Camera"] --> tracker["Hand tracker<br/>own thread"]
  tracker --> gestures["Closed or open?<br/>how far turned?"]
  gestures --> guess["Guess where the<br/>hand is by now"]
  guess --> deck["Record and motor<br/>sound thread"]
  deck --> ear["Speakers"]
  camera --> ink["Ink: face against<br/>its surroundings"]
  ink --> line["One spiral line"]
  deck --> line
```

- **The record** ([`audio/core.ts`](src/audio/core.ts)) is a small physics model on the sound thread: a platter with a
  motor, a slipmat, and a hand that can hold it. It reads the sound at any speed from standstill to 12 times, both ways, with
  a filter that widens with the speed, so fast scratches do not turn into metallic hiss.
- **The guess** ([`hands/predict.ts`](src/hands/predict.ts)) is a Gaussian process over the last ten pictures. Ten kinds of
  movement compete to explain them: swinging at five speeds, drifting in four, and resting. It follows a scratch round the
  turn before the camera has seen it turn. On a fast scratch it is off by 3.6° with its delay
  included, where the Kalman filter it replaced was off by 5.5°.
- **The line** ([`view/shaders.ts`](src/view/shaders.ts)) is drawn by one shader, without a 3D library. Every pixel works
  out which turn of the spiral it is on, when that spot will reach the needle, which sound is there, and how bright the
  camera picture was. The last 64 pictures are kept, which is what lets you pull yourself backwards.

## Three things that went wrong first

**Pinching.** The first version held the record with two fingers. It worked perfectly until the hand moved: in a blurred
picture the tracker takes a pinch for an open hand, in up to half of the pictures of a fast scratch. A closed hand was read
correctly in 90 out of 90. So now you grab the record with your whole hand.

**The screech.** Fingers that close slide across the palm, and the record followed them, for a moment at almost twelve times
its speed. Now the first 0.12 seconds of a grab do not count as movement.

**The silent cinema.** Recorded clips sometimes had sound and no picture. The browser starts its video encoder late, and if
the sound is there first it leaves the picture out for good. Now the encoder is woken before the recording starts.

## Run it

```sh
npm install
npm run dev          # http://localhost:5180
npm test             # the record, the gestures, and the real tracking film
npm run build && npx playwright test
```

The browser tests use a film instead of a webcam. Make it once with `node tests/player/make.mjs slow`. The player in it is a
toy of the maker with real hands, and [`tests/player/story.js`](tests/player/story.js) says what he does, second by second.

Needs a browser with WebGL 2: any Chrome, Edge, Firefox or Safari of the last few years. Without a graphics card it still
runs, with a coarser line.

## Credits

Made by [Abir Gupta](https://github.com/abirxgpt). MIT licence. The hand tracker is Google's MediaPipe, the typeface is
Archivo, and the recorded instruments are from the Versilian Community Sample Library. [NOTICE.md](NOTICE.md) lists
everything.
