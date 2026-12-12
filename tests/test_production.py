"""Production vouchers: goods moving between godowns (makers), read only."""
import datetime as dt
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "bridge"), os.path.dirname(os.path.abspath(__file__))]

import bridge  # noqa: E402
import production  # noqa: E402
import tally  # noqa: E402

BASE = {"Stock Journal-Cutting": "Stock Journal", "Job Work-Out": "Stock Journal", "Sales": "Sales",
        "Stock Journal": "Stock Journal", "Material In": "Material In", "Payment": "Payment"}

BA = '<BATCHALLOCATIONS.LIST><GODOWNNAME>{}</GODOWNNAME><BATCHNAME>{}</BATCHNAME><ACTUALQTY>{}</ACTUALQTY></BATCHALLOCATIONS.LIST>'
VOUCHERS = (
    '<ENVELOPE>'
    '<VOUCHER><GUID>g1</GUID><DATE>20261018</DATE><VOUCHERTYPENAME>Stock Journal-Cutting</VOUCHERTYPENAME>'
    '<VOUCHERNUMBER>SJC-9</VOUCHERNUMBER><NARRATION>Lot 44</NARRATION>'
    '<INVENTORYENTRIESOUT.LIST><STOCKITEMNAME>Fabric Lycra</STOCKITEMNAME><ACTUALQTY> -60 Kgs</ACTUALQTY>'
    + BA.format("Main Location", "Primary Batch", " -60 Kgs") + '</INVENTORYENTRIESOUT.LIST>'
    '<INVENTORYENTRIESIN.LIST><STOCKITEMNAME>2 WAY BRA</STOCKITEMNAME><ACTUALQTY> 50 Doz</ACTUALQTY>'
    + BA.format("Cutter-Krishan", "32", " 20 Doz") + BA.format("Cutter-Krishan", "34", " 30 Doz")
    + '</INVENTORYENTRIESIN.LIST></VOUCHER>'
    '<VOUCHER><GUID>g2</GUID><DATE>20261020</DATE><VOUCHERTYPENAME>Material In</VOUCHERTYPENAME>'
    '<VOUCHERNUMBER>MI-1</VOUCHERNUMBER><PARTYLEDGERNAME>Anam Dyeing</PARTYLEDGERNAME>'
    '<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>Dyed Elastic</STOCKITEMNAME><ACTUALQTY> 100 Mtr</ACTUALQTY>'
    + BA.format("Main Location", "", " 100 Mtr") + '</ALLINVENTORYENTRIES.LIST></VOUCHER>'
    '<VOUCHER><GUID>g3</GUID><DATE>20261021</DATE><VOUCHERTYPENAME>Job Work-Out</VOUCHERTYPENAME>'
    '<ISCANCELLED>Yes</ISCANCELLED><INVENTORYENTRIESOUT.LIST><STOCKITEMNAME>X</STOCKITEMNAME>'
    '<ACTUALQTY>1 Doz</ACTUALQTY></INVENTORYENTRIESOUT.LIST></VOUCHER>'
    '<VOUCHER><GUID>g4</GUID><DATE>20261021</DATE><VOUCHERTYPENAME></VOUCHERTYPENAME></VOUCHER>'
    '</ENVELOPE>')


def test_vouchers_become_movements_with_sides():
    vs = production.parse_vouchers(tally.parse_xml(VOUCHERS), BASE)
    assert [v["guid"] for v in vs] == ["g1", "g2"]  # cancelled and blank-type vouchers left out
    cut = vs[0]
    assert (cut["type"], cut["base"], cut["narration"]) == ("Stock Journal-Cutting", "Stock Journal", "Lot 44")
    assert cut["lines"] == [
        {"side": "out", "item": "Fabric Lycra", "godown": "Main Location", "batch": "", "qty": 60.0, "unit": "Kgs"},
        {"side": "in", "item": "2 WAY BRA", "godown": "Cutter-Krishan", "batch": "32", "qty": 20.0, "unit": "Doz"},
        {"side": "in", "item": "2 WAY BRA", "godown": "Cutter-Krishan", "batch": "34", "qty": 30.0, "unit": "Doz"},
    ]
    assert vs[1]["lines"][0]["side"] == "in" and vs[1]["party"] == "Anam Dyeing"  # Material In brings goods in


def test_step_types_and_request():
    names = production.step_types(BASE)
    assert names == {"Stock Journal-Cutting", "Job Work-Out", "Stock Journal", "Material In"}
    xml = production.vouchers_request(names, dt.date(2026, 10, 1), dt.date(2026, 10, 31), "Test")
    assert "<TALLYREQUEST>Export</TALLYREQUEST>" in xml and "<SVCURRENTCOMPANY>Test</SVCURRENTCOMPANY>" in xml
    assert "InventoryEntriesIn.BatchAllocations" in xml and "Sales" not in xml


def test_openings_by_godown():
    root = tally.parse_xml(
        '<ENVELOPE><STOCKITEM NAME="2 WAY BRA"><BASEUNITS>Doz</BASEUNITS>'
        '<BATCHALLOCATIONS.LIST><GODOWNNAME>JMD Hosiery</GODOWNNAME><BATCHNAME>32</BATCHNAME>'
        '<OPENINGBALANCE> 12 Doz</OPENINGBALANCE></BATCHALLOCATIONS.LIST>'
        '<BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><OPENINGBALANCE></OPENINGBALANCE>'
        '</BATCHALLOCATIONS.LIST></STOCKITEM></ENVELOPE>')
    assert production.parse_openings(root) == [{"item": "2 WAY BRA", "godown": "JMD Hosiery", "batch": "32",
                                                "qty": 12.0, "unit": "Doz"}]


def test_sync_copies_month_by_month_and_resumes(tmp_path, monkeypatch):
    sent, asked = [], []

    def fake_post(url, xml, timeout=120):
        assert "<TALLYREQUEST>Export</TALLYREQUEST>" in xml
        asked.append(xml)
        if "SNJOpenings" in xml:
            return tally.parse_xml("<ENVELOPE></ENVELOPE>")
        return tally.parse_xml(VOUCHERS)
    monkeypatch.setattr(tally, "post", fake_post)
    monkeypatch.setattr(bridge, "bridge_call", lambda c, path, body=None: sent.append((path, body)) or {})
    today = dt.date.today()
    cfg = {"tally_url": "http://x", "company": "Test", "timeout": 30, "quick_days_back": 10, "days_per_request": 31,
           "full_sync_hour": 0, "production_from": (today - dt.timedelta(days=40)).isoformat(),
           "state_file": str(tmp_path / "state.json")}
    state = {}
    bridge.sync_production(cfg, state, (BASE, set()), deadline=0)  # no time for the full copy this round
    assert [p for p, _ in sent] == ["openings", "production"]  # openings, then recent days
    assert state["production"]["next"] == cfg["production_from"]
    sent.clear()
    import time
    bridge.sync_production(cfg, state, (BASE, set()), deadline=time.monotonic() + 60)
    months = [b for p, b in sent if p == "production"][1:]
    assert len(months) == 2 and months[0]["from"] == cfg["production_from"]
    assert "next" not in state["production"] and state["production"]["last_full"] == today.isoformat()
