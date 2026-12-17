# Day-wise data page: three options

kupraki asked for a "Day-wise data" item in the 3-dot menu. It opens a page with a day picker at the top. The picker lists only days that have values. The page shows every value for that day, and an Edit option makes the values editable.

The mockups are in `pf-daywise-mockups.html`. Pick an option, a theme, a width and a screen in the bar at the top. All three options sit inside Look 2 "Side panel", which kupraki picked. They use its header, 3-dot menu and colour tokens. Names and amounts are made up.

## What every option shows

- The 3-dot menu: Refresh balances, Day-wise data, Settings, Theme, Logout.
- A day picker with only days that have values, newest first, grouped by month. Arrows step to the older or newer day.
- Values for each person, grouped by High and medium risk and Low risk, with totals per group, per person and for the family.
- Balances hidden by default as "₹ ••••••". The eye shows them.
- Edit for the signed-in person only. Other people's values stay read only with "Only Ravi can change these values."
- Save and Cancel. Checks: no value below zero, at most 2 digits after the point, numbers only. Errors show next to the box and in a list at the top.
- A saved notice. "Leave without saving?" on Cancel, another day, Back or closing the page.
- A value from a bank refresh says so. Its accounts become separate boxes. A changed one says "Changed. The refresh said ₹2,85,410.40." with Undo.
- Empty, loading and load-failed states. Light and dark. Phone 390 px and desktop 1280 px.

## Options

| Option | Pros | Cons |
|---|---|---|
| 1 One page. A card per person, the signed-in person first. | Shows all data for the day with no extra tap. Same layout on phone and desktop. Edit is clear because only one card changes. | Long on a phone, about four screens for three people. Comparing one category across people means scrolling. |
| 2 One person at a time. Pick a person in the side panel, or in buttons on a phone. | Short, calm screens. Matches the member list on Home. Grows well with a big family. | Only one person shows at a time, so "all data" needs taps. It is easy to forget who is picked. |
| 3 Table. Categories down the side, people across, a Total column. | Best for comparing a category across people. Fits one desktop screen. | On a phone the table scrolls sideways. Edit boxes and errors are cramped in cells. Harder for screen readers. |

## Decision

kupraki picked Option 2, One person at a time. The page will be built from that option. Supersedes: the recommendation of Option 1 One page, because the choice between options is kupraki's.

## Accessibility checks

Ratios come from the colour values in the file, with the WCAG formula.

| CCR | Checked | Result |
|---|---|---|
| 16 Text contrast | Body, grey, accent and red text, saved notice, light and dark | Pass. Lowest pair is grey on white at 4.76:1. |
| 09 UI component contrast | Box borders, changed and error borders, focus ring | Pass. Box border 3.47:1 light, 3.44:1 dark. Changed and error borders are 2 px. |
| 18, 20 Labels | Every edit box | Each box has a visible label tied to it. Table boxes use the row and column names. |
| 49, 32 Errors | Below zero, too many decimals, not a number | Each error says what is wrong and how to fix it, in text with an icon. |
| 25 Status messages | Error list, save failed, saved, loading | Error list and save failed use role alert. Saved and loading use role status. |
| 17 Colour not the only cue | Changed box, error box, the signed-in column, picked person | Each has words or an icon too. The picked person on a phone has a check. |
| 58 Target size | Buttons, arrows, day list rows, Undo | Pass. Smallest is Undo at 44 by 32 px. |
| 66, 31 Error prevention | Save, Cancel, another day | Save checks first. Changes are never dropped without asking. |
| 35 Time limit | The eye hides balances after 15 minutes | The timer waits while edit mode is open. |

## Decisions to evaluate

- "Day-wise data" sits between Refresh balances and Settings in the menu, because it is about data like Refresh.
- View mode hides categories with no value. Edit mode shows all 20 so any can be filled in.
- An empty box counts as 0 on Save.
- A person with no values on the day is left out of the family total, and the page says so.
- Edit my values shows balances first, with the same phone screen-lock check as the eye.

## Open questions

- Should an admin be able to change anyone's values? Default taken: each person edits only their own values. The Project Agent has asked kupraki.

## Screens

Screenshots: `daywise-opt<1-3>-<light|dark>-<phone|desktop>.png`, plus `daywise-states-light-phone.png` for the menu, day list and states.
