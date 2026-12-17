# Design guide

How every screen looks and behaves. The aim is a calm, professional tool: more finished than a
plain form, less fussy than a showpiece.

## Guidelines we follow

| Source | What we take from it |
|---|---|
| [Nielsen Norman Group, ten usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) | Show status, speak plainly, allow undo, prevent errors, show choices instead of asking people to remember |
| [GOV.UK Design System, buttons](https://design-system.service.gov.uk/components/button/) | One main button per page, named for what it does |
| [W3C, target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced) | Touch targets of at least 44 by 44 px. Ours are 48 |
| [W3C, WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Contrast of at least 4.5 to 1, visible focus, no meaning by colour alone |

## Decisions

### Layout

* **Phones ask one thing per screen.** Photo, then corners, then damage, then the result. A bar
  shows how far along you are.
* **The main button sits in a fixed bar at the bottom**, full width, within reach of a thumb.
* **Back is always top left** and never loses what was entered.
* **The desktop is a list with a detail panel.** Officers scan on the left and act on the right
  without losing their place.
* **The result comes first**, then the evidence, then the small print.

### Buttons

| Type | Look | Use |
|---|---|---|
| Main | Orange, dark text, slight raised edge | The one thing to do next. One per screen |
| Second | Eggshell with a dark outline | A real alternative |
| Plain | Underlined text | Going back, skipping, undoing |

* Corners are rounded by 10 px: soft enough to read as a button, firm enough to look official.
* A button moves down 1 px when pressed, so a tap is felt at once.
* Text says what happens: "Send report", not "Submit".
* A button is never greyed out without a reason. Pressing it early explains what is missing.
* While working it says so and ignores more taps, so nothing is sent twice.

### Surface and depth

* The page is eggshell. Things you can act on sit on lighter paper with a thin warm line and a
  soft shadow. There are two levels only: page and card.
* No gradients, glass or patterns.

### Type

* Anek Latin, bundled with the app so it works offline. Headings are slightly wide.
* Sizes: 30, 22, 18, 17 and 15 px. Nothing smaller than 15 px on phones or 14 px on desktop.
* Numbers line up in columns.

### States

Each state has its own shape, words and colour. Orange is never a state.

### Words

* English only for the first build.
* Short words. No hyphens. No double spaces.
* Errors say what went wrong and what to do next. They never blame.
* Say "does not match the record", never "illegal". Say "no visible problem", never "safe".

### Motion

* Only to show what changed, under 200 ms. Off for people who ask for less motion.
* Two exceptions: the red ring around a board at risk pulses slowly, because it must be noticed, and
  the street simulation moves, because movement is what it shows.

## Building a page

1. Link `/shared/app.css` and import from `/shared/app.js`.
2. Build markup with the `html` tag, which makes user text safe.
3. Use the classes already there before adding new ones.
4. Check at 360 px wide, with a keyboard, and with a slow network.
