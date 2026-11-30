/**
 * The Villa Victoria parking announcement, exactly as approved.
 *
 * Kept as data in one place so the scheduled send, the portal posting and any
 * re-send all carry identical words. The body uses the community-note
 * formatting: "## " for a heading, "1." for a numbered list, "**" for bold.
 */

/** Villa Victoria. */
export const PARKING_PROPERTY_ID = "d9227232-7fe0-401c-b4d7-ce73ee83ec46";

/** Registration deadline (Sunday) and the day the policy starts (Monday). */
export const PARKING_DEADLINE = "2026-12-13";
export const PARKING_EFFECTIVE = "2026-12-14";

/** The morning it goes out. The cron will not send before this date. */
export const PARKING_SEND_ON = "2026-11-30";

export const PARKING_TITLE =
  "We're fixing the parking at Villa Victoria — here's the one thing we need from you";

export const PARKING_BODY = `Several of you have told us you cannot find anywhere to park at your own home. You were right to tell us, and we are sorry it has taken this long. We are fixing it now.

## First, the one thing we need from you

Please add your vehicles in the resident portal by **Sunday, December 13**. Tap the button below — it takes about a minute per car.

We need the **license plate**, the **state**, and **the date the tag expires**, plus the year, make, model and color. Please include every vehicle you park here: a second car, a work vehicle, a motorcycle.

## Why this actually solves it

Right now there are cars in these lots that nobody can account for — some with missing or expired plates, a few that have not moved in over a month. They are taking spaces from people who live here.

We cannot simply have them removed, because from the outside we have no way of telling a neglected car from your car. The moment we know which vehicle belongs to which home, that problem disappears. We can clear out what does not belong here and leave your car completely alone.

So this is not us checking up on you. It is the thing that gets you your parking space back, and we need every home to do it for it to work.

## How parking works here from Monday, December 14

1. **Every vehicle gets registered.** If it parks here, we need it on the list. Anything unregistered is not authorised to be here and may be towed at the vehicle owner's expense.
2. **Up to two vehicles per home.** There simply are not enough spaces when some homes keep three or four. If your household genuinely needs more, call us before the 14th — see below.
3. **Plates present and in date, and the car has to run.** A temporary tag is fine while it is still in date. An expired tag is treated the same as no plate, because from the street it looks the same. This one is also city code, not just our rule.
4. **Nothing in the fire lane, ever.** That is the one we cannot bend for anybody.
5. **No storing, no repairs, no washing.** A flat tire or topping up fluids is fine. No cars on jacks, no oil changes, no trailers except while you are moving.
6. **Motorcycles are welcome.** We only ask that one does not sit in a full car space somebody else could use.
7. **Spaces are not assigned.** Parking here is first-come and shared, which is exactly why the limit matters.

## If something here does not fit your situation, call us

Please do. **(720) 527-2596**, any time before December 14.

If your tag has run out, if you are stuck waiting on the DMV or a title, if your household has three drivers and genuinely needs three cars, if you are caring for someone who needs to park close — tell us. We will work it out with you and put it in writing so nobody bothers you about it again.

We are not trying to catch anyone out. We only ever act on the vehicles we have heard nothing at all about. One phone call costs you nothing, and it is always better than a notice.

Thank you for bearing with us on this. Everybody at Villa Victoria should be able to park at their own home, and after the 14th they will be.`;
