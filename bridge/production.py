"""Production vouchers from Tally, read only: every movement of goods between godowns.

Companies record production as their own voucher types (SNJ: Stock Issue-Cutting,
Job Work-Out, Stock Journal-Unpacked, Pressing, Stock Journal-Packed...), mostly Stock
Journals that use goods up in one godown (out) and make or move them into another (in).
A maker is a godown, so what a maker holds = opening stock in their godown + in - out.

Only "Export" requests are built here; nothing here can change Tally.
"""

import datetime as dt
import re
from xml.sax.saxutils import escape

import tally
from survey import COUNTED_BASES, STEP_WORDS

# Vouchers whose plain inventory lines bring goods in rather than send them out.
INWARD_BASES = {"Receipt Note", "Material In", "Purchase", "Rejections In", "Job Work In Order"}

_INV = ("StockItemName", "ActualQty", "BatchAllocations")
_HEAD = "Guid, MasterID, Date, VoucherTypeName, VoucherNumber, PartyLedgerName, IsCancelled"
FETCH_VARIANTS = {
    "full": ", ".join([_HEAD, "Narration"] + [f"{t}.{f}" for t in ("AllInventoryEntries", "InventoryEntriesIn",
                                                                  "InventoryEntriesOut") for f in _INV]),
    "lean": ", ".join([_HEAD] + [f"AllInventoryEntries.{f}" for f in _INV]),
}


def step_types(base_types):
    """Voucher types that move goods through production: built-in job work and stock journal
    types, and any type whose name says a making step."""
    return {n for n, b in base_types.items() if b in COUNTED_BASES or STEP_WORDS.search(n)}


def vouchers_request(type_names, from_date, to_date, company=None, variant="full"):
    types = " OR ".join(f'$VoucherTypeName = "{escape(n)}"' for n in sorted(type_names))
    period = f'$Date &gt;= $$Date:"{from_date:%Y%m%d}" AND $Date &lt;= $$Date:"{to_date:%Y%m%d}"'
    tdl = (
        '<COLLECTION NAME="SNJProduction" ISMODIFY="No">'
        f"<TYPE>Voucher</TYPE><FETCH>{FETCH_VARIANTS[variant]}</FETCH>"
        "<FILTER>SNJPrPeriod,SNJPrTypes</FILTER></COLLECTION>"
        f'<SYSTEM TYPE="Formulae" NAME="SNJPrPeriod">{period}</SYSTEM>'
        f'<SYSTEM TYPE="Formulae" NAME="SNJPrTypes">{types}</SYSTEM>'
    )
    return tally._envelope("SNJProduction", tdl, company)


def _batch(name):
    return "" if (name or "").lower() in tally._NO_BATCH else name


def parse_vouchers(root, base_types):
    """One record per voucher; one line per item, godown and batch, with the side it moves:
    'in' arrives in the godown, 'out' leaves it."""
    out = []
    for v in root.iter("VOUCHER"):
        if tally._text(v, "ISCANCELLED") == "Yes" or tally._text(v, "ISDELETED") == "Yes":
            continue
        vtype = tally._text(v, "VOUCHERTYPENAME") or v.get("VCHTYPE", "")
        if not vtype:
            continue
        base = base_types.get(vtype, vtype)
        lines = []
        for tag, side in (("INVENTORYENTRIESOUT.LIST", "out"), ("INVENTORYENTRIESIN.LIST", "in"),
                          ("ALLINVENTORYENTRIES.LIST", "in" if base in INWARD_BASES else "out")):
            for inv in v.findall(tag):
                item = tally._text(inv, "STOCKITEMNAME")
                if not item:
                    continue
                batches = inv.findall("BATCHALLOCATIONS.LIST")
                if not batches:
                    qty, unit = tally.parse_qty(tally._text(inv, "ACTUALQTY"))
                    lines.append({"side": side, "item": item, "godown": "", "batch": "", "qty": qty, "unit": unit})
                for b in batches:
                    qty, unit = tally.parse_qty(tally._text(b, "ACTUALQTY") or tally._text(inv, "ACTUALQTY"))
                    if not unit:
                        unit = tally.parse_qty(tally._text(inv, "ACTUALQTY"))[1]
                    lines.append({"side": side, "item": item, "godown": tally._text(b, "GODOWNNAME"),
                                  "batch": _batch(tally._text(b, "BATCHNAME")), "qty": qty, "unit": unit})
        if not lines:
            continue
        out.append({
            "guid": tally._text(v, "GUID") or v.get("REMOTEID", ""), "master_id": tally._text(v, "MASTERID"),
            "date": tally._date(tally._text(v, "DATE")), "type": vtype, "base": base,
            "number": tally._text(v, "VOUCHERNUMBER"), "party": tally._text(v, "PARTYLEDGERNAME"),
            "narration": tally._text(v, "NARRATION")[:300], "lines": lines,
        })
    return out


def openings_request(company=None):
    """Each item's opening stock, split by godown and batch, as entered in the item master."""
    tdl = ('<COLLECTION NAME="SNJOpenings" ISMODIFY="No"><TYPE>StockItem</TYPE>'
           "<FETCH>Name, BaseUnits, BatchAllocations</FETCH></COLLECTION>")
    return tally._envelope("SNJOpenings", tdl, company)


def parse_openings(root):
    out = []
    for i in root.iter("STOCKITEM"):
        item = (i.get("NAME") or tally._text(i, "NAME")).strip()
        unit = tally._text(i, "BASEUNITS")
        for b in i.findall("BATCHALLOCATIONS.LIST"):
            qty, u = tally.parse_qty(tally._text(b, "OPENINGBALANCE"))
            if item and qty:
                # Tally writes an inward opening balance as a positive quantity; a negative one stays negative.
                sign = -1 if re.match(r"\s*-", tally._text(b, "OPENINGBALANCE")) else 1
                out.append({"item": item, "godown": tally._text(b, "GODOWNNAME"),
                            "batch": _batch(tally._text(b, "BATCHNAME")), "qty": sign * qty, "unit": u or unit})
    return out


def fy_start(today=None):
    today = today or dt.date.today()
    return dt.date(today.year if today.month >= 4 else today.year - 1, 4, 1)
