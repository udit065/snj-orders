"""What the Tally company holds, for SNJ's data map. Read only.

Answers the questions step 1 of the plan asks of Tally: which items and sizes exist,
whether job work (goods sent to cutters, stitchers, packers) is recorded in Tally,
which godowns and suppliers look like makers, and whether items have a BOM. For makers
only, it also adds up job work charges and payments, to show how and how often they're paid.
No customer amounts are read.

Each list is asked for separately, so a field one Tally build doesn't know (Tally then
answers zero rows) only blanks that one list, and the survey says so in `notes`.
"""

import datetime as dt
import re
import statistics
from xml.sax.saxutils import escape

import accounts
import tally

# Built-in voucher types that move goods to or from makers. Stock Journal is counted too, but
# only shown: many companies use it for godown transfers, so it says nothing sure about job work.
JOB_WORK_BASES = {"Job Work In Order", "Job Work Out Order", "Material In", "Material Out"}
COUNTED_BASES = JOB_WORK_BASES | {"Stock Journal"}
MAX_SAMPLES = 20
# A maker's name or group, and an expense ledger that pays for making ("Stitching Charges").
MAKER_WORDS = re.compile(r"job|fabricat|cutt|stitch|silai|sila|tailor|pack|label|labou?r|thek|karigar|work", re.I)
CHARGE_WORDS = re.compile(r"job|stitch|silai|sila|cutt|katai|kataai|pack|labou?r|fabricat|making|karigar|thek|work", re.I)
EXPENSE_GROUPS = ("Direct Expenses", "Indirect Expenses", "Purchase Accounts", "Manufacturing Expenses")
MONEY_BASES = {"Purchase", "Journal", "Payment"}
_DOZ = re.compile(r"\b(doz|dozen|dzn|dz)\b", re.I)
_PCS = re.compile(r"\b(pcs|pc|piece|pieces|nos)\b", re.I)


def _name(el):
    return (el.get("NAME") or tally._text(el, "NAME")).strip()


def _masters(post, company, kind, field_lists, tag, notes):
    """The first field list Tally answers with rows. Fewer fields each time."""
    for fields in field_lists:
        try:
            root = post(tally.masters_request(kind, fields, company))
        except tally.TallyError as e:
            if "Could not reach" in str(e):
                raise
            continue
        rows = [el for el in root.iter(tag) if _name(el)]
        if rows:
            if fields is not field_lists[0]:
                notes.append(f"{kind}: Tally didn't answer {', '.join(field_lists[0])}; used {', '.join(fields)}")
            return rows
    notes.append(f"{kind}: Tally listed none")
    return []


def _yes(el, tag):
    return tally._text(el, tag) == "Yes"


def under(group, parent, top):
    seen = set()
    while group and group not in seen:
        if group == top:
            return True
        seen.add(group)
        group = parent.get(group, "")
    return False


def job_work_request(type_names, from_date, to_date, company=None):
    """Vouchers of the job-work types in a period: who, which items, which godown."""
    types = " OR ".join(f'$VoucherTypeName = "{escape(n)}"' for n in sorted(type_names))
    period = f'$Date &gt;= $$Date:"{from_date:%Y%m%d}" AND $Date &lt;= $$Date:"{to_date:%Y%m%d}"'
    tdl = (
        '<COLLECTION NAME="SNJJobWork" ISMODIFY="No">'
        "<TYPE>Voucher</TYPE><FETCH>Date, VoucherTypeName, VoucherNumber, PartyLedgerName,"
        " AllInventoryEntries.StockItemName, AllInventoryEntries.BatchAllocations</FETCH>"
        "<FILTER>SNJPeriod,SNJTypes</FILTER></COLLECTION>"
        f'<SYSTEM TYPE="Formulae" NAME="SNJPeriod">{period}</SYSTEM>'
        f'<SYSTEM TYPE="Formulae" NAME="SNJTypes">{types}</SYSTEM>'
    )
    return tally._envelope("SNJJobWork", tdl, company)


def count_request(type_names, from_date, to_date, company=None):
    """Vouchers of these types in a period, with only their type, to count them."""
    types = " OR ".join(f'$VoucherTypeName = "{escape(n)}"' for n in sorted(type_names))
    period = f'$Date &gt;= $$Date:"{from_date:%Y%m%d}" AND $Date &lt;= $$Date:"{to_date:%Y%m%d}"'
    tdl = (
        '<COLLECTION NAME="SNJCount" ISMODIFY="No">'
        "<TYPE>Voucher</TYPE><FETCH>VoucherTypeName</FETCH><FILTER>SNJPeriod,SNJTypes</FILTER></COLLECTION>"
        f'<SYSTEM TYPE="Formulae" NAME="SNJPeriod">{period}</SYSTEM>'
        f'<SYSTEM TYPE="Formulae" NAME="SNJTypes">{types}</SYSTEM>'
    )
    return tally._envelope("SNJCount", tdl, company)


def money_request(type_names, from_date, to_date, company=None, narration=True):
    """Purchases, journals and payments: which ledgers each touched, to find makers and how they're paid."""
    types = " OR ".join(f'$VoucherTypeName = "{escape(n)}"' for n in sorted(type_names))
    period = f'$Date &gt;= $$Date:"{from_date:%Y%m%d}" AND $Date &lt;= $$Date:"{to_date:%Y%m%d}"'
    fields = ("Date, VoucherTypeName, VoucherNumber, PartyLedgerName, " + ("Narration, " if narration else "")
              + "AllLedgerEntries.LedgerName, AllLedgerEntries.Amount, AllLedgerEntries.BillAllocations")
    tdl = (
        '<COLLECTION NAME="SNJMoney" ISMODIFY="No">'
        f"<TYPE>Voucher</TYPE><FETCH>{fields}</FETCH><FILTER>SNJPeriod,SNJTypes</FILTER></COLLECTION>"
        f'<SYSTEM TYPE="Formulae" NAME="SNJPeriod">{period}</SYSTEM>'
        f'<SYSTEM TYPE="Formulae" NAME="SNJTypes">{types}</SYSTEM>'
    )
    return tally._envelope("SNJMoney", tdl, company)


def cadence(dates):
    """How often payments come: the middle gap between them, in days, and a word for it."""
    days = sorted({dt.date.fromisoformat(d) for d in dates if d})
    if len(days) < 2:
        return None, "once" if days else "never"
    gap = statistics.median((b - a).days for a, b in zip(days, days[1:]))
    word = "weekly" if gap <= 9 else "fortnightly" if gap <= 18 else "monthly" if gap <= 40 else "now and then"
    return gap, word


def makers_from_money(root, base, creditors, charge_ledgers, job_parties):
    """Makers are suppliers SNJ pays job work charges to (or sends job work to, or named like one).
    For each: what process, how much was charged and paid, how often, and with advances or not."""
    makers = {}

    def maker(name):
        return makers.setdefault(name, {"name": name, "processes": set(), "charges": 0, "charged": 0.0,
                                        "payments": 0, "paid": 0.0, "pay_dates": [], "advances": 0})
    samples, basis = [], {"doz": 0, "pcs": 0}
    payments = []
    for v in root.iter("VOUCHER"):
        if tally._text(v, "ISCANCELLED") == "Yes":
            continue
        vtype = tally._text(v, "VOUCHERTYPENAME") or v.get("VCHTYPE", "")
        kind = base.get(vtype, vtype)
        entries = [(tally._text(e, "LEDGERNAME"), accounts.signed(tally._text(e, "AMOUNT")), e)
                   for e in accounts._ledger_entries(v)]
        names = {n for n, _, _ in entries}
        charges = names & charge_ledgers
        date, narration = tally._date(tally._text(v, "DATE")), tally._text(v, "NARRATION")
        if charges and kind in ("Purchase", "Journal"):
            for n, amt, _ in entries:
                if n in creditors:
                    m = maker(n)
                    m["processes"] |= charges
                    m["charges"] += 1
                    m["charged"] += abs(amt)
            if narration:
                basis["doz"] += bool(_DOZ.search(narration))
                basis["pcs"] += bool(_PCS.search(narration))
                if len(samples) < 15:
                    samples.append({"date": date, "type": vtype, "ledger": sorted(charges)[0],
                                    "party": tally._text(v, "PARTYLEDGERNAME"), "narration": narration[:200]})
        elif kind == "Payment":
            payments.append((date, entries))
    for name in creditors:
        if name in job_parties or MAKER_WORDS.search(name):
            maker(name)
    for date, entries in payments:
        for n, amt, e in entries:
            if n in makers:
                m = makers[n]
                m["payments"] += 1
                m["paid"] += abs(amt)
                m["pay_dates"].append(date)
                bills = [tally._text(b, "BILLTYPE") for b in e.findall("BILLALLOCATIONS.LIST")]
                if any(t in ("Advance", "On Account") for t in bills):
                    m["advances"] += 1
    out = []
    for m in makers.values():
        gap, word = cadence(m.pop("pay_dates"))
        out.append({**m, "processes": sorted(m["processes"]), "charged": round(m["charged"], 2),
                    "paid": round(m["paid"], 2), "pay_gap_days": gap, "paid_how_often": word})
    return sorted(out, key=lambda m: (-m["charges"], -m["payments"], m["name"])), samples, basis


def parse_bom(root):
    """Items with a bill of materials: what goes into `per` (e.g. 1 Doz) of the item.
    None when Tally sent no items at all (it didn't know the field), so "no BOM" is never guessed."""
    rows = [i for i in root.iter("STOCKITEM") if _name(i)]
    if not rows:
        return None
    out = []
    for item in rows:
        for bom in item.findall("MULTICOMPONENTLIST.LIST"):
            per_qty, per_unit = tally.parse_qty(tally._text(bom, "COMPONENTBASICQTY"))
            parts = []
            for comp in bom.findall("MULTICOMPONENTITEMLIST.LIST"):
                name = tally._text(comp, "STOCKITEMNAME")
                # Co-products, by-products and scrap come out of making, they don't go in.
                if name and tally._text(comp, "NATUREOFITEM") in ("", "Component"):
                    qty, unit = tally.parse_qty(tally._text(comp, "ACTUALQTY") or tally._text(comp, "BILLEDQTY"))
                    parts.append({"item": name, "qty": qty, "unit": unit})
            if parts:
                out.append({"item": _name(item), "list": tally._text(bom, "COMPONENTLISTNAME"),
                            "per_qty": per_qty or 1, "per_unit": per_unit, "components": parts})
    return out


def read(post, company, days=90, today=None):
    """`post(xml)` sends one request to Tally and returns the parsed reply."""
    today = today or dt.date.today()
    start = today - dt.timedelta(days=days)
    notes = []

    groups = _masters(post, company, "Group", [["Name", "Parent"]], "GROUP", notes)
    group_parent = {_name(g): tally._text(g, "PARENT") for g in groups}
    ledgers = _masters(post, company, "Ledger", [["Name", "Parent"]], "LEDGER", notes)
    creditors = sorted(({"name": _name(l), "group": tally._text(l, "PARENT")} for l in ledgers
                        if under(tally._text(l, "PARENT"), group_parent, "Sundry Creditors")),
                       key=lambda c: c["name"])

    charge_ledgers = sorted({_name(l) for l in ledgers if CHARGE_WORDS.search(_name(l))
                             and any(under(tally._text(l, "PARENT"), group_parent, g) for g in EXPENSE_GROUPS)})

    stock_groups = [{"name": _name(g), "parent": tally._text(g, "PARENT")}
                    for g in _masters(post, company, "StockGroup", [["Name", "Parent"]], "STOCKGROUP", notes)]
    categories = [{"name": _name(c), "parent": tally._text(c, "PARENT")}
                  for c in _masters(post, company, "StockCategory", [["Name", "Parent"]], "STOCKCATEGORY", notes)]
    units = sorted(_name(u) for u in _masters(post, company, "Unit", [["Name"]], "UNIT", notes))
    items = sorted(({"name": _name(i), "group": tally._text(i, "PARENT"), "category": tally._text(i, "CATEGORY"),
                     "unit": tally._text(i, "BASEUNITS"), "batches": _yes(i, "ISBATCHWISEON")}
                    for i in _masters(post, company, "StockItem", [["Name", "Parent", "Category", "BaseUnits", "IsBatchWiseOn"],
                                                          ["Name", "Parent", "BaseUnits"], ["Name", "BaseUnits"]],
                                      "STOCKITEM", notes)),
                   key=lambda i: i["name"])
    godowns = sorted(({"name": _name(g), "parent": tally._text(g, "PARENT"),
                       # "Our stock with third party" / "Third party stock with us"
                       "with_third_party": _yes(g, "ISEXTERNAL"), "third_party_stock": _yes(g, "ISINTERNAL")}
                      for g in _masters(post, company, "Godown", [["Name", "Parent", "IsExternal", "IsInternal"],
                                                         ["Name", "Parent"]], "GODOWN", notes)),
                     key=lambda g: g["name"])

    base = tally.resolve_base_types(post(tally.voucher_types_request(company)))
    counted = {n for n, b in base.items() if b in COUNTED_BASES}
    counts, counts_ok = {}, bool(base)
    if counted:
        try:
            for v in post(count_request(counted, start, today, company)).iter("VOUCHER"):
                t = tally._text(v, "VOUCHERTYPENAME") or v.get("VCHTYPE", "")
                counts[t] = counts.get(t, 0) + 1
        except tally.TallyError as e:
            if "Could not reach" in str(e):
                raise
            counts_ok = False
            notes.append(f"Voucher counts didn't come: {e}")
    if not base:
        notes.append("Tally didn't list its voucher types")
    # count is None for types not counted (sales, receipts...): only job work and stock journals are.
    voucher_types = sorted(({"name": n, "base": b, "count": counts.get(n, 0) if n in counted else None}
                            for n, b in base.items()), key=lambda v: (v["base"], v["name"]))

    job_types = {n for n, b in base.items() if b in JOB_WORK_BASES}
    samples = []
    if job_types and any(counts.get(n) for n in job_types):
        try:
            for v in post(job_work_request(job_types, start, today, company)).iter("VOUCHER"):
                lines = []
                for inv in v.findall("ALLINVENTORYENTRIES.LIST"):
                    godowns_used = sorted({tally._text(b, "GODOWNNAME") for b in inv.findall("BATCHALLOCATIONS.LIST")}
                                          - {"", "Main Location"})
                    lines.append({"item": tally._text(inv, "STOCKITEMNAME"), "godowns": godowns_used})
                samples.append({"date": tally._date(tally._text(v, "DATE")),
                                "type": tally._text(v, "VOUCHERTYPENAME") or v.get("VCHTYPE", ""),
                                "number": tally._text(v, "VOUCHERNUMBER"),
                                "party": tally._text(v, "PARTYLEDGERNAME"), "lines": lines[:5]})
                if len(samples) >= MAX_SAMPLES:
                    break
        except tally.TallyError as e:
            if "Could not reach" in str(e):
                raise
            notes.append(f"Job work vouchers didn't come: {e}")

    makers, charge_samples, basis, makers_ok = [], [], {"doz": 0, "pcs": 0}, False
    money_types = {n for n, b in base.items() if b in MONEY_BASES}
    if money_types:
        for narration in (True, False):  # a build that doesn't know Narration answers zero rows
            try:
                root = post(money_request(money_types, start, today, company, narration))
            except tally.TallyError as e:
                if "Could not reach" in str(e):
                    raise
                continue
            if root.find(".//VOUCHER") is not None:
                makers, charge_samples, basis = makers_from_money(
                    root, base, {c["name"] for c in creditors}, set(charge_ledgers),
                    {x["party"] for x in samples if x["party"]})
                makers_ok = True
                break
    if not makers_ok:
        notes.append("Purchases and payments didn't come, so makers' payments aren't known yet")

    bom = None
    try:
        bom = parse_bom(post(tally.masters_request("StockItem", ["Name", "MultiComponentList"], company)))
    except tally.TallyError as e:
        if "Could not reach" in str(e):
            raise
    if bom is None:
        notes.append("BOM: Tally didn't answer, so it isn't known whether items have one")

    return {
        "company": company or "", "read_at": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "from": start.isoformat(), "to": today.isoformat(), "days": days,
        "stock_groups": stock_groups, "categories": categories, "units": units, "items": items,
        "godowns": godowns, "creditors": creditors, "voucher_types": voucher_types,
        "counts_ok": counts_ok, "job_work_samples": samples,
        "makers_ok": makers_ok, "charge_ledgers": charge_ledgers, "makers": makers[:300],
        "charge_samples": charge_samples, "rate_basis": basis,
        "bom": (bom or [])[:200], "bom_items": None if bom is None else len({b["item"] for b in bom}), "notes": notes,
    }


def summary(s):
    """A few lines for the person at the server."""
    jw = [v for v in s["voucher_types"] if v["base"] in COUNTED_BASES]
    lines = [
        f"Company {s['company'] or '(whichever is open)'}, vouchers {s['from']}..{s['to']}",
        f"Items: {len(s['items'])} in {len(s['stock_groups'])} stock groups,"
        f" {sum(1 for i in s['items'] if i['batches'])} kept by batch (size)",
        f"Godowns: {len(s['godowns'])} ({sum(1 for g in s['godowns'] if g['with_third_party'])} hold our stock"
        " at a third party)",
        f"Suppliers (Sundry Creditors): {len(s['creditors'])}",
        "Job work / stock journal types: " + (", ".join(f"{v['name']} ({v['count']})" for v in jw) or "none"),
        f"Items with a BOM: {'unknown' if s['bom_items'] is None else s['bom_items']}",
        f"Job work charge ledgers: {', '.join(s['charge_ledgers']) or 'none'}",
        f"Makers found: {len(s['makers'])} ({sum(1 for m in s['makers'] if m['charges'])} with job work charges)",
    ]
    return lines + [f"Note: {n}" for n in s["notes"]]
