# What's new in Split it

## v2.12.0 · December 2026

**Fair when someone is away, and the house in one place.**

### New
- **Away days and moving in.** On a person in a group, add the days they are away, or the day they moved in. While someone is away, a chore that falls on their turn goes to the next person who is home.
- **Bills shared by days at home.** A monthly bill split equally can share by the days each person was there: in the bill's own month, or the month before for a bill that comes after the use, like hydro. Change someone's away days and this month's and last month's bills follow.
- **House details.** Wi‑Fi name and password with a code to scan, the landlord and their number, when the lease ends, garbage day and the deposit, on the group page. Someone who moved out no longer sees them.
- **Repeating payments.** "Rent share, $650 on the 1st" records itself each month and waits for the person who gets it to confirm. Money lent can have a plan: "$600, $100 a month, three to go", and it stops once it is paid back.
- **Points and streaks.** A small line on Home: 10 points for a chore (15 when done by its day), 10 for typing in a bill's amount within 3 days, 20 for settling up within a week. Streaks count weeks with every chore done on its day and months with nothing owed on the 5th. Plain numbers, counted from what is already in Split it. Turn them off in Settings; a group can choose to show chore points to everyone in it. Home it adds them to its total.
- **What it cost over time.** A bill whose amount changes shows each month as a bar, and this month against the same month last year. Stats also show what living in the group costs each person a month.
- **A clear page after moving out.** Someone who left a group sees what is left between them and each housemate, with buttons to record or confirm it, instead of the full house view.
- **Money in the bank confirms a payment.** When Budget it sees an e-Transfer from a housemate, one tap there confirms the payment they recorded here, or records it if they hadn't (`payment_arrived` for assistants).
- **A settle-up card in Claude.** Ask Claude who pays whom in a group and it can show a small card with "I paid this", "They paid me" and "Got it" buttons, where Claude shows such cards.

### Improved
- **Who did how many chores.** Under the chores, a count of how many each person did this month.
- **Shorter rows on the phone.** Each row in Activity and a group's expenses is two lines on a phone: what and how much, then when and who. About half again as many rows fit on a screen.

### Fixed
- **A monthly chore keeps its day.** One set for the 31st moved to the 28th after February and stayed there. It now goes back to the 31st (or the last day of a shorter month).

### Removed
- **The microphone in quick add.** Voice stays in Home it on the laptop.

## v2.11.0 · December 11, 2026

**Two columns on your laptop.**

### Improved
- **A small laptop gets the two-column page.** A 14-inch laptop shows a page 960 wide, and Split it there was one stretched column. From 880 wide, Home shows balances and groups beside what you are owed, and a group shows its expenses beside its balances, bills and chores.
- **Activity, Friends and Groups keep a readable width** on a laptop instead of stretching from edge to edge, so an amount sits near its name.

### Fixed
- **Taking over a bill split by exact amounts.** When someone leaves a group, the person who takes over a bill now gets the amount the other one paid. Before, an exact-amount split kept the person who left. With nobody named, the rest share that amount.

## v2.10.2 · December 11, 2026

**Your assistant hears the whole answer.**

### Fixed
- **Answers with numbers carry their sentence too.** Some assistants, Claude among them, read only the numbers of an answer when it has numbers, and never saw the sentence that came with them: who a name is, what to confirm with you first, what to do next. `what_needs_me`, `get_balances`, `list_bills`, `recent_expenses` and the rest now put their sentence first in the numbers as well. Budget it and Home it read the numbers as before.

## v2.10.1 · December 11, 2026

**Money that follows the house.** Fixes for housemates who move out, statements that leave nothing out, and To split charges that stay split.

### Fixed
- **A housemate who moved out isn't charged rent any more.** A bill split by exact amounts kept charging the person who left, and so did a bill whose hand-over was still open when a second housemate left. Such a bill now pauses, says why, and tells the group.
- **The month statement counts one-on-ones with friends who aren't on the app.** It said "Nothing was spent that month" after a dinner with a friend who isn't on the app, though the page counted it. These now go under Outside groups and in who owes whom.
- **The statement on the 1st names everyone.** A housemate or friend who isn't on the app came out as "Someone".
- **A To split charge stays split when the friend joins.** After a friend joined and took over the history, the charge came back as waiting, and Budget it counted the whole amount as yours again.
- **An assistant can record a payment from someone who moved out.** The settle-up plan said "Cy pays you $30.00", but recording it answered that there is no one called Cy. New expenses for someone who left are still refused.
- **A bill amount goes on the right date.** Filling in a bill's amount for "2026-1" filled October's. Now the month or day has to match in full, and when two dates match, the assistant is asked which.
- **The money record for one friend is that friend's only.** Asked for Mo, an assistant also got Simone's lines, and both went into the money out and back in. A friend is now found by full name, first name or the start of it, the same as everywhere else.
- **Who owes whom says when a payment is waiting to be confirmed.** Right after sending $50, an assistant still answered "You owe Sherry $150.00" with no word of it, as if nothing was sent. Each person's line now says what you sent that they haven't confirmed yet, or what they say they sent you. The balance itself still changes once it is confirmed, as in the app.
- **Budget it knows a house bill was just posted.** On the 1st, once the rent was posted, the next due day moved to next month, and Budget it dropped your share from safe to spend before you had paid the housemate back. The bill list now also says when each bill was last posted and your share of it, not only for bills whose amount changes.
- **The statement of someone who moved out counts only what they are in.** After leaving, a housemate's statement said "the house spent $2,610.00 across 3 expenses", the rent they no longer pay included, while the app showed them $120.00 across 1. It now counts the entries they can see, the same as the app.
- **Someone who moved out can tell an assistant they paid.** "I sent Mo $30 for the house" was answered with "You’re not in a group called House", though the app lets them record it. The payment is recorded in the group they left, and Mo is asked to confirm it.
- **Taking back a payment says who paid whom.** After "Cy paid me $50" was undone, the assistant said it removed "the payment of $50.00 to Sherry", to Sherry herself. It now says "from Cy to you".
- **Money back counts in the money record.** A refund on something you shared was left out, so after $20.02 came back on a $100 grocery run for four, the record still said "then Mo owes you $37.50" when Mo owed $32.49. Money back now shows as its own line ("Money back you got, Mo's part") and lowers what they owe, in the app and for your assistant.
- **"Due today" for a hydro bill you already typed in says its amount.** Hydro posted at midnight and filled in at 7:30 still got "Hydro is due today: House: someone needs to enter this month’s amount" at 9. It now says "$112.40 for House" once the amount is in.
- **Budget it doesn't remind you of the same bill again.** The bill list now says whether Split it's bill reminders reach your phone, so Budget it can leave out its own evening "due tomorrow" for a bill you pay here.

## v2.10.0 · December 8, 2026

**More on each screen, less to scroll.** A group's month sits on its card, chores and the money record read in two clean lines, and the first day starts with three steps.

### New
- **A group's month at a glance.** A group's page says what everyone spent this month and your share of it, on the card at the top. Paying a friend back does not count as spending.
- **First steps on the first day.** With no groups, friends or expenses yet, Home shows one short list (start a group, add a friend, add what you paid) instead of three empty boxes, and it fits on one phone screen.

### Improved
- **Chores keep their whole name.** When a chore is due moved to the second line, beside whose turn it is, so the name is no longer squeezed between a label and the Done button.
- **The money record is shorter.** Each row is two lines: what it was and how much, then the details across the full width. More rows fit on a screen.
- **People in a group fit on one line.** The names at the top of a group are smaller chips, so the last person is not left alone on a second row.
- **Two groups share the row.** With two groups, their cards on Home fill the width of a phone instead of leaving an empty strip beside them.
- **Balances beside the main card on a laptop.** Who owes what now leads the right column on Home, so it shows on the first screen instead of far down the page. Your groups and Recent follow under it. Phones are unchanged.
- **Enter saves on a laptop.** In a pop-up, pressing Enter in a box presses its main button (Save, Create group, Record payment) when it is ready, so you can type and press Enter. On a phone the return key still only puts the keyboard away.
- **Laptop columns start level.** On Home, a group and a friend's page, the right column's first heading starts on the same line as the card that leads the left column.
- **Switches match your other apps.** An on/off choice such as "Remind people who owe me" has its words first and the switch at the right, with the same dark knob as in Home it and Drive it.
- **Letters on the coloured circles are easier to read.** The first letter of a name is now dark on every colour. White on red, green or teal was too faint.
- **Delete is quieter.** In an expense, a bill, a chore and a contact, Delete was a filled red button sitting where Save usually is. It is now an outlined red button, the same as in Budget it and Drive it.
- **Tablets get the side bar too.** From tablet width up, the side bar runs the full height with Settings at the bottom, the same as on a laptop and in your other apps.
- **Buttons answer the mouse.** On a laptop, a button changes shade when the pointer is over it, so you can tell what a click will hit. Touch screens are unchanged.

### Fixed
- **The join page has the app's icon in its browser tab.** It showed a blank page icon.
- **Small phones.** On a phone narrower than most (320 wide), this month's spend sat on top of last month's on Home, "Record payment" and "Expenses" were cut off, and the three amounts at the top of a statement ended in "…". Each now fits.
- **A short window keeps every tab.** With the phone on its side, or a laptop window that is short or zoomed in, the side bar ran off the bottom and Activity and Settings could not be reached. The bar now tightens to fit, and scrolls if it still cannot.
- **Big amounts in the small tiles are not cut.** On a phone, a statement or money record amount from ten thousand dollars up ended in dots. It is now set a little smaller and shows in full.

## v2.9.1 · December 8, 2026

**Your assistant says what is wrong instead of doing something else.** A handful of requests through the assistant connector used to be carried out in a way nobody asked for. They are now refused with a plain reason.

### Fixed
- **A group and one person together.** An expense sent with both a group and "with" one person was quietly split between the whole group. It is now refused, with how to share it with only some people in the group.
- **A share below zero.** Shares like "me −1, Alex 2" used to drop the person with the minus and put the whole expense on the other one. A share has to be 0 or more now. A share of 0 still leaves that person out.
- **An amount that is too big says so.** Anything over $1,000,000 was answered with "Amount must be more than 0."
- **A blank group name no longer picks your only group.**
- **Two waiting charges with the same name are told apart.** When two charges in To split share a name, the answer lists each with its day, amount and id, so the right one is shared.
- **"Since" has to be a real day.** Asking for expenses since February 30 is refused instead of quietly answered.
- **An expense with a broken day or title can't be saved.** The app never sends one, but another program could: a number where the day or the title belongs was saved as it came, and from then on the month statement and the assistant's list of expenses failed for everyone in the group. A day also has to be a real day on the calendar.
- **One that was already saved is mended.** If such an expense got in before this version, its day becomes the day it was added the next time Split it starts, so the month statement, the month summary and the money record work again.
- **A year that is a slip of the finger.** An expense or payment dated in 2062, 9999 or 0206 was saved and then sat at the top of every list and in no month anyone opens. A day before 2000 or more than a year ahead is now refused, with "The year 2062 doesn’t look right. Check the day."
- **A name that isn’t text.** When an assistant sent the people to split between in the wrong shape, the answer was: No one called "[object Object]". It now says a name has to be text and how to send an uneven split.
- **"False" means no.** A yes or no sent by an assistant as the word "false" counted as yes, so a repeat marked "again: false" was added a second time. The words are now read as meant and anything else is refused.
- **A charge that is gone in Budget it leaves To split.** When your bank took a pending charge back, or you deleted a cash purchase in Budget it, it stayed in To split here as a charge with nothing behind it. Budget it now takes it off the list (this needs Budget it v1.10.1 too).
- **"Last month" is a month.** An assistant asking for the statement for "last month" or "November" was told the month must look like 2026-11. Those are now understood, as they already are in Budget it, and a month that doesn't exist (2026-13) is refused instead of answered as an empty month.

## v2.9.0 · December 6, 2026

**Easier to read at a glance.** Expenses get a picture that fits, details are split by small dots, and the laptop side bar matches your other apps.

### Improved
- **A picture that fits.** An expense that came in without a category (from Budget it, from your assistant, or an old one) gets the picture its name suggests: a cart for Costco, a fork for "Pizza night", a house for rent, a ticket for a concert. Nothing about the expense itself changes.
- **Details split by dots.** Under each expense the day, the group and who paid are separate pieces ("Yesterday · Maple St · You paid") that wrap whole, and who paid is a first name so a long name is not written twice.
- **Friends, the same everywhere.** Balances on Home shows each friend the way Friends does: the last thing between you two under the name, the amount, and "owes you" or "you owe" under it. A friend who is not on the app says so after it.
- **Last month beside this month.** The spend tile on Home shows last month's number next to this month's. The small line only draws once there are three months to compare.
- **"To split" at a glance.** A charge waiting to be split shows its amount on the right, the same place as every other amount, and the card is shorter so more of Home fits on one screen.
- **One group, one full row.** With a single group, Home shows it as a full row with who is in it and what you are owed, instead of a small tile beside an empty space.
- **Settings on the side.** On a laptop the side bar runs the full height of the window with Settings at the bottom, the same as in Budget it and Drive it.

### Fixed
- A charge sent from Budget it that you split, and whose expense was deleted afterwards, comes back under "To split". Before, it was waiting in Budget it and showed nowhere in Split it.

## v2.8.2 · December 6, 2026

**To split comes back when it should.** Three small things between Split it, Budget it and your assistant are fixed.

### Fixed
- **A charge you split and then deleted is back under To split.** When an expense made from a To split charge was deleted, the charge stayed hidden, so it could not be divided a second time while Budget it kept waiting for it. Your assistant now sees it as waiting again and can divide it again.
- **What you type for the title no longer lands in the amount.** The form puts the cursor in the amount a moment after it opens. On a slow phone that came late, after you had tapped the title, so your words went into the amount box and Save stayed off. The cursor now stays where you put it. The same goes for a part payment and for the search box.
- **Assistants are told when they send the wrong thing.** A list or an object where a name belongs was read as “[object Object]”. Now the assistant is told, for example, “group has to be text”, before anything happens.
- **A charge kept as “only mine” can be sent again.** Sending the same charge from Budget it a second time was refused as already there, although it showed nowhere. It now goes back on the list.
- When your assistant records a payment that the other person still has to confirm, it says that the balance changes once they confirm, instead of “you still owe” the full amount with no reason.

## v2.8.1 · December 5, 2026

**Plain names, nothing cut off.** Charges read the way you’d say them instead of the way a bank prints them, and nothing on a screen is cut short or runs off the edge.

### Improved
- **Plain names.** A charge sent over from Budget it, or an expense made from one, reads in plain words: “COSTCO WHOLESALE W1265 BRAMPTON ON” is **Costco**, “REAL CDN SUPERSTORE #1520 BRAMPTON ON” is **Real Canadian Superstore**. A title you typed is left alone.
- **Friends says more.** Under each friend is the last thing between you (“Last: Rogers Internet, Dec 5”) instead of “you owe” written twice.
- This month’s line on Home’s big card wraps as two whole pieces: what went out to friends, then what came back in.

### Fixed
- A long name in a list of choices no longer runs off the edge of the screen: it wraps inside its button.
- Page titles, items on a receipt and the name in the bar above a new expense wrap onto a second line instead of being cut off. Titles in lists show up to three lines.
- The small dots between details no longer hang at the end of a line or start the next one.
- Links inside a sentence (“Paste a list”, “Add a bill”) are easier to tap.

## v2.8.0 · December 5, 2026

**Your money record.** Split it now keeps a clear record of every dollar that went out to friends and came back in, so you can see it all, month by month.

### New
- **Money record on Activity.** Switch Activity to Money record to see a month at a time: what went out to friends, what came back in, and the difference. Every line says who and what (“You paid for Max · Groceries · $60.00 in all”, “Max paid you · Settle up”), the amount out or in, and where you two stood right after it (“then Max owes you $40.00”). Filter by Money out, Money in or one friend, and step back through earlier months. Activity remembers which view you like.
- **Download a month.** One tap saves the month’s record as a spreadsheet (date, friend, what happened, description, group, out, in, balance after). The month’s statement is one tap away too.
- **This month on Home.** Inside the big card: “Dec $30.00 out to friends · $40.00 back in”. Tap it to open the record.
- **Your record with each friend.** A friend’s page starts with everything out to them, everything back in, what’s still owed, and the last payment (“Max paid you $20.00 on Dec 3”).

- **Ask your assistant.** A new `money_record` tool gives Muse or Claude the same record for any month, or for one friend: “How much did I lend Max in November?”

### Improved
- **Settings in one place.** Tap your initial at the top: Settings is in groups, in the same order as Budget it, Home it and Drive it: Look (Auto, Day or Night), Reminders, You, Split it (month statements), Your other apps and assistants, Your data, About.

## v2.7.0 · December 5, 2026

**A new look, and Budget it and Home it understand Split it better.** Split it now looks like the rest of the Budget it apps: one glowing card for the number you open the app for, calmer cards around it, and a proper side menu on the laptop. Behind the scenes, your other apps can now count only your share of what you paid.

### Improved
- **Home leads with one glowing card.** “Overall, you’re owed” glows amber, with what you’re owed and what you owe side by side in two soft tiles underneath. When you owe overall, the card turns a soft red instead, so you can tell at a glance.
- **This month’s spend reads in one line,** with the number bigger and the six-month line beside it.
- **Notices** (like What’s new or a month statement) are plain cards, so they don’t run into the card above.
- **A friend’s page is tidier.** Add expense, Settle up, Remind and the part-payment button sit two by two instead of in a long row. The part-payment button now just says “Ben paid some” or “I paid some”.
- **Settle up answers stay on one line** on a phone.
- **The same tab bar as Budget it, Home it and Drive it:** the same size, the same icons and labels, a round Add in the middle, and the page you’re on marked with a soft pill and a filled icon.
- **Every detail shows.** An expense’s second line (“Dec 2, Maximiliana Featherstonehaugh, You paid”) wraps instead of ending in “…”, and long group and friend names get two lines.
- **Laptop:** the side menu has full-size names, taller rows and the Split it name on top, like Budget it.
- **Budget it can count only your share.** Your assistant's list of recent expenses and payments also goes out as numbers: each expense with who paid and your share, each payment with who paid whom, and for a payment you made, what it covered (your share of what that person paid for, by category). Budget it uses this to count only your share of a bill or a grocery run you paid for, to treat a housemate paying you back as paid back and not as income, and to file what you send a housemate under what it was for.
- **Recent expenses since a date.** Assistants can ask for everything since a day, not only the last few.
- **A guide for bills that change.** For a bill whose amount changes each time, like hydro, the bill list also says what it was last time and what your share was, so Budget it can plan for about the same.
- **Drive it in Your apps.** When Drive it is set up next to Split it (DRIVE_IT_URL), Your apps can open it too, like Home it already does.
- **Shared files stay the same.** The files Split it shares with Budget it and Home it are listed in shared-files.json, and a test fails when one changes here without the others. `node tools/shared-files.js check` compares them with the apps next to it.

## v2.6.2 · December 5, 2026

**A security and fixes update.** Everything from the December 5 review: someone who moved out can't keep changing a group, sign-in guessing is slower everywhere, and a few side doors now follow the same rules as the front one.

### Security
- **Moving someone out of a group now really takes them out.** They still see the group and the entries they are part of, so they can settle up, and they can still record or confirm a payment they are in. They can no longer see expenses added after they left between other people, add or change anything, bring themselves back or add someone. Anyone still in the group can bring them back.
- **Sign-in guessing is slower and can't be reset.** Wrong tries from one place still mean a 15 minute wait after five, but signing in to your own account no longer clears the misses aimed at someone else's, and typing the password again no longer clears wrong sign-in codes. Five wrong codes end that sign-in (type the password again), and ten wrong codes in an hour pause codes for that account. Many tries at one account at once now wait their turn instead of all running together. Your account is never locked by someone typing your name.
- **A sign-in handed over by Home it or Budget it** can't make an invite through "Send their history as a link", change your e-Transfer address, take a copy of all your data, add a calendar feed, add a phone for notifications or make a friend link. For those, sign in here with your password.
- **Changing your password signs your assistants out**, as a reset already did. They connect again with the new password.
- **Turning on a sign-in code asks for your password**, so nobody holding your unlocked phone can lock you out with a code only they have.
- **Names can't be faked.** "Added by", "edited by", a comment's writer and who last did a chore are always the person who saved it.
- An assistant's sign-in can't be sent in the web address any more (only a key made on the laptop can), and refreshing a sign-in ends the older one.
- Pay links stop working 90 days after they were last opened, or 30 days after the balance reached zero. Make a new one any time.

### Fixed
- **Moving an expense to another group checks it again.** Everyone on it has to be in the new group, so an expense can't be hidden in a group only one person is in.
- **Repeating bills follow the money rules.** A bill is checked when it is saved (the payer and everyone sharing it are in the group, the shares add up), and if a bill would post an expense that breaks the rules, it is paused with the reason and the group is told. Expenses posted by a bill now have a version and a change history like any other.
- **Putting something back from Recently deleted tells everyone in it**, the same way removing it does.
- **The month statement and the 1st and 15th reminders are sent late instead of skipped** when the laptop was off that day.
- **An assistant's retry no longer does it twice.** Typing in a bill amount, marking a chore done and adding a chore are each done once. When two months of a bill are waiting, the assistant is asked which month instead of filling the oldest.
- An assistant can't add an expense on a date that doesn't exist (like 2026-99-99), and saying "me" to confirm a payment gives a clear answer.
- **A charge sent from Budget it is added once**, even when the answer was lost and Budget it tries again later (assistants can give add_expense a ref).
- **The Splitwise import leaves out rows in another currency** and says so, instead of bringing them in as Canadian dollars.

### Improved
- **Backups hold everything.** Once a day, data/backups also gets a dated copy of the accounts (without sign-ins), assistant connections, claims and pay links, 30 days kept. A backup now includes pay links, so they keep working after a move to a new laptop.
- **The smaller data files can't be wiped by damage.** If one is damaged, it is kept aside, put back from the last daily copy, and the owner is told. users.json's copy is never refreshed from a file that has lost everyone.
- Receipt photos uploaded but never saved with an expense are deleted after 2 days, and only the last few "before restore" copies are kept.
- The screen test runs in Toronto time, so it passes at any hour.

## v2.6.1 · December 5, 2026

**Feels like an app on your phone.** Screens stay put when you drag them.

### Fixed
- **Sheets no longer slide sideways on iPhone.** Date boxes (like “When” on a payment) drew wider than their column on iPhone, which could push a sheet past the screen edge. Date boxes now fit, sheets only move up and down, and the page doesn’t bounce past its ends.

## v2.6.0 · December 4, 2026

**A statement when the month closes, and a pay link for people who aren't on the app.** Plus ready-made routines for your assistant.

### New
- **Month statement.** On the 1st at 9 am, last month closes and everyone with phone notifications gets "Your November statement": what the house spent, your share, and who you owe. Tap it for the whole statement: every group, every expense with your share, and where you stand today, with e-Transfer details to copy. You can open any month's statement under Your spending or from a group's summary, and for the first week of a month Home has a card for the one that just closed.
- **Changed after close.** Nothing is locked, but anything added, changed, removed or moved to another month after a month closed is marked on that month's statement, so a number that moved is never a surprise. The laptop's own clock decides, not the date typed on the expense.
- **Copy or print a statement.** "Copy as text" for a message, "Print or PDF" for a clean page.
- **Pay link.** For someone you track by name only (a guest in a group, or a contact of yours): open their page and tap "Make a pay link". They get one private page with no account and no sign-in. It shows what they owe, the expenses behind it, and your e-Transfer details with Copy buttons, and it follows the numbers as you record payments. You see how often it was opened, you can make a new link (the old one stops working), and you can switch it off.
- **Routines for your assistant.** Three ready-made requests: Month close, The hydro bill email came, and Sunday money check-in. An assistant that supports them lists them by itself. For one that doesn't, copy the words from AI assistants in your profile. Nothing is recorded until you say yes.
- Assistants can read your month statement (`month_statement`), with what changed after the close and who to pay.

### Improved
- The connector also speaks the newest assistant standard (MCP 2026-07-28) next to the one it spoke before, so an assistant on either keeps working.
- When an assistant removes something ("undo my last entry") and it is able to show you a question, you are asked "are you sure?" first.
- An assistant can introduce itself with a document at its own web address, so it doesn't have to register with your laptop first.

### Fixed
- Lists inside a fold-out (like "How to add it to Claude") could run a few pixels past the edge of their card.

### Security
- **A pay link can't be guessed or rebuilt.** The address is long and random, and the file on the laptop holds only part of what opens it, so a copy of that file opens nobody's page. The page shows only the expenses that person is part of: never notes, photos, other people's shares, or anyone's contact details but yours. Search engines are told to stay away, twenty wrong addresses from one place mean a 15 minute wait, and the links of a removed account stop working.
- A sign-in handed over by Home it or Budget it can look at a pay link, but can't make one or switch one off.
- On the newest assistant standard, a key inside the link is refused: the key goes in the key field. An older assistant that only has a box for the link works as before.
- When Split it reads an assistant's document, it refuses an address that points at the laptop or the home network.

## v2.5.0 · December 3, 2026

**Move a charge from Budget it to Split it, and split it later.** Something you paid that's really shared lands in a private "To split" list, and you divide it between friends or a group whenever you're ready.

### New
- "To split" on Home: charges you send over from Budget it (or that your assistant adds) wait here, with the date and amount. Only you see your list, and the Home badge counts them.
- Tap "Split it" and Add expense opens already filled in (title, amount, date, paid by you). Pick the friends or group, save, and the charge leaves the list.
- "Not shared" keeps a charge as yours and takes it off the list, with Undo.
- Budget it hears back: once a charge is split it shows which group or friend it went to and your share. If you later delete that expense, the charge is back in "To split".
- Assistants can list your "To split" charges, split one ("split the Costco charge with Maple St"), or mark one not shared. "What needs me" lists them too.
- Assistants and Home it get bills, chores and "what needs me" as numbers too, next to the same sentences, so Home it's Inbox can show what's waiting here.

## v2.4.2 · December 3, 2026

**Add expense checks your split again, and opening Split it from your other apps is safer.** A round of fixes from a full review, and a security update. Nothing looks different.

### Fixed
- Add expense had stopped checking the split before saving (since v2.2.0). Save stayed on with nobody picked, with exact amounts or percentages that didn't add up, with a second payer not chosen, and with another currency but no exchange rate, which saved the expense as $0.00. The message under the split is back, and Save waits until it all adds up. If you have an expense in another currency that shows $0.00, open it, type the rate and save.
- Settle up on a friend's page: un-ticking a group can turn round who pays whom, but the sheet still said "Ben pays you" while it recorded you paying Ben. The names, the arrow and the "still owed" line now follow what's ticked.
- After "I paid this", the row kept offering "I paid this" for the full amount while the payment waited to be confirmed, so the same money was easy to record twice. A row that's fully waiting now says so and has no buttons, and one that's partly waiting offers only what's left. The person being paid is pointed to "Needs you" to confirm it, not offered "I got this" on top. Settle up on a friend's page leaves out what's already waiting, too.
- A payment to someone whose account was removed waited forever for a yes that couldn't come. It now counts when it's recorded, and one that was already stuck has a "Count it" button on its page. A person the owner removed shows as "Former member", not "Someone".
- The "HST 13%" and tip buttons could come out a cent low: 13% of $10.50 gave $1.36, and now gives $1.37.
- Importing from Splitwise: with a name set to Skip, that person's share could land on whoever came first in the file, and a row that two people paid lost the second payer's credit. Now everyone owes exactly what Splitwise says, the payer keeps the rest, and a second payer gets a line of their own.
- Settling up across several groups at once: if one of the payments didn't save, the ones after it are no longer recorded on top of the gap, and the message says how many were saved.
- Assistants: with two months of the same bill waiting for an amount, "the hydro bill is $81" failed with "more than one bill matches" unless the name was typed exactly. It fills the older month first, like the app. If a bill with that name is waiting in two groups, it asks which group and doesn't guess.
- Assistants: a chore marked done moved to a date one day early on a laptop set far ahead of UTC (New Zealand in summer, for one).
- The README no longer asks for donations, and the GitHub Sponsors button is gone from the repository.

### Security
- **"Open it already signed in" is a lighter sign-in now.** When Home it or Budget it opens Split it for you, you never typed your password or sign-in code: the other app used a key kept on the laptop. That sign-in now lasts one day and can do everyday things only. Changing your password, email or sign-in code, making invite links or assistant keys, deleting your account and the owner's page ask you to sign in here with your password first. So a leaked key can no longer take over an account.
- **An option to keep that key at home.** With `HANDOFF_FROM=local`, Split it only hands the one-time sign-in to an app asking from the same computer or home network.
- **Phone notifications only go to real push services.** A notification address must be a public https address. One that points at the laptop or the home network is refused, and each person keeps at most 10 phones.
- **Files readable by you only.** `db.json`, `users.json`, `oauth.json` and receipt photos are now written so only the laptop's own user can read them. Files from before are closed when this version starts.
- **Stays on https.** Over https, browsers are told to keep using https for Split it.
- Only the person who was paid can make a payment count. A hand-made request could step around that by changing who a counted payment was to or from, or by turning an expense into a payment. The server now treats each of those as a new payment that needs the recipient's yes.

## v2.4.1 · December 3, 2026

**Your AI assistant can do more.** Muse, Claude or any connected assistant can now handle part payments, bills and chores. Split it also gets its new icon, and the typing fields look right again.

### New
- Assistants can record a payment someone made to you ("Ben paid me $100"), not only ones you made. It counts right away, and the reply says what's still owed.
- "What needs me": an assistant can list payments to confirm, bills waiting for an amount, and chores that are your turn.
- New app icon from the Home iT family logos: the family house cut in two, one half lit amber. It shows on your home screen, in the browser tab and in notifications. (Already installed? Remove Split it from your home screen and add it again to see it.)
- Assistants can confirm a payment you got, type in a bill's amount when it arrives (split the way the bill is set up), add a chore, list chores, and mark one done (the turn passes on, like the Done button).
- "Export this month only" in a group's settings, next to "Export to a spreadsheet": the same spreadsheet with just this month's expenses and payments.

### Fixed
- Amount boxes (part payments, settle up, add expense, bills) showed a second blue outline inside the field when you tapped in, and it cut through the "$". Now the field's own edge turns blue, with a soft glow, and nothing else.
- The same double outline is gone from quick add, search and every other text field.
- On some phones a group page could end up a little wider than the screen, so everything after it looked slightly zoomed in and cut off at the right edge. The page now always stays the width of the screen.
- In a group, "Calendar" and "Add bill" ran together as one phrase. They have room between them now.
- The eight colours in your profile fit on one row on a phone.

## v2.4.0 · December 3, 2026

**A new look, and part payments.** Split it now wears the Split iT design from the Home iT family, and you can record "he paid me $100" without settling the whole balance.

### New
- **New design.** Warm Day and Night themes (they follow your phone, or pick one under Look in your profile), Bricolage Grotesque and DM Sans type, calm cards with hairline edges, a floating tab bar with a round add button, and one-colour icons. Amber now only marks what changes a balance: Add expense, Settle up, I got this. Money coming to you is blue and money you owe is rose. The sign-in and join pages match.
- "Ben paid me some" (or "I paid Ben some") button on a friend's page. It opens straight to an empty amount, so you just type what was paid.
- "All of it", "Half" and "Some of it" choices above the amount whenever you settle up, in a friend's page or a group.
- "Only part" button on every Settle up row in a group, next to "I paid this" or "I got this".
- Bills show their due date as a date tile, with the amount, who pays and your share on the right. A "Due in 3 days" tag shows only when it's close.
- On Home, the balance card now splits into "Owed to you" and "You owe".

### Improved
- While you type a part amount, the sheet says what will still be owed ("Ben will still owe you $150.00"), and the message after saving says it again.
- AI assistants are told that a payment can be part of what's owed.
- Chores get a quiet Done button, since amber is kept for money. Things that need you get a soft rose icon.
- On/off settings (Repeats, Archive, Remind) are now switches.
- Empty lists are a calm card with a tick instead of a dashed box.

### Removed
- The guides (Luffy and Boa Hancock), their art, the wanted poster and the "PAID!" party screen. Milestones and thank-yous now show as a short message at the bottom.

## v2.3.0 · December 3, 2026

**Your apps, linked.** Split it, Budget it and Home it now know about each other and run together on one computer.

### New
- "Your apps" button on the home screen, next to your profile: opens Budget it or Home it. It shows up once their addresses are set (BUDGET_IT_URL, HOME_IT_URL in split-it.env) and stays hidden otherwise.
- Opens already signed in: Home it and Budget it can open Split it as you, without the sign-in page, when they hold a key for your other apps (`node server.js mcp-key NAME --apps`, made for you by `apps link NAME` in Home it's all-apps folder). The address they use works once, within a minute.
- Home it's bedroom screen can show Split it inside itself, with a Back button.

### Security
- A key for your other apps is the only kind that can open a signed-in page. Keys for AI assistants and assistant sign-ins can't. Remove it like any other key, under AI assistants in your profile.
- Only the apps you list may show Split it inside them. With none listed, nothing else can, as before.

## v2.2.0 · November 11, 2026

**Safe to host, and easier to live with.** The server now checks the money on every save, every change leaves a trail, nothing you do offline is lost without a word, sign-in gets a second step, and backups leave the laptop locked.

### Highlights
- **History on every expense.** Open an expense or payment to see who added it, who changed it and when, with the old and new values. The laptop writes it, so no phone can skip it. Each group also gets an Activity list.
- **Deletes always go to the bin, and people are told.** Removing an expense or payment sends it to Recently deleted, says who removed it, and notifies everyone in it. Anyone in it can put it back.
- **Offline changes are never lost silently.** If the laptop refuses something you did offline, the app tells you which change and why, and keeps it in a Not saved list with a Redo button.
- **No more shared lockout behind a proxy.** Behind Docker, Traefik, Coolify or Cloudflare, one person's wrong passwords no longer lock out the whole house.
- **Locked backups that survive the laptop.** Point Split it at a USB drive or a synced folder and the records go there every 6 hours. Set a passphrase and only it can open them.
- **The server checks the numbers.** Shares have to add up to the total, and only the person who was paid can say a payment arrived. Until now the page checked this and the server trusted it.
- **Sign-in code.** Add a 6-digit code from an authenticator app as a second step after your password, with backup codes for a lost phone.

### New
- New home screen icons: a split house on yellow, with no characters.
- Split it can be listed in the official MCP registry (server.json), so assistants and directories can find it.
- History on every expense and payment: the last 20 changes, with who, when, and the old and new amount, title, date, shares and who paid.
- Activity for each group: a new Activity button on the group page lists recent adds, changes, removals and payments. Tap one to open it.
- Two people editing at once: if someone else saves an expense while you have it open, your save is stopped instead of overwriting theirs. The app says "Someone else changed this while you had it open. Have a look and try again." and shows you the new version.
- Hand a group over: the person who runs a group can pass it to someone else in it, from Group settings.
- Download my data and Delete my data, in your profile under Your data and privacy. Deleting needs your password. Expenses you share with others stay, shown as "Former member", so nobody's balance changes, and groups you made pass to someone still in them.
- Not saved list: changes the laptop couldn't save stay on Home and in the pill at the top until you tap Redo (the form opens again with what you typed) or dismiss them. The pill also says "Waiting to sync (N)" and when the phone last caught up.
- Bring old expenses along: invite someone you've been tracking by name (a private contact, or a name-only member of a group) and their invite link carries that history. After they join they see what's waiting, with every entry and their share, and tap "Yes, that's me" or "Not me". Someone already on Split it gets the same choice as a request. The server moves everything in one step and checks that every balance comes out the same; either of you can undo it for 7 days. Anyone in a group can hand over its name-only member, and the group gets a notification. Private expenses that also include other people not on the app stay with you, and the new person gets one "Carried over from before you joined" line for their part.
- @tags: everyone gets a unique tag (changeable in your profile). Add friend finds people by exact tag or checked email and sends a request they accept. No list of everyone once a Split it has more than 15 people.
- Friend link with a QR code in your profile: anyone on Split it who opens it becomes your friend. Make a new link any time and the old one stops working.
- "Is Mohit your Mohit?": when someone on the app shares a first name with a person you track by name, Home suggests sending them that history (never on its own).
- Add friend shows your open invite links, friend requests and hand-overs, with Cancel and Undo. The join page fills in the invited person's name and says how much is waiting for them, without showing amounts.
- Sign-in code (profile, Signing in). Works with any authenticator app. Eight backup codes, each good once. The owner can turn it off for someone who lost their phone, from the owner's page or with `node server.js code-off NAME`.
- A second place for backups: set `BACKUP_COPY_DIR` in `split-it.env`. The records go there every 6 hours (one file a day, 14 kept), and each receipt photo is copied there once. The owner's page has a "Copy off the laptop now" button.
- Locked backups: set `BACKUP_PASSPHRASE` and the copies off the laptop become `.locked` files that only the passphrase opens. The owner can also download a locked backup ("Download everything (locked)", or "Download locked…" to pick a passphrase for one download).
- Restore from the laptop: `node server.js restore FILE` puts back a `.zip`, a `.locked` file or a daily `db-….json`, even while the app is running. Use it for backups over 100 MB.
- Time zone: set `TZ` so reminders, bill dates and "today" follow the house's clock. The owner's page shows the server's zone and warns when it's UTC or differs from the owner's phone.
- Home currency: set `HOME_CURRENCY` (for example `USD` or `EUR`) and amounts, notifications, the calendar and the AI assistant all use it. It stays CAD unless you change it.
- Trip currency: in group settings, pick the currency you mostly pay in. New expenses there start in it and are turned into your home currency at the day's rate, plus a card fee (2.5% unless you change it, 0 for cash). The expense says "includes 2.5% card fee", and you can change the fee on any single expense.
- Who takes over a bill: if someone leaves a group while they're still in a bill, the bill pauses instead of charging them. The group page asks who takes over, with a button for each person or "Split it between the rest". Anything that came due while it was paused is added once someone picks.
- Make a new calendar link: shared it by mistake? Make a new one and the old one stops working.
- Two people paid: on a new expense, tap "Two people paid" and enter what the second person paid. It's saved as two entries, so the balances come out exactly right.
- Record a payment between two other people in the group. The settle-up list shows "Record it" on their transfer, and "waiting for … to confirm" once it's recorded.
- On a person's page in a group: the transfers that clear their balance, and "Who pays these bills now?" when they pay a bill.
- "Yes, got them all" when three or more payments are waiting for you to confirm.
- Swap a chore: open a chore and tap "Swap with …". They take this turn, you take theirs, and they get a notification.
- Share into Split it: with the app on your home screen (Android), share text from another app and it lands in quick add.
- Quick add understands money coming in: "refund 20 from costco" or "sold the couch 90" opens with Money coming in turned on.
- Connect your own AI assistant from the app: your profile has a new AI assistants section with your connector link, steps for Claude, a list of the assistants and keys that act as you (with when each was last used), and a Disconnect button for each. Anyone can make their own key for an assistant that asks for one, without the laptop command line.
- Your AI assistant can do more: split by shares or exact amounts, tell you who should pay whom, list the bills coming up, and sum up a month. After adding an expense it says what your own share is, which Budget it uses to count only your share in your budget.
- The owner's page says when a newer Split it is out, with a link to what changed. `UPDATE_CHECK=off` turns that off.
- A "What's new" card on Home after an update, shown once.

### Improved
- When someone removes an expense or payment you're in, you get a notification ("Ana removed Hydro") and a message in the app, with a link to it in Recently deleted.
- When the server refuses a change, the app gives the server's own reason in plain words, for example "Only Ana, who runs this group, can rename it", instead of a general "You don't have permission". Group messages name whoever runs the group now, so they stay right after a hand-over.
- Your profile says plainly who can see what: groups are private from housemates who aren't in them, but not from whoever runs the laptop.
- You stay signed in while you use Split it: each day you open it, your sign-in runs another 90 days.
- Too many wrong passwords for one account now slow its sign-in down for a short while instead of locking that person out. Five misses from one visitor still mean a 15 minute wait for that visitor.
- Connecting an assistant: if you're already signed in to Split it in that browser, one tap on Allow is enough. People who sign in only with Google can connect one too. The connect page shows, in large type, the address your key goes to, so a look-alike app is easy to spot.
- Moving someone out, handing over their bills, "Yes, got them all", linking a guest, making or editing a group, "Two people paid", pasting a list, removing a friend, adding a comment and the Splitwise import now save all at once: everything goes in or nothing does, so balances are never left half-updated.
- A change that keeps failing no longer holds up everything behind it: after a few tries it's set aside and you're told. Sending gives up after 20 seconds instead of hanging, and the phone retries with growing waits.
- Backups are taken every 6 hours and each time the app starts, so every update begins with a fresh copy. The last 12 are kept, plus 30 daily copies and the Sunday copies for a year.
- Backups are written to disk as they're made, one photo at a time, instead of built whole in memory. Restoring from the website accepts locked backups and asks for the passphrase.
- Expenses and payments are on the laptop's disk before your phone is told they were saved. The owner's page warns when the disk is 90% full.
- Exchange rates come from the laptop, once a day for the whole house. Each expense keeps the rate, its day and the card fee, and says plainly when an older rate is being used because the rate service isn't answering.
- Moving someone out takes them off the bills first, then out of the group.
- The AI assistant: in a trip group it asks which currency an amount is in and converts it like the app does (it never saves euros as dollars), it splits the odd cent the same way as the app, and it gives back the numbers as data next to its sentence for Budget it.
- Receipt reading no longer needs an outside website. The reader (about 11 MB) comes from your own Split it, so it works on a home network with no internet.
- Laptop commands (`add-user`, `set-password`, `remove-user`) now work while the app is running and take effect right away. No more restart.
- The app is now installed in `~/split-it` with a service called `split-it`. Running `install.sh` moves an older `~/house-split` over for you, data and settings included.
- Runs on Node.js 22 or newer. Node 18 and 20 no longer get security fixes, so the installer now sets up Node 24.
- In Docker the app runs as an ordinary user instead of root, with extra privileges dropped.
- "Last time" on a new expense only looks at entries of the same kind, so a refund never suggests a charge and the other way around.
- Bills split by percentage say so, with each person's %.
- Keyboard: sheets take focus when they open, keep Tab inside, and give focus back when they close. Your guide can be reached with Tab and opened with Enter.
- Better contrast for the green "owed" text in light mode and for initials on bright colours. Images are a little smaller.
- The group page's buttons wrap on very narrow phones instead of running off the edge.
- New tests start the real server and check who can see what, the money rules, sign-in (also behind Cloudflare and Traefik), backups and the assistant, and that text people type never runs as code. Browser tests walk a whole household through the app on three phones, and check updating from v2.1, offline use, a shared phone and the Claude preview. The release check also tests the Docker image: build, start, sign in, save, restart, and check nothing was lost.
- Friend requests and history hand-overs show up on the other person's open page right away, instead of after up to a minute or a reload.
- Deleting one part of a "Two people paid" expense moves both parts to Recently deleted, and putting one back puts both back. Before, the other part kept counting.
- After someone takes over history logged under their name, the expense history says "Mohit took over the share logged before they joined" instead of listing the same name twice.
- Tapping Done on a chore that comes back to you says "Your turn next".
- Easier on a phone: small buttons, chips, the style switches, colour dots, the close (×) button, the calendar arrows and links like "Forgot password?" are at least 40px tall. An expense's Edit, Copy, Favourite and Delete fit (Delete ran off the edge). Long sheet titles and labels wrap instead of being cut off.
- A typed amount the app can't read is explained right under the amount box. The owner's page lists its warnings one under the other. The join page shows which box you're typing in.
- Clearer words: the Not saved message reads as two sentences with times like "6:43 a.m.", history handed to you shows dates like "Jul 14", a trip expense says "rate from Nov 8", the bills calendar says "Download a copy", and assistant keys say "Paste it where your assistant asks for an API key or token".
- Bills calendar: the note comes before "Make a new link", and the second tap resets after a few seconds like everywhere else.
- Screen readers: the calendar link box has a label, the amount box says when its amount is wrong, and handing a group over reads out the "Tap again" step.
- The AI assistant: `add_expense` and `record_payment` take `again: true` for a real repeat within 2 minutes. `list_groups` and `get_balances` give back structured data too, and each person in `get_balances` also carries `amount`.
- The website now says running Split it and Budget it together costs $70 a month, with bank linking in Budget it costing extra.

### Fixed
- Behind a proxy (Docker, Coolify, Traefik, Cloudflare), five wrong passwords from one person locked everyone out for 15 minutes. Split it now counts tries per real visitor.
- New assistants couldn't always connect. Apps that signed up but never finished are now cleared after a day, and when the list is full the oldest unused ones make room.
- Deleting an expense by talking to the server directly deleted it for good, skipped the bin and told nobody. Now every delete goes to the bin.
- The bin always shows who really removed an entry. A phone can't put someone else's name on it.
- Changes the laptop refused while you were offline disappeared without a word, even though they had shown as saved.
- One stuck change could keep every later change from reaching the laptop, and when the laptop came back, queued changes weren't sent until something else happened.
- Changes made offline could be lost if you added another one while the first was still sending.
- A full disk crashed the app over and over. Now it keeps showing everything, says plainly that new changes can't be saved, tries again by itself and warns the owner. Refused changes are never shown as saved.
- If `db.json` was damaged and the app started from a backup copy, nobody was told. The owner now sees a banner naming the copy and when it was taken. A file of the wrong shape (like `{"docs":null}`) now counts as damaged too.
- A restore checks the whole file before replacing anything, and refuses one that isn't Split it data (empty or the wrong shape) with a clear message.
- Backup names, "today", the "Carried over from before you joined" line and the "Download my data" file name used UTC dates in places. They now use the laptop's own day (`TZ`).
- Amount boxes no longer guess. "12,50" is $12.50 and "1,234.56" still works, but "1.234,56" (which became $1.23) or "10-15" (which became $1015) gets a short note and can't be saved. Quick add leaves an unclear amount empty and says why.
- An AI assistant that tried again after a slow answer could add the same expense or payment twice. A repeat within 2 minutes now gets "Already added".
- A bill kept charging someone who had left if the move-out helper wasn't used.
- A reminder could be sent to any account, for any amount. Now it only goes to someone who really owes you, and never for more than they owe.
- Odd names like "constructor" could pass as a real person in a one-on-one split, and showed up as "Object" in notifications.
- AI assistants now see your one-on-one balances with friends who aren't on the app (and carried-over balances). Before, they only saw groups. They can also add expenses and record payments with those friends, which stay private to you.
- Moving a bill's next due date later (say Dec 1 to Jan 1) still charged the month in between.
- Filling in an older variable bill used the bill's current split instead of the one it was posted with.
- A month where refunds beat spending drew its bar and category rows below zero. It now shows as zero.
- New profiles start with a guide picked in the picker, not a random one.
- Someone taken off an expense, or whose expense moved to another group, now sees it disappear right away instead of after a reload.
- The AI assistant could create a person called "me" when asked to split or pay "with me".
- One badly encoded cookie from another app on the same laptop could stop every page from loading.
- The only owner could remove their own owner status, leaving nobody able to open the owner tools.
- A Splitwise import marked every payment as received. Payments to someone who uses Split it now wait for them to confirm, like any other.
- Delete my data didn't pause the bills that person paid or shared in, so they kept charging a "Former member". Now they pause and the group is asked who takes over, as when someone leaves.
- Someone who moved out stayed in chore rotations: it still became their turn, and they still got "Your turn" reminders.
- "Two people paid" in a trip currency: neither entry could be edited again (Save stayed off).
- A former member was called "Former" ("Who takes over Former's share?").
- A friend's page you had open turned into an empty "Former member" page when that friend took over their history. It now goes back to the friends list.
- Taking over history showed the "PAID!" celebration, though nobody paid anything.
- Remind copied "You owe $12" to someone who had already marked those $12 as paid.
- With `HOME_CURRENCY` set: Redo on a change that wasn't saved treated a home-currency expense as a foreign one, and a zero balance showed "$0" in group settings.
- Friend requests no longer buzz over and over: asking, taking it back and asking again notifies the other person once an hour at most, and reusing a friend link when you're already friends sends nothing.
- A request the app can't read (not JSON, or empty) gets a clear "wasn't readable" answer instead of a server error, everywhere including the assistant connector and its sign-in pages.
- If the exchange-rate file can't be written, everything else still saves. Before, it made the app refuse every change as if the disk were full.
- Expenses, payments and "undo my last entry" from an assistant in a private one-on-one go through the same checks as the app. On a full disk the assistant hears "Nothing was added" instead of being told it worked.
- On a full disk: opening the app or signing out no longer shows an error page, the list of hand-overs still shows, and taking over history says so before anything moves. A hand-over is written to disk straight away, like any expense.
- Phone notifications give up on a push service after 10 seconds, and subscriptions made with an old sending key are dropped.
- Changes made offline before updating to this version are sent once. The first could be sent twice.
- Signing out away from wifi half signed you out: the phone forgot its copy but stayed signed in as you. Now it says you're offline and to sign out once the laptop can be reached.
- Right after an update, and on the very first visit, the app opens away from wifi straight away instead of showing "Can't reach Split it" until it was opened once more on wifi.
- Opening the app offline before your profile was saved no longer throws an error in the background.
- In the Claude preview, Add friend no longer asks the missing laptop for invite links, and Activity no longer says "the laptop keeps the record".

### Security
- Every expense and payment is checked on the server, including ones an AI assistant adds: whole cents, shares that add up to the total, only people in the group, and logged under the person who added it.
- A payment only counts once the person who was paid confirms it. Nobody else can mark it received, even by talking to the server directly.
- Only the person who runs a group can rename it, delete it, hand it over or take someone else out. Anyone can leave by themselves, and whoever added a name-only guest can take that guest out.
- "Edited by" and the change history are set by the laptop, not the phone, so they can't be faked.
- Only the app's own kinds of data can be stored or read. One record can be up to 256 KB, and one person can keep up to 20,000 records of a kind.
- Sign-in tokens are stored hashed, so a copy of a backup can't be used to sign in as anyone.
- Backups no longer hold sign-ins, open invite links, one-time assistant codes, phone notification subscriptions or the notification sending key. A restore keeps the ones the laptop has now, so after a move to a new laptop everyone signs in again and turns notifications back on.
- Restoring a backup keeps the AI assistants connected now and never brings back one that was disconnected after the backup was made (say after "Sign out everywhere" or a password reset). A laptop with no assistants yet (a move to a new laptop) takes them from the backup.
- Signing out and "Sign out everywhere" turn this phone's notifications off first, so the next person on a shared phone doesn't get the last person's. If someone signs in where the last person didn't sign out, that person's notifications on this phone end.
- Friend requests and hand-overs can't be sent to built-in names like `__proto__`, and the assistant sign-in pages no longer crash on them.
- Locked backups use AES-256-GCM with a key made from your passphrase. Receipt photos in the copy folder are locked one by one too.
- Download my data never includes password hashes, sign-in code secrets or the calendar link. Delete my data needs your password, and wrong tries count toward the sign-in limit.
- Changing your email asks for your current password or a sign-in code. If you sign in only with Google, it works within 10 minutes of signing in.
- With a sign-in code on, a password reset link or an email sign-in link no longer signs you in by itself, and an AI assistant has to give the code to connect.
- Requests that change things are refused when they come from another website's page. A request passed on by a proxy is never treated as coming from the laptop itself.
- Password reset, "Sign out everywhere" and the owner's "Sign out" now close that person's open live-update streams and revoke their AI assistant access.
- Assistants and keys are only ever listed and removed by the person they belong to. The list never shows a key itself. Keys and connections nobody used for 90 days stop working, and each address can sign up at most 20 assistant apps an hour.
- Text written by housemates (titles, notes, group and bill names) reaches the assistant quoted and escaped, marked as data, not instructions. Every assistant tool that changes something asks you to confirm first.
- Signing out clears this phone's saved copy of your data, your waiting changes and your Not saved list. If changes are still waiting, Sign out asks for a second tap first.
- On a shared phone, each person's saved copy is kept apart: when someone else signs in, the last person's copy is deleted, and their waiting changes are never shown or sent as the new person.
- The receipt reader is shipped inside the app instead of loaded from another website, so a change on someone else's server can't run inside Split it.
- Spreadsheet export: a cell that starts with =, +, -, @ gets a ' in front, so a title can't run as a formula. Plain numbers like -12.50 stay numbers.
- Hidden "made with" tags (C2PA) were removed from every image. The pictures themselves are unchanged.

### Known issues
- Updating a Docker install from v2.1: the data volume still belongs to root. Hand it over once with `docker compose run --rm --user root split-it chown -R node:node /data`.
- Delete my data doesn't reach backups already made. They keep a copy until they roll off (daily copies 30 days, weekly copies a year).
- Set `HOME_CURRENCY` once, at the start. Changing it later doesn't convert expenses already saved. Bills and payments are always in the home currency.
- Deleting a comment is still permanent, and nobody is told.
- Older groups that never recorded who made them keep the old rule: anyone in them can rename them or move people out.
- Photos removed from the laptop stay in the backup folder's `photos/` (on purpose); clear old ones by hand.
- The sign-in code needs the key typed or opened on the same phone. There is no QR code to scan yet.
- "Sign out everywhere" turns notifications off only on the phone you tap it on. Other phones keep getting them until they're turned off there.
- On a shared phone, a change someone left waiting is dropped without a word when another person signs in (Sign out warns about this). Changes left waiting by v2.1 are sent under whoever signs in next.
- Bringing someone back into a group doesn't put them back into chores. Edit the chore to add them.
- Bills the laptop adds by itself have no "added" line in their history; it starts at the first edit.
- The server checks, history, sign-in code, backups and laptop commands only apply to the laptop app, not the Claude artifact preview.

## v2.1.0 · November 9, 2026

**Safer by default, plus money coming in.** Groups are now private to the people in them, your data survives a bad shutdown, and you can record refunds and deposits coming back.

### Highlights
- **Private groups.** You only see the groups you're in and the expenses you're part of. A friend you split one dinner with no longer sees the house.
- **Money coming in.** Record a refund, a deposit back or something you sold. It comes off everyone's share.
- **Payment notes.** Payments get a date (for ones you record late) and a note, like an e-Transfer reference.

### New
- Money coming in: a toggle on any expense for refunds, deposits back and things sold.
- Payment date and note. The note shows in the list, the details and the "Did you get it?" prompt.
- A number on the Home tab, and on the app icon where the phone supports it, for things waiting on you.
- Search finds amounts: "54" or "54.20".
- Your guide shows up on empty screens, cheers when your payment is confirmed, when you clear everything that needs you, and at 7, 30 and 100 days even. A coin hops across when you pay.

### Improved
- The phone's Back button closes the open sheet, then goes back a page, instead of closing the app (laptop app).
- New bills due today show up right away instead of within 10 minutes.
- Weekly and yearly bills say "this week's" or "this year's" amount.

### Fixed
- Editing an expense someone else just changed now warns you before you overwrite their change.
- A phone with an old copy can no longer overwrite a bill amount someone already filled in.
- Reminders don't nag you about a payment you've marked paid that is waiting to be confirmed.
- Two comments at the same time no longer throw off the comment count.

### Security
- Group privacy is enforced by the laptop server, for reading, changing and live updates.
- A damaged data file (say the laptop lost power mid-save) no longer starts an empty house. Split it restores the newest backup, or refuses to start so nothing is overwritten. Saves are flushed to disk first.
- Changes made offline are kept if your sign-in expired, and new changes wait behind them so everything arrives in order.
- Emails with sign-in and reset links only go out once `PUBLIC_URL` is set.

### Known issues
- The Back button, private groups and the damaged-file restore only apply to the laptop app, not the Claude artifact preview.
- "Money coming in" can make a month's spending total negative when a refund is bigger than that month's spending.
- Houses past about 1,000 expenses still download the full history on each open. A faster path is planned.

## v2.0.0 · November 7, 2026

**Faster**
- The page is a third of the size and the laptop sends it compressed. Opening it on a phone is noticeably quicker, and repeat opens use what the phone already has.
- Live updates now send just what changed, so a busy house doesn't re-download everything after every expense.
- Works away from wifi: you see what you last had, and anything you add waits in a queue and goes through when the laptop is reachable again.

**Your guide**
- All four poses are in use. Happy when things are about even, worried only when you owe more than about $100, calm (and a little smug) when you're owed a lot, and a celebration pose for the rest of the day you hit zero.
- Luffy and Hancock talk in their own voices. They say hello once a day, react when a housemate adds something, lean in when you start typing, and drift as you scroll.
- "Even for 12 days" shows up once everyone has stayed square for a while.
- Wanted posters: the group page puts a bounty on whoever owes the most. Tap to share it as a picture.

**Bills**
- Bills can repeat weekly or yearly, not just monthly.
- A bills calendar, with a file for your phone's calendar app or a private link it keeps up to date.
- Budgets per category per group, with a quiet nudge at 80% and when they're used up.

**Adding things**
- Scan a receipt without any AI: the phone reads the text itself (Tesseract), fills in the store, total, date and items for you to check.
- Say it instead of typing it (on phones with speech recognition).
- Paste a list: several expenses in one go.
- A default split per group (by shares), so rooms and couples don't have to set it every time.
- Live exchange rates when you pick another currency.
- Undo right after adding. Categories show the five you actually use, with the rest behind More.

**Finding things**
- Activity shows each month's total and your share, folds old months, and filters by person and category.
- A dot marks comments you haven't read, and new comments show under Needs you.
- Expenses keep a short history of edits.
- Trip or month summary you can copy as text or share as a picture.

**Running it**
- Owners get a "Run Split it" page: health, people (reset links, rename, sign out, remove, make owner), a one-tap full backup (zip with photos) and restore.
- Weekly backups are kept for a year on top of the daily ones.
- Import a Splitwise group from its CSV export.
- Tests, a Dockerfile and a CONTRIBUTING guide.
- Assistants (Muse, Claude) can undo their last entry.
- Home-screen shortcuts: add an expense or settle up straight from the app icon.
