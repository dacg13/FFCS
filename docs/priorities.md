# Configuring priorities

A **priority** is one course you want, plus the faculty and slots you would accept for it. The engine works through your priorities from top to bottom. Each priority has one or more **faculty preferences**, tried in order.

```
Priority 1: CSE1001 (TH), Programme Core
    Preference 1: faculty contains "KAVYA",  theory slot contains "C1"
    Preference 2: faculty contains "SURESH", theory slot contains "C2"
    Preference 3: first available faculty,   first available slot
Priority 2: ...
```

## Course category

The first-level option on VTOP's category page. You can type any of these or more as it matches to the page:

| You type (any case) | Category code on VTOP |
|---|---|
| `Compulsory`, `Compulsory Course` | COMP |
| `Program Core`, `Programme Core` | PC |
| `Program Elective`, `Programme Elective` | PE |
| `University Core`, `Uni Core` | UC |
| `University Elective`, `Uni Elective` | UE |
| `Specialization Elective` | SPE |
| `Bridge Course` | BC |
| `Non Credit`, `Non Credit Course` | NC |
| `CAL to CBCS` | CALCBCS |
| `Re-Registration`, `Re Registration` | RR |

You can also type the code itself (`PC`, `SPE`, ...). Anything else is matched against the option's label on the page, so a category missing from the table still works if you type part of its name as VTOP shows it.

Spell the category the same way in every priority. A course list opened for one priority gives the run the Proceed buttons of the others in that category (see [Kept Proceed buttons](how-it-works.md#kept-proceed-buttons)), and the engine compares the text you typed: `Program Elective` and `Programme Elective` count as different, which costs an extra trip through Home.

## Course code

The code as VTOP lists it, for example `CSE1001`. It is saved in upper case. The course list is searched on every page, so the course can be anywhere in the list.

For **TH+LO** you can enter either half of the pair (`BECE204L` or `BECE204P`) or the shared part (`BECE204`).

## Course type

| Type | Name | What the engine selects |
|---|---|---|
| TH | Theory only | One theory slot |
| ETL | Embedded theory and lab | A theory slot, then a lab slot from the labs VTOP loads for that theory class |
| ELP | Embedded lecture and project | Same as ETL: a theory slot, then a lab slot |
| ETP | Embedded theory and project | A theory slot only (see below) |
| LO | Lab only | One lab slot; the faculty rule applies to the lab rows |
| SS | Soft Skill | One slot, matched on slot and venue |
| TH+LO | B.Tech theory and lab pair | Like ETL: a theory slot, then one of its lab slots |
| Auto | Detect from VTOP | Whatever the course turns out to be (see below) |

The type must match the course's row in VTOP's list, because the engine finds the course by code **and** type. TH+LO is the exception: it matches the TH row or the LO row of the pair. Auto matches the code alone.

### Auto

Pick **Auto - detect from VTOP** when you don't know or don't want to look up the type. The engine finds the course by its code, reads the type VTOP lists next to it (TH, ETL, ELP, ETP, LO, SS), and from then on handles the course exactly as if you had picked that type. Live Activity says what it found: `CSI2006: type ETL on VTOP`.

A B.Tech theory + lab pair shows up in the list as a TH row and an LO row. If the course's registration page then lists theory and lab classes together, it is registered as TH+LO (`BECE204P: theory and lab together, registering as TH+LO`).

Because the type isn't known in advance, an Auto preference offers both a theory slot and a lab slot rule; each is used only if the course has that kind of slot. Soft Skill venues can't be set with Auto: pick SS for those.

### ETP

The form shows a lab field for ETP, but the engine treats ETP like a theory course: it picks the theory slot and registers. VTOP assigns the project component. If VTOP asks you to pick a project slot for a course, that course has to be registered by hand.

### TH+LO

B.Tech pairs such as `BECE204L` (theory) and `BECE204P` (lab) appear as two rows in the course list, but both open the same registration page with theory and lab slots. Clicking a theory class makes VTOP reload the page with only that class's labs. The engine waits for that, keeps your theory choice ticked, and then picks the lab.

### SS (Soft Skill)

Soft Skill rows usually have the same faculty on every row (for example `FACE (APT)`), so faculty doesn't tell them apart. Set the **slot** (for example `D1+TD1`) and the **venue** (for example `SJT404`). A preference only matches a row that has both.

## Faculty preferences

Each preference can set:

| Field | Options | Shown for |
|---|---|---|
| Faculty | First available, Name contains, Name starts with, Exact name | Every type |
| Theory slot | First available, First free (no clash), Contains, Exactly | TH, ETL, ELP, ETP, SS, TH+LO |
| Venue | Any venue, Contains, Exactly | SS |
| Lab slot | First available, First free (no clash), Contains, Exactly | ETL, ELP, ETP, LO, TH+LO |

When a rule needs a value (a name, a slot, a room), its box appears next to it.

### How matching works

- **Case doesn't matter.** `kavya` matches `KAVYA S`.
- **Extra spaces don't matter.** VTOP pads some names with two spaces (`SURESH BABU  N`); typing `SURESH BABU N` with one space still matches.
- **Other differences do.** `K.` does not match `K`, so copy names as VTOP shows them, minus the spacing.
- **"First available"** accepts any row that has seats.
- **"First free (no clash)"** accepts the first row with seats whose slot doesn't clash with a slot you already have (read from View / Modify at START) or one the run registered before it. If either the theory or the lab rule of a preference is "First free", both are checked, for that preference only, whether [Skip slots that clash](settings.md#skip-slots-that-clash) is on or off.
- **"Contains"** is a plain substring match. `C1` matches `C1+TC1`. Be careful with short lab slots: `L1` also matches `L11+L12` and `L13+L14`. Use **Exactly** (the whole slot text, for example `L1+L2`) when it has to be exact.
- **"Name starts with"** and **"Exact name"** compare from the start or the whole name.
- Only rows with at least one free seat are considered. Among the rows that match, the first one in VTOP's table is picked.

### Labs

For ETL, ELP and TH+LO, VTOP shows lab rows after you pick a theory class, and those rows belong to that class. The lab rule then only chooses among them; the faculty rule is not applied again. If VTOP still lists other faculty's labs, the engine prefers a lab with the same faculty as the theory class.

For LO there is no theory row, so the faculty rule is applied to the lab rows.

### Order of preferences

Preferences are tried in order on the same registration page, without reloading it:

1. No open row matches preference 1: preference 2 is tried immediately.
2. A row matches but VTOP rejects it (for example a slot clash, or the seat was just taken): preference 2 is tried.
3. When every preference has failed, the priority ends as **not registered** with VTOP's last reason, and the run moves on to the next priority (or stops, if [Stop after an unsuccessful priority](settings.md#stop-after-an-unsuccessful-priority) is on).

A good pattern is to list your favourite combinations first and end with a broad fallback (faculty "First available" with your preferred slot, or everything on "First available") if any seat is better than none.

## Editing and ordering

- **Arrows** move a priority up or down. The order is the order of the run.
- **Pencil** edits a priority. **X** deletes it after a confirmation.
- Changes are saved at once and survive closing the browser.
- The engine takes a copy of the list when you press START. Editing priorities during a run changes the next run, not the current one.

## Examples

**Theory course with two faculty choices and a fallback**

| Field | Preference 1 | Preference 2 | Preference 3 |
|---|---|---|---|
| Faculty | Name contains `KAVYA` | Name contains `SURESH` | First available |
| Theory slot | Contains `C1` | Contains `C1` | Contains `C1` |

**ETL course with a fixed lab**

| Field | Preference 1 |
|---|---|
| Faculty | Name contains `SURESH BABU` |
| Theory slot | Contains `F1` |
| Lab slot | Exactly `L23+L24` |

**Soft Skill**

| Field | Preference 1 | Preference 2 |
|---|---|---|
| Faculty | First available | First available |
| Theory slot | Exactly `D1+TD1` | Exactly `D1+TD1` |
| Venue | Exactly `SJT404` | Contains `SJT` |
