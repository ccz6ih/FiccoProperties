/**
 * Resident-facing reference content (transcribed from the posted notices).
 * Plain data so it renders crisply in the portal and prints cleanly.
 */

/** Communities the town home rules apply to (townhome-style properties). */
export const TOWNHOME_SLUGS = ["the-villa", "villa-victoria"];

export const TOWN_HOME_RULES: { title: string; body: string }[] = [
  {
    title: "Keep front areas clear",
    body: "No toys, bikes, furniture, etc. stored in front rocks, grass, or sidewalks. Keep them on your back porch.",
  },
  {
    title: "No trash out front",
    body: "No garbage bags or trash cans on the porch, sidewalk, or patio. All garbage must go in the dumpster.",
  },
  {
    title: "Use the dumpster (lids closed)",
    body: "All garbage must go in the dumpster, not on the ground. If the dumpster is full, open the lid and pile it on top. Otherwise keep all lids closed at all times — it keeps animals out and the trash in.",
  },
  {
    title: "Break down boxes",
    body: "Break down all boxes before they go in the dumpster. Don't leave whole boxes on the ground for someone else to deal with. If the dumpster is full, leave broken-down boxes beside it.",
  },
  {
    title: "No furniture at the dumpster",
    body: "No furniture, mattresses, or large items left by or in the dumpster. It's a code violation we have to pay to remove — you can be charged for removal.",
  },
  {
    title: "Patios: outside items only",
    body: "Only outdoor items (patio furniture, bikes, flower pots, BBQs, firewood) may be stored on patios. No furniture, tires, trash, or household items. This is a Wheat Ridge code rule and tenants can be cited. Nothing may be stored on the rocks or grass — only on your patio.",
  },
  {
    title: "Plants & decor on back porch only",
    body: "Outside plants, pots, and lawn decorations are limited to your back porch only. None on front sidewalks, rocks, porches, or hung in front.",
  },
  {
    title: "Register every vehicle you park here",
    body: "Every vehicle parked on the property must be registered with the office — plate, state, year, make, model, and color. Add yours in the resident portal under Parking, or call the office. A vehicle that isn't registered is not authorized to park here and may be towed at the owner's expense. No parking space is assigned to your home; parking is unassigned and the office controls it.",
  },
  {
    title: "Up to two vehicles per home",
    body: "No more than two registered vehicles per home may be parked on the property. There are fewer spaces than there are cars when some homes keep three or four. If you need more room than that, call the office and ask — an arrangement made in advance beats a notice. A motorcycle is fine as long as it isn't taking up a full car space someone else could use.",
  },
  {
    title: "Parking",
    body: "No parking in the fire lane, ever — it has to stay clear for the fire department. Please limit one vehicle to the space in front of the town home. Second vehicles and visitors should use the back parking lot.",
  },
  {
    title: "Legal, street-worthy vehicles only",
    body: "Only vehicles with current tags that are street-worthy may be parked on the property. A valid, in-date temporary tag counts. No vehicle storage and no trailers — except trailers for a short period while moving in. An unplated or inoperable vehicle may be towed at the owner's expense.",
  },
  {
    title: "No car washing or major repairs",
    body: "Cars can't be washed in the parking lot — use a car wash. Repairs are limited to flat-tire fixes and adding fluids. No cars on jacks, no major repairs, and no oil changes on the property.",
  },
  {
    title: "Holiday decorations",
    body: "Keep holiday decorations to your door and window area only, and take them down promptly after the holiday.",
  },
];

export const NEVER_FLUSH: { item: string; why: string }[] = [
  { item: "Baby wipes & “flushable” wipes", why: "A leading cause of clogs — even wipes labeled flushable don't break down like toilet paper. Use a wastebasket." },
  { item: "Q-tips & cotton pads/balls", why: "They don't break down; they clump together and jam your pipes." },
  { item: "Menstrual products", why: "Designed to absorb water and expand — not break down. Never flush them." },
  { item: "Condoms", why: "Not designed to break down; they cause clogs in toilets and septic tanks." },
  { item: "Diapers", why: "Made to absorb water; they swell and can cause costly damage. Use a diaper pail." },
  { item: "Dental floss", why: "Doesn't dissolve — it forms a net that catches debris and can wrap your septic system." },
  { item: "Paper towels & tissues", why: "Not designed to break down like toilet paper. Toss them in the trash." },
  { item: "Medication", why: "Pills don't break down and the medication ends up in the water — dispose of them properly." },
  { item: "Cigarette butts", why: "Full of toxic chemicals and a common cause of clogs." },
  { item: "Cat litter", why: "Toilets don't use enough water to move it, and cat waste shouldn't be flushed — even “flushable” litter." },
  { item: "Hair", why: "Forms a net, catches on everything, and doesn't dissolve — a real clog risk." },
  { item: "Gum", why: "Sticky and insoluble — it never breaks down and builds up in your pipes." },
  { item: "Cooking grease", why: "Congeals as it cools and clogs the line. Never pour grease down any drain." },
  { item: "Food scraps", why: "Won't break down quickly and can clog the line before it does." },
  { item: "Bleach", why: "Too harsh for your toilet and septic system — clean with vinegar instead." },
];
