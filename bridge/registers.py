"""Sales, purchase, receipt and payment registers, the ledger list and Bills Payable, read only.

These feed the office dashboard. The registers come out of the same Tally reply as the
customers' accounts (accounts.py), so they cost no extra time in Tally: that reply already
holds every voucher of these types, whoever the party is.

Only "Export" requests are built here; nothing here can change Tally.
"""

import re

import accounts
import tally
from tally import _text

# The day book columns: which built-in voucher types the dashboard shows.
REGISTER_BASES = {"Sales", "Credit Note", "Purchase", "Debit Note", "Receipt", "Payment", "Sales Order"}
_AGENT = re.compile(r"^agent\b", re.I)


def _entries(v):
    return [(_text(e, "LEDGERNAME"), accounts.signed(_text(e, "AMOUNT"))) for e in accounts._ledger_entries(v)]


def _row(party, raw):
    """Tally writes debits as negative amounts; a register shows them in the Debit column."""
    return {"party": party, "dr": round(-raw, 2) if raw < 0 else 0, "cr": round(raw, 2) if raw > 0 else 0}


def voucher_rows(v, base):
    """A voucher as its register shows it: the party and what went to its debit or credit.
    A receipt or payment that covers several parties gives one row for each."""
    entries = _entries(v)
    if base in ("Receipt", "Payment"):
        want = 1 if base == "Receipt" else -1  # who paid SNJ is credited; who SNJ paid is debited
        by = {}
        for name, raw in entries:
            if raw * want > 0:
                by[name] = by.get(name, 0) + raw
        return [_row(n, raw) for n, raw in by.items()]
    party = _text(v, "PARTYLEDGERNAME")
    own = [raw for name, raw in entries if name == party]
    if own:
        return [_row(party, sum(own))]
    if entries:  # no party named on the voucher: its first ledger, as Tally does
        return [_row(party or entries[0][0], entries[0][1])]
    total = sum(l["amount"] for l in tally._lines(v, ""))  # an order kept without ledger amounts
    return [_row(party, -total)] if party and total else []


def parse_registers(root, base_types):
    """(rows, items): register rows, and what each party bought of each item each day (returns taken off)."""
    rows, items = [], {}
    for v in root.iter("VOUCHER"):
        if any(_text(v, t) == "Yes" for t in ("ISCANCELLED", "ISDELETED", "ISOPTIONAL")):
            continue
        vtype = _text(v, "VOUCHERTYPENAME") or v.get("VCHTYPE", "")
        base = base_types.get(vtype, vtype)
        if base not in REGISTER_BASES:
            continue
        date, number = tally._date(_text(v, "DATE")), _text(v, "VOUCHERNUMBER")
        # SNJ cancels an order by renaming it, e.g. "SO/D5/123 R(CANCEL)".
        if not date or (base == "Sales Order" and "CANCEL" in number.upper()):
            continue
        found = voucher_rows(v, base)
        rows += [{"date": date, "type": vtype, "base": base, "number": number, **r} for r in found if r["dr"] or r["cr"]]
        if base in ("Sales", "Credit Note"):
            sign = 1 if base == "Sales" else -1
            party = found[0]["party"] if found else _text(v, "PARTYLEDGERNAME")
            for l in tally._lines(v, date):
                t = items.setdefault((date, party, l["item"], l["unit"]), [0.0, 0.0])
                t[0] += sign * l["qty"]
                t[1] += sign * l["amount"]
    return rows, [{"date": d, "party": p, "item": i, "unit": u, "qty": round(q, 3), "amount": round(a, 2)}
                  for (d, p, i, u), (q, a) in sorted(items.items())]


# --- every ledger: group, state, GSTIN, phone and address ----------------------------

# Tried in order; a build that refuses a field gets the next, shorter list.
LEDGER_FIELDS = (
    ["Name", "Parent", "PartyGSTIN", "LedStateName", "LedgerContact", "LedgerPhone", "LedgerMobile", "Email",
     "Address", "PinCode"],
    ["Name", "Parent", "PartyGSTIN", "LedStateName", "LedgerPhone", "LedgerMobile"],
    ["Name", "Parent", "PartyGSTIN", "LedStateName"],
    ["Name", "Parent"],
)


def _parents(groups_root):
    return {(g.get("NAME") or _text(g, "NAME")).strip(): _text(g, "PARENT") for g in groups_root.iter("GROUP")}


def _chain(group, parent):
    out = []
    while group and group not in out:
        out.append(group)
        group = parent.get(group, "")
    return out


def place(group, parent):
    """(group to show, kind). A customer shows under its agent ("AGENT ..." group) even when
    the agent has sub-groups; one with no agent shows under Sundry Debtors."""
    chain = _chain(group, parent)
    if "Sundry Debtors" in chain:
        agent = next((g for g in chain if _AGENT.match(g)), None)
        if agent:
            return agent, "customer"
        return (group if re.search("sundry debtors", group, re.I) else f"Sundry Debtors - {group}"), "customer"
    return group, "supplier" if "Sundry Creditors" in chain else "other"


def parse_ledgers(groups_root, ledgers_root):
    parent = _parents(groups_root)
    out = []
    for l in ledgers_root.iter("LEDGER"):
        name = (l.get("NAME") or _text(l, "NAME")).strip()
        if not name:
            continue
        group, kind = place(_text(l, "PARENT"), parent)
        address = [(a.text or "").strip() for a in l.iter("ADDRESS")]
        out.append({
            "name": name, "group": group, "kind": kind, "gstin": _text(l, "PARTYGSTIN"), "state": _text(l, "LEDSTATENAME"),
            "contact": _text(l, "LEDGERCONTACT"), "phone": _text(l, "LEDGERPHONE"), "mobile": _text(l, "LEDGERMOBILE"),
            "email": _text(l, "EMAIL"), "address": ", ".join(a for a in address if a), "pincode": _text(l, "PINCODE"),
        })
    return sorted(out, key=lambda l: l["name"])


def parse_supplier_balances(groups_root, ledgers_root):
    """What SNJ owes each supplier (positive = SNJ owes them)."""
    parent = _parents(groups_root)
    out = []
    for l in ledgers_root.iter("LEDGER"):
        name = (l.get("NAME") or _text(l, "NAME")).strip()
        closing = accounts.signed(_text(l, "CLOSINGBALANCE"))
        if name and closing and place(_text(l, "PARENT"), parent)[1] == "supplier":
            out.append({"name": name, "closing": round(closing, 2)})
    return out


# --- how far back the company's books go --------------------------------------------

def books_request():
    return tally._envelope("SNJBooks", '<COLLECTION NAME="SNJBooks" ISMODIFY="No"><TYPE>Company</TYPE>'
                                       "<NATIVEMETHOD>Name</NATIVEMETHOD><NATIVEMETHOD>BooksFrom</NATIVEMETHOD></COLLECTION>")


def parse_books_from(root, company):
    """The date the company's books begin, or '' when Tally doesn't say."""
    for c in root.iter("COMPANY"):
        if (c.get("NAME") or _text(c, "NAME")).strip() == company:
            return tally._date(_text(c, "BOOKSFROM"))
    return ""
